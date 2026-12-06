const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');

const originalLoad = Module._load;
let workbook;
let sheets;
class Workbook {
    constructor() {
        sheets = [];
        this.xlsx = { writeBuffer: async () => Buffer.from('workbook') };
    }
    addWorksheet() {
        workbook = {
            rows: [], getRow: () => ({}), getColumn: () => ({}),
            addRow(row) { this.rows.push(row); }
        };
        sheets.push(workbook);
        return workbook;
    }
}
Module._load = function(name, ...args) {
    if (name === 'exceljs') return { Workbook };
    if (name === 'pg') return { Pool: class {} };
    return originalLoad.call(this, name, ...args);
};
const installClinical = require('./clinical-api');
Module._load = originalLoad;

test('PNLS-CI: the validated monthly report exports only for a district administrator', async () => {
    const routes = new Map();
    const register = (path, handler) => routes.set(path, handler);
    const app = { get: register, post: register, use() {} };
    const structure = {code_dhis2:'DHIS-X',code_structure:'01234',nom_entite:'ESPC Test'};
    const report = {status:'VALIDE',revision:3,rows_json:[
        {patient_code:'12345/AB/12/00001',region:'BÉLIER',sexe:'F',ligne_therapeutique:'2'}
    ]};
    let crossStructureReads=0;
    const pool = { async query(sql, values) {
        if (sql.includes('AS structure, e.code_dhis2') && sql.includes('derniere_dispensation')) {
            crossStructureReads++;
            assert.deepEqual(values,['FICTIF','2026-09-30']);
            assert.match(sql,/ORDER BY p->>'derniere_dispensation' DESC/);
            return { rows:[{structure:'ESPC fictif',code_dhis2:'OTHER',date:'2026-09-10'}] };
        }
        if (sql.includes('jsonb_array_length')) {
            assert.match(sql,/r.status='VALIDE'/);
            return { rows:[{...structure,fiches:1,revision:report.revision}] };
        }
        if (sql.includes('SELECT id,nom_entite,role')) return { rows:[structure] };
        if (sql.includes('SELECT status,revision,rows_json')) {
            assert.equal(values[0], 'DHIS-X');
            return { rows:[report] };
        }
        return {rows:[]};
    }};
    installClinical(app,pool,'postgres://example:example@localhost/test',[]);
    async function call(path, role, body) {
        const res={code:200,set(){},type(){},attachment(value){this.filename=value;return this;},
            status(value){this.code=value;return this;},send(data){this.data=data;},json(data){this.data=data;}};
        await routes.get('/api/clinical/'+path)({clinicalActor:{role},body},res);
        return res;
    }
    const lookup={mois:9,annee:2026,patient_code:'FICTIF'};
    assert.equal((await call('arv/last-dispensation','USER',lookup)).code,403);
    assert.equal(crossStructureReads,0);
    assert.equal((await call('arv/last-dispensation','ADMIN',lookup)).data.last.structure,'ESPC fictif');
    assert.equal(crossStructureReads,1);
    const list=await call('pnls/ready','ADMIN');
    const {mois,annee}=list.data;
    assert.equal(list.data.rows[0].fiches,1);
    assert.equal((await call('pnls/ready','USER')).code,403);
    const payload={mois,annee,code_dhis2:'DHIS-X',code_ets:'01234',revision:3};
    assert.equal((await call('pnls/workbook','USER',payload)).code,403);
    assert.equal((await call('pnls/workbook','ADMIN',{...payload,code_ets:'ABC'})).code,400);
    assert.equal((await call('pnls/workbook','ADMIN',{...payload,revision:2})).code,409);
    report.status='BROUILLON';
    assert.equal((await call('pnls/workbook','ADMIN',payload)).code,409);
    report.status='VALIDE';
    const response=await call('pnls/workbook','ADMIN',payload);
    assert.equal(response.code,200);
    assert.match(response.filename,/^PNLS-01234-/);
    assert.equal(sheets.length,1);
    assert.deepEqual(workbook.columns.slice(0,7).map(c=>c.header),
        ['N°','REGION','DISTRICT','CODE ETS','SITES','Periode','CODE IDENTIFIANT']);
    assert.equal(workbook.columns.length,24);
    assert.equal(workbook.rows.length,1);
    assert.equal(workbook.rows[0].code_ets,'01234');
    assert.equal(workbook.rows[0].district,'TOUMODI');
    assert.equal(workbook.rows[0].ligne_therapeutique,'Ligne 2');
    assert.match(workbook.rows[0].periode,/^[A-Z][a-z]{2}-[0-9]{2}$/);
});
