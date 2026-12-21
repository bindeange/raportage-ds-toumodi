'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {canonicalProgram,planImport}=require('./inventory-catalog');
const XLSX=require('./inventaire/xlsx.min.js');
const id1='00000000-0000-4000-8000-000000000001', id2='00000000-0000-4000-8000-000000000002';
const rec={id:id1,cip:'00123',name:'Médicament R',unit:'Boîte',program_name:'Médicaments essentiels',unit_price_fcfa:'25',mois_conditionnement:'3',barcode_details:[{code:'B1',type:'PRODUCT',factor:'1',label:'',lot_number:null,expiry_date:null}]};
const cmu={id:id2,cip:'00123',name:'Médicament CMU',unit:'Boîte',program_name:'CMU',unit_price_fcfa:'20',mois_conditionnement:'1',barcode_details:[]};
const state={products:[rec,cmu],programs:[]};

test('canonisation: familles CMU et Recouvrables, sans créer Médicaments essentiels',()=>{
 assert.equal(canonicalProgram('MÉDICAMENTS ESSENTIELS / RECOUVRABLES'),'Recouvrables');
 assert.equal(canonicalProgram('Médicament essentiel'),'Recouvrables');
 assert.equal(canonicalProgram('Médicaments CMU'),'CMU');
 assert.equal(canonicalProgram('PNLP'),'PNLP');
});
test('CIP partagé : les deux programmes ne fusionnent pas',()=>{
 const r=planImport('add',[{cip:'00123',program_name:'CMU',name:'CMU actualisé'},{cip:'00123',program_name:'Médicaments essentiels',name:'R actualisé'}],state);
 assert.deepEqual(r.records.map(x=>x.id),[id2,id1]);
 assert.equal(r.summary.added,0);assert.equal(r.summary.updated,2);
 assert.equal(r.summary.after.CMU,1);assert.equal(r.summary.after.Recouvrables,1);
 assert.equal(r.records[1].mois_conditionnement,3);
 assert.equal(r.records[1].barcode_details[0].code,'B1');
});
test('remplacement explicite : les produits absents sont listés, pas désactivés',()=>{
 const r=planImport('replace',[{cip:'00123',program_name:'CMU',name:cmu.name}],state);
 assert.deepEqual(r.remove,[id1]);assert.equal(r.summary.removed,1);
 assert.equal(r.summary.unchanged,1);
 assert.equal(planImport('add',[{cip:'00123',program_name:'CMU',name:cmu.name}],state).summary.removed,0);
});
test('un CIP ambigu, un code-barres déjà lié ou un fichier vide bloquent le remplacement',()=>{
 assert.throws(()=>planImport('replace',[{cip:'00123',name:'X'}],state),/ambigu/);
 assert.throws(()=>planImport('add',[{cip:'00123',program_name:'CMU',name:'X',barcode_details:[{code:'B1'}]}],state),/déjà attribué/);
 assert.throws(()=>planImport('replace',[],state),/vide/);
 assert.throws(()=>planImport('add',[{cip:'00123',program_name:'CMU',name:'X'},{cip:'00123',program_name:'CMU',name:'Y'}],state),/Doublon/);
});
test('lecture et export Excel réels : feuille CMU séparée, zéro initial, article sans code-barres, contrôle CIP',()=>{
 const code=fs.readFileSync('inventaire/bureau.js','utf8');
 const block=code.slice(code.indexOf('/* Excel :'),code.indexOf('let importMode='));
 const programs=[{id:1,name:'Recouvrables'},{id:2,name:'CMU'}];
 const products=[{...rec,program_id:1,program_name:'Recouvrables'},{...cmu,program_id:2}];
 const ctx=vm.createContext({XLSX,programs,products,window:{},typeOf:d=>String(d.type||'PRODUCT').toUpperCase()});
 vm.runInContext(block,ctx);
 const wb=XLSX.utils.book_new(),a=XLSX.utils.aoa_to_sheet([['Code CIP','DCI','Programme'],[123,'R','Médicaments essentiels']]);a.A2.z='00000';
 XLSX.utils.book_append_sheet(wb,a,'Articles');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['CIP','DCI'],['00123','C']]),'CMU');
 ctx.wb=XLSX.read(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
 const rows=vm.runInContext('parseCatalogue(wb)',ctx);
 assert.equal(rows.length,2);assert.equal(rows[0].cip,'00123');assert.equal(rows[0].program_name,'Recouvrables');assert.equal(rows[1].program_name,'CMU');
 const out=vm.runInContext('catalogueWorkbook()',ctx);
 const records=XLSX.utils.sheet_to_json(out.Sheets.Articles,{defval:''});
 assert.equal(records.length,2);assert.equal(records[1].cip,'00123');assert.equal(records[1].programme,'CMU');assert.equal(records[1].codes_barres,'');
 assert.ok(out.Sheets.Controle_CIP);
 ctx.out=out;
 assert.equal(vm.runInContext('parseCatalogue(out).length',ctx),2);
});
