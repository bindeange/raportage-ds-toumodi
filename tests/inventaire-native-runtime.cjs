'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('inventaire/mobile.html','utf8').split('<script>')[1].split('</script>')[0];
let native=null,jobs=[],reject=false;const credentials={},storage={},nodes={};
const reply=value=>JSON.stringify({ok:true,value}),bridge={
 runtimeVersion:()=> '5.1',contentFingerprint:s=>require('node:crypto').createHash('sha256').update(s).digest('hex'),loadState:()=>reply(native?JSON.stringify(native):''),storageHealth:()=>reply({backupAt:1,schema:1,recovery:false}),secret:()=>reply(''),setSecret:()=>reply(true),
 commitState(raw,rawJobs){if(reject)return JSON.stringify({ok:false,error:'disk full'});const data=JSON.parse(raw);for(const [owner,a] of Object.entries(data.deviceAuth||{}))if(a.token){credentials[owner]={...a};delete a.token}if(data.oms)delete data.oms.token;native=data;for(const job of JSON.parse(rawJobs)){const old=jobs.find(j=>j.key===job.key);if(!old||old.fingerprint!==job.fingerprint){jobs=jobs.filter(j=>j.key!==job.key).concat({...job,status:'QUEUED',attempts:0,progress:{}})}}return reply({ok:true})},
 getDeviceAuth:owner=>reply(credentials[owner]?JSON.stringify(credentials[owner]):''),putDeviceAuth:(owner,raw)=>{credentials[owner]=JSON.parse(raw);return reply(true)},nativeJobs:owner=>reply(JSON.stringify(jobs.filter(j=>j.owner===owner)))
};
const element=id=>nodes[id]??={value:'',insertAdjacentHTML(){},remove(){}};
const legacy={users:[{n:'Alice',r:'admin',h:'local'}],sess:[{id:'ready',user:'Alice',structureName:'Centre',str:'x',prog:'CMU',date:'2025-01-01',val:1,lines:[{id:'a',ic:'p',name:'Produit',lot:'LOT1',q:2.5,pv:120.5},{id:'b',ic:'p',name:'Produit',lot:'LOT2',q:0,pv:0}]},{id:'draft',user:'Alice',lines:[]}],cat:{p:{districtId:'00000000-0000-4000-8000-000000000001',cip:'001',dci:'Produit',prog:'CMU',prix:120.5,unit:'Boîte',lots:{}}},bc:{'001':'p'},str:[{id:'x',districtId:'1',nom:'Centre'}],deviceAuth:{Alice:{token:'invdev_fictif',user:{id:1,role:'ADMIN'}}},oms:{token:'',store:''}};
storage.inv=JSON.stringify(legacy);storage['inv-active-user']='Alice';
const ctx={window:{InventaireAndroid:bridge},InventaireAndroid:bridge,navigator:{onLine:false},document:{getElementById:id=>element('#'+id),querySelector:id=>id==='.md'?null:element(id),querySelectorAll:()=>[]},localStorage:{getItem:k=>storage[k]??null,setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]},sessionStorage:{getItem:()=>null,setItem(){}},crypto:require('node:crypto').webcrypto,console,alert(){},confirm:()=>true};
vm.createContext(ctx);vm.runInContext(source,ctx);
assert.equal(vm.runInContext('NativeRuntime.recovery()',ctx),'');assert.equal(storage.inv,undefined);assert.equal(credentials.Alice.token,'invdev_fictif');assert(!JSON.stringify(native).includes('invdev_fictif'));assert(!storage['inv-v4-recovery'].includes('invdev_fictif'));
assert.equal(native.sess[0].lines[0].pv,120.5);assert.equal(native.sess[0].lines[1].q,0);assert.equal(jobs.length,1);assert.equal(jobs[0].key,'ready');
const id=jobs[0].inventory.id,fingerprint=jobs[0].fingerprint;assert.equal(jobs[0].inventory.expected_revision,null);
vm.runInContext('save();save()',ctx);assert.equal(jobs.length,1);assert.equal(jobs[0].inventory.id,id);
jobs[0]={...jobs[0],status:'RECEIVED',receivedAt:1000,progress:{inventory:{inventory_id:id,sync_revision:1},receivedAt:1000}};
vm.runInContext('NativeRuntime.applyResults();save()',ctx);assert.equal(vm.runInContext('S.sess[0].sy',ctx),1);assert.equal(jobs[0].fingerprint,fingerprint);
reject=true;assert.throws(()=>vm.runInContext('S.sess[0].lines[0].q=9;save()',ctx),/disk full/);assert.equal(native.sess[0].lines[0].q,2.5);
reject=false;vm.runInContext("S.sess=Array.from({length:250},(_,i)=>({id:'batch-'+i,user:'Alice',structureName:'Centre',str:'x',prog:'CMU',date:'2025-01-01',val:1,lines:[{id:'line-'+i,ic:'p',name:'Produit',lot:'L'+i,q:1,pv:100}]}));save()",ctx);assert.equal(jobs.filter(j=>j.key.startsWith('batch-')).length,250);
console.log('Android runtime : migration vérifiée, secrets séparés, deux lots, zéro, file hors ligne, identifiants stables, accusé serveur et échec atomique validés.');

vm.runInContext("S.billingDocuments.push({id:'receipt-test',user:'Alice',receipt:{id:'receipt-test',kind:'CLIENT_RECEIPT',entity:'2',amount:100,day:'2026-01-01',payer:'Test',collector:'Alice'}});save();save()",ctx);
assert.equal(jobs.filter(j=>j.key==='receipt:receipt-test').length,1);const receiptJob=jobs.find(j=>j.key==='receipt:receipt-test');assert.equal(receiptJob.owner,'Alice');assert.equal(receiptJob.inventory,undefined);
Object.assign(receiptJob,{status:'RECEIVED',receivedAt:2000,progress:{receipt:{id:'receipt-test',number:'REC-DS-0000001'},receivedAt:2000}});vm.runInContext('NativeRuntime.applyResults();save()',ctx);assert.equal(native.billingDocuments[0].result.number,'REC-DS-0000001');
reject=true;assert.throws(()=>vm.runInContext("S.billingDocuments.push({id:'receipt-fail',user:'Alice',receipt:{id:'receipt-fail'}});save()",ctx),/disk full/);assert.equal(vm.runInContext("S.billingDocuments.find(d=>d.id==='receipt-fail').nativeQueuedFingerprint",ctx),undefined);assert.equal(native.billingDocuments.length,1);
console.log('Reçus Android : file distincte, propriétaire, rejeu stable, accusé serveur conservé et échec local vérifiés.');

reject=false;
bridge.sharedReceipts=()=>reply([{id:'a'.repeat(64),name:'recu-test.pdf',text:'NPSP\nDate : 20/01/2026\nMontant : 300 FCFA\nReference : BANK-PDF-1\nTransaction reussie',created:1}]);
bridge.claimSharedReceipt=(owner,id)=>reply({id,name:'recu-test.pdf',text:'NPSP\nDate : 20/01/2026\nMontant : 300 FCFA\nReference : BANK-PDF-1\nTransaction reussie'});
vm.runInContext("stockSheet=html=>{window.lastReceiptSheet=html};reviewSupplierReceipt('a'.repeat(64));",ctx);
assert.match(ctx.window.lastReceiptSheet,/Vérifier le versement/);assert.equal(jobs.filter(j=>j.receipt?.kind==='SUPPLIER_PAYMENT').length,0,'Receiving or reviewing a PDF does not book a payment');
for(const [name,value] of Object.entries({'supplier-amount':'300','supplier-day':'2026-01-20','supplier-reference':'BANK-PDF-1','supplier-beneficiary':'NPSP','supplier-currency':'XOF','supplier-status':'PENDING','supplier-method':'VIREMENT','supplier-invoice':'FAC-TEST','supplier-memo':''}))element('#'+name).value=value;
element('#supplier-confirm').checked=true;
vm.runInContext("validateSupplierReceipt('a'.repeat(64))",ctx);assert.match(element('#supplier-error').textContent,/paiement réussi/);assert.equal(jobs.filter(j=>j.receipt?.kind==='SUPPLIER_PAYMENT').length,0);
element('#supplier-status').value='COMPLETED';vm.runInContext("validateSupplierReceipt('a'.repeat(64))",ctx);
assert.equal(jobs.filter(j=>j.receipt?.kind==='SUPPLIER_PAYMENT').length,1);const supplierJob=jobs.find(j=>j.receipt?.kind==='SUPPLIER_PAYMENT');assert.equal(supplierJob.receipt.source_id,'a'.repeat(64));assert.equal(supplierJob.owner,'Alice');assert.equal(supplierJob.receipt.attachment,undefined,'PDF bytes stay in native storage, outside state backups');
vm.runInContext("validateSupplierReceipt('a'.repeat(64))",ctx);assert.equal(jobs.filter(j=>j.receipt?.kind==='SUPPLIER_PAYMENT').length,1);
console.log('Partage PDF : examen sans écriture, paiement en attente refusé, validation explicite et file persistante sans doublon vérifiés.');
