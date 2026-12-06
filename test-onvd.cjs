const assert=require('node:assert/strict');
const {test}=require('node:test');
const Module=require('node:module');
let sheets;
const load=Module._load;
Module._load=function(name,...args){
 if(name==='exceljs')return {Workbook:class {constructor(){this.worksheets=sheets;this.xlsx={load:async()=>{}};}}};
 return load.call(this,name,...args);
};
const {parseOnvd,coerceRow,COLUMNS}=require('./clinical-import');
Module._load=load;
const {compile}=require('./onvd-compile');
function sheet(name,header,rows){
 const all=name==='Patients'?[header,...rows]:[[],[],header,...rows];
 return {name,rowCount:all.length,eachRow(_opts,cb){all.forEach((_,i)=>cb(this.getRow(i+1),i+1));},getRow(n){
  const values=all[n-1];
  return {getCell(col){return {value:values[col-1]};},eachCell(...args){
    const cb=args.at(-1);values.forEach((value,i)=>{if(value!=null)cb({value,text:String(value)},i+1);});
  }};
 }};
}
const patient='12345/01/25/00001', second='12345/01/25/00002';
const options=Object.fromEntries(Object.entries({sexe:['F','M'],type_vih:['VIH1'],regime:['TDF/3TC/DTG'],ligne_therapeutique:['1'],stable:['Oui']}).map(([key,values])=>[key,values.map(value=>({value,active:true}))]));
const headers=['CODE IDENTIFIANT','Date de la dernière dispensation de medicaments (JJ/MM/AA)','Nombre de jours dispensés','SEXE','AGE','POIDS','REGIME'];
test('rapproche les deux modèles, comble les blancs et soumet les divergences à correction',async()=>{
 sheets=[sheet('Registre_Dispensation',headers,[[patient,'15/12/26',30,'F',36,54,'TDF/3TC/DTG'],[patient,'15/12/26',30,'F',36,54,'TDF/3TC/DTG']])];
 const pharmacy=await parseOnvd(Buffer.from('fixture'),'pharmacy',2026,12);
 sheets=[sheet('Listing File Active',['CODE_IDENTIFIANT','Date de la dernière dispensation','Durée dispensation (En jours )','SEXE','AGE','Type de VIH'],[[patient,'15/12/2026',30,'F',37,'VIH1']])];
 const clinic=await parseOnvd(Buffer.from('fixture'),'clinic',2026,12);
 const history=[{patient_code:patient,ligne_therapeutique:'1',file_active:'1'}];
 const args={pharmacy,clinic,history,month:12,year:2026,options,coerce:coerceRow};
 const [review]=compile(args);
 assert.deepEqual(review.sources,['pharmacie','clinique']);
 assert.deepEqual(review.unresolved,['age']);
 assert.equal(review.draft.jours_dispenses,30);
 assert.equal(review.draft.derniere_dispensation,'2026-12-15');
 assert.ok(review.inherited.includes('ligne_therapeutique'));
 const [fixed]=compile({...args,corrections:{[patient]:{age:'37'}}});
 assert.deepEqual(fixed.unresolved,[]);
 assert.deepEqual(fixed.errors,[]);
 assert.deepEqual(fixed.missing,[]);
 assert.equal(fixed.row.poids,'54');
 assert.equal(fixed.row.age,'37');
});
test('le logiciel ne reprend pas une durée de traitement d’une autre date',()=>{
 const [r]=compile({pharmacy:[{raw:{patient_code:second,derniere_dispensation:'2026-12-03',sexe:'F'}}],
  clinic:[],history:[{patient_code:second,derniere_dispensation:'2026-11-10',jours_dispenses:'30',regime:'TDF/3TC/DTG'}],
  month:12,year:2026,options,coerce:coerceRow});
 assert.ok(r.missing.includes('jours_dispenses'));
 assert.ok(r.missing.includes('regime'));
});

test('le modèle commun PNLS est reconnu côté clinique et pharmacie',async()=>{
 const header=COLUMNS.map(x=>x.label);
 const entry={code_ets:'12345',periode:'Dec-26',patient_code:patient,derniere_dispensation:'2026-12-15',jours_dispenses:30};
 sheets=[sheet('Patients',header,[COLUMNS.map(x=>entry[x.key])])];
 for(const kind of ['clinic','pharmacy']){
  const [record]=await parseOnvd(Buffer.from('fixture'),kind,2026,12);
  assert.equal(record.metadata.code_ets,'12345');
  assert.equal(record.metadata.periode,'Dec-26');
  assert.equal(record.raw.patient_code,patient);
 }
});
