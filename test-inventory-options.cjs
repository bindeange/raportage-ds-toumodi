'use strict';
// Test de la page d'options du PWA (/inventaire/options.html) : jsdom + API réelle + PostgreSQL jetable + SheetJS.
//   TEST_DATABASE_URL=postgres://... node --test test-inventory-options.cjs   (nécessite jsdom et xlsx : npm i -D jsdom xlsx)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
let JSDOM, XLSXLIB;
try { ({ JSDOM } = require('jsdom')); XLSXLIB = require.resolve('xlsx/dist/xlsx.full.min.js'); } catch (_) {}
const URL_DB = process.env.TEST_DATABASE_URL;
const skip = !URL_DB ? 'TEST_DATABASE_URL non défini' : !XLSXLIB ? 'jsdom ou xlsx absent' : false;
const wait = ms => new Promise(r => setTimeout(r, ms));

test('Page d’options du PWA', { skip }, async (t) => {
    const express = require('express'), { Pool } = require('pg'), { installInventoryApi } = require('./inventory-api');
    const pool = new Pool({ connectionString: URL_DB });
    await pool.query(`DROP TABLE IF EXISTS inventory_lines, inventories, inventory_barcodes, inventory_products, inventory_programs, inventory_settings, medicaments, familles CASCADE;
        CREATE TABLE familles (id BIGINT PRIMARY KEY, nom_famille TEXT NOT NULL);
        CREATE TABLE medicaments (id BIGINT PRIMARY KEY, famille_id BIGINT, dci TEXT, unite_comptage TEXT, code1 TEXT, code2 TEXT, code3 TEXT, code4 TEXT, code5 TEXT);
        INSERT INTO familles VALUES (1,'PNLP');
        INSERT INTO medicaments (id,famille_id,dci,unite_comptage,code1) VALUES (10,1,'Artésunate 60 mg','Boîte','6111000000011');`);
    const actors = { 'T-ADMIN': { id: 1, role: 'ADMIN', nom_entite: 'DISTRICT' }, 'T-A': { id: 11, role: 'USER', nom_entite: 'ESPC Alpha' }, 'T-B': { id: 12, role: 'USER', nom_entite: 'ESPC Beta' } };
    const ids = { 1: 'T-ADMIN', 11: 'T-A', 12: 'T-B' };
    const app = express(); app.use(express.json());
    app.get('/api/clinical/bootstrap', (_q, r) => r.json({ structures: [{ id: 1, nom_entite: 'DISTRICT', role: 'ADMIN' }, { id: 11, nom_entite: 'ESPC Alpha', role: 'USER' }] }));
    app.post('/api/clinical/login', (q, r) => ids[q.body.id] ? r.json({ ok: true, token: ids[q.body.id], user: actors[ids[q.body.id]] }) : r.status(401).json({ ok: false }));
    app.use('/api', (req, _r, next) => { req.clinicalActor = actors[String(req.headers.authorization || '').replace('Bearer ', '')] || null; next(); });
    installInventoryApi(app, pool);
    app.use('/inventaire', express.static(path.join(__dirname, 'inventaire')));
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    t.after(async () => { server.close(); await pool.end(); });
    const api = async (token, method, p, body) => (await fetch(base + '/api/inventory' + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined })).json();

    // Deux agents synchronisent un inventaire validé
    const progs = (await api('T-ADMIN', 'GET', '/programs')).programs, PNLP = Number(progs.find(p => p.name === 'PNLP').id);
    const pid = crypto.randomUUID();
    await api('T-ADMIN', 'POST', '/barcodes/sync', { items: [{ id: pid, name: 'Paracétamol 500 mg', unit: 'Comprimé', program_id: PNLP, unit_price_fcfa: 25, barcodes: ['PARA-1', 'PARA-CARTON'], barcode_details: [{ code: 'PARA-1', type: 'PRODUCT' }, { code: 'PARA-CARTON', type: 'PACK', factor: 24, label: 'Carton' }] }] });
    const line = (q) => ({ id: crypto.randomUUID(), productId: pid, productName: 'Paracétamol 500 mg', unit: 'Comprimé', familyId: PNLP, programName: 'PNLP', unitPriceFcfa: 25, barcode: 'PARA-1', lot: 'A123', expiry: '2027-06-30', quantity: q });
    for (const [tok, st, agent, q] of [['T-A', 'ESPC Alpha', 'Awa Kone', 48], ['T-B', 'ESPC Beta', 'Koffi Yao', 12]])
        await api(tok, 'POST', '/inventories/sync', { inventory: { id: crypto.randomUUID(), structure: st, date: '2026-12-05', agent, validated: true, lines: [line(q)] } });

    const errors = [], downloads = [];
    const html = fs.readFileSync(path.join(__dirname, 'inventaire', 'options.html'), 'utf8').replace(/<script src="[^"]*"><\/script>/g, '');
    const dom = new JSDOM(html, { url: base + '/inventaire/options.html', runScripts: 'dangerously', pretendToBeVisual: true });
    const w0 = dom.window;
    w0.fetch = (u, o) => fetch(new URL(u, base), o); w0.addEventListener('error', e => errors.push(e.message));
    w0.eval(fs.readFileSync(XLSXLIB, 'utf8')); w0.XLSX.writeFile = (wb, name) => downloads.push({ wb, name });
    w0.qrcode = () => ({ addData() {}, make() {}, createSvgTag: () => '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    w0.eval(fs.readFileSync(path.join(__dirname, 'inventaire', 'options.js'), 'utf8'));
    const w = dom.window, $ = id => w.document.getElementById(id); await wait(800);

    await t.test('QR et lien d’installation du PWA', () => {
        assert.deepEqual(errors, []);
        assert.equal($('link').textContent, base + '/inventaire/');
        assert.match($('qr').getAttribute('src'), /^data:image\/svg\+xml/);
        assert.equal($('admin').hidden, true, 'tableaux masqués avant connexion');
    });

    await t.test('un agent de structure ne peut pas ouvrir la page d’administration', async () => {
        $('account').value = '11'; $('password').value = 'x'; await w.login(); await wait(300);
        assert.equal($('admin').hidden, true); assert.match($('msg').textContent, /réservée au District admin/);
    });

    await t.test('connexion District admin : programmes du PWA, options, articles typés', async () => {
        $('account').value = '1'; $('password').value = 'x'; await w.login(); await wait(1200);
        assert.equal($('admin').hidden, false);
        const progText = $('prog-body').textContent;
        for (const n of ['PNLP', 'PNLS', 'PEV', 'Médicaments essentiels']) assert.ok(progText.includes(n), n);
        assert.match($('opt-body').textContent, /3 mois/);
        const art = $('art-body').textContent;
        assert.match(art, /Paracétamol 500 mg/); assert.match(art, /colis ×24/); assert.match(art, /Artésunate 60 mg/);
    });

    await t.test('créer un programme et modifier un article avec colis et lot', async () => {
        $('prog-name').value = 'PNSR'; await w.saveProgram(); await wait(500);
        assert.match($('prog-body').textContent, /PNSR/);
        w.editProduct(pid);
        $('f-codes').value = 'PARA-1\nPARA-CARTON;COLIS;Carton;24\nPARA-LOT-A;LOT;A123;2027-06-30\nPARA-BOX;COLIS;Boîte;10';
        $('f-price').value = '30'; await w.saveProduct({ preventDefault() {} }); await wait(1000);
        const p = (await api('T-ADMIN', 'GET', '/catalog')).products.find(x => x.id === pid), d = Object.fromEntries(p.barcode_details.map(x => [x.code, x]));
        assert.equal(Number(p.unit_price_fcfa), 30); assert.equal(Number(d['PARA-BOX'].factor), 10); assert.equal(d['PARA-LOT-A'].lot_number, 'A123');
    });

    await t.test('Excel : export puis import (colis, lots, nouveau programme) sans suppression', async () => {
        w.exportXlsx(); const exp = downloads.pop(); assert.match(exp.name, /^catalogue-inventaire-/);
        assert.deepEqual([...exp.wb.SheetNames], ['Articles', 'Colis', 'Lots', 'Programmes']);
        assert.ok(w.XLSX.utils.sheet_to_json(exp.wb.Sheets.Lots).some(r => r.code_lot === 'PARA-LOT-A'));
        const X = w.XLSX, wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet([{ code: 'AMOX-1', designation: 'Amoxicilline 500 mg', programme: 'Programme Test', unite: 'Gélule', prix_fcfa: 10 }]), 'Articles');
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet([{ code_article: 'AMOX-1', code_colis: 'AMOX-BOX', libelle: 'Boîte', facteur: 12 }]), 'Colis');
        X.utils.book_append_sheet(wb, X.utils.json_to_sheet([{ code_article: 'AMOX-1', code_lot: 'AMOX-LOT', lot: 'L9', peremption: '2028-01-31' }]), 'Lots');
        const buf = X.write(wb, { type: 'array', bookType: 'xlsx' });
        await new Promise(res => { const inp = { files: [new w.File([buf], 'x.xlsx')], value: '' }; w.importXlsx(inp); setTimeout(res, 1500); });
        const cat = (await api('T-ADMIN', 'GET', '/catalog')).products, a = cat.find(x => x.name === 'Amoxicilline 500 mg');
        assert.ok(a); assert.equal(a.program_name, 'Programme Test');
        const d = Object.fromEntries(a.barcode_details.map(x => [x.code, x]));
        assert.equal(Number(d['AMOX-BOX'].factor), 12); assert.equal(d['AMOX-LOT'].expiry_date, '2028-01-31');
        assert.equal(cat.find(x => x.id === pid).barcodes.length, 4, 'aucun code existant supprimé');
    });

    await t.test('inventaires validés : tableau, détail, téléchargement par agent', async () => {
        const rows = $('inv-body').textContent;
        assert.match(rows, /Awa Kone/); assert.match(rows, /Koffi Yao/); assert.match(rows, /Validé/);
        await w.showInventory((await api('T-ADMIN', 'GET', '/inventories')).inventories.find(i => i.agent === 'Awa Kone').id); await wait(500);
        const det = $('detail-body').textContent;
        for (const x of ['PNLP', 'Paracétamol 500 mg', 'PARA-1', 'A123', '2027-06-30', '48', 'Comprimé']) assert.ok(det.includes(x), x);
        await w.downloadAll(); await wait(1000);
        const all = downloads.pop(); assert.equal(all.wb.SheetNames[0], 'Récapitulatif');
        assert.deepEqual([...all.wb.SheetNames].sort(), ['Awa Kone - ESPC Alpha', 'Koffi Yao - ESPC Beta', 'Récapitulatif']);
        const sheet = w.XLSX.utils.sheet_to_json(all.wb.Sheets['Awa Kone - ESPC Alpha'], { header: 1 });
        assert.equal(sheet[0][1], 'Agent'); assert.equal(sheet[1][9], 48); assert.equal(sheet[1][12], 1200);
        $('inv-agent').value = 'Koffi Yao'; await w.loadInventories(); await wait(500);
        assert.equal($('inv-body').querySelectorAll('tr').length, 1);
    });
});
