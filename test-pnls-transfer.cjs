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

test('synchronisation sur export : valide le transmis, conserve le local en brouillon et refuse les doublons',async()=>{
 const routes=new Map();
 const register=(path,handler)=>routes.set(path,handler);
 const structure={code_dhis2:'ABC',code_structure:'12345',nom_entite:'Structure fictive'};
 const reports=new Map();
 const options=Object.fromEntries(Object.entries({sexe:'F',type_vih:'VIH1',ligne_therapeutique:'1',regime:'TDF/3TC/DTG'}).map(([key,value])=>[key,[{value,active:true}]]));
 const importer=require('./clinical-import');
 const parse=importer.parseWorkbook;
 importer.parseWorkbook=async()=>({rows:[{excelRow:2,metadata:{code_ets:'12345',periode:'Nov-26'},
   raw:{patient_code:'12345/01/26/12345',sexe:'F',age:39,poids:62,type_vih:'VIH1',ligne_therapeutique:'1',
    regime:'TDF/3TC/DTG',derniere_dispensation:'2026-11-05',jours_dispenses:30}}],missingColumns:[]});
 const pool={async query(sql,args){
   if(sql.includes('SELECT id,nom_entite,role'))return {rows:[structure]};
   if(sql.includes('SELECT payload'))return {rows:[{payload:options}]};
   if(sql.includes('SELECT * FROM clinical_reports'))return {rows:reports.has(args[2])?[reports.get(args[2])]:[]};
   if(sql.startsWith('INSERT INTO clinical_reports')){
    const [code,mois,annee,data,_summary,status]=args;
    reports.set(mois,{code_dhis2:code,mois,annee,status,revision:1,rows_json:JSON.parse(data)});
    return {rows:[{revision:1}]};
   }
   return {rows:[]};
 },async connect(){return {query:this.query,release(){}};}};
 const payload={mois:11,annee:2026,file_base64:'ZmljdGlm',code_dhis2:'ABC',missing_only:true,revision:0,commit:true};
 const invoke=async(origin,role='ADMIN',other={})=>{
   const res={code:200,set(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
   await routes.get('/api/clinical/import')({clinicalActor:{role},body:{...payload,pnls_origin:origin,...other}},res);
   return res;
 };
 try{
   installClinical({get:register,post:register,use(){}},pool,'postgres://example:example@localhost/test',[]);
   assert.equal((await invoke('submitted','USER')).code,403);
   assert.equal((await invoke('submitted','ADMIN',{mois:10})).code,400);
   assert.equal((await invoke('submitted')).data.status,'VALIDE');
   assert.equal((await invoke('validated')).code,409);
   reports.clear();
   assert.equal((await invoke('local')).data.status,'BROUILLON');
   const invokeQuick=async(role,revision,date,tablets)=>{
     const row={patient_code:'12345/01/26/12345',regime:'TDF/3TC/DTG',
      derniere_dispensation:date,jours_dispenses:'30',comprimes_dispenses:tablets};
     const res={code:200,set(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
     await routes.get('/api/clinical/arv/quick')({clinicalActor:{role,code_dhis2:'ABC'},
      body:{code_dhis2:'ABC',mois:11,annee:2026,revision,row}},res);
     return res;
   };
   assert.equal((await invokeQuick('USER',1,'2026-11-06','0')).code,400);
   assert.equal((await invokeQuick('USER',1,'2026-11-06','90')).code,200);
   assert.equal(reports.get(11).rows_json[0].comprimes_dispenses,'90');
   assert.equal((await invokeQuick('USER',1,'2026-11-06','90')).code,409);
 }finally{importer.parseWorkbook=parse;}
});

test('le téléchargement PNLS-CI demande le dernier import de la bonne structure et du bon mois',()=>{
 const {directory,url}=require('./pnls-download');
 assert.equal(directory.length,54);



 assert.equal(url('9202',12,2026),'https://fileactive-pnlsci.bluesquare.org/active_list/patient_list_upload_format/9202/2026-12/?mode=last_import&format=xls');
 assert.equal(url('2116',1,2027).includes('/2116/2027-01/'),true);
 assert.equal(url('2116',13,2026),'');
 assert.equal(url('999999',1,2027),'');
});

test('la lecture PNLS-CI réutilise une connexion serveur et demande le fichier du mois',async()=>{
 const {reader}=require('./pnls-sync');
 const requests=[];
 const form='<input type="hidden" name="csrfmiddlewaretoken" value="TESTtoken">';
 const mockFetch=async(address,options)=>{
  requests.push({address,options});
  if(requests.length===1)return new Response(form,{headers:{'Set-Cookie':'csrftoken=sample; Path=/; Secure'}});
  if(requests.length===2){
   assert.equal(options.headers.get('cookie'),'csrftoken=sample');
   assert.equal(options.body.get('csrfmiddlewaretoken'),'TESTtoken');
   assert.equal(options.body.get('password'),'mot-de-passe-fictif');
   return new Response(null,{status:302,headers:{Location:'/active_list/homepage/','Set-Cookie':'sessionid=fictif; Path=/; Secure'}});
  }
  assert.match(options.headers.get('cookie'),/sessionid=fictif/);
  assert.match(address,/\/2116\/2026-12\/\?mode=last_import&format=xls$/);
  return new Response(Buffer.from('PKexemple'),{headers:{'Content-Disposition':'attachment; filename="registre.xlsx"'}});
 };
 const get=reader(mockFetch,{PNLS_USERNAME:'admin-test',PNLS_PASSWORD:'mot-de-passe-fictif'});
 assert.equal(String(await get('2116',12,2026)),'PKexemple');
 assert.equal(String(await get('2116',12,2026)),'PKexemple');
 assert.equal(requests.length,4);
});
test('une réponse de connexion PNLS-CI ne passe jamais pour un registre vide',async()=>{
 const {reader}=require('./pnls-sync');
 const get=reader(async()=>new Response('<html>Connexion</html>'),{PNLS_SESSION_COOKIE:'sessionid=fictif'});
 await assert.rejects(get('2116',12,2026),/n’a pas fourni de classeur/);
 const missing=reader(async()=>assert.fail('aucun appel attendu'),{});
 await assert.rejects(missing('2116',12,2026),/Configurez les accès/);
});

test('le rattachement PNLS-CI est enregistré et lu par le code DHIS2 exact',async()=>{
 const routes=new Map(), linked=new Map();
 const register=(path,handler)=>routes.set(path,handler);
 const structure={code_dhis2:'Abc123XyZ99',nom_entite:'HG PUBLIC de TOUMODI',code_structure:'12345'};
 const pool={async query(sql,args){
  if(sql.includes('SELECT id,nom_entite,role'))return {rows:args?.[0]===structure.code_dhis2?[structure]:[]};
  if(sql.includes('SELECT pnls_id FROM pnls_dhis2_links'))return {rows:linked.has(args[0])?[{pnls_id:linked.get(args[0])}]:[]};
  if(sql.includes('INSERT INTO pnls_dhis2_links')){linked.set(args[0],args[1]);return {rows:[]};}
  return {rows:[]};
 }};
 const saved=process.env.PNLS_STRUCTURE_IDS;
 delete process.env.PNLS_STRUCTURE_IDS;
 try{
  installClinical({get:(path,fn)=>register('GET '+path,fn),post:(path,fn)=>register('POST '+path,fn),use(){}},pool,'postgres://example:example@localhost/test',[]);
  async function call(method,path,role='ADMIN',input={}){
   const endpoint=routes.get(method+' /api/clinical/pnls/'+path);
   const res={code:200,set(){},status(n){this.code=n;return this;},json(data){this.data=data;}};
   await endpoint({clinicalActor:{role,code_dhis2:structure.code_dhis2},[method==='GET'?'query':'body']:{code_dhis2:structure.code_dhis2,...input}},res);
   return res;
  }
  const missing=await call('POST','sync-month','ADMIN',{mois:12,annee:2026});
  assert.equal(missing.data.status,'unmapped');
  assert.match(missing.data.message,/Abc123XyZ99/);
  assert.equal((await call('POST','link','USER',{pnls_id:'2116'})).code,403);
  assert.equal((await call('POST','link','ADMIN',{pnls_id:'2116'})).data.id,'2116');
  structure.nom_entite='Nom modifié';
  assert.equal((await call('GET','link')).data.id,'2116');
  assert.equal((await call('GET','link','ADMIN',{code_dhis2:'abc123xyz99'})).code,400);
 }finally{
  if(saved===undefined)delete process.env.PNLS_STRUCTURE_IDS;else process.env.PNLS_STRUCTURE_IDS=saved;
 }
});
