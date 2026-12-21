'use strict';

const crypto = require('node:crypto');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const normal = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const recouvrables = /^(recouvrables?|medicaments?essentiels?|medicaments?essentiels?(et)?recouvrables?|recouvrables?(et)?medicaments?essentiels?)$/;
const cmu = /^(cmu|medicaments?cmu|cmumedicaments?|couverturemaladieuniverselle|cmucouverturemaladieuniverselle|couverturemaladieuniversellecmu)$/;
function canonicalProgram(value) {
    const name = String(value ?? '').trim();
    const k = normal(name);
    return recouvrables.test(k) ? 'Recouvrables' : cmu.test(k) ? 'CMU' : k === 'nonrenseigne' ? '' : name;
}
const programKey = value => canonicalProgram(value).toLowerCase();
const itemKey = (program, cip) => programKey(program) + '\0' + cip;
const fail = message => Object.assign(new Error(message), { status: 400 });
function inputText(value, limit, label) {
    const result = String(value ?? '').trim();
    if (result.length > limit || result.includes('\0')) throw fail(label + ' invalide ou trop long.');
    return result;
}
function numeric(value, fallback, min, max, label) {
    if (value === '' || value == null) return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) throw fail(label + ' invalide.');
    return n;
}
function barcodeDetail(d) {
    const code = inputText(d.code, 120, 'Code-barres');
    const type = String(d.type || 'PRODUCT').toUpperCase();
    if (!code || !['PRODUCT', 'PACK', 'LOT'].includes(type)) throw fail('Code-barres ou type invalide.');
    const expiry_date = inputText(d.expiry_date, 10, 'Date de péremption') || null;
    if (expiry_date && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry_date) || !Number.isFinite(Date.parse(expiry_date + 'T00:00:00Z')) || new Date(expiry_date + 'T00:00:00Z').toISOString().slice(0, 10) !== expiry_date)) throw fail('Péremption invalide pour ' + code);
    return { code, type, factor: numeric(d.factor, 1, 0.001, 99999999999.999, 'Facteur'), label: inputText(d.label, 120, 'Libellé'), lot_number: inputText(d.lot_number, 120, 'Lot') || null, expiry_date };
}
function fingerprint(mode, items, state) {
    return crypto.createHash('sha256').update(JSON.stringify([mode, items, state])).digest('hex');
}

// Le CIP identifie un article au sein d'un programme. Un même CIP entre
// CMU et Recouvrables ne doit jamais écraser la fiche de l'autre programme.
// Les codes-barres physiques restent uniques et indépendants du CIP.
function planImport(mode, rows, state) {
    if (!['add', 'replace'].includes(mode) || !Array.isArray(rows) || !rows.length || rows.length > 5000) throw fail('Fichier vide ou trop volumineux (maximum 5 000 articles).');
    const products = state.products, byId = new Map(products.map(p => [p.id, p]));
    const byKey = new Map(), byCip = new Map(), codeOwner = new Map();
    for (const p of products) {
        if (p.cip) {
            const k = itemKey(p.program_name, p.cip);
            if (!byKey.has(k)) byKey.set(k, []);
            byKey.get(k).push(p);
            if (!byCip.has(p.cip)) byCip.set(p.cip, []);
            byCip.get(p.cip).push(p);
        }
        for (const d of p.barcode_details || []) codeOwner.set(d.code, p.id);
    }
    const chosen = new Set(), records = [], claims = new Map();
    for (const [i, row] of rows.entries()) {
        const id = String(row.id || '').trim();
        if (id && !UUID.test(id)) throw fail('Identifiant article invalide à la ligne ' + (i + 2));
        const cip = inputText(row.cip, 120, 'CIP');
        const requestedProgram = canonicalProgram(inputText(row.program_name, 120, 'Programme'));
        let old = id ? byId.get(id) : null;
        if (!old && cip) {
            const matches = requestedProgram ? byKey.get(itemKey(requestedProgram, cip)) || [] : byCip.get(cip) || [];
            if (matches.length > 1) throw fail('CIP ambigu : ' + cip + ' (' + (requestedProgram || 'programme manquant') + '). Indiquez l’identifiant article ou le programme exact.');
            old = matches[0];
        }
        if (!cip && !old) throw fail('CIP manquant ligne ' + (i + 2) + '. Un article sans CIP ne peut être réimporté qu’avec son identifiant exporté.');
        const program_name = requestedProgram || canonicalProgram(old?.program_name);
        if (old && cip && (old.cip !== cip || programKey(old.program_name)!==programKey(program_name))
            && (byKey.get(itemKey(program_name,cip)) || []).some(x=>x.id!==old.id))
            throw fail('Ce CIP existe déjà dans le programme '+program_name+' : '+cip);
        const target = old?.id || 'new:' + itemKey(program_name, cip);
        if (chosen.has(target)) throw fail('Doublon dans le fichier : ' + (cip || id) + ' / ' + program_name);
        chosen.add(target);
        const name = inputText(row.name, 300, 'DCI') || old?.name;
        if (!name) throw fail('DCI manquante pour le CIP ' + cip);
        const previousDetails = (old?.barcode_details || []).map(barcodeDetail);
        const details = new Map(previousDetails.map(d => [d.code, d]));
        if (row.barcode_details != null && (!Array.isArray(row.barcode_details) || row.barcode_details.length > 300)) throw fail('Liste de codes-barres invalide pour ' + cip);
        for (const raw of row.barcode_details || []) {
            const detail = barcodeDetail(raw);
            const existing = details.get(detail.code);
            if (!existing || raw.type) details.set(detail.code, detail);
        }
        const barcode_details = [...details.values()].sort((a,b) => a.code.localeCompare(b.code));
        for (const d of barcode_details) {
            if (claims.has(d.code) && claims.get(d.code) !== target) throw fail('Code-barres ' + d.code + ' présent sur plusieurs articles. Corrigez le fichier.');
            claims.set(d.code, target);
        }
        const record = {
            id: old?.id || null, target, cip: cip || old?.cip || '', name,
            program_name, unit: inputText(row.unit, 80, 'Unité') || old?.unit || '',
            unit_price_fcfa: numeric(row.unit_price_fcfa, Number(old?.unit_price_fcfa || 0), 0, 999999999999, 'Prix'),
            mois_conditionnement: numeric(row.mois_conditionnement, Number(old?.mois_conditionnement || 1), 0.01, 120, 'Mois de conditionnement'),
            barcode_details,
        };
        const comparable = p => JSON.stringify([p.cip || '',p.name,programKey(p.program_name),p.unit||'',Number(p.unit_price_fcfa||0),Number(p.mois_conditionnement||1),(p.barcode_details||[]).map(barcodeDetail).sort((a,b)=>a.code.localeCompare(b.code))]);
        record.changed = !old || comparable(record) !== comparable(old);
        records.push(record);
    }
    const remove = mode === 'replace' ? products.filter(p => !chosen.has(p.id)).map(p => p.id) : [];
    const removals = new Set(remove);
    for (const [code, target] of claims) {
        const owner = codeOwner.get(code);
        if (owner && owner !== target && !removals.has(owner)) throw fail('Code-barres ' + code + ' déjà attribué à un autre article (' + byId.get(owner)?.name + ').');
    }
    // Ne pas fusionner automatiquement des sources distinctes portant le même CIP.
    const before = Object.create(null), after = Object.create(null);
    const count = (out,name) => { const k = canonicalProgram(name) || 'Non renseigné'; out[k] = (out[k] || 0) + 1; };
    products.forEach(p => count(before,p.program_name));
    products.filter(p => !removals.has(p.id) && !chosen.has(p.id)).forEach(p => count(after,p.program_name));
    records.forEach(p => count(after,p.program_name));
    const summary = { total: rows.length, added: records.filter(x=>!x.id).length, updated: records.filter(x=>x.id&&x.changed).length,
        unchanged: records.filter(x=>x.id&&!x.changed).length, removed: remove.length,
        before, after, without_cip: records.filter(x=>!x.cip).length };
    return { records, remove, summary };
}

async function readState(client) {
    const { rows: products } = await client.query(`
        SELECT p.id::text, p.cip, p.name, p.unit, p.unit_price_fcfa::text, p.mois_conditionnement::text,
               COALESCE(ip.name,'') AS program_name, p.updated_at::text
        FROM inventory_products p LEFT JOIN inventory_programs ip ON ip.id=p.program_id ORDER BY p.id`);
    const { rows: codes } = await client.query(`
        SELECT product_id::text, barcode AS code, barcode_type AS type, factor::text, label, lot_number, expiry_date::text
        FROM inventory_barcodes ORDER BY barcode`);
    const details = new Map();
    for (const {product_id,...d} of codes) {
        if (!details.has(product_id)) details.set(product_id, []);
        details.get(product_id).push(d);
    }
    for (const p of products) p.barcode_details = details.get(p.id) || [];
    const { rows: programs } = await client.query('SELECT id::text,name FROM inventory_programs ORDER BY id');
    return { products, programs };
}

function installCatalogImport(app, pool, ready, admin) {
    // Saisie groupée des seules données commerciales ; les CIP, programmes,
    // codes-barres, lots, CMM et inventaires ne sont pas touchés.
    app.post('/api/inventory/catalog/articles/bulk', async (req, res) => {
        if (!admin(req, res)) return;
        let client;
        try {
            const input=req.body?.items;
            if (!Array.isArray(input)||!input.length||input.length>5000) throw fail('Liste d’articles invalide (1 à 5 000 articles).');
            const ids=new Set();
            const items=input.map(r=>{
                const id=String(r?.id||'');
                if(!UUID.test(id)||ids.has(id))throw fail('Identifiant article invalide ou répété.');
                ids.add(id);
                const name=inputText(r.name,300,'DCI'),unit=inputText(r.unit,80,'Unité de comptage');
                const price=numeric(r.unit_price_fcfa,null,0,999999999999,'Prix de vente');
                if(!name||price===null||Math.abs(price*100-Math.round(price*100))>0.001)throw fail('DCI ou prix de vente à deux décimales maximum invalide.');
                const e=r.expected;
                if(!e||typeof e.name!=='string'||typeof e.unit!=='string'||e.unit_price_fcfa==null)throw fail('Les données initiales sont manquantes. Actualisez le catalogue.');
                return {id,name,unit,unit_price_fcfa:price,expected:e};
            });
            await ready;
            client=await pool.connect();
            await client.query('BEGIN');
            const result=await client.query('SELECT id::text,name,unit,unit_price_fcfa::text FROM inventory_products WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[[...ids]]);
            if(result.rowCount!==items.length)throw Object.assign(new Error('Un article a été supprimé. Actualisez la liste.'),{status:409});
            const existing=new Map(result.rows.map(p=>[p.id,p]));
            const changed=[];
            for(const p of items){
                const old=existing.get(p.id),e=p.expected;
                if(old.name!==e.name||old.unit!==e.unit||Number(old.unit_price_fcfa)!==Number(e.unit_price_fcfa))
                    throw Object.assign(new Error('Un article a été modifié depuis l’ouverture de la liste. Annulez et actualisez avant de recommencer.'),{status:409});
                if(old.name!==p.name||old.unit!==p.unit||Number(old.unit_price_fcfa)!==p.unit_price_fcfa)changed.push(p);
            }
            if(changed.length)await client.query(`
                UPDATE inventory_products p SET name=x.name,unit=x.unit,unit_price_fcfa=x.unit_price_fcfa,updated_at=NOW(),updated_by=$2
                FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,name text,unit text,unit_price_fcfa numeric)
                WHERE p.id=x.id
            `,[JSON.stringify(changed),req.clinicalActor.id]);
            await client.query('COMMIT');
            res.json({ok:true,updated:changed.length});
        }catch(error){
            if(client)await client.query('ROLLBACK').catch(()=>{});
            console.error('Inventory articles bulk:',error.message);
            res.status(error.status||500).json({ok:false,error:error.status?error.message:'Enregistrement impossible : aucune ligne modifiée.'});
        }finally{if(client)client.release()}
    });
    app.post('/api/inventory/catalog/import', async (req, res) => {
        if (!admin(req, res)) return;
        const mode = req.body?.mode, items = req.body?.items;
        let client;
        try {
            await ready;
            client = await pool.connect();
            await client.query('BEGIN');
            // Même instantané pour l'aperçu et l'application. Aucun effacement hors transaction.
            await client.query('LOCK TABLE inventory_programs, inventory_products, inventory_barcodes IN SHARE ROW EXCLUSIVE MODE');
            const state = await readState(client);
            const plan = planImport(mode, items, state);
            const token = fingerprint(mode, items, state);
            if (req.body?.apply !== true) {
                await client.query('COMMIT');
                return res.json({ok:true, ...plan.summary, token});
            }
            if (req.body.token !== token) throw Object.assign(new Error('Le catalogue ou le fichier a changé. Relancez l’aperçu avant de valider.'), { status: 409 });
            if (mode === 'replace' && req.body.confirm_replace !== true) throw fail('Confirmation du remplacement obligatoire.');
            const changed = plan.records.filter(p => p.changed).map(({target,changed,...p}) => ({...p, id:p.id || crypto.randomUUID()}));
            const names = [...new Set(changed.map(p=>p.program_name).filter(Boolean))];
            await client.query(`INSERT INTO inventory_programs(name,updated_by)
                SELECT x,$2 FROM unnest($1::text[]) AS t(x) ON CONFLICT DO NOTHING`, [names,req.clinicalActor.id]);
            // ON DELETE SET NULL sur inventory_lines conserve la copie historique (DCI, prix, lot, quantités).
            if (plan.remove.length) await client.query('DELETE FROM inventory_products WHERE id=ANY($1::uuid[])', [plan.remove]);
            if (changed.length) {
                await client.query(`
                    INSERT INTO inventory_products(id,cip,name,unit,program_id,unit_price_fcfa,mois_conditionnement,updated_by)
                    SELECT x.id,x.cip,x.name,x.unit,ip.id,x.unit_price_fcfa,x.mois_conditionnement,$2
                    FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,cip text,name text,unit text,program_name text,unit_price_fcfa numeric,mois_conditionnement numeric)
                    LEFT JOIN inventory_programs ip ON LOWER(ip.name)=LOWER(x.program_name)
                    ON CONFLICT (id) DO UPDATE SET cip=EXCLUDED.cip,name=EXCLUDED.name,unit=EXCLUDED.unit,program_id=EXCLUDED.program_id,
                        unit_price_fcfa=EXCLUDED.unit_price_fcfa,mois_conditionnement=EXCLUDED.mois_conditionnement,updated_at=NOW(),updated_by=EXCLUDED.updated_by
                `,[JSON.stringify(changed),req.clinicalActor.id]);
                const codes = changed.flatMap(p=>p.barcode_details.map(d=>({...d,product_id:p.id})));
                if (codes.length) {
                    const written = await client.query(`
                        INSERT INTO inventory_barcodes(barcode,product_id,barcode_type,factor,label,lot_number,expiry_date,updated_by)
                        SELECT x.code,x.product_id,x.type,x.factor,x.label,x.lot_number,x.expiry_date,$2
                        FROM jsonb_to_recordset($1::jsonb) AS x(code text,product_id uuid,type text,factor numeric,label text,lot_number text,expiry_date date)
                        ON CONFLICT (barcode) DO UPDATE SET barcode_type=EXCLUDED.barcode_type,factor=EXCLUDED.factor,label=EXCLUDED.label,
                            lot_number=EXCLUDED.lot_number,expiry_date=EXCLUDED.expiry_date,updated_at=NOW(),updated_by=EXCLUDED.updated_by
                        WHERE inventory_barcodes.product_id=EXCLUDED.product_id
                    `,[JSON.stringify(codes),req.clinicalActor.id]);
                    if (written.rowCount!==codes.length) throw fail('Un code-barres appartient à un autre article.');
                }
            }
            if (mode === 'replace') await client.query("INSERT INTO inventory_settings(key,value) VALUES('catalogue_replaced','1') ON CONFLICT (key) DO UPDATE SET value='1',updated_at=NOW()");
            await client.query('COMMIT');
            res.json({ok:true, ...plan.summary});
        } catch (error) {
            if (client) await client.query('ROLLBACK').catch(()=>{});
            console.error('Inventory catalog import:', error.message);
            res.status(error.status || 500).json({ok:false,error:error.status ? error.message : 'Importation impossible : aucune modification appliquée.'});
        } finally { if (client) client.release(); }
    });
}
module.exports = { canonicalProgram, programKey, planImport, installCatalogImport };
