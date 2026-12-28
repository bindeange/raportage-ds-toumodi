<?php
// Réplique locale. La seule source de référence est Neon, derrière l'API HTTPS.
function inventoryNeonSchema(PDO $pdo): void {
    $pdo->exec("CREATE SCHEMA IF NOT EXISTS inventaire_neon;
      CREATE TABLE IF NOT EXISTS inventaire_neon.catalogue (id integer PRIMARY KEY CHECK(id=1), payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS inventaire_neon.inventories (id uuid PRIMARY KEY, payload jsonb NOT NULL, revision bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS inventaire_neon.outbox (id uuid PRIMARY KEY, payload jsonb NOT NULL, sent_at timestamptz, error text, updated_at timestamptz NOT NULL DEFAULT now());");
}
function inventoryNeonUUID(): string {
    $a = random_bytes(16); $a[6] = chr((ord($a[6]) & 15) | 64); $a[8] = chr((ord($a[8]) & 63) | 128);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($a), 4));
}
function inventoryNeonDate(string $date): bool {
    $parts = explode('-', $date);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date) && count($parts) === 3 && checkdate((int)$parts[1], (int)$parts[2], (int)$parts[0]);
}
function inventoryNeonCall(string $path, ?array $payload = null, ?string $token = null): array {
    if (!function_exists('curl_init')) throw new RuntimeException('Extension PHP cURL requise.');
    $base = 'https://raportage-ds-toumodi.onrender.com';
    $headers = ['Accept: application/json', 'Content-Type: application/json'];
    if ($token) $headers[] = 'Authorization: Bearer ' . $token;
    $ch = curl_init($base . '/api/' . $path);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 90, CURLOPT_FOLLOWLOCATION => false, CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2]);
    if ($payload !== null) curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
    $body = curl_exec($ch); $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
    if ($body === false) throw new RuntimeException('District indisponible. Les données locales sont conservées.');
    $data = json_decode($body, true);
    if ($status < 200 || $status >= 300 || !is_array($data) || ($data['ok'] ?? true) === false) {
        throw new RuntimeException(is_array($data) ? (string)($data['error'] ?? "Erreur HTTP $status") : "Erreur HTTP $status", $status);
    }
    return $data;
}
function inventoryNeonLogin(int $id, string $password): string {
    $data = inventoryNeonCall('clinical/login', ['id' => $id, 'password' => $password]);
    if (($data['user']['role'] ?? '') !== 'ADMIN' || empty($data['token'])) throw new RuntimeException('Compte District administrateur requis.');
    return $data['token'];
}
function inventoryNeonToken(): string {
    if (!empty($_SESSION['inventory_neon_token'])) return $_SESSION['inventory_neon_token'];
    $account = getenv('INVENTORY_NEON_ACCOUNT_ID'); $password = getenv('INVENTORY_NEON_PASSWORD');
    if ($account && $password) return inventoryNeonLogin((int)$account, $password);
    throw new RuntimeException('Connectez le compte District dans Inventaires Neon.');
}
function inventoryNeonCatalogue(PDO $pdo): array {
    inventoryNeonSchema($pdo);
    $row = $pdo->query('SELECT payload FROM inventaire_neon.catalogue WHERE id=1')->fetchColumn();
    return $row ? json_decode($row, true, 512, JSON_THROW_ON_ERROR) : ['products'=>[], 'structures'=>[], 'programs'=>[]];
}
// À appeler lors de la validation d'un inventaire local existant. Garder le même UUID
// entre les tentatives. Ne jamais recréer un UUID pour une transmission déjà en attente.
function inventoryNeonQueue(PDO $pdo, array $inventory): void {
    if (!preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iD', (string)($inventory['id'] ?? '')) ||
        empty($inventory['structure']) || !inventoryNeonDate((string)($inventory['date'] ?? '')) ||
        empty($inventory['lines']) || count($inventory['lines']) > 10000) throw new InvalidArgumentException('Inventaire local incomplet.');
    $inventory['expected_revision'] = $inventory['expected_revision'] ?? null;
    inventoryNeonSchema($pdo);
    $json = json_encode($inventory, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
    // Ne remplace pas silencieusement un inventaire déjà en attente ou transmis.
    $stmt = $pdo->prepare('INSERT INTO inventaire_neon.outbox(id,payload) VALUES(:id,CAST(:p AS jsonb)) ON CONFLICT (id) DO NOTHING');
    $stmt->execute(['id'=>$inventory['id'], 'p'=>$json]);
    $check = $pdo->prepare('SELECT payload=CAST(:p AS jsonb) FROM inventaire_neon.outbox WHERE id=:id');
    $check->execute(['id'=>$inventory['id'], 'p'=>$json]);
    if (!in_array($check->fetchColumn(), [true, 't', '1', 1], true)) throw new RuntimeException('Cet identifiant est déjà utilisé pour un autre comptage local.');
}
function inventoryNeonSync(PDO $pdo, string $token): string {
    inventoryNeonSchema($pdo);
    // Une synchronisation à la fois par base locale (verrou libéré même en cas d'échec).
    if (!in_array($pdo->query('SELECT pg_try_advisory_lock(1526122104)')->fetchColumn(), [true,'t','1',1], true)) return "Inventaires Neon : synchronisation déjà en cours.\n";
    try {
        $context = inventoryNeonCall('clinical/context', null, $token);
        if (($context['user']['role'] ?? '') !== 'ADMIN') throw new RuntimeException('Compte administrateur requis.');
        $version = inventoryNeonCall('inventory/sync/status', null, $token)['catalog_version'] ?? null;
        $previous = inventoryNeonCatalogue($pdo);
        $cat = $version && ($previous['version'] ?? null) === $version ? ['products'=>$previous['products']] : inventoryNeonCall('inventory/mobile/catalog/sync', ['barcodes'=>[], 'lots'=>[]], $token);
        $programs = inventoryNeonCall('inventory/programs', null, $token);
        if (!is_array($context['structures'] ?? null) || !is_array($cat['products'] ?? null) || !is_array($programs['programs'] ?? null)) throw new RuntimeException('Catalogue Neon incomplet.');
        $structures = $context['structures'];
        if (!in_array((string)$context['user']['id'], array_map(fn($s)=>(string)$s['id'], $structures), true)) $structures[] = $context['user'];
        $snapshot = ['version'=>$version, 'products'=>$cat['products'], 'structures'=>$structures, 'programs'=>$programs['programs']];
        $stmt = $pdo->prepare('INSERT INTO inventaire_neon.catalogue(id,payload) VALUES(1,CAST(:p AS jsonb)) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()');
        $stmt->execute(['p'=>json_encode($snapshot, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
        $sent=0; $pending=0;
        $rows = $pdo->query('SELECT id,payload FROM inventaire_neon.outbox WHERE sent_at IS NULL ORDER BY updated_at')->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as $row) {
            try {
                $inventory=json_decode($row['payload'],true,512,JSON_THROW_ON_ERROR);
                // Enregistre également les nouveaux lots et codes saisis depuis le serveur local.
                $lots=[]; $codes=[];
                foreach($inventory['lines'] as $l) {
                    if (empty($l['productId'])) continue;
                    if (!empty($l['lot'])) $lots[]=['product_id'=>$l['productId'],'lot_number'=>$l['lot'],'expiry_date'=>$l['expiry']??null];
                    if (!empty($l['newBarcode'])) $codes[]=['product_id'=>$l['productId'],'code'=>$l['newBarcode'],'type'=>$l['barcodeType']??'PRODUCT','lot_number'=>($l['barcodeType']??'PRODUCT')==='LOT'?($l['lot']??null):null,'expiry_date'=>($l['barcodeType']??'PRODUCT')==='LOT'?($l['expiry']??null):null];
                }
                for($offset=0;$offset<max(count($lots),count($codes));$offset+=500) {
                    $r=inventoryNeonCall('inventory/mobile/catalog/sync',['lots'=>array_slice($lots,$offset,500),'barcodes'=>array_slice($codes,$offset,500)],$token);
                    if (!empty($r['conflicts']) || !empty($r['lot_conflicts'])) throw new RuntimeException('Conflit de lot/code-barres : vérifier sur Neon avant transmission.');
                }
                $r=inventoryNeonCall('inventory/inventories/sync',['inventory'=>$inventory],$token);
                if (($r['inventory_id']??'')!==$row['id'] || (int)($r['lines']??-1)!==count($inventory['lines']) || !isset($r['sync_revision'])) throw new RuntimeException('Envoi non confirmé.');
                $pdo->prepare('UPDATE inventaire_neon.outbox SET sent_at=now(),error=NULL WHERE id=:id')->execute(['id'=>$row['id']]); $sent++;
            } catch(Throwable $e) {
                $pdo->prepare('UPDATE inventaire_neon.outbox SET error=:e WHERE id=:id')->execute(['e'=>substr($e->getMessage(),0,1000),'id'=>$row['id']]); $pending++;
                if (in_array($e->getCode(),[401,403],true)) throw $e;
            }
        }
        $cursor=null; $received=0;
        $upsert=$pdo->prepare('INSERT INTO inventaire_neon.inventories(id,payload,revision) VALUES(:id,CAST(:p AS jsonb),:r)
          ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload,revision=EXCLUDED.revision,updated_at=now()
          WHERE inventaire_neon.inventories.revision<=EXCLUDED.revision');
        $revision = $pdo->prepare('SELECT revision FROM inventaire_neon.inventories WHERE id=:id');
        do {
            $r=inventoryNeonCall('inventory/inventories/manifest?limit=200'.($cursor?'&cursor='.rawurlencode($cursor):''),null,$token);
            if (!is_array($r['inventories']??null) || !array_key_exists('next_cursor',$r) || ($cursor && $r['next_cursor']===$cursor)) throw new RuntimeException('Historique Neon incomplet.');
            $pdo->beginTransaction();
            try {
                foreach($r['inventories'] as $i) {
                    if (!isset($i['id'],$i['sync_revision'])) throw new RuntimeException('Version d’inventaire incomplète.');
                    $revision->execute(['id'=>$i['id']]);
                    if ((string)$revision->fetchColumn() === (string)$i['sync_revision']) continue;
                    $detail=inventoryNeonCall('inventory/inventories/'.rawurlencode($i['id']),null,$token);
                    $i=$detail['inventory']??[];
                    if (!isset($i['id'],$i['sync_revision']) || !is_array($i['lines']??null)) throw new RuntimeException('Inventaire reçu incomplet.');
                    $upsert->execute(['id'=>$i['id'],'r'=>$i['sync_revision'],'p'=>json_encode($i,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE)]); $received++;
                }
                $pdo->commit();
            } catch(Throwable $e) { if($pdo->inTransaction())$pdo->rollBack(); throw $e; }
            $cursor=$r['next_cursor'];
        } while($cursor);
        // Reprendre les éventuels nouveaux lots/codes confirmés durant cette synchronisation.
        if($sent){$cat=inventoryNeonCall('inventory/mobile/catalog/sync',['barcodes'=>[],'lots'=>[]],$token);if(!is_array($cat['products']??null))throw new RuntimeException('Catalogue incomplet.');$snapshot['products']=$cat['products'];$stmt->execute(['p'=>json_encode($snapshot,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE)]);}
        return 'Neon : '.count($snapshot['products'])." article(s), ".count($structures)." structure(s), $sent inventaire(s) envoyé(s), $received récupéré(s), $pending en attente.\n";
    } finally { $pdo->query('SELECT pg_advisory_unlock(1526122104)'); }
}
function inventoryNeonSyncLog(PDO $pdo): string {
    try {return inventoryNeonSync($pdo,inventoryNeonToken());}
    catch(Throwable $e) {if(in_array($e->getCode(),[401,403],true))unset($_SESSION['inventory_neon_token']);return "Inventaires Neon : synchronisation en attente. Vérifiez la connexion dans l'onglet Inventaires Neon.\n";}
}
