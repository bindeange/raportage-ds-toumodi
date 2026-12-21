<?php
if (session_status() !== PHP_SESSION_ACTIVE) session_start();
if (($_SESSION['role']??'')!=='ADMIN') { http_response_code(403); exit('Accès administrateur requis.'); }
require_once __DIR__.'/db.php';
require_once __DIR__.'/inventory_neon.php';
inventoryNeonSchema($pdo);
$_SESSION['inventory_neon_csrf']=$_SESSION['inventory_neon_csrf']??bin2hex(random_bytes(32));
$e=fn($v)=>htmlspecialchars((string)$v,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
$msg='';$cat=inventoryNeonCatalogue($pdo);
if($_SERVER['REQUEST_METHOD']==='POST'){
 try{
  if(!hash_equals($_SESSION['inventory_neon_csrf'],(string)($_POST['csrf']??'')))throw new RuntimeException('Session invalide.');
  switch($_POST['action']??''){
   case 'connect':
    $_SESSION['inventory_neon_token']=inventoryNeonLogin((int)($_POST['account']??0),(string)($_POST['password']??''));
    $msg=inventoryNeonSync($pdo,inventoryNeonToken());break;
   case 'sync': $msg=inventoryNeonSync($pdo,inventoryNeonToken());break;
   case 'save':
    $structure=(string)($_POST['structure']??'');$program=(string)($_POST['program']??'');$date=(string)($_POST['date']??'');
    if(!in_array($structure,array_column($cat['structures'],'nom_entite'),true)||!in_array($program,array_column($cat['programs'],'name'),true)||!inventoryNeonDate($date))throw new RuntimeException('Structure, programme et date valides requis.');
    $products=array_column($cat['products'],null,'id');$rows=json_decode((string)($_POST['lines']??''),true,512,JSON_THROW_ON_ERROR);
    if(!is_array($rows)||!count($rows)||count($rows)>10000)throw new RuntimeException('Ajoutez les lignes comptées.');
    $lines=[];
    foreach($rows as $row){
     $p=$products[$row['product']??'']??null;$qty=$row['quantity']??null;$lot=trim((string)($row['lot']??''));$expiry=(string)($row['expiry']??'');$code=trim((string)($row['code']??''));$type=($row['type']??'')==='LOT'?'LOT':'PRODUCT';
     if(!$p||$p['program_name']!==$program||!is_numeric($qty)||!is_finite((float)$qty)||(float)$qty<0||($expiry!==''&&!inventoryNeonDate($expiry))||strlen($lot)>120||strlen($code)>120||($code!==''&&$type==='LOT'&&$lot===''))throw new RuntimeException('Une ligne est invalide.');
     $lines[]=['id'=>inventoryNeonUUID(),'productId'=>$p['id'],'productName'=>$p['name'],'unit'=>$p['unit'],'barcode'=>$code?:$p['cip'],'newBarcode'=>$code,'barcodeType'=>$type,'lot'=>$lot,'expiry'=>$expiry,'quantity'=>(float)$qty,'programName'=>$program,'unitPriceFcfa'=>(float)$p['unit_price_fcfa']];
    }
    $id=(string)($_POST['inventory_id']??'');
    // Idempotence du formulaire : un rechargement ne doit pas créer un deuxième inventaire.
    $existing=$pdo->prepare('SELECT 1 FROM inventaire_neon.outbox WHERE id=CAST(:id AS uuid)');$existing->execute(['id'=>$id]);
    if(!$existing->fetchColumn())inventoryNeonQueue($pdo,['id'=>$id,'structure'=>$structure,'date'=>$date,'agent'=>$_SESSION['nom_entite']??'Serveur local','validated'=>true,'lines'=>$lines,'expected_revision'=>null]);
    $msg="Inventaire enregistré localement. ".inventoryNeonSyncLog($pdo);break;
  }
 }catch(Throwable $error){if(in_array($error->getCode(),[401,403],true))unset($_SESSION['inventory_neon_token']);$msg=$error->getMessage();}
 $cat=inventoryNeonCatalogue($pdo);
}
$token=$_SESSION['inventory_neon_csrf'];$accounts=[];
if(isset($_GET['connexion']))try{$accounts=array_values(array_filter(inventoryNeonCall('clinical/bootstrap')['structures']??[],fn($s)=>($s['role']??'')==='ADMIN'));}catch(Throwable $error){$msg=$error->getMessage();}
$remote=$pdo->query("SELECT payload FROM inventaire_neon.inventories ORDER BY payload->>'inventory_date' DESC")->fetchAll(PDO::FETCH_COLUMN);
$out=$pdo->query("SELECT id,payload,sent_at,error FROM inventaire_neon.outbox ORDER BY updated_at DESC")->fetchAll(PDO::FETCH_ASSOC);
$detail=null;if(isset($_GET['id']))foreach($remote as $r){$v=json_decode($r,true);if($v['id']===$_GET['id']){$detail=$v;break;}}
require __DIR__.'/header.php';
?>
<style>
.in-neon{max-width:1200px;margin:20px auto;padding:16px;font:15px system-ui;color:#183b42}.in-neon section{padding:16px;background:#fff;border:1px solid #ccd8d8;border-radius:8px;margin:12px 0;overflow:auto}.in-neon button,.in-neon .action{padding:9px 13px;border:0;border-radius:5px;color:white;background:#096e65;cursor:pointer;text-decoration:none}.in-neon select,.in-neon input{padding:8px;border:1px solid #b5c8c8;border-radius:4px;max-width:100%}.in-neon label{display:inline-block;margin:6px}.in-neon table{width:100%;border-collapse:collapse}.in-neon th,.in-neon td{padding:8px;text-align:left;border-bottom:1px solid #dce5e5}.in-neon .notice{background:#e9f6f2;padding:10px}.in-neon .pending{color:#9a4500}.in-neon .line{display:grid;grid-template-columns:minmax(220px,2fr) repeat(5,minmax(95px,1fr)) auto;gap:6px;margin:8px 0;min-width:850px}
</style>
<main class="in-neon">
<h1>Inventaires — Neon</h1>
<?php if($msg!==''):?><p class="notice" role="status"><?=$e($msg)?></p><?php endif;?>
<section><h2>Synchronisation centrale</h2><p><?=count($cat['products'])?> articles · <?=count($cat['structures'])?> structures · <?=count($remote)?> inventaires reçus.</p>
<form method="post"><input type="hidden" name="csrf" value="<?=$e($token)?>"><button name="action" value="sync">Synchroniser Neon</button> <a class="action" href="?connexion=1">Connecter le compte District</a></form>
<?php if(isset($_GET['connexion'])):?><form method="post"><input type="hidden" name="csrf" value="<?=$e($token)?>"><label>Compte admin <select name="account" required><option value="">Choisir</option><?php foreach($accounts as $a):?><option value="<?=$e($a['id'])?>"><?=$e($a['nom_entite'])?></option><?php endforeach;?></select></label><label>Mot de passe <input type="password" name="password" required autocomplete="current-password"></label><button name="action" value="connect">Connecter et synchroniser</button></form><?php endif;?>
</section>
<section><h2>Nouvel inventaire local</h2>
<?php if(!$cat['products']||!$cat['structures']):?><p>Synchronisez une première fois pour obtenir le catalogue et les structures.</p><?php else:?>
<form method="post" id="inventory-form">
<input type="hidden" name="csrf" value="<?=$e($token)?>"><input type="hidden" name="action" value="save"><input type="hidden" name="inventory_id" value="<?=$e(inventoryNeonUUID())?>"><input type="hidden" id="lines" name="lines">
<label>Structure <select name="structure" required><option value="">Choisir</option><?php foreach($cat['structures'] as $a):?><option value="<?=$e($a['nom_entite'])?>"><?=$e($a['nom_entite'])?></option><?php endforeach;?></select></label>
<label>Programme <select name="program" id="program" required><option value="">Choisir</option><?php foreach($cat['programs'] as $a):?><option value="<?=$e($a['name'])?>"><?=$e($a['name'])?></option><?php endforeach;?></select></label>
<label>Date <input name="date" type="date" value="<?=date('Y-m-d')?>" required></label>
<div id="rows"></div><button type="button" id="add-line">+ Ajouter un lot / article</button> <button type="submit">Valider et synchroniser</button>
</form>
<script>
const products=<?=json_encode($cat['products'],JSON_HEX_TAG|JSON_HEX_AMP|JSON_HEX_APOS|JSON_HEX_QUOT|JSON_INVALID_UTF8_SUBSTITUTE)?>;
const rows=document.getElementById('rows'),prog=document.getElementById('program');
function addLine(){
 if(!prog.value)return alert('Sélectionnez le programme.');
 const d=document.createElement('div');d.className='line';const product=document.createElement('select');product.required=true;
 product.add(new Option('Choisir un article',''));
 products.filter(p=>p.program_name===prog.value).sort((a,b)=>a.name.localeCompare(b.name,'fr')).forEach(p=>product.add(new Option(p.name+' · '+p.unit+' · '+p.unit_price_fcfa+' FCFA · '+p.cip,p.id)));
 d.append(product);d.insertAdjacentHTML('beforeend','<input placeholder="Lot" maxlength="120"><input aria-label="Date de péremption" type="date"><input aria-label="Quantité" placeholder="Qté" type="number" min="0" step="any" required><input placeholder="Nouveau code-barres" maxlength="120"><select aria-label="Type du code"><option value="PRODUCT">DCI</option><option value="LOT">Lot</option></select><button type="button">Retirer</button>');d.lastChild.onclick=()=>d.remove();rows.append(d);
}
document.getElementById('add-line').onclick=addLine;prog.onchange=()=>{rows.replaceChildren();if(prog.value)addLine()};
document.getElementById('inventory-form').onsubmit=e=>{const lines=[...rows.children].map(d=>{const [p,l,x,q,c,t]=d.children;return {product:p.value,lot:l.value,expiry:x.value,quantity:q.value,code:c.value,type:t.value}});if(!lines.length){e.preventDefault();return alert('Ajoutez des lignes.')}document.getElementById('lines').value=JSON.stringify(lines)};
</script>
<?php endif;?></section>
<section><h2>Comptages locaux</h2><table><thead><tr><th>Structure</th><th>Date</th><th>Lignes</th><th>État</th></tr></thead><tbody><?php foreach($out as $o):$v=json_decode($o['payload'],true);?><tr><td><?=$e($v['structure'])?></td><td><?=$e($v['date'])?></td><td><?=count($v['lines'])?></td><td class="<?=$o['sent_at']?'':'pending'?>"><?=$o['sent_at']?'Synchronisé':$e($o['error']?:'En attente')?></td></tr><?php endforeach;?></tbody></table></section>
<section><h2>Inventaires reçus de Neon</h2><table><thead><tr><th>Structure</th><th>Date</th><th>Programme</th><th>Lignes</th><th>Valeur FCFA</th></tr></thead><tbody><?php foreach($remote as $r):$v=json_decode($r,true);?><tr><td><a href="?id=<?=$e($v['id'])?>#detail"><?=$e($v['structure'])?></a></td><td><?=$e($v['inventory_date'])?></td><td><?=$e($v['programs'])?></td><td><?=$e($v['line_count'])?></td><td><?=$e($v['total_value_fcfa'])?></td></tr><?php endforeach;?></tbody></table></section>
<?php if($detail):?><section id="detail"><h2><?=$e($detail['structure'])?> — <?=$e($detail['inventory_date'])?></h2><table><thead><tr><th>DCI</th><th>Lot</th><th>DLC</th><th>Quantité</th><th>Unité</th><th>Prix FCFA</th></tr></thead><tbody><?php foreach($detail['lines'] as $l):?><tr><td><?=$e($l['product_name'])?></td><td><?=$e($l['lot'])?></td><td><?=$e($l['expiry_date'])?></td><td><?=$e($l['quantity'])?></td><td><?=$e($l['unit'])?></td><td><?=$e($l['unit_price_fcfa'])?></td></tr><?php endforeach;?></tbody></table></section><?php endif;?>
</main>
