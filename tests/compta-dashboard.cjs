'use strict';
require('./compta-stock-actualise.cjs');
const {Pool}=require('pg'),assert=require('node:assert/strict');
const pool=new Pool(),routes={},base='/api/inventory/accounts';
const admin={id:'9',role:'ADMIN'},user={id:'1',role:'USER'};
async function call(path,actor,input,status=200){
 let code=200,result;
 await routes[base+path]({clinicalActor:actor,query:input,body:input},{set(){},status(s){code=s;return this},json(v){result=v}});
 assert.equal(code,status,JSON.stringify(result));return result;
}
async function run(){
 await pool.query(`DROP TABLE IF EXISTS ds_recon_audit,ds_recon_counts,ds_valuations,ds_remittances,ds_ledger,inventory_lines,inventories,entites CASCADE;
 CREATE TABLE entites(id bigint primary key,nom_entite text,role text);
 INSERT INTO entites VALUES(1,'Centre A','USER'),(2,'Centre B','USER'),(3,'ICCM Centre A','USER'),(4,'Centre D','USER'),(9,'District','ADMIN');
 CREATE TABLE inventories(id uuid primary key,structure text,inventory_date date,agent text,validated boolean,updated_at timestamptz);
 CREATE TABLE inventory_lines(id uuid primary key,inventory_id uuid,program_name text,quantity numeric,unit_price_fcfa numeric);`);
 require('../structure-accounting').installAccounting({get:(p,h)=>routes[p]=h,post:(p,h)=>routes[p]=h},pool,Promise.resolve());
 const entry=async(entity,day,kind,amount,reference)=>call('/entry',admin,{entity,day,kind,amount,reference,fund:'MI'});
 await entry('1','2024-01-01','OPEN_D',1000,'A-OPEN');
 await entry('2','2024-01-01','OPEN_D',500,'B-OPEN');
 await entry('1','2025-01-15','PAYMENT',100,'A-P1');
 await entry('1','2025-01-20','PAYMENT',50,'A-P2');
 await entry('1','2025-01-28','PAYMENT',20,'A-P3');
 await entry('1','2025-02-02','ORDER',500,'A-FUTURE');
 // Une annulation compense le versement ; une vente ne diminue pas le solde financier.
 await entry('2','2025-01-21','PAYMENT',15,'B-UNDO');
 const undo=(await call('',admin,{entity:'2',year:'2025'})).entries.find(r=>r.reference==='B-UNDO');
 await call('/reverse',admin,{entity:'2',entry:undo.id,reason:'Test annulation'});
 await entry('2','2025-01-22','SALE',30,'B-SALE');
 const pv=(entity,day,physical)=>call('/reconciliation/bulk',admin,{entity,reason:'PV fictif',rows:[{source:'new',day,physical}]});
 await pv('1','2025-01-10',700);await pv('1','2025-02-20',1100);
 await pv('2','2025-01-12',800);await pv('4','2024-12-01',600);
 // Ni un comptage ICCM, ni un comptage sans prix, ni un brouillon ne remplace un PV complet.
 await pool.query(`INSERT INTO inventories VALUES
 ('00000000-0000-4000-8000-000000000001','ICCM Centre A','2025-01-30','ASC',true,now()),
 ('00000000-0000-4000-8000-000000000002','Centre D','2025-01-30','Agent',true,now()),
 ('00000000-0000-4000-8000-000000000003','Centre A','2025-01-31','Agent',false,now());
 INSERT INTO inventory_lines VALUES
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000001','MI',1,90000),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000002','MI',1,0),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000003','MI',1,99999);`);
 const entries=(await call('',admin,{entity:'1',year:'2025'})).entries;
 const payment=n=>entries.find(r=>r.reference==='A-P'+n).id;
 for(const n of [1,2,3]){
  await call('/remit',admin,{entity:'1',payment:payment(n),stage:1,sender:'Collecteur',recipient:'Caissier',reference:'DIST-'+n,day:'2025-01-29'});
 }
 await call('/remit',admin,{entity:'1',payment:payment(1),stage:2,sender:'Caissier',recipient:'NPSP',reference:'FOURN-1',day:'2025-01-30',destination:'SUPPLIER'});
 await call('/remit',admin,{entity:'1',payment:payment(2),stage:2,sender:'Caissier',recipient:'Banque',reference:'BANK-1',day:'2025-01-30',destination:'BANK'});
 // Ancienne remise sans catégorie/date : aucun fournisseur ni date ne sont inventés.
 await call('/remit',admin,{entity:'1',payment:payment(3),stage:2,sender:'Caissier',recipient:'NPSP',reference:'LEGACY'});
 const q={district:'toumodi',from:'2025-01-01',to:'2025-01-31'};
 await call('/dashboard',user,q,403);await call('/dashboard',null,q,403);
 await call('/dashboard',admin,{...q,district:'autre'},400);
 await call('/dashboard',admin,{...q,from:'2025-02-01'},400);
 await call('/dashboard',admin,{...q,to:'2025-02-30'},400);
 const d=await call('/dashboard',admin,q);
 assert.deepEqual(d.totals,{physical:2100,physical_updated:1930,theoretical:1330,payments:170,debt:300,credit:300,supplier:100});
 assert.deepEqual(d.coverage,{expected:3,physical:3,physical_updated:3,theoretical:2,reconciled:2,older:1,unqualified:1});
 assert.equal(d.structures.find(e=>e.id==='1').day,'2025-01-10');
 assert.equal(d.structures.find(e=>e.id==='1').physical_updated,530);
 assert.equal(d.structures.find(e=>e.id==='4').physical_updated,600);
 assert.equal(d.structures.find(e=>e.id==='4').theoretical,null);
 assert.equal(d.structures.find(e=>e.id==='4').debt,null);
 assert(!d.structures.some(e=>e.id==='3'));
 const legacy=d.transfers.find(t=>t.payment===payment(3));
 const edit={entity:'1',payment:legacy.payment,revision:legacy.revision,destination:'SUPPLIER',day:'2025-01-31',reason:'Bordereau contrôlé'};
 await call('/dashboard/remittance',user,edit,403);
 await call('/dashboard/remittance',admin,{...edit,entity:'2'},404);
 await call('/dashboard/remittance',admin,{...edit,day:'2025-01-28'},400);
 await call('/dashboard/remittance',admin,{...edit,revision:'999'},409);
 await call('/dashboard/remittance',admin,edit);
 await call('/dashboard/remittance',admin,edit,409);
 const after=await call('/dashboard',admin,q);
 assert.equal(after.totals.supplier,120);assert.equal(after.coverage.unqualified,0);
 assert.equal(after.totals.theoretical,d.totals.theoretical);assert.equal(after.totals.payments,d.totals.payments);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM ds_recon_audit WHERE target=$1",['remittance:'+payment(3)])).rows[0].n,1);
 const feb=await call('/dashboard',admin,{...q,from:'2025-02-01',to:'2025-02-28'});
 assert.equal(feb.totals.supplier,0);assert.equal(feb.totals.payments,0);
 assert.equal(feb.structures.find(e=>e.id==='1').physical,1100);
 assert.equal(feb.structures.find(e=>e.id==='1').physical_updated,1100);
 assert.equal(feb.totals.physical_updated,2500);
 assert.equal(feb.totals.debt,230); // Solde 1330 après livraison, stock 1100.
 const endDay=await call('/dashboard',admin,{...q,from:'2025-01-31'});
 assert.equal(endDay.totals.physical_updated,1930);
 assert.equal(endDay.totals.supplier,20);assert.equal(endDay.totals.payments,0);
 console.log('Tableau de bord : périodes, soldes, écarts, ICCM, couverture, fournisseur/banque, autorisations et audit validés.');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());

