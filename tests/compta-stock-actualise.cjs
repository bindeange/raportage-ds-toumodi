'use strict';
const assert=require('node:assert/strict');
const {timeline}=require('../account-reconciliation');
const {summarize}=require('../inventory-finance');
const entities=[1,2,3,4].map(id=>({id:String(id),name:'ESPC '+id}));
let next=0;
const ledger=[];
const entry=(entity_id,day,kind,amount,reversal=null)=>ledger.push({id:String(++next),entity_id:String(entity_id),day,kind,amount,reversal});
entry(1,'2024-12-01','OPEN_D',1000);
entry(1,'2025-01-10','PAYMENT',100); // Versement le jour du comptage, déjà valorisé.
entry(1,'2025-01-15','ORDER',400); // Avant le filtre Du mais après le comptage.
entry(1,'2025-01-20','PAYMENT',50);
entry(1,'2025-01-21','PAYMENT',30);
entry(1,'2025-01-22','PAYMENT',30,'5'); // Annulation : effet inverse.
entry(1,'2025-01-23','ADJUST_D',20);
entry(1,'2025-01-24','ADJUST_C',5);
entry(1,'2025-02-01','ORDER',9999); // Hors date de fin.
entry(2,'2024-12-01','OPEN_D',1000);
entry(2,'2025-01-20','PAYMENT',100); // Avant le dernier comptage de cet ESPC.
entry(2,'2025-01-30','PAYMENT',200);
entry(3,'2025-01-20','ORDER',500); // Compte présent sans inventaire.
const counts=[
 {id:'1',entity_id:'1',day:'2025-01-10',physical:700.25},
 {id:'2',entity_id:'2',day:'2025-01-25',physical:150},
 {id:'3',entity_id:'4',day:'2024-12-15',physical:0}, // Stock nul sans solde d'ouverture.
];
const snapshot=JSON.stringify({ledger,counts});
const get=from=>summarize(timeline(entities,ledger,counts,from,'2025-02-01'),from);
const result=get('2025-01-20');
assert.equal(result.structures[0].physical_updated,1065.25);
assert.equal(result.structures[0].theoretical,1265);
assert.equal(result.structures[1].physical_updated,-50); // Ne pas masquer une anomalie par zéro.
assert.equal(result.structures[2].physical_updated,null);
assert.equal(result.structures[3].physical_updated,0);
assert.equal(result.totals.physical,850.25);
assert.equal(result.totals.physical_updated,1015.25);
assert.equal(result.coverage.physical_updated,3);
assert.equal(result.structures[0].gap,-199.75); // Le dernier écart reste conservé.
assert.equal(get('2025-01-31').totals.physical_updated,result.totals.physical_updated);
assert.equal(get('2025-01-01').totals.physical_updated,result.totals.physical_updated);
assert.equal(summarize(timeline(entities,[],[],'2025-01-01','2025-02-01'),'2025-01-01').totals.physical_updated,null);
assert.equal(JSON.stringify({ledger,counts}),snapshot);
console.log('Stocks actualisés : dates propres aux ESPC, mouvements avant filtre, jour du comptage, annulations, corrections, zéro, absence, montants négatifs et décimales validés.');
