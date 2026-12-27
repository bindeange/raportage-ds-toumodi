'use strict';
const assert=require('node:assert/strict');
const {timeline}=require('../account-reconciliation');
const {summary}=require('../district-accounting');
const entities=[{id:'1',name:'ESPC test'}];
const rows=[];let sequence=0;
const add=(day,kind,amount,reversal=null)=>rows.push({id:String(++sequence),entity_id:'1',day,kind,amount,reversal});
const counts=[];
const count=(day,physical)=>counts.push({id:String(counts.length+1),entity_id:'1',day,physical});
const state=()=>timeline(entities,rows,counts,'2026-01-01','2027-01-01')[0];
const check=(stock,debt,balance)=>{const s=state();assert.deepEqual([s.stock,s.debt,s.balance],[stock,debt,balance]);assert.equal(s.stock+s.debt,s.balance);return s};
add('2026-01-01','OPEN_D',100000);count('2026-01-02',90000);
check(90000,10000,100000);
add('2026-01-03','PAYMENT',6000);check(90000,4000,94000);
add('2026-01-04','PAYMENT',9000);check(85000,0,85000);
add('2026-01-05','ORDER',20000);check(105000,0,105000);
count('2026-01-06',103000);check(103000,2000,105000);
count('2026-01-07',103000);check(103000,2000,105000); // Pas de double dette au comptage suivant.
add('2026-01-08','RETURN',3000);check(100000,2000,102000);
add('2026-01-09','PAYMENT',112000);check(0,-10000,-10000);
add('2026-01-10','ORDER',4000);check(0,-6000,-6000);
add('2026-01-11','ORDER',10000);check(4000,0,4000);
add('2026-01-12','RETURN',5000);check(-1000,0,-1000); // Anomalie de stock, sans avoir fictif.
const immutable=JSON.stringify({entities,rows,counts});state();assert.equal(JSON.stringify({entities,rows,counts}),immutable);
const sameDay=timeline(entities,[
 {id:'1',entity_id:'1',day:'2026-12-01',kind:'ORDER',amount:100000,observed:'2026-12-01T08:00:00Z'},
 {id:'2',entity_id:'1',day:'2026-12-01',kind:'PAYMENT',amount:15000,observed:'2026-12-01T11:00:00Z'}
],[{id:'1',entity_id:'1',day:'2026-12-01',physical:90000,observed:'2026-12-01T10:00:00Z'}],'2026-01-01','2027-01-01')[0];
assert.deepEqual([sameDay.stock,sameDay.debt,sameDay.balance],[85000,0,85000]);
const ops=[
 {day:'2026-01-01',kind:'REPORT',amount:100000},
 {day:'2026-12-01',kind:'BL',amount:20000},
 {day:'2026-12-02',kind:'BL',amount:30000},
 {day:'2026-12-15',kind:'VERSEMENT',amount:20000},
 {day:'2026-12-15',kind:'AVOIR',amount:4000},
 {day:'2026-12-15',kind:'CHARGE',amount:1000},
 {day:'2026-12-15',kind:'BL',amount:999,cancelled:'2026-12-16'},
 {day:'2027-01-01',kind:'VERSEMENT',amount:99999},
];
const cash=[{day:'2026-12-01',amount:50000}];
assert.equal(summary(ops,cash,'2026-12-30').due,0);
const supplier=summary(ops,cash,'2026-12-31');
assert.equal(supplier.due,20000);assert.equal(supplier.rate,20);
assert.equal(supplier.toJustify,29000);assert.equal(supplier.balance,126000);
assert.equal(summary([{day:'2026-01-01',kind:'CAISSE_OPEN',amount:5000}],[],'2026-12-31').received,5000);
assert.equal(summary([],[],'2026-12-31').rate,null);
assert.equal(summary([{day:'2024-01-30',kind:'BL',amount:100}],[],'2024-02-28').due,0);
assert.equal(summary([{day:'2024-01-30',kind:'BL',amount:100}],[],'2024-02-29').due,100);
console.log('Règles : base physique, dette prioritaire, avoir avant commande, retour sans dette, absence de double écart, échéance exacte de 30 jours et taux fournisseur vérifiés.');
