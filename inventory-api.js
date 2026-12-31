'use strict';

const { createHash } = require('node:crypto');
const { canonicalProgram, installCatalogImport } = require('./inventory-catalog');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function installInventoryApi(app, pool) {
    const ready = pool.query(`
        CREATE TABLE IF NOT EXISTS inventory_audit (
            event_id TEXT PRIMARY KEY, device_id UUID, authorized_by BIGINT NOT NULL,
            operator_name TEXT NOT NULL, claimed_operator TEXT, recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            event_at TEXT, section TEXT, object_key TEXT, action TEXT, changes JSONB
        );
        CREATE TABLE IF NOT EXISTS inventory_products (
            id UUID PRIMARY KEY,
            name TEXT NOT NULL,
            unit TEXT NOT NULL DEFAULT '',
            family_id BIGINT,
            unit_price_fcfa NUMERIC(14,2) NOT NULL DEFAULT 0,
            source_medicament_id BIGINT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_by BIGINT
        );
        CREATE TABLE IF NOT EXISTS inventory_barcodes (
            barcode TEXT PRIMARY KEY,
            product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE CASCADE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_by BIGINT,
            factor NUMERIC(14,3) NOT NULL DEFAULT 1,
            label TEXT NOT NULL DEFAULT '',
            barcode_type TEXT NOT NULL DEFAULT 'PRODUCT',
            lot_number TEXT,
            expiry_date DATE
        );
        ALTER TABLE inventory_barcodes ADD COLUMN IF NOT EXISTS factor NUMERIC(14,3) NOT NULL DEFAULT 1;
        ALTER TABLE inventory_barcodes ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '';
        ALTER TABLE inventory_barcodes ADD COLUMN IF NOT EXISTS barcode_type TEXT NOT NULL DEFAULT 'PRODUCT';
        ALTER TABLE inventory_barcodes ADD COLUMN IF NOT EXISTS lot_number TEXT;
        ALTER TABLE inventory_barcodes ADD COLUMN IF NOT EXISTS expiry_date DATE;
        CREATE INDEX IF NOT EXISTS inventory_barcodes_product_idx ON inventory_barcodes(product_id);
        CREATE TABLE IF NOT EXISTS inventory_product_lots (
            product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE CASCADE,
            lot_number TEXT NOT NULL,
            expiry_date DATE,
            updated_by BIGINT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (product_id,lot_number)
        );
        CREATE TABLE IF NOT EXISTS inventories (
            id UUID PRIMARY KEY,
            structure TEXT NOT NULL,
            inventory_date DATE NOT NULL,
            created_by BIGINT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS inventory_lines (
            id UUID PRIMARY KEY,
            inventory_id UUID NOT NULL REFERENCES inventories(id) ON DELETE CASCADE,
            product_id UUID REFERENCES inventory_products(id) ON DELETE SET NULL,
            product_name TEXT NOT NULL,
            unit TEXT NOT NULL DEFAULT '',
            barcode TEXT NOT NULL DEFAULT '',
            lot TEXT NOT NULL DEFAULT '',
            expiry_date DATE,
            quantity NUMERIC(14,3) NOT NULL DEFAULT 0,
            family_id BIGINT,
            program_name TEXT NOT NULL DEFAULT '',
            unit_price_fcfa NUMERIC(14,2) NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS family_id BIGINT;
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS unit_price_fcfa NUMERIC(14,2) NOT NULL DEFAULT 0;
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS source_medicament_id BIGINT;
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS cip TEXT NOT NULL DEFAULT '';
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS mois_conditionnement NUMERIC(6,2) NOT NULL DEFAULT 1;
        CREATE UNIQUE INDEX IF NOT EXISTS inventory_products_source_idx ON inventory_products(source_medicament_id);
        CREATE INDEX IF NOT EXISTS inventory_lines_inventory_idx ON inventory_lines(inventory_id);
        ALTER TABLE inventory_lines ADD COLUMN IF NOT EXISTS family_id BIGINT;
        ALTER TABLE inventory_lines ADD COLUMN IF NOT EXISTS program_name TEXT NOT NULL DEFAULT '';
        ALTER TABLE inventory_lines ADD COLUMN IF NOT EXISTS unit_price_fcfa NUMERIC(14,2) NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS inventory_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        INSERT INTO inventory_products (id,name,unit,family_id,source_medicament_id,cip)
        SELECT gen_random_uuid(),m.dci,COALESCE(m.unite_comptage,''),m.famille_id,m.id,
            COALESCE(NULLIF(BTRIM(m.code1),''),NULLIF(BTRIM(m.code2),''),NULLIF(BTRIM(m.code3),''),NULLIF(BTRIM(m.code4),''),NULLIF(BTRIM(m.code5),''),'')
        FROM medicaments m
        WHERE NOT EXISTS (SELECT 1 FROM inventory_settings WHERE key='catalogue_replaced' AND value='1')
        ON CONFLICT (source_medicament_id) DO UPDATE SET name=EXCLUDED.name,unit=EXCLUDED.unit,family_id=EXCLUDED.family_id,
            cip=CASE WHEN inventory_products.cip='' THEN EXCLUDED.cip ELSE inventory_products.cip END
        WHERE inventory_products.updated_by IS NULL;
        -- Un CIP de référence peut exister sans code-barres physique propre (CMU / Recouvrables).
        UPDATE inventory_products p SET cip=COALESCE(NULLIF(BTRIM(m.code1),''),NULLIF(BTRIM(m.code2),''),NULLIF(BTRIM(m.code3),''),NULLIF(BTRIM(m.code4),''),NULLIF(BTRIM(m.code5),''),'')
        FROM medicaments m WHERE p.source_medicament_id=m.id AND p.cip='';
        INSERT INTO inventory_barcodes (barcode,product_id)
        SELECT DISTINCT BTRIM(code.value),p.id
        FROM inventory_products p JOIN medicaments m ON m.id=p.source_medicament_id
        CROSS JOIN LATERAL unnest(ARRAY[m.code1,m.code2,m.code3,m.code4,m.code5]) AS code(value)
        WHERE BTRIM(COALESCE(code.value,''))<>'' AND p.updated_by IS NULL
        ON CONFLICT (barcode) DO NOTHING;
        UPDATE inventory_products p SET cip=c.code
        FROM (SELECT product_id,MIN(barcode) AS code FROM inventory_barcodes WHERE barcode_type='PRODUCT' GROUP BY product_id) c
        WHERE p.id=c.product_id AND p.cip='' AND p.source_medicament_id IS NULL AND p.updated_by IS NULL;
        CREATE TABLE IF NOT EXISTS inventory_programs (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_by BIGINT);
        CREATE UNIQUE INDEX IF NOT EXISTS inventory_programs_name_idx ON inventory_programs (LOWER(name));
        ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS program_id BIGINT REFERENCES inventory_programs(id) ON DELETE SET NULL;
        ALTER TABLE inventories ADD COLUMN IF NOT EXISTS agent TEXT NOT NULL DEFAULT '';
        ALTER TABLE inventories ADD COLUMN IF NOT EXISTS validated BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE inventories ADD COLUMN IF NOT EXISTS sync_revision BIGINT NOT NULL DEFAULT 1;
        ALTER TABLE inventories ADD COLUMN IF NOT EXISTS sync_hash TEXT;
        CREATE OR REPLACE FUNCTION inventory_canonical_program(value text) RETURNS text LANGUAGE SQL IMMUTABLE AS $canon$
            SELECT CASE
                WHEN k ~ '^(recouvrables?|medicaments?essentiels?|medicaments?essentiels?(et)?recouvrables?|recouvrables?(et)?medicaments?essentiels?)$' THEN 'Recouvrables'
                WHEN k ~ '^(cmu|medicaments?cmu|cmumedicaments?|couverturemaladieuniverselle|cmucouverturemaladieuniverselle|couverturemaladieuniversellecmu)$' THEN 'CMU'
                ELSE BTRIM(value) END
            FROM (SELECT regexp_replace(translate(lower(BTRIM(value)),'éèêëàâäîïôöùûüç','eeeeaaaiioouuuc'),'[^a-z0-9]+','','g') AS k) x
        $canon$;
        -- Réutiliser le programme canonique déjà présent ou renommer un seul alias.
        WITH aliases AS (
            SELECT DISTINCT ON (inventory_canonical_program(name)) id,inventory_canonical_program(name) AS canonical
            FROM inventory_programs WHERE inventory_canonical_program(name) IN ('CMU','Recouvrables')
            ORDER BY inventory_canonical_program(name),CASE WHEN LOWER(name)=LOWER(inventory_canonical_program(name)) THEN 0 ELSE 1 END,id
        )
        UPDATE inventory_programs p SET name=a.canonical FROM aliases a WHERE p.id=a.id
            AND NOT EXISTS (SELECT 1 FROM inventory_programs x WHERE x.id<>p.id AND LOWER(x.name)=LOWER(a.canonical));
        INSERT INTO inventory_programs (name) SELECT n FROM unnest(ARRAY['PNLP','PNLS','PNLT','PEV','PNN','PNSME','Santé reproductive','Recouvrables']) AS n ON CONFLICT DO NOTHING;
        INSERT INTO inventory_programs (name) SELECT DISTINCT inventory_canonical_program(f.nom_famille) FROM familles f
            WHERE BTRIM(COALESCE(f.nom_famille,''))<>'' AND (f.id IN (SELECT family_id FROM inventory_products WHERE family_id IS NOT NULL) OR f.id IN (SELECT famille_id FROM medicaments)) ON CONFLICT DO NOTHING;
        -- Transférer les références, puis supprimer uniquement les programmes redondants.
        UPDATE inventory_products p SET program_id=target.id FROM inventory_programs old,inventory_programs target
            WHERE p.program_id=old.id AND old.id<>target.id
            AND inventory_canonical_program(old.name) IN ('CMU','Recouvrables')
            AND LOWER(target.name)=LOWER(inventory_canonical_program(old.name));
        DELETE FROM inventory_programs old USING inventory_programs target
            WHERE old.id<>target.id AND inventory_canonical_program(old.name) IN ('CMU','Recouvrables')
            AND LOWER(target.name)=LOWER(inventory_canonical_program(old.name));
        UPDATE inventory_products p SET program_id=ip.id
            FROM familles f JOIN inventory_programs ip ON LOWER(ip.name)=LOWER(inventory_canonical_program(f.nom_famille))
            WHERE p.family_id=f.id AND p.program_id IS NULL
              AND (p.updated_by IS NULL OR inventory_canonical_program(f.nom_famille) IN ('CMU','Recouvrables') OR NOT EXISTS (SELECT 1 FROM inventory_settings s WHERE s.key='programs_migrated'));
        -- Corriger les attributions des fiches source CMU et Recouvrables sans écraser une base remplacée.
        UPDATE inventory_products p SET program_id=ip.id
            FROM medicaments m JOIN familles f ON f.id=m.famille_id
            JOIN inventory_programs ip ON LOWER(ip.name)=LOWER(inventory_canonical_program(f.nom_famille))
            WHERE p.source_medicament_id=m.id AND inventory_canonical_program(f.nom_famille) IN ('CMU','Recouvrables')
              AND p.program_id IS DISTINCT FROM ip.id
              AND NOT EXISTS (SELECT 1 FROM inventory_settings WHERE key='catalogue_replaced' AND value='1');
        INSERT INTO inventory_settings (key,value) VALUES ('programs_migrated','1') ON CONFLICT (key) DO NOTHING;
        INSERT INTO inventory_settings(key,value) VALUES ('expiry_alert_months','3'),('require_lot_expiry','false') ON CONFLICT (key) DO NOTHING;
    `);

    require('./structure-accounting').installAccounting(app, pool, ready);
    require('./inventory-scanner').installScanner(app);

    function admin(req, res) {
        if (req.clinicalActor?.role !== 'ADMIN') {
            res.status(403).json({ ok: false, error: 'Accès réservé au District admin.' });
            return false;
        }
        return true;
    }
    function authenticated(req, res) {
        if (!['ADMIN', 'USER'].includes(req.clinicalActor?.role)) {
            res.status(403).json({ ok: false, error: 'Connexion requise.' });
            return false;
        }
        return true;
    }
    function fail(res, error, status = 400) {
        return res.status(status).json({ ok: false, error });
    }
    function validId(id) { return UUID.test(String(id || '')); }
    function cleanText(value, max = 300) {
        return String(value ?? '').trim().slice(0, max);
    }
    function validDate(value) {
        const v = String(value || '');
        return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    }

    installCatalogImport(app, pool, ready, admin);

    app.get('/api/inventory/programs', async (req, res) => {
        if (!authenticated(req, res)) return;
        try {
            await ready;
            const result = await pool.query(`
                SELECT ip.id::text, ip.name, COUNT(p.id)::int AS product_count
                FROM inventory_programs ip LEFT JOIN inventory_products p ON p.program_id = ip.id
                GROUP BY ip.id ORDER BY ip.name`);
            res.set('Cache-Control', 'no-store').json({ ok: true, programs: result.rows });
        } catch (error) {
            console.error('Inventory programs:', error.message);
            fail(res, 'Liste des programmes indisponible.', 500);
        }
    });

    // Création / renommage de programmes : District admin uniquement.
    app.post('/api/inventory/programs', async (req, res) => {
        if (!admin(req, res)) return;
        const name = canonicalProgram(cleanText(req.body?.name, 120));
        const id = req.body?.id ? Number(req.body.id) : null;
        if (!name || (id !== null && (!Number.isInteger(id) || id < 1))) return fail(res, 'Nom de programme invalide.');
        try {
            await ready;
            if (id) {
                const current = (await pool.query('SELECT name FROM inventory_programs WHERE id=$1',[id])).rows[0];
                if (current && ['CMU','Recouvrables'].includes(canonicalProgram(current.name)) && canonicalProgram(current.name)!==name)
                    return fail(res, 'Le programme de référence CMU ou Recouvrables ne peut pas être renommé.', 409);
            }
            const same = await pool.query('SELECT id FROM inventory_programs WHERE LOWER(name)=LOWER($1) AND ($2::bigint IS NULL OR id<>$2)', [name, id]);
            if (same.rowCount) return fail(res, 'Ce programme existe déjà.', 409);
            const saved = id
                ? await pool.query('UPDATE inventory_programs SET name=$1, updated_at=NOW(), updated_by=$3 WHERE id=$2 RETURNING id::text, name', [name, id, req.clinicalActor.id])
                : await pool.query('INSERT INTO inventory_programs (name, updated_by) VALUES ($1,$2) RETURNING id::text, name', [name, req.clinicalActor.id]);
            if (!saved.rowCount) return fail(res, 'Programme introuvable.', 404);
            res.json({ ok: true, program: saved.rows[0] });
        } catch (error) {
            console.error('Inventory program save:', error.message);
            fail(res, 'Enregistrement du programme impossible.', 500);
        }
    });

    // Suppression : les articles du programme sont conservés, sans programme.
    app.delete('/api/inventory/programs/:id', async (req, res) => {
        if (!admin(req, res)) return;
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1) return fail(res, 'Identifiant invalide.');
        try {
            await ready;
            const current = (await pool.query('SELECT name FROM inventory_programs WHERE id=$1',[id])).rows[0];
            if (current && ['CMU','Recouvrables'].includes(canonicalProgram(current.name)))
                return fail(res, 'Le programme de référence CMU ou Recouvrables ne peut pas être supprimé.', 409);
            const done = await pool.query('DELETE FROM inventory_programs WHERE id=$1', [id]);
            res.json({ ok: true, deleted: done.rowCount });
        } catch (error) {
            console.error('Inventory program delete:', error.message);
            fail(res, 'Suppression du programme impossible.', 500);
        }
    });

    app.get('/api/inventory/catalog', async (req, res) => {
        if (!authenticated(req, res)) return;
        try {
            await ready;
            const result = await pool.query(`
                WITH latest_inventory_per_structure AS (
                    SELECT DISTINCT ON (LOWER(BTRIM(i.structure)))
                           i.id, i.inventory_date
                    FROM inventories i
                    WHERE i.validated = TRUE
                    ORDER BY LOWER(BTRIM(i.structure)), i.inventory_date DESC, i.updated_at DESC, i.id DESC
                )
                SELECT p.id::text, p.cip, p.name, p.unit, p.program_id::text AS family_id, p.program_id::text AS program_id,
                       COALESCE(ip.name, 'Non renseigné') AS program_name,
                       p.unit_price_fcfa::text,
                       p.mois_conditionnement::text AS mois_conditionnement,
                       CASE WHEN cmm_source.total IS NOT NULL THEN cmm_source.total WHEN COALESCE(m.cmm_theorique,0)<>0 THEN m.cmm_theorique ELSE NULL END::text AS cmm_theorique,
                       st.stock_disponible::text AS stock_disponible,
                       st.date_inventaire::text AS date_inventaire,
                       st.lignes_inventaire AS lignes_inventaire,
                       st.peremption_proche::text AS peremption_proche,
                       COALESCE(array_agg(b.barcode ORDER BY b.barcode)
                           FILTER (WHERE b.barcode IS NOT NULL), ARRAY[]::text[]) AS barcodes,
                       COALESCE(jsonb_agg(jsonb_build_object('code',b.barcode,'factor',b.factor::text,'label',b.label,'type',b.barcode_type,'lot_number',b.lot_number,'expiry_date',b.expiry_date::text,'updated_at',b.updated_at) ORDER BY b.barcode)
                           FILTER (WHERE b.barcode IS NOT NULL), '[]'::jsonb) AS barcode_details,
                       COALESCE((SELECT jsonb_agg(jsonb_build_object('lot_number',l.lot_number,'expiry_date',l.expiry_date::text,'updated_at',l.updated_at) ORDER BY l.lot_number)
                                 FROM inventory_product_lots l WHERE l.product_id=p.id),'[]'::jsonb) AS lots
                FROM inventory_products p
                LEFT JOIN inventory_programs ip ON ip.id = p.program_id
                LEFT JOIN medicaments m ON m.id = p.source_medicament_id
                LEFT JOIN LATERAL (
                    SELECT SUM(cs.valeur_cmm_theorique)::numeric AS total
                    FROM cmm_structures cs
                    JOIN entites e ON e.code_structure=cs.code_structure AND e.role='USER'
                    WHERE cs.medicament_id=m.id
                ) cmm_source ON TRUE
                LEFT JOIN LATERAL (
                    SELECT SUM(CASE WHEN il.expiry_date IS NULL OR il.expiry_date >= CURRENT_DATE THEN il.quantity ELSE 0 END) AS stock_disponible,
                           MAX(li.inventory_date) AS date_inventaire,
                           COUNT(il.id) AS lignes_inventaire,
                           MIN(il.expiry_date) FILTER (WHERE il.quantity > 0) AS peremption_proche
                    FROM latest_inventory_per_structure li
                    JOIN inventory_lines il ON il.inventory_id = li.id AND il.product_id = p.id
                ) st ON TRUE
                LEFT JOIN inventory_barcodes b ON b.product_id = p.id
                GROUP BY p.id, ip.name, m.cmm_theorique, cmm_source.total, st.stock_disponible, st.date_inventaire, st.lignes_inventaire, st.peremption_proche
                ORDER BY ip.name, p.name
            `);
            res.set('Cache-Control', 'no-store').json({ ok: true, products: result.rows });
        } catch (error) {
            console.error('Inventory catalog:', error.message);
            fail(res, 'Catalogue indisponible.', 500);
        }
    });

    // Références de saisie : dernier comptage validé par DCI/lot, en privilégiant
    // la structure sélectionnée. Aucune quantité historique n'est proposée.
    app.get('/api/inventory/count-reference', async (req, res) => {
        if (!admin(req, res)) return;
        const structure = cleanText(req.query.structure, 200);
        const program = Number(req.query.program_id);
        const date = validDate(req.query.date);
        if (!structure || !Number.isSafeInteger(program) || program < 1 || !date)
            return fail(res, 'Structure, programme et date requis.');
        try {
            await ready;
            const result = await pool.query(`
                SELECT * FROM (
                    SELECT DISTINCT ON (l.product_id, l.lot)
                        l.product_id::text AS product_id, l.lot AS lot_number,
                        l.expiry_date::text, l.unit, l.unit_price_fcfa::text,
                        i.inventory_date::text, i.updated_at, (i.structure = $1) AS same_structure
                    FROM inventory_lines l
                    JOIN inventories i ON i.id = l.inventory_id
                    JOIN inventory_products p ON p.id = l.product_id
                    WHERE p.program_id = $2 AND i.validated = TRUE AND i.inventory_date <= $3::date
                    ORDER BY l.product_id, l.lot, (i.structure = $1) DESC,
                             i.inventory_date DESC, i.updated_at DESC, i.id DESC, l.id DESC
                ) recent
                ORDER BY product_id, same_structure DESC, inventory_date DESC, updated_at DESC, lot_number
            `, [structure, program, date]);
            res.set('Cache-Control','no-store').json({ok:true, references:result.rows});
        } catch (error) {
            console.error('Count references:', error.message);
            fail(res, 'Historique des lots indisponible.', 500);
        }
    });

    // Création d'un article par un administrateur authentifié (APK, web ou serveur local).
    // Même CIP + programme : jamais de deuxième article ni d'écrasement du prix.
    app.post('/api/inventory/articles/create', async(req,res)=>{
        if(!admin(req,res))return;
        const a=req.body?.article||{},name=cleanText(a.name,300),unit=cleanText(a.unit,80),
            cip=cleanText(a.cip,120),program=canonicalProgram(cleanText(a.program_name,120)),price=Number(a.unit_price_fcfa);
        if(!validId(a.id)||!name||!unit||!program||a.unit_price_fcfa==null||String(a.unit_price_fcfa).trim()===''||
           !Number.isFinite(price)||price<0||price>999999999999.99||
           String(a.name??'').trim().length>300||String(a.unit??'').trim().length>80||String(a.cip??'').trim().length>120)
            return fail(res,'DCI, programme, unité et prix valides requis.');
        let client;
        try{
            await ready;client=await pool.connect();await client.query('BEGIN');
            await client.query('LOCK TABLE inventory_programs, inventory_products IN SHARE ROW EXCLUSIVE MODE');
            const pr=(await client.query('SELECT id,name FROM inventory_programs WHERE LOWER(name)=LOWER($1)',[program])).rows[0];
            if(!pr)throw Object.assign(new Error('Ce programme n’existe plus. Synchronisez le catalogue.'),{status:409});
            const existingId=(await client.query('SELECT id::text,cip,name,unit,program_id::text,unit_price_fcfa::text FROM inventory_products WHERE id=$1',[a.id])).rows[0];
            const duplicate=(await client.query(`SELECT id::text,cip,name,unit,program_id::text,unit_price_fcfa::text
                FROM inventory_products WHERE program_id=$1 AND (
                  ($2<>'' AND cip=$2) OR ($2='' AND cip='' AND LOWER(BTRIM(name))=LOWER($3) AND LOWER(BTRIM(unit))=LOWER($4))
                ) ORDER BY id LIMIT 2`,[pr.id,cip,name,unit])).rows;
            let chosen,created=false;
            if(existingId){
                if(existingId.cip!==cip||String(existingId.program_id)!==String(pr.id))throw Object.assign(new Error('Identifiant déjà utilisé pour un autre article.'),{status:409});
                chosen=existingId; // Nouvelle tentative après une réponse perdue : prix actuel conservé.
            }else if(duplicate.length){
                const d=duplicate[0];
                if(duplicate.length!==1||d.name.trim().toLowerCase()!==name.toLowerCase()||d.unit.trim().toLowerCase()!==unit.toLowerCase()||Number(d.unit_price_fcfa)!==price)
                    throw Object.assign(new Error('Un article existe déjà avec ce CIP / programme. Vérifiez le catalogue Neon avant de le recréer.'),{status:409});
                chosen=d;
            }else{
                chosen=(await client.query(`INSERT INTO inventory_products(id,cip,name,unit,program_id,unit_price_fcfa,updated_by)
                  VALUES($1,$2,$3,$4,$5,$6,$7)
                  RETURNING id::text,cip,name,unit,program_id::text,unit_price_fcfa::text`,[a.id,cip,name,unit,pr.id,price,req.clinicalActor.id])).rows[0];
                created=true;
            }
            await client.query('COMMIT');
            res.set('Cache-Control','no-store').json({ok:true,created,article:{...chosen,program_name:pr.name}});
        }catch(error){
            if(client)await client.query('ROLLBACK').catch(()=>{});
            console.error('Article create:',error.message);
            fail(res,error.status?error.message:'Création de l’article impossible.',error.status||500);
        }finally{client?.release();}
    });

    // Synchronisation mobile : tarifs en lecture seule, nouveaux lots et codes uniquement.
    app.post('/api/inventory/mobile/catalog/sync', async (req, res) => {
        if (!authenticated(req, res)) return;
        const entries = req.body?.barcodes ?? [], lots = req.body?.lots ?? [];
        const textOK = (value,max) => typeof value==='string' && !!value.trim() && value.trim().length<=max && !value.includes('\0');
        const dateOK = value => {
            if (value==null || value==='') return true;
            if(typeof value!=='string'||!validDate(value)) return false;
            const date=new Date(value+'T00:00:00Z');
            return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
        };
        const lotOK = e => validId(e?.product_id) && textOK(e.lot_number,120) && dateOK(e.expiry_date);
        if (!Array.isArray(entries) || entries.length>1000 || entries.some(e =>
            !validId(e?.product_id) || !textOK(e.code,120) ||
            !['PRODUCT','LOT'].includes(e.type||'PRODUCT') ||
            ((e.type||'PRODUCT')==='LOT'&&!lotOK(e))) ||
            !Array.isArray(lots) || lots.length>1000 || lots.some(e=>!lotOK(e)))
            return fail(res, 'Associations de codes-barres ou lots invalides.');
        let client;
        try {
            await ready;
            client = await pool.connect();
            await client.query('BEGIN');
            let added=0, lots_added=0;
            const conflicts=[], lot_conflicts=[];
            async function addLot(e) {
                const lot=e.lot_number.trim();let expiry=e.expiry_date||null;
                const existing=(await client.query("SELECT DISTINCT expiry_date::text FROM inventory_barcodes WHERE product_id=$1 AND barcode_type='LOT' AND lot_number=$2 AND expiry_date IS NOT NULL",[e.product_id,lot])).rows;
                if(existing.length>1||(existing.length===1&&expiry&&existing[0].expiry_date!==expiry)){
                    lot_conflicts.push({product_id:e.product_id,lot_number:lot,expiry_date:existing[0]?.expiry_date||null});return false;
                }
                if(!expiry&&existing.length===1)expiry=existing[0].expiry_date;
                const saved=await client.query(`
                    INSERT INTO inventory_product_lots(product_id,lot_number,expiry_date,updated_by)
                    SELECT id,$2,$3,$4 FROM inventory_products WHERE id=$1
                    ON CONFLICT(product_id,lot_number) DO NOTHING RETURNING product_id
                `,[e.product_id,lot,expiry,req.clinicalActor.id]);
                if(saved.rowCount){lots_added++;return true;}
                const old=(await client.query('SELECT expiry_date::text FROM inventory_product_lots WHERE product_id=$1 AND lot_number=$2 FOR UPDATE',[e.product_id,lot])).rows[0];
                if(!old||(old.expiry_date&&expiry&&old.expiry_date!==expiry)){
                    lot_conflicts.push({product_id:e.product_id,lot_number:lot,expiry_date:old?.expiry_date||null});return false;
                }
                if(!old.expiry_date&&expiry)await client.query('UPDATE inventory_product_lots SET expiry_date=$3,updated_by=$4,updated_at=NOW() WHERE product_id=$1 AND lot_number=$2',[e.product_id,lot,expiry,req.clinicalActor.id]);
                return true;
            }
            for(const e of lots)await addLot(e);
            for(const e of entries){
                const code=e.code.trim(),type=e.type||'PRODUCT',lot=type==='LOT'?e.lot_number.trim():null,expiry=type==='LOT'?e.expiry_date||null:null;
                // Le code existant ne change jamais de DCI, de type ou de lot via un téléphone.
                const owner=(await client.query('SELECT product_id::text,barcode_type,lot_number,expiry_date::text FROM inventory_barcodes WHERE barcode=$1 FOR UPDATE',[code])).rows[0];
                if(owner){
                    if(owner.product_id!==e.product_id||owner.barcode_type!==type||String(owner.lot_number||'')!==String(lot||'')||(expiry&&owner.expiry_date&&expiry!==owner.expiry_date))conflicts.push({code,product_id:e.product_id,owner:owner.product_id});
                    continue;
                }
                if(type==='LOT'&&!(await addLot(e))) { conflicts.push({code,product_id:e.product_id,owner:null}); continue; }
                const saved=await client.query(`
                    INSERT INTO inventory_barcodes(barcode,product_id,updated_by,barcode_type,lot_number,expiry_date)
                    SELECT $1,id,$3,$4,$5,$6 FROM inventory_products WHERE id=$2
                    ON CONFLICT(barcode) DO NOTHING RETURNING barcode
                `,[code,e.product_id,req.clinicalActor.id,type,lot,expiry]);
                if(saved.rowCount)added++;
                else{
                    const concurrent=(await client.query('SELECT product_id::text,barcode_type,lot_number FROM inventory_barcodes WHERE barcode=$1',[code])).rows[0];
                    if(concurrent?.product_id!==e.product_id||concurrent?.barcode_type!==type||String(concurrent?.lot_number||'')!==String(lot||''))conflicts.push({code,product_id:e.product_id,owner:concurrent?.product_id||null});
                }
            }
            const result=await client.query(`
                SELECT p.id::text,p.cip,p.name,p.unit,COALESCE(ip.name,'Non renseigné') AS program_name,
                       p.unit_price_fcfa::text,
                       COALESCE(jsonb_agg(jsonb_build_object('code',b.barcode,'type',b.barcode_type,'lot_number',b.lot_number,'expiry_date',b.expiry_date::text)
                           ORDER BY b.barcode) FILTER (WHERE b.barcode IS NOT NULL),'[]'::jsonb) AS barcode_details,
                       COALESCE((SELECT jsonb_agg(jsonb_build_object('lot_number',l.lot_number,'expiry_date',l.expiry_date::text) ORDER BY l.lot_number)
                                  FROM inventory_product_lots l WHERE l.product_id=p.id),'[]'::jsonb) AS lots
                FROM inventory_products p
                LEFT JOIN inventory_programs ip ON ip.id=p.program_id
                LEFT JOIN inventory_barcodes b ON b.product_id=p.id
                GROUP BY p.id,ip.name ORDER BY ip.name,p.name,p.id
            `);
            await client.query('COMMIT');
            res.set('Cache-Control','no-store').json({ok:true,products:result.rows,added,lots_added,conflicts,lot_conflicts});
        }catch(error){
            if(client)await client.query('ROLLBACK').catch(()=>{});
            console.error('Mobile catalog sync:',error.message);
            fail(res,'Synchronisation du catalogue impossible.',500);
        }finally{client?.release();}
    });

    app.post('/api/inventory/barcodes/sync', async (req, res) => {
        if (!authenticated(req, res)) return;
        const items = req.body?.items;
        if (!Array.isArray(items) || items.length > 500) return fail(res, 'Liste de produits invalide.');
        const isAdmin = req.clinicalActor.role === 'ADMIN';
        // La suppression de codes n'est possible que sur demande explicite d'un District admin.
        const replaceBarcodes = isAdmin && req.body?.replace_barcodes === true;
        const client = await pool.connect();
        try {
            await ready;
            await client.query('BEGIN');
            let productCount = 0, barcodeCount = 0;
            const conflicts = [];
            for (const item of items) {
                const id = String(item?.id || '');
                const name = cleanText(item?.name);
                const cip = item?.cip == null ? null : cleanText(item.cip, 120);
                const unit = cleanText(item?.unit, 80);
                const familyId = (item?.program_id ?? item?.family_id) ? Number(item.program_id ?? item.family_id) : null;
                const price = Number(item?.unit_price_fcfa ?? 0);
                const conditionMonths = item?.mois_conditionnement == null ? null : Number(item.mois_conditionnement);
                const barcodes = [...new Set((Array.isArray(item?.barcodes) ? item.barcodes : [])
                    .map(code => cleanText(code, 120)).filter(Boolean))];
                if (!validId(id) || !name || (familyId !== null && (!Number.isInteger(familyId) || familyId < 1)) || !Number.isFinite(price) || price < 0 || (conditionMonths !== null && (!Number.isFinite(conditionMonths) || conditionMonths <= 0 || conditionMonths > 120)) || barcodes.length > 300) throw Object.assign(new Error('Produit ou code-barres invalide.'), { status: 400 });
                if (isAdmin) {
                    if (cip) {
                        const old = (await client.query('SELECT cip,program_id FROM inventory_products WHERE id=$1',[id])).rows[0];
                        if (!old || old.cip!==cip || Number(old.program_id)!==Number(familyId)) {
                            const duplicate = await client.query('SELECT 1 FROM inventory_products WHERE id<>$1 AND cip=$2 AND program_id IS NOT DISTINCT FROM $3::bigint',[id,cip,familyId]);
                            if (duplicate.rowCount) throw Object.assign(new Error('Ce CIP existe déjà dans ce programme.'), {status:409});
                        }
                    }
                    await client.query(`
                        INSERT INTO inventory_products (id, name, unit, program_id, unit_price_fcfa, mois_conditionnement, updated_at, updated_by,cip)
                        VALUES ($1, $2, $3, (SELECT id FROM inventory_programs WHERE id=$4::bigint), $5, $6, NOW(), $7,COALESCE($8,''))
                        ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, unit=EXCLUDED.unit,
                            program_id=EXCLUDED.program_id, unit_price_fcfa=EXCLUDED.unit_price_fcfa,
                            mois_conditionnement=EXCLUDED.mois_conditionnement, updated_at=NOW(), updated_by=EXCLUDED.updated_by,
                            cip=COALESCE($8,inventory_products.cip)
                    `, [id, name, unit, familyId, price, conditionMonths ?? 1, req.clinicalActor.id,cip]);
                } else {
                    const locked = (await client.query("SELECT 1 FROM inventory_settings WHERE key='catalogue_replaced' AND value='1'")).rowCount;
                    if (locked && !(await client.query('SELECT 1 FROM inventory_products WHERE id=$1',[id])).rowCount)
                        throw Object.assign(new Error('Catalogue District remplacé. Actualisez les articles avant la synchronisation.'), {status:409});
                    await client.query(`
                        INSERT INTO inventory_products (id, name, unit, program_id, unit_price_fcfa, updated_at, updated_by,cip)
                        VALUES ($1, $2, $3, (SELECT id FROM inventory_programs WHERE id=$4::bigint), $5, NOW(), $6,COALESCE($7,'')) ON CONFLICT (id) DO NOTHING
                    `, [id, name, unit, familyId, price, req.clinicalActor.id,cip]);
                    const existing = (await client.query('SELECT name, unit, program_id AS family_id, unit_price_fcfa, mois_conditionnement FROM inventory_products WHERE id=$1', [id])).rows[0];
                    if (existing.name !== name || existing.unit !== unit || Number(existing.family_id) !== Number(familyId) || Number(existing.unit_price_fcfa) !== price || (conditionMonths !== null && Number(existing.mois_conditionnement) !== conditionMonths)) throw Object.assign(new Error('La modification des articles est réservée au District admin.'), { status: 403 });
                }
                productCount++;
                const hasBarcodeDetails = Array.isArray(item.barcode_details);
                const barcodeDetails = new Map((item.barcode_details || []).map(detail => [cleanText(detail?.code ?? detail?.barcode, 120), detail]));
                for (const barcode of barcodes) {
                    const detail = barcodeDetails.get(barcode) || {};
                    const factor = Number(detail.factor ?? 1);
                    const label = cleanText(detail.label, 120);
                    const barcodeType = String(detail.type || 'PRODUCT').toUpperCase();
                    const lotNumber = cleanText(detail.lot_number, 120);
                    const expiry = detail.expiry_date ? validDate(detail.expiry_date) : null;
                    if (!['PRODUCT','PACK','LOT'].includes(barcodeType) || (detail.expiry_date && !expiry)) throw Object.assign(new Error('Type ou date du code-barres invalide.'), { status: 400 });
                    if (!Number.isFinite(factor) || factor <= 0) throw Object.assign(new Error('Facteur de conditionnement invalide.'), { status: 400 });
                    // District admin : les métadonnées envoyées remplacent les anciennes.
                    // Agent de structure : un code déjà connu garde son type, son facteur et son libellé ;
                    // seules les informations de lot manquantes sont complétées.
                    const saved = await client.query(`
                        INSERT INTO inventory_barcodes (barcode, product_id, updated_at, updated_by, factor, label, barcode_type, lot_number, expiry_date)
                        VALUES ($1, $2, NOW(), $3, $5, $6, $7, NULLIF($8,''), $9)
                        ON CONFLICT (barcode) DO UPDATE SET updated_at=NOW(), updated_by=EXCLUDED.updated_by,
                            factor=CASE WHEN $4::boolean AND $10::boolean THEN EXCLUDED.factor ELSE inventory_barcodes.factor END,
                            label=CASE WHEN $4::boolean AND $10::boolean THEN EXCLUDED.label WHEN $4::boolean AND inventory_barcodes.label='' THEN EXCLUDED.label ELSE inventory_barcodes.label END,
                            barcode_type=CASE WHEN $4::boolean AND $10::boolean THEN EXCLUDED.barcode_type ELSE inventory_barcodes.barcode_type END,
                            lot_number=CASE WHEN $4::boolean AND $10::boolean THEN EXCLUDED.lot_number WHEN $4::boolean THEN COALESCE(inventory_barcodes.lot_number, EXCLUDED.lot_number) ELSE inventory_barcodes.lot_number END,
                            expiry_date=CASE WHEN $4::boolean AND $10::boolean THEN EXCLUDED.expiry_date WHEN $4::boolean THEN COALESCE(inventory_barcodes.expiry_date, EXCLUDED.expiry_date) ELSE inventory_barcodes.expiry_date END
                        WHERE inventory_barcodes.product_id = EXCLUDED.product_id
                        RETURNING barcode
                    `, [barcode, id, req.clinicalActor.id, hasBarcodeDetails, factor, label, barcodeType, lotNumber, expiry, isAdmin]);
                    if (!saved.rowCount) {
                        const owner = (await client.query('SELECT p.id::text AS product_id, p.name FROM inventory_barcodes b JOIN inventory_products p ON p.id=b.product_id WHERE b.barcode=$1', [barcode])).rows[0] || {};
                        conflicts.push({ barcode, product_id: id, product_name: name, linked_product_id: owner.product_id || null, linked_product_name: owner.name || '' });
                        continue;
                    }
                    barcodeCount++;
                }
                if (replaceBarcodes) {
                    await client.query('DELETE FROM inventory_barcodes WHERE product_id=$1 AND NOT (barcode = ANY($2::text[]))', [id, barcodes]);
                }
                // Compatibilité des anciens clients qui n'envoient pas le champ CIP.
                if (cip===null) await client.query(`UPDATE inventory_products p SET cip=c.code
                    FROM (SELECT MIN(barcode) AS code FROM inventory_barcodes WHERE product_id=$1 AND barcode_type='PRODUCT') c
                    WHERE p.id=$1 AND p.cip='' AND c.code IS NOT NULL`,[id]);
            }
            await client.query('COMMIT');
            res.set('Cache-Control', 'no-store').json({ ok: true, products: productCount, barcodes: barcodeCount, conflicts });
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('Inventory barcode sync:', error.message);
            fail(res, error.status ? error.message : 'Synchronisation des codes-barres impossible.', error.status || 500);
        } finally {
            client.release();
        }
    });

    app.get('/api/inventory/settings', async (req, res) => {
        if (!authenticated(req, res)) return;
        try {
            await ready;
            const rows = await pool.query('SELECT key, value FROM inventory_settings ORDER BY key');
            res.set('Cache-Control', 'no-store').json({ ok: true, settings: Object.fromEntries(rows.rows.map(r => [r.key, r.value])) });
        } catch (error) {
            console.error('Inventory settings:', error.message);
            fail(res, 'Paramètres indisponibles.', 500);
        }
    });

    app.post('/api/inventory/settings', async (req, res) => {
        if (!admin(req, res)) return;
        const values = req.body?.settings || {};
        const expiryMonths = Number(values.expiry_alert_months);
        const requireLotExpiry = values.require_lot_expiry === true || values.require_lot_expiry === 'true';
        if (!Number.isInteger(expiryMonths) || expiryMonths < 0 || expiryMonths > 36) return fail(res, 'Le seuil de péremption doit être compris entre 0 et 36 mois.');
        try {
            await ready;
            await pool.query(`
                INSERT INTO inventory_settings (key, value, updated_at)
                VALUES ('expiry_alert_months', $1, NOW())
                ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()
            `, [String(expiryMonths)]);
            await pool.query(`INSERT INTO inventory_settings (key,value,updated_at) VALUES ('require_lot_expiry',$1,NOW()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`, [String(requireLotExpiry)]);
            res.json({ ok: true, settings: { expiry_alert_months: String(expiryMonths), require_lot_expiry: String(requireLotExpiry) } });
        } catch (error) {
            console.error('Inventory settings save:', error.message);
            fail(res, 'Enregistrement des paramètres impossible.', 500);
        }
    });

    app.get('/api/inventory/inventories', async (req, res) => {
        if (!admin(req, res)) return;
        try {
            await ready;
            const structure = cleanText(req.query.structure, 200);
            const agent = cleanText(req.query.agent, 120);
            const validated = req.query.validated === 'true' ? true : req.query.validated === 'false' ? false : null;
            const from = req.query.from ? validDate(req.query.from) : null;
            const to = req.query.to ? validDate(req.query.to) : null;
            if ((req.query.from && !from) || (req.query.to && !to)) return fail(res, 'Date de filtre invalide.');
            const result = await pool.query(`
                SELECT i.id::text, i.structure, i.agent, i.validated, i.inventory_date::text, i.updated_at,
                       COUNT(l.id)::int AS line_count,
                       COALESCE(SUM(l.quantity * l.unit_price_fcfa), 0)::text AS total_value_fcfa
                FROM inventories i LEFT JOIN inventory_lines l ON l.inventory_id=i.id
                WHERE ($1 = '' OR i.structure = $1)
                  AND ($4 = '' OR i.agent = $4)
                  AND ($5::boolean IS NULL OR i.validated = $5::boolean)
                  AND ($2::date IS NULL OR i.inventory_date >= $2::date)
                  AND ($3::date IS NULL OR i.inventory_date <= $3::date)
                GROUP BY i.id ORDER BY i.inventory_date DESC, i.updated_at DESC LIMIT 500
            `, [structure, from, to, agent, validated]);
            res.set('Cache-Control', 'no-store').json({ ok: true, inventories: result.rows });
        } catch (error) {
            console.error('Inventory list:', error.message);
            fail(res, 'Liste des inventaires indisponible.', 500);
        }
    });

    // Pagination complète pour les répliques locales. En mode résumé l'APK ne télécharge pas
    // toutes les lignes du District sur chaque téléphone. Un ESPC ne voit que sa structure.
    app.get('/api/inventory/inventories/pull', async(req,res)=>{
        if(!authenticated(req,res))return;
        const cursor=req.query.cursor||null,summary=req.query.summary==='1';
        if(cursor&&!validId(cursor))return fail(res,'Curseur invalide.');
        const requested=Number(req.query.limit|| (summary?100:25));
        if(!Number.isInteger(requested)||requested<1)return fail(res,'Limite invalide.');
        const limit=Math.min(requested,summary?100:25),scope=req.clinicalActor.role==='ADMIN'?null:String(req.clinicalActor.nom_entite||'');
        if(scope==='')return fail(res,'Structure du compte introuvable.',403);
        try{
            await ready;
            const rows=(await pool.query(`
              WITH page AS (
                SELECT id,structure,agent,validated,inventory_date,updated_at,sync_revision
                FROM inventories WHERE ($1::text IS NULL OR structure=$1)
                  AND ($2::uuid IS NULL OR id>$2::uuid)
                ORDER BY id LIMIT $3
              )
              SELECT i.id::text,i.structure,i.agent,i.validated,i.inventory_date::text,i.updated_at,i.sync_revision::text,
                COUNT(l.id)::int AS line_count,COALESCE(SUM(l.quantity*l.unit_price_fcfa),0)::text AS total_value_fcfa,
                COALESCE(string_agg(DISTINCT NULLIF(l.program_name,''),', ' ORDER BY NULLIF(l.program_name,'')),'') AS programs
                ${summary?'':", COALESCE(jsonb_agg(jsonb_build_object('id',l.id::text,'product_id',l.product_id::text,'product_name',l.product_name,'unit',l.unit,'barcode',l.barcode,'lot',l.lot,'expiry_date',l.expiry_date::text,'quantity',l.quantity::text,'family_id',l.family_id::text,'program_name',l.program_name,'unit_price_fcfa',l.unit_price_fcfa::text) ORDER BY l.id) FILTER (WHERE l.id IS NOT NULL),'[]'::jsonb) AS lines"}
              FROM page i LEFT JOIN inventory_lines l ON l.inventory_id=i.id
              GROUP BY i.id,i.structure,i.agent,i.validated,i.inventory_date,i.updated_at,i.sync_revision ORDER BY i.id
            `,[scope,cursor,limit+1])).rows;
            const page=rows.slice(0,limit);
            res.set('Cache-Control','no-store').json({ok:true,inventories:page,next_cursor:rows.length>limit?page.at(-1).id:null});
        }catch(error){console.error('Inventory pull:',error.message);fail(res,'Récupération Neon impossible.',500);}
    });

    app.get('/api/inventory/inventories/:id', async (req, res) => {
        if (!authenticated(req, res)) return;
        if (!validId(req.params.id)) return fail(res, 'Identifiant invalide.');
        try {
            await ready;
            const [header, lines] = await Promise.all([
                pool.query('SELECT id::text, structure, agent, validated, inventory_date::text, updated_at,sync_revision::text FROM inventories WHERE id=$1 AND ($2::text IS NULL OR structure=$2)', [req.params.id,req.clinicalActor.role==='ADMIN'?null:String(req.clinicalActor.nom_entite||'')]),
                pool.query('SELECT id::text, product_id::text, product_name, unit, barcode, lot, expiry_date::text, quantity::text, family_id::text, program_name, unit_price_fcfa::text FROM inventory_lines WHERE inventory_id=$1 ORDER BY product_name, lot', [req.params.id])
            ]);
            if (!header.rowCount) return fail(res, 'Inventaire introuvable.', 404);
            res.set('Cache-Control', 'no-store').json({ ok: true, inventory: { ...header.rows[0], lines: lines.rows } });
        } catch (error) {
            console.error('Inventory details:', error.message);
            fail(res, 'Détail de l’inventaire indisponible.', 500);
        }
    });

    app.post('/api/inventory/audit/sync', async(req,res)=>{
        if(!authenticated(req,res))return;
        const events=req.body?.events;
        if(!Array.isArray(events)||events.length>100||events.some(e=>!e||typeof e.id!=='string'||e.id.length>120))return fail(res,'Lot de traçabilité invalide.');
        const client=await pool.connect();
        try{
            await ready;await client.query('BEGIN');
            for(const e of events)await client.query(`INSERT INTO inventory_audit(event_id,device_id,authorized_by,operator_name,claimed_operator,event_at,section,object_key,action,changes)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(event_id) DO NOTHING`,[
                e.id,req.inventoryDevice?.id||null,req.clinicalActor.id,req.inventoryDevice?.operator_name||req.clinicalActor.nom_entite,
                cleanText(e.by,120),cleanText(e.at,80),cleanText(e.section,80),cleanText(e.key,200),cleanText(e.action,30),JSON.stringify({before:e.before??null,after:e.after??null})]);
            await client.query('COMMIT');res.json({ok:true,accepted:events.map(e=>e.id)});
        }catch(e){await client.query('ROLLBACK').catch(()=>{});fail(res,'Traçabilité conservée sur l’appareil, en attente de transmission.',500)}finally{client.release()}
    });
    app.get('/api/inventory/audit',async(req,res)=>{
        if(!admin(req,res))return;
        try{await ready;res.set('Cache-Control','no-store').json({ok:true,events:(await pool.query('SELECT * FROM inventory_audit ORDER BY recorded_at DESC,event_id LIMIT 500')).rows})}
        catch(e){fail(res,'Historique indisponible.',500)}
    });

    // Validation depuis le bureau : même verrou que la synchronisation mobile.
    app.post('/api/inventory/inventories/:id/validate', async(req,res)=>{
        if(!admin(req,res))return;
        if(req.inventoryDevice)return fail(res,'Validation réservée au bureau administrateur.',403);
        const id=req.params.id,revision=Number(req.body?.expected_revision);
        if(!validId(id)||!Number.isSafeInteger(revision)||revision<1||req.body?.complete!==true)return fail(res,'Version et attestation de comptage complet requises.');
        let db;
        try{
            await ready;db=await pool.connect();await db.query('BEGIN');
            await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[id]);
            const i=(await db.query('SELECT structure,validated,sync_revision::text,inventory_date::text AS day FROM inventories WHERE id=$1 FOR UPDATE',[id])).rows[0];
            if(!i)throw Object.assign(Error('Inventaire introuvable.'),{status:404});
            const rev=Number(i.sync_revision);
            if(i.validated&&(rev===revision||rev===revision+1)){
                await db.query('COMMIT');return res.set('Cache-Control','no-store').json({ok:true,validated:true,already:true,sync_revision:i.sync_revision});
            }
            if(rev!==revision||i.validated)throw Object.assign(Error('Inventaire modifié depuis sa consultation. Actualisez.'),{status:409});
            if(i.day>new Date().toISOString().slice(0,10))throw Object.assign(Error('Date d’inventaire future.'),{status:400});
            const lines=(await db.query('SELECT program_name,quantity,unit_price_fcfa,lot,expiry_date FROM inventory_lines WHERE inventory_id=$1',[id])).rows;
            const required=(await db.query("SELECT value FROM inventory_settings WHERE key='require_lot_expiry'")).rows[0]?.value==='true';
            const rec=require('./account-reconciliation').recouvrable;
            if(!lines.length||lines.some(l=>!Number.isFinite(Number(l.quantity))||Number(l.quantity)<0||Number(l.unit_price_fcfa)<0||
                (required&&(!l.lot||!l.expiry_date))||
                (rec(l.program_name)&&Number(l.quantity)>0&&Number(l.unit_price_fcfa)<=0)))throw Object.assign(Error('Comptage vide, lot/DLC obligatoire manquant ou prix Recouvrables absent.'),{status:400});
            const saved=(await db.query('UPDATE inventories SET validated=true,updated_at=now(),sync_revision=sync_revision+1,sync_hash=NULL WHERE id=$1 RETURNING sync_revision::text',[id])).rows[0];
            await db.query(`INSERT INTO inventory_audit(event_id,authorized_by,operator_name,section,object_key,action,changes)
                VALUES($1,$2,$3,'inventory',$4,'validate',$5) ON CONFLICT(event_id) DO NOTHING`,
                [id+':validate:'+saved.sync_revision,req.clinicalActor.id,req.clinicalActor.nom_entite||'District',id,JSON.stringify({before:{validated:false,revision},after:{validated:true,revision:saved.sync_revision}})]);
            await db.query('COMMIT');res.set('Cache-Control','no-store').json({ok:true,validated:true,sync_revision:saved.sync_revision});
        }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});if(!e.status)console.error('Inventory validate:',e.message);fail(res,e.status?e.message:'Validation impossible.',e.status||500)}
        finally{db?.release()}
    });

    app.post('/api/inventory/inventories/sync', async (req, res) => {
        if (!authenticated(req, res)) return;
        const item = req.body?.inventory;
        const audit=req.body?.audit||[];
        if(!Array.isArray(audit)||audit.length>100)return fail(res,'Lot de traçabilité invalide.');
        if (!item || !validId(item.id) || !cleanText(item.structure) || !validDate(item.date) ||
            !Array.isArray(item.lines) || item.lines.length > 10000) return fail(res, 'Inventaire invalide.');
        if (req.clinicalActor.role === 'USER' && cleanText(item.structure) !== cleanText(req.clinicalActor.nom_entite)) return fail(res, 'Un utilisateur de structure ne peut enregistrer que pour sa propre structure.', 403);
        const expected=item.expected_revision;
        if(expected!==undefined&&expected!==null&&(!Number.isSafeInteger(Number(expected))||Number(expected)<1))return fail(res,'Version de synchronisation invalide.');
        const fingerprint=createHash('sha256').update(JSON.stringify({structure:cleanText(item.structure),date:item.date,agent:cleanText(item.agent,120),validated:item.validated!==false,lines:item.lines})).digest('hex');
        const client = await pool.connect();
        try {
            await ready;
            await client.query('BEGIN');
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[item.id]);
            const old=(await client.query('SELECT created_by,sync_revision::text,sync_hash FROM inventories WHERE id=$1 FOR UPDATE',[item.id])).rows[0];
            if(old&&req.clinicalActor.role!=='ADMIN'&&String(old.created_by)!==String(req.clinicalActor.id))throw Object.assign(new Error('Cet inventaire appartient à un autre compte.'),{status:403});
            if(old&&old.sync_hash===fingerprint&&!audit.length){await client.query('COMMIT');return res.set('Cache-Control','no-store').json({ok:true,inventory_id:item.id,lines:item.lines.length,sync_revision:old.sync_revision});}
            if(old&&old.sync_hash!==fingerprint&&expected!==undefined&&String(old.sync_revision)!==String(expected)){
                throw Object.assign(new Error('Inventaire modifié sur Neon : le comptage local est conservé. Vérifiez le conflit.'),{status:409});
            }
            if(!old&&expected!=null)throw Object.assign(new Error('Cet inventaire n’existe plus sur Neon.'),{status:409});
            const savedHeader = await client.query(`
                INSERT INTO inventories (id, structure, inventory_date, created_by, updated_at, agent, validated,sync_hash)
                VALUES ($1,$2,$3,$4,NOW(),$6,$7,$8)
                ON CONFLICT (id) DO UPDATE SET structure=EXCLUDED.structure,
                    inventory_date=EXCLUDED.inventory_date, updated_at=NOW(), agent=EXCLUDED.agent, validated=EXCLUDED.validated,
                    sync_revision=inventories.sync_revision+1,sync_hash=EXCLUDED.sync_hash
                WHERE $5::boolean OR inventories.created_by=EXCLUDED.created_by
                RETURNING id,sync_revision::text
            `, [item.id, cleanText(item.structure), item.date, req.clinicalActor.id, req.clinicalActor.role === 'ADMIN', cleanText(item.agent, 120), item.validated !== false,fingerprint]);
            if (!savedHeader.rowCount) throw Object.assign(new Error('Cet inventaire appartient à un autre compte.'), { status: 403 });
            for(const event of audit){
                if(!event||typeof event.id!=='string'||event.id.length>120)throw Object.assign(new Error('Événement de traçabilité invalide.'),{status:400});
                await client.query(`INSERT INTO inventory_audit(event_id,device_id,authorized_by,operator_name,claimed_operator,event_at,section,object_key,action,changes)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(event_id) DO NOTHING`,[
                    event.id,req.inventoryDevice?.id||null,req.clinicalActor.id,req.inventoryDevice?.operator_name||req.clinicalActor.nom_entite,
                    cleanText(event.by,120),cleanText(event.at,80),cleanText(event.section,80),cleanText(event.key,200),cleanText(event.action,30),JSON.stringify({before:event.before??null,after:event.after??null})]);
            }
            await client.query(`INSERT INTO inventory_audit(event_id,device_id,authorized_by,operator_name,section,object_key,action,changes)
                VALUES($1,$2,$3,$4,'inventory',$5,'transmit',$6) ON CONFLICT(event_id) DO NOTHING`,[
                item.id+':'+fingerprint,req.inventoryDevice?.id||null,req.clinicalActor.id,req.inventoryDevice?.operator_name||req.clinicalActor.nom_entite,item.id,JSON.stringify({agent:item.agent,contributors:item.lines.map(l=>({id:l.id,name:cleanText(l.modified_by,120)}))})]);
            await client.query('DELETE FROM inventory_lines WHERE inventory_id=$1', [item.id]);
            const lotSetting = (await client.query("SELECT value FROM inventory_settings WHERE key='require_lot_expiry'")).rows[0]?.value === 'true';
            for (const line of item.lines) {
                const id = String(line?.id || '');
                const quantity = Number(line?.quantity);
                const lineFamilyId = line?.familyId ? Number(line.familyId) : null;
                const linePrice = Number(line?.unitPriceFcfa ?? 0);
                if (!validId(id) || !cleanText(line?.productName) || !Number.isFinite(quantity) || quantity < 0 ||
                    (line?.productId && !validId(line.productId)) || (lineFamilyId !== null && (!Number.isInteger(lineFamilyId) || lineFamilyId < 1)) || !Number.isFinite(linePrice) || linePrice < 0) throw Object.assign(new Error('Ligne d’inventaire invalide.'), { status: 400 });
                const expiry = line.expiry ? validDate(line.expiry) : null;
                if (line.expiry && !expiry) throw Object.assign(new Error('Date de péremption invalide.'), { status: 400 });
                if (lotSetting && (!cleanText(line.lot) || !expiry)) throw Object.assign(new Error('Le lot et la date de péremption sont obligatoires.'), { status: 400 });
                await client.query(`
                    INSERT INTO inventory_lines
                        (id, inventory_id, product_id, product_name, unit, barcode, lot, expiry_date, quantity, family_id, program_name, unit_price_fcfa, updated_at)
                    VALUES ($1,$2,(SELECT id FROM inventory_products WHERE id=$3::uuid),$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
                `, [id, item.id, line.productId || null, cleanText(line.productName), cleanText(line.unit, 80),
                    cleanText(line.barcode, 120), cleanText(line.lot, 120), expiry, quantity,
                    lineFamilyId, cleanText(line.programName, 200), linePrice]);
            }
            await client.query('COMMIT');
            res.set('Cache-Control', 'no-store').json({ ok: true, inventory_id: item.id, lines: item.lines.length,sync_revision:savedHeader.rows[0].sync_revision });
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('Inventory sync:', error.message);
            fail(res, error.status ? error.message : 'Synchronisation de l’inventaire impossible.', error.status || 500);
        } finally {
            client.release();
        }
    });
}

module.exports = { installInventoryApi };

