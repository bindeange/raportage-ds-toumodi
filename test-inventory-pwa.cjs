'use strict';
// Test bout-en-bout du PWA (jsdom) contre l'API d'inventaire et une base PostgreSQL jetable.
// TEST_DATABASE_URL=postgres://... node --test test-inventory-pwa.cjs   (nécessite jsdom : npm i -D jsdom)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
let JSDOM; try { ({ JSDOM } = require('jsdom')); } catch (_) {}
const URL_DB = process.env.TEST_DATABASE_URL;
const skip = !URL_DB ? 'TEST_DATABASE_URL non défini' : !JSDOM ? 'jsdom absent' : false;
const wait = ms => new Promise(r => setTimeout(r, ms));

test('PWA : synchronisation des codes article, colis et lot', { skip }, async (t) => {
    const express = require('express'), { Pool } = require('pg'), { installInventoryApi } = require('./inventory-api');
    const pool = new Pool({ connectionString: URL_DB });
    await pool.query(`DROP TABLE IF EXISTS inventory_lines, inventories, inventory_barcodes, inventory_products, inventory_settings, medicaments, familles CASCADE;
        CREATE TABLE familles (id BIGINT PRIMARY KEY, nom_famille TEXT NOT NULL, est_pnlp BOOLEAN DEFAULT FALSE);
        CREATE TABLE medicaments (id BIGINT PRIMARY KEY, famille_id BIGINT, dci TEXT, unite_comptage TEXT, code1 TEXT, code2 TEXT, code3 TEXT, code4 TEXT, code5 TEXT);
        INSERT INTO familles VALUES (1,'PNLP',true);
        INSERT INTO medicaments (id,famille_id,dci,unite_comptage,code1,code2) VALUES (10,1,'Artésunate 60 mg','Boîte','6111000000011','6111000000012');`);
    const actors = { 'T-USER': { id: 11, role: 'USER', nom_entite: 'ESPC Alpha' }, 'T-ADMIN': { id: 1, role: 'ADMIN', nom_entite: 'DISTRICT' } };
    const app = express(); app.use(express.json());
    app.get('/api/clinical/bootstrap', (_q, r) => r.json({ structures: [{ id: 11, nom_entite: 'ESPC Alpha', role: 'USER' }] }));
    app.post('/api/clinical/login', (_q, r) => r.json({ ok: true, token: 'T-USER', user: actors['T-USER'] }));
    app.use('/api', (req, _r, next) => { req.clinicalActor = actors[String(req.headers.authorization || '').replace('Bearer ', '')] || null; next(); });
    installInventoryApi(app, pool);
    app.use('/inventaire', express.static(path.join(__dirname, 'inventaire')));
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    t.after(async () => { server.close(); await pool.end(); });
    const api = async (token, method, p, body) => (await fetch(base + '/api/inventory' + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined })).json();

    // Catalogue côté District : un article avec colis ×24 et un lot
    const pid = crypto.randomUUID();
    await api('T-ADMIN', 'POST', '/barcodes/sync', { items: [{ id: pid, name: 'Paracétamol 500 mg', unit: 'Comprimé', family_id: 1, unit_price_fcfa: 25,
        barcodes: ['PARA-1', 'PARA-CARTON', 'PARA-LOT-A'], barcode_details: [
            { code: 'PARA-1', type: 'PRODUCT' }, { code: 'PARA-CARTON', type: 'PACK', factor: 24, label: 'Carton' },
            { code: 'PARA-LOT-A', type: 'LOT', lot_number: 'A123', expiry_date: '2027-06-30' }] }] });
    await api('T-ADMIN', 'POST', '/settings', { settings: { expiry_alert_months: 6, require_lot_expiry: false } });

    const errors = [];
    const dom = await JSDOM.fromURL(base + '/inventaire/', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
        beforeParse(w) { w.fetch = (u, o) => fetch(new URL(u, base), o); w.addEventListener('error', e => errors.push(e.message)); } });
    const w = dom.window; await wait(800);
    const $ = id => w.document.getElementById(id);
    const S = () => w.eval('S'), ls = () => JSON.parse(w.localStorage.getItem('inv2') || '{}');

    await t.test('la page charge sans erreur et le panneau de synchronisation s’affiche', () => {
        assert.deepEqual(errors, []);
        assert.ok($('inventory-sync-panel'), 'panneau de connexion présent');
        assert.ok($('inventory-sync-account') && $('inventory-sync-password'));
        assert.ok(fs.existsSync(path.join(__dirname, 'inventaire', 'icon-192.png')));
    });

    await t.test('connexion puis téléchargement : colis ×24, lot, DLC et options', async () => {
        $('inventory-sync-account').value = '11'; $('inventory-sync-password').value = 'x';
        await w.inventorySyncLogin(); await wait(800); 
        const items = ls().items, para = items.find(i => i.code === 'PARA-1');
        assert.ok(para, 'article téléchargé et conservé dans inv2');
        assert.equal(para.pack.find(k => k.code === 'PARA-CARTON').f, 24);
        assert.equal(para.lots.find(k => k.code === 'PARA-LOT-A').lot, 'A123');
        assert.ok(items.find(i => i.code === '6111000000011'), 'médicament existant du rapportage accessible');
        assert.equal(JSON.parse(w.localStorage.getItem('inv2opts')).expiry_alert_months, '6');
    });

    await t.test('hors ligne : le colis compte ×24 sans réseau', async () => {
        w.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
        S().sessions.unshift({ id: 's1', name: 'Test', who: '', date: '2026-12-07', closed: false, lines: [], hist: [] }); S().cur = 's1';
        w.scan('PARA-CARTON', 1); w.scan('PARA-LOT-A', 5);
        const lines = S().sessions[0].lines;
        assert.equal(lines.find(l => l.code === 'PARA-1' && !l.lot).qty, 24);
        const lot = lines.find(l => l.lot === 'A123'); assert.equal(lot.qty, 5); assert.equal(lot.dlc, '2027-06-30');
    });

    await t.test('nouveaux codes saisis hors ligne : envoyés à la prochaine synchro, facteur conservé', async () => {
        w.eval(`upsert({code:'AMOX-1',name:'Amoxicilline 500 mg',unit:'Gélule',prog:'',exp:0,min:0,price:10,pack:{code:'AMOX-BOX',label:'Boîte',f:12},lot:{code:'AMOX-LOT',lot:'L9',dlc:'2028-01-31'}});save()`);
        w.fetch = (u, o) => fetch(new URL(u, base), o);
        await w.inventorySyncNow(); await wait(1000);
        const cat = (await api('T-ADMIN', 'GET', '/catalog')).products.find(p => p.name === 'Amoxicilline 500 mg');
        assert.ok(cat, 'article créé sur Neon');
        const d = Object.fromEntries(cat.barcode_details.map(x => [x.code, x]));
        assert.equal(Number(d['AMOX-BOX'].factor), 12); assert.equal(d['AMOX-BOX'].type, 'PACK');
        assert.equal(d['AMOX-LOT'].lot_number, 'L9'); assert.equal(d['AMOX-LOT'].expiry_date, '2028-01-31');
        const para = ls().items.find(i => i.code === 'PARA-1');
        assert.equal(para.pack.find(k => k.code === 'PARA-CARTON').f, 24, 'facteur conservé après resynchronisation');
        assert.ok(ls().sessions[0].lines.length >= 2, 'données locales inv2 conservées');
    });

    await t.test('options serveur : lot/DLC obligatoires bloquent un comptage sans lot', async () => {
        await api('T-ADMIN', 'POST', '/settings', { settings: { expiry_alert_months: 3, require_lot_expiry: true } });
        await w.inventorySyncNow(); await wait(600);
        const before = S().sessions[0].lines.length; S().ctx.lot = ''; S().ctx.dlc = '';
        w.scan('PARA-1', 1); assert.equal(S().sessions[0].lines.length, before);
    });
});
