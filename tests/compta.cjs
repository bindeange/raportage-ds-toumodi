'use strict';
const {Pool}=require('pg'),assert=require('node:assert/strict');
const pool=new Pool(),routes={};
const app={get:(p,f)=>routes[p]=f,post:(p,f)=>routes[p]=f};
const base='/api/inventory/accounts',admin={id:'9',role:'ADMIN'},user={id:'1',role:'USER'},other={id:'2',role:'USER'};
async function call(path,actor,data,status=200){
 let result,code=200;
 const res={set(){},status(n){code=n;return this},json(d){result=d}};
 await routes[base+path]({clinicalActor:actor,query:data,body:data},res);
 assert.equal(code,status,JSON.stringify(result));return result;
}
const request={year:'2025',entity:'1'};
async function run(){
 await pool.query(`CREATE TABLE entites(id bigint primary key,nom_entite text,role text);
 INSERT INTO entites VALUES(1,'Centre A','USER'),(2,'Centre B','USER'),(3,'CSR Yobouékro','USER'),(4,'ICCM Angonda','USER'),(5,'CSU Angonda','USER'),(6,'CSR Autre','USER'),(9,'District','ADMIN');
 CREATE TABLE inventories(id uuid primary key,structure text,inventory_date date,agent text,validated boolean,updated_at timestamptz);
 CREATE TABLE inventory_lines(id uuid primary key,inventory_id uuid,program_name text,quantity numeric,unit_price_fcfa numeric);
 INSERT INTO inventories VALUES('00000000-0000-4000-8000-000000000001','Centre A','2025-04-01','Agent',true,now());
 INSERT INTO inventory_lines VALUES(gen_random_uuid(),'00000000-0000-4000-8000-000000000001','MI',5,150);
 `);
 require('../structure-accounting').installAccounting(app,pool,Promise.resolve());
 const row={entity:'1',day:'2025-02-01',amount:1000,kind:'ORDER',fund:'MI',reference:'BC-1'};
 for(const path of ['/entry','/value','/reverse'])await call(path,user,row,403);
 await call('',other,request,403);
 await call('/entry',admin,{...row,amount:-1},400);
 await call('/entry',admin,{...row,day:'2024-12-10',amount:100});
 await call('/entry',admin,row);
 await call('/entry',admin,row,409);
 await call('/entry',admin,{...row,kind:'PAYMENT',amount:400});
 await call('/entry',admin,{...row,kind:'SALE',amount:550,cost:350});
 await call('/entry',admin,{...row,fund:'CMU',amount:250});
 await call('/entry',admin,{...row,fund:'CMU',kind:'SALE',amount:50});
 const first=await call('',admin,request);
 const f=first.entities[0].funds;
 assert.deepEqual(f.MI,{opening:100,orders:1000,payments:400,balance:700,sales:550,costs:350,missing:0,margin:200});
 assert.equal(f.CMU.balance,250);assert.equal(f.CMU.margin,null);
 const i=first.counts[0];assert.equal(Number(i.mi),700);
 const val={...i,entity:'1',inventory:i.id,scope:'MI',physical:9999,theoretical:99};
 await call('/value',admin,{...val,entity:'2'},400);
 await call('/value',admin,val);
 await call('/entry',admin,{...row,day:'2025-12-01',reference:'BC-2',amount:20});
 let check=await call('',admin,request);
 assert.equal(+check.history[0].physical,750);assert.equal(+check.history[0].theoretical,700);
 assert.equal(+check.counts[0].mi,700);
 const payment=check.entries.find(x=>x.kind==='PAYMENT');
 const undo={entity:'1',entry:payment.id,reason:'Correction'};
 await call('/reverse',admin,undo);await call('/reverse',admin,undo,409);
 await call('/value',admin,val,409);
 check=await call('',admin,request);
 assert.equal(+check.history[0].theoretical,700);
 assert.equal(+check.counts[0].mi,1100);
 const mine=await call('',user,{year:'2025'});
 assert.equal(mine.entities.length,1);assert.equal(mine.entities[0].funds.MI.balance,1120);
 assert(mine.entries.some(x=>x.reference==='BC-1'));assert(mine.entries.every(x=>!('memo' in x)&&!('actor' in x)&&!('payer' in x)));assert(!mine.entries.some(x=>x.kind==='SALE'));assert(!mine.history&&!mine.counts&&!('sales' in mine.entities[0].funds.MI));
 assert.equal((await call('',other,{year:'2025'})).entries.length,0);
 assert.equal((await call('',admin,{year:'2026',entity:'1'})).entities[0].funds.MI.opening,1120);
 assert.equal((await call('',admin,{year:'2025'})).entities.length,5);
 // Simulations du suivi continu, sur une deuxième structure fictive.
 const re='/reconciliation',b={entity:'2',fund:'MI',kind:'ORDER',day:'2025-01-02',amount:900000,reference:'B-1'};
 await call('/entry',admin,b);
 const manual=(day,physical)=>call(re+'/bulk',admin,{entity:'2',reason:'Inventaire fictif',rows:[{source:'new',day,physical,note:'Test'}]});
 await manual('2025-01-10',850000);
 await call('/entry',admin,{...b,day:'2025-02-02',amount:200000,reference:'B-2'});
 await call('/entry',admin,{...b,day:'2025-02-05',kind:'PAYMENT',amount:100000,reference:'B-P1'});
 await manual('2025-02-10',950000);
 let r=await call(re,admin,{year:'2025',entity:'2'});
 assert.equal(r.detail.balance,1000000);assert.deepEqual(r.detail.rows.filter(x=>x.type==='count').map(x=>[x.theoretical,x.gap,x.variation]),[[900000,-50000,null],[1000000,-50000,0]]);
 assert.equal(r.detail.rows.find(x=>x.reference==='B-2').gap,-50000);
 assert.equal((await call(re+'/quote',other,{day:'2025-03-01'})).quotes[0].balance,1000000);
 await call(re+'/quote',user,{entity:'2',day:'2025-03-01'},403);
 await pool.query(`INSERT INTO inventories VALUES('00000000-0000-4000-8000-000000000002','Centre B','2025-03-01','Agent',true,now());
 INSERT INTO inventory_lines VALUES(gen_random_uuid(),'00000000-0000-4000-8000-000000000002','Recouvrables',93,10000);`);
 const fin={entity:'2',inventory:'00000000-0000-4000-8000-000000000002',complete:true,payment:20000,receipt:'B-P2',expected:1000000};
 await call(re+'/finalize',other,fin,403);
 await call(re+'/finalize',admin,{...fin,expected:999999},409);
 const final=await call(re+'/finalize',admin,fin);
 assert.equal(final.physical,930000);assert.equal(final.theoretical,980000);assert.equal(final.gap,-50000);
 assert.equal((await call(re+'/finalize',admin,fin)).already,true);
 r=await call(re,admin,{year:'2025',entity:'2'});
 assert.equal(r.detail.balance,980000);assert.equal(r.detail.last.gap,-50000);assert.equal(r.detail.last.variation,0);
 assert.equal(r.detail.rows.filter(x=>x.reference==='B-P2').length,1);
 const rank=await call(re,admin,{year:'2025'});assert.equal(rank.ranking[0].id,'2');
 const read=await call(re,other,{year:'2025'});assert.equal(read.ranking.length,1);assert(!('id' in read.detail.rows[0]));assert(!('reference' in read.detail.rows[0]));
 const edits=r.detail.rows.filter(x=>x.type==='ledger'&&['B-1','B-2'].includes(x.reference)).map(x=>({...x,source:'ledger',amount:x.amount+1000}));
 const bulk={entity:'2',reason:'Correction fictive groupée',rows:edits};
 await call(re+'/bulk',other,bulk,403);
 await call(re+'/bulk',admin,{...bulk,rows:[edits[0],{...edits[1],revision:'999'}]},409);
 assert.equal((await call(re,admin,{year:'2025',entity:'2'})).detail.balance,980000);
 assert.equal((await call(re+'/bulk',admin,bulk)).saved,2);
 assert.equal((await call(re,admin,{year:'2025',entity:'2'})).detail.last.gap,-52000);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM ds_recon_audit WHERE reason='Correction fictive groupée'")).rows[0].n,2);
 // Inventaires déjà transmis (sans second appel finalize) : rattrapage automatique.
 const yob='00000000-0000-4000-8000-000000000003';
 await pool.query(`INSERT INTO inventories VALUES
 ('${yob}','csr Yobouekro','2025-06-15','Agent',true,now()),
 ('00000000-0000-4000-8000-000000000004','ICCM Angonda','2025-07-01','Agent',true,now()),
 ('00000000-0000-4000-8000-000000000005','CSR Yobouékro','2025-07-01','Agent',false,now()),
 ('00000000-0000-4000-8000-000000000006','CSR Yobouékro','2025-08-01','Agent',true,now()),
 ('00000000-0000-4000-8000-000000000007','CSR Yobouékro','2025-09-01','Agent',true,now()),
 ('00000000-0000-4000-8000-000000000008','CSR Autre','2025-06-15','Agent',true,now());
 INSERT INTO inventory_lines VALUES
 (gen_random_uuid(),'${yob}','Médicaments essentiels et recouvrables',10,7000),
 (gen_random_uuid(),'${yob}','MI',10,2000),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000004','MI',10,20),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000005','MI',10,5),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000006','MI',10,0),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000007','MI',1,20),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000007','CMU',1,20),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000008','Recouvrables',1,500);
 `);
 const yr={entity:'3',year:'2025'},yobUser={id:'3',role:'USER'},iccm={id:'4',role:'USER'};
 // Aucun solde ne doit être inventé quand le journal n'est pas initialisé.
 let y=await call(re,admin,yr);
 assert.equal(y.detail.last.physical,90000);assert.equal(y.detail.last.gap,null);
 await call('/entry',admin,{...row,entity:'3',amount:110000,reference:'Y-1'});
 await call('/entry',admin,{...row,entity:'3',kind:'PAYMENT',amount:10000,reference:'Y-P1',day:'2025-06-15'});
 // Ce reçu est antérieur au comptage du même jour dans ce jeu fictif.
 await pool.query("UPDATE ds_ledger SET recorded=(SELECT updated_at-interval '1 second' FROM inventories WHERE id=$1) WHERE reference='Y-P1'",[yob]);
 y=await call(re,admin,yr);
 const tx=y.detail.rows.filter(x=>x.type==='count');
 assert.equal(tx.length,1);assert.equal(tx[0].source,'transmitted');assert.equal(tx[0].inventory_id,yob);
 assert.deepEqual([tx[0].physical,tx[0].theoretical,tx[0].gap],[90000,100000,-10000]);
 assert.equal((await call(re,yobUser,{year:'2025'})).detail.last.physical,90000);
 assert.equal((await call(re,admin,yr)).detail.rows.filter(x=>x.type==='count').length,1);
 assert.equal((await call('',admin,yr)).counts.length,4);
 const ranks=await call(re,admin,{year:'2025'});
 assert(!ranks.ranking.some(x=>x.id==='4'||x.name.includes('ICCM')));
 assert.equal(ranks.ranking.find(x=>x.id==='5').physical,null);
 assert(!(await call('',admin,{year:'2025'})).entities.some(x=>x.id==='4'));
 assert(!(await call(re+'/quote',admin,{day:'2025-06-15'})).quotes.some(x=>x.id==='4'));
 await call('',admin,{year:'2025',entity:'4'},404);
 await call(re,iccm,{year:'2025'},404);
 await call(re+'/finalize',admin,{entity:'3',inventory:yob,complete:true,payment:2000,receipt:'Y-P2',expected:100000});
 y=await call(re,admin,yr);
 assert.equal(y.detail.rows.filter(x=>x.type==='count').length,1);
 assert.equal(y.detail.last.source,'count');assert.equal(y.detail.last.theoretical,98000);assert.equal(y.detail.last.gap,-8000);
 // Une correction manuelle auditée remplace la source automatique, sans doublon.
 const otherYr={entity:'6',year:'2025'};
 const transmitted=(await call(re,admin,otherYr)).detail.last;
 const edit={entity:'6',reason:'Correction automatique test',rows:[{...transmitted,physical:600}]};
 await call(re+'/bulk',admin,{...edit,rows:[{...edit.rows[0],revision:'obsolete'}]},409);
 await call(re+'/bulk',admin,edit);
 const corrected=(await call(re,admin,otherYr)).detail;
 assert.equal(corrected.rows.length,1);assert.equal(corrected.last.physical,600);assert.equal(corrected.last.source,'count');
 // Saisie directe d'un PV manuel, avec protection contre le double envoi.
 const manualValue={entity:'3',request:'12345678-1234-4234-8234-123456789abc',day:'2025-12-01',physical:81234.50,reference:'PV-001',note:'Comptage manuel test',complete:true};
 await call(re+'/manual',yobUser,manualValue,403);
 await call(re+'/manual',admin,{...manualValue,complete:false},400);
 assert.equal((await call(re+'/manual',admin,manualValue)).saved,true);
 assert.equal((await call(re+'/manual',admin,manualValue)).already,true);
 await call(re+'/manual',admin,{...manualValue,physical:999},409);
 await call(re+'/manual',admin,{...manualValue,request:'22345678-1234-4234-8234-123456789abc'},409);
 y=await call(re,admin,yr);assert.equal(y.detail.last.physical,81234.50);assert.equal(y.detail.last.gap,-16765.50);
 assert.equal(y.detail.rows.filter(x=>x.type==='count').length,2);
 console.log('Inventaires transmis, prix manquants, CMU, normalisation, ICCM, absence de doublons et finalisation vérifiés.');

 console.log('Rapprochement : écart persistant, versement avant inventaire, droits, classement, corrections atomiques et idempotence vérifiés.');
 console.log('PostgreSQL OK : droits, soldes, reports, valorisations, corrections, ventes et marge.');
 const paymentForm={entity:'2',fund:'MI',kind:'RECEIPT',amount:1750,day:'2025-12-31',key:require('node:crypto').randomUUID(),payer:'Versant',collector:'Agent'};
 await call('/entry',user,paymentForm,403);
 await call('/entry',admin,{...paymentForm,payer:''},400);
 const created=await call('/entry',admin,paymentForm);
 assert.match(created.numbers[0],/^REC-DS-/);
 assert.deepEqual((await call('/entry',admin,paymentForm)).numbers,created.numbers);
 const selection={entity:'2',year:'2025'};
 const readPayment=async()=>(await call('/receipts',admin,selection)).receipts.find(x=>x.reference===created.numbers[0]);
 await call('/receipts',other,selection,403);
 const handoff={entity:'2',payment:(await readPayment()).id,stage:1,sender:'Agent',recipient:'Caissier',reference:'B1'};
 await call('/remit',admin,{...handoff,stage:2},400);
 await call('/remit',admin,handoff);
 await call('/remit',admin,handoff,409);
 await call('/remit',admin,{...handoff,stage:2,sender:'Caissier',recipient:'Banque',reference:'B2'});
 assert.equal((await readPayment()).transfers.length,2);
 await call('/reverse',admin,{entity:'2',entry:handoff.payment,reason:'Test'},400);
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());