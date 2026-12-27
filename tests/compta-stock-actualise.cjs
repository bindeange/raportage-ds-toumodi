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
assert.equal(result.structures[0].theoretical,1120.25);
assert.equal(result.structures[0].due,1265);
assert.equal(result.structures[0].debt,144.75);
assert.equal(result.structures[1].theoretical,150);
assert.equal(result.structures[1].debt,550);
assert.equal(result.structures[2].theoretical,500);
assert.equal(result.structures[2].physical,null);
assert.equal(result.structures[3].theoretical,0);
assert.equal(result.structures[3].due,null);
assert.equal(result.totals.physical,850.25);
assert.equal(result.totals.theoretical,1770.25);
assert.equal(result.totals.due,2465);
assert.equal(result.totals.debt,694.75);
assert.equal(result.coverage.theoretical,4);
assert.equal(result.coverage.due,3);
assert.equal(result.structures[0].gap,-199.75); // Dernier constat, distinct de la dette après versements.
assert.equal(get('2025-01-31').totals.theoretical,result.totals.theoretical);
assert.equal(get('2025-01-01').totals.theoretical,result.totals.theoretical);
assert.equal(summarize(timeline(entities,[],[],'2025-01-01','2025-02-01'),'2025-01-01').totals.theoretical,null);
assert.equal(JSON.stringify({ledger,counts}),snapshot);
console.log('Stocks actualisés : dates propres aux ESPC, mouvements avant filtre, jour du comptage, annulations, corrections, zéro, absence, montants négatifs et décimales validés.');
