'use strict';
// Test d'intégration de l'API d'inventaire. Nécessite une base PostgreSQL jetable :
//   TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/base node --test test-inventory.cjs
// Sans cette variable, le test est ignoré (aucune connexion à Neon n'est jamais ouverte).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { Pool } = require('pg');
const { installInventoryApi } = require('./inventory-api');

const URL_DB = process.env.TEST_DATABASE_URL;
const skip = URL_DB ? false : 'TEST_DATABASE_URL non défini';
const ADMIN = { id: 1, role: 'ADMIN', nom_entite: 'DISTRICT' };
const USER_A = { id: 11, role: 'USER', nom_entite: 'ESPC Alpha' };
const USER_B = { id: 12, role: 'USER', nom_entite: 'ESPC Beta' };
const uuid = () => crypto.randomUUID();

async function startServer(pool) {
    const app = express();
    app.use(express.json());
    app.use('/api', (req, _res, next) => { req.clinicalActor = JSON.parse(req.headers['x-actor'] || 'null'); next(); });
    installInventoryApi(app, pool);
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    const call = async (actor, method, path, body) => {
        const res = await fetch(base + '/api/inventory' + path, {
            method, headers: { 'Content-Type': 'application/json', 'x-actor': JSON.stringify(actor) },
            body: body ? JSON.stringify(body) : undefined
        });
        return { status: res.status, body: await res.json() };
    };
    return { server, call };
}

test('API inventaire', { skip }, async (t) => {
    const pool = new Pool({ connectionString: URL_DB });
    await pool.query(`
        DROP TABLE IF EXISTS inventory_lines, inventories, inventory_barcodes, inventory_products, inventory_settings, medicaments, familles CASCADE;
        CREATE TABLE familles (id BIGINT PRIMARY KEY, nom_famille TEXT NOT NULL, est_pnlp BOOLEAN DEFAULT FALSE);
        CREATE TABLE medicaments (id BIGINT PRIMARY KEY, famille_id BIGINT, dci TEXT, unite_comptage TEXT, code1 TEXT, code2 TEXT, code3 TEXT, code4 TEXT, code5 TEXT);
        INSERT INTO familles VALUES (1,'PNLP',true),(2,'PEV',false);
        INSERT INTO medicaments (id,famille_id,dci,unite_comptage,code1,code2) VALUES (10,1,'Artésunate 60 mg',  'Boîte','6111000000011','6111000000012'),(11,2,'Vaccin BCG','Flacon','6111000000021',NULL);
    `);
    let { server, call } = await startServer(pool);
    t.after(async () => { server.close(); await pool.end(); });

    const progList = (await call(ADMIN, 'GET', '/programs')).body.programs;
    const PNLP = Number(progList.find(p => p.name === 'PNLP').id), PEV = Number(progList.find(p => p.name === 'PEV').id);

    await t.test('le catalogue des médicaments existants reste accessible avec ses codes', async () => {
        const r = await call(ADMIN, 'GET', '/catalog');
        assert.equal(r.status, 200);
        const art = r.body.products.find(p => p.name === 'Artésunate 60 mg');
        assert.ok(art);
        assert.equal(art.program_name, 'PNLP');
        assert.deepEqual(art.barcodes.sort(), ['6111000000011', '6111000000012']);
        const pl = (await call(ADMIN, 'GET', '/programs')).body.programs;
        assert.ok(pl.length >= 8, 'programmes du PWA présents');
        assert.equal(pl.find(p => p.name === 'PNLP').product_count, 1);
        assert.equal(art.program_id, String(PNLP));
    });

    await t.test('une modification District admin survit à un redémarrage du serveur', async () => {
        const art = (await call(ADMIN, 'GET', '/catalog')).body.products.find(p => p.name === 'Artésunate 60 mg');
        const save = await call(ADMIN, 'POST', '/barcodes/sync', { replace_barcodes: true, items: [{
            id: art.id, name: 'Artésunate 60 mg (renommé)', unit: 'Boîte', family_id: PNLP, unit_price_fcfa: 1500,
            barcodes: ['6111000000011'] }] });
        assert.equal(save.status, 200);
        server.close();
        ({ server, call } = await startServer(pool)); // nouvelle installation = nouveau démarrage + migration
        const after = (await call(ADMIN, 'GET', '/catalog')).body.products.find(p => p.id === art.id);
        assert.equal(after.name, 'Artésunate 60 mg (renommé)');
        assert.equal(Number(after.unit_price_fcfa), 1500);
        assert.deepEqual(after.barcodes, ['6111000000011'], 'le code supprimé par l’admin ne doit pas revenir');
        const bcg = (await call(ADMIN, 'GET', '/catalog')).body.products.find(p => p.name === 'Vaccin BCG');
        assert.ok(bcg, 'les produits non modifiés restent présents');
    });

    await t.test('programmes du PWA : création, renommage, suppression réservés au District admin', async () => {
        assert.equal((await call(USER_A, 'POST', '/programs', { name: 'PNSR' })).status, 403);
        const made = await call(ADMIN, 'POST', '/programs', { name: 'Paludisme grave' });
        assert.equal(made.status, 200);
        assert.equal((await call(ADMIN, 'POST', '/programs', { name: 'paludisme GRAVE' })).status, 409);
        assert.equal((await call(ADMIN, 'POST', '/programs', { id: made.body.program.id, name: 'Paludisme sévère' })).body.program.name, 'Paludisme sévère');
        assert.equal((await call(USER_A, 'GET', '/programs')).body.programs.some(p => p.name === 'Paludisme sévère'), true);
        assert.equal((await call(ADMIN, 'DELETE', '/programs/' + made.body.program.id)).body.deleted, 1);
    });

    const prodId = uuid();
    await t.test('codes article, colis (facteur) et lot sont synchronisés avec leur type', async () => {
        const item = { id: prodId, name: 'Paracétamol 500 mg', unit: 'Comprimé', family_id: PEV, unit_price_fcfa: 25,
            barcodes: ['PARA-1', 'PARA-CARTON', 'PARA-LOT-A'],
            barcode_details: [
                { code: 'PARA-1', type: 'PRODUCT', factor: 1 },
                { code: 'PARA-CARTON', type: 'PACK', factor: 24, label: 'Carton de 24' },
                { code: 'PARA-LOT-A', type: 'LOT', factor: 1, label: 'A123', lot_number: 'A123', expiry_date: '2027-06-30' }] };
        const r = await call(USER_A, 'POST', '/barcodes/sync', { items: [item] });
        assert.equal(r.status, 200);
        assert.deepEqual(r.body.conflicts, []);
        const p = (await call(USER_B, 'GET', '/catalog')).body.products.find(x => x.id === prodId);
        const d = Object.fromEntries(p.barcode_details.map(x => [x.code, x]));
        assert.equal(d['PARA-CARTON'].type, 'PACK');
        assert.equal(Number(d['PARA-CARTON'].factor), 24);
        assert.equal(d['PARA-LOT-A'].lot_number, 'A123');
        assert.equal(d['PARA-LOT-A'].expiry_date, '2027-06-30');
    });

    await t.test('un agent ne peut pas écraser facteur ni métadonnées d’un code connu', async () => {
        const stale = { id: prodId, name: 'Paracétamol 500 mg', unit: 'Comprimé', family_id: PEV, unit_price_fcfa: 25,
            barcodes: ['PARA-1', 'PARA-CARTON', 'PARA-LOT-A', 'PARA-LOT-B'],
            barcode_details: [
                { code: 'PARA-1', type: 'PRODUCT' },
                { code: 'PARA-CARTON', type: 'PACK', factor: 1, label: '' },
                { code: 'PARA-LOT-A', type: 'LOT', lot_number: 'ZZZ', expiry_date: '2020-01-01' },
                { code: 'PARA-LOT-B', type: 'LOT', lot_number: 'B777', expiry_date: '2028-01-31' }] };
        assert.equal((await call(USER_B, 'POST', '/barcodes/sync', { items: [stale] })).status, 200);
        const p = (await call(ADMIN, 'GET', '/catalog')).body.products.find(x => x.id === prodId);
        const d = Object.fromEntries(p.barcode_details.map(x => [x.code, x]));
        assert.equal(Number(d['PARA-CARTON'].factor), 24);
        assert.equal(d['PARA-CARTON'].label, 'Carton de 24');
        assert.equal(d['PARA-LOT-A'].lot_number, 'A123');
        assert.equal(d['PARA-LOT-A'].expiry_date, '2027-06-30');
        assert.equal(d['PARA-LOT-B'].lot_number, 'B777', 'un nouveau lot est ajouté');
        assert.equal(p.barcodes.length, 4);
    });

    await t.test('un code lié à un autre article est signalé sans bloquer le reste', async () => {
        const other = uuid();
        const r = await call(USER_A, 'POST', '/barcodes/sync', { items: [
            { id: other, name: 'Amoxicilline 500 mg', unit: 'Gélule', family_id: PEV, unit_price_fcfa: 10, barcodes: ['AMOX-1', 'PARA-1'] }] });
        assert.equal(r.status, 200);
        assert.equal(r.body.conflicts.length, 1);
        assert.equal(r.body.conflicts[0].barcode, 'PARA-1');
        assert.equal(r.body.conflicts[0].linked_product_name, 'Paracétamol 500 mg');
        const cat = (await call(ADMIN, 'GET', '/catalog')).body.products;
        assert.deepEqual(cat.find(x => x.id === other).barcodes, ['AMOX-1']);
        assert.ok(cat.find(x => x.id === prodId).barcodes.includes('PARA-1'), 'PARA-1 reste lié à son article d’origine');
    });

    await t.test('droits : un agent ne modifie ni articles, ni options, ni liste des inventaires', async () => {
        const rename = await call(USER_A, 'POST', '/barcodes/sync', { items: [{ id: prodId, name: 'Autre nom', unit: 'Comprimé', family_id: PEV, unit_price_fcfa: 25, barcodes: ['PARA-1'] }] });
        assert.equal(rename.status, 403);
        assert.equal((await call(USER_A, 'POST', '/settings', { settings: { expiry_alert_months: 6 } })).status, 403);
        assert.equal((await call(USER_A, 'GET', '/inventories')).status, 403);
        assert.equal((await call(null, 'GET', '/catalog')).status, 403);
    });

    await t.test('fusion par défaut : aucun code supprimé sans replace_barcodes', async () => {
        const before = (await call(ADMIN, 'GET', '/catalog')).body.products.find(x => x.id === prodId).barcodes.length;
        await call(ADMIN, 'POST', '/barcodes/sync', { items: [{ id: prodId, name: 'Paracétamol 500 mg', unit: 'Comprimé', family_id: PEV, unit_price_fcfa: 30, barcodes: ['PARA-1'] }] });
        const p = (await call(ADMIN, 'GET', '/catalog')).body.products.find(x => x.id === prodId);
        assert.equal(p.barcodes.length, before);
        assert.equal(Number(p.unit_price_fcfa), 30);
        await call(ADMIN, 'POST', '/barcodes/sync', { replace_barcodes: true, items: [{ id: prodId, name: 'Paracétamol 500 mg', unit: 'Comprimé', family_id: PEV, unit_price_fcfa: 30, barcodes: ['PARA-1', 'PARA-CARTON'] }] });
        assert.deepEqual((await call(ADMIN, 'GET', '/catalog')).body.products.find(x => x.id === prodId).barcodes.sort(), ['PARA-1', 'PARA-CARTON']);
    });

    await t.test('options : District admin uniquement, bornes contrôlées', async () => {
        assert.equal((await call(ADMIN, 'POST', '/settings', { settings: { expiry_alert_months: 40, require_lot_expiry: false } })).status, 400);
        const ok = await call(ADMIN, 'POST', '/settings', { settings: { expiry_alert_months: 6, require_lot_expiry: true } });
        assert.equal(ok.status, 200);
        const read = await call(USER_A, 'GET', '/settings');
        assert.equal(read.body.settings.expiry_alert_months, '6');
        assert.equal(read.body.settings.require_lot_expiry, 'true');
    });

    await t.test('inventaires : structure propre, lot/DLC exigés, filtres et détail', async () => {
        const line = (extra = {}) => ({ id: uuid(), productId: prodId, productName: 'Paracétamol 500 mg', unit: 'Comprimé', familyId: 2, programName: 'PEV', unitPriceFcfa: 30, barcode: 'PARA-1', lot: 'A123', expiry: '2027-06-30', quantity: 48, ...extra });
        const inv = (structure, date, lines, extra = {}) => ({ inventory: { id: uuid(), structure, date, lines, ...extra } });
        assert.equal((await call(USER_A, 'POST', '/inventories/sync', inv('ESPC Beta', '2026-11-02', [line()]))).status, 403);
        assert.equal((await call(USER_A, 'POST', '/inventories/sync', inv('ESPC Alpha', '2026-11-02', [line({ lot: '', expiry: '' })]))).status, 400);
        const a = inv('ESPC Alpha', '2026-11-02', [line(), line({ barcode: 'PARA-CARTON', quantity: 2 })]);
        assert.equal((await call(USER_A, 'POST', '/inventories/sync', a)).status, 200);
        assert.equal((await call(USER_B, 'POST', '/inventories/sync', inv('ESPC Beta', '2026-12-05', [line()], { agent: 'Awa K.', validated: false }))).status, 200);
        assert.equal((await call(USER_B, 'POST', '/inventories/sync', { inventory: { ...a.inventory, structure: 'ESPC Beta' } })).status, 403, 'inventaire d’un autre compte');
        const all = (await call(ADMIN, 'GET', '/inventories')).body.inventories;
        assert.equal(all.length, 2);
        assert.equal((await call(ADMIN, 'GET', '/inventories?structure=' + encodeURIComponent('ESPC Alpha'))).body.inventories.length, 1);
        assert.equal((await call(ADMIN, 'GET', '/inventories?from=2026-12-01&to=2026-12-31')).body.inventories[0].structure, 'ESPC Beta');
        assert.equal((await call(ADMIN, 'GET', '/inventories?from=pas-une-date')).status, 400);
        const draft = (await call(ADMIN, 'GET', '/inventories?validated=false')).body.inventories;
        assert.equal(draft.length, 1); assert.equal(draft[0].agent, 'Awa K.');
        assert.equal((await call(ADMIN, 'GET', '/inventories?validated=true')).body.inventories[0].structure, 'ESPC Alpha');
        assert.equal((await call(ADMIN, 'GET', '/inventories?agent=' + encodeURIComponent('Awa K.'))).body.inventories.length, 1);
        assert.equal(Number(all.find(x => x.structure === 'ESPC Alpha').total_value_fcfa), 48 * 30 + 2 * 30);
        const mine = all.find(x => x.structure === 'ESPC Alpha');
        assert.equal(mine.line_count, 2);
        const detail = (await call(ADMIN, 'GET', '/inventories/' + mine.id)).body.inventory;
        const first = detail.lines.find(x => x.barcode === 'PARA-1');
        assert.equal(first.program_name, 'PEV');
        assert.equal(first.lot, 'A123');
        assert.equal(first.expiry_date, '2027-06-30');
        assert.equal(Number(first.quantity), 48);
        assert.equal(first.unit, 'Comprimé');
        assert.equal(Number(first.unit_price_fcfa), 30);
    });
});
