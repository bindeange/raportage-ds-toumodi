'use strict';
// Runs in an isolated CI PostgreSQL database, never a production database.
const assert=require('node:assert/strict');
const {Pool}=require('pg');
const {monthBounds,synchronize}=require('../delivery-msupply');
const {reconcileLocal,reconcileMsupplyLocal,lock}=require('../delivery-import');
const pool=new Pool();
const inv=(id,invoiceNumber,date,quantity,code='001')=>({id,invoiceNumber,status:'VERIFIED',date,otherParty:{code:'S1'},lines:{totalCount:1,nodes:[{id:'line-'+id,itemCode:code,numberOfPacks:quantity,packSize:1}]}});
const source=[inv('i1','101','2026-12-01',6),inv('i2','102','2026-12-31',8),inv('i3','103','2026-12-31',8),inv('i4','104','2026-12-31',8,'UNMAPPED')];
async function run(){
 await pool.query(`CREATE TABLE medicaments(id integer PRIMARY KEY,dci text,code1 text,code2 text,code3 text,code4 text,code5 text);
 CREATE TABLE entites(id integer PRIMARY KEY,nom_entite text,code_structure text,role text);
 CREATE TABLE livraisons_district(id integer PRIMARY KEY,code_structure text,code_med text,quantite_livree integer,mois integer,annee integer,num_facture text,date_livraison date,type_livraison text,reference_livraison text);
 INSERT INTO medicaments VALUES(1,'DCI','001','ALT',null,null,null);
 INSERT INTO entites VALUES(1,'CSU','S1','USER');
 INSERT INTO livraisons_district VALUES(1,'S1','ALT',6,12,2026,'101','2026-12-01','MENSUELLE',null),(2,'S1','001',3,11,2026,'090','2026-11-30','MENSUELLE',null);`);
 let result=await synchronize(pool,monthBounds('2026-12'),source);
 assert.equal(result.imported,2);assert.equal(result.covered,1);assert.equal(result.issueCount,1);
 const read=()=>pool.query('SELECT id,quantite_livree,num_facture,mois,reference_livraison FROM livraisons_district ORDER BY num_facture').then(x=>x.rows);
 let rows=await read();assert.equal(rows.length,4);assert.equal(rows.filter(row=>row.id<0).length,2);assert.equal(rows.filter(row=>row.mois===12).reduce((s,r)=>s+r.quantite_livree,0),22);
 result=await synchronize(pool,monthBounds('2026-12'),source);assert.equal(result.imported,2);rows=await read();assert.equal(rows.length,4);assert.equal(rows.filter(row=>row.mois===12).reduce((s,r)=>s+r.quantite_livree,0),22);
 // Later, the local server uploads the same invoice. Other same-day invoice stays intact.
 const c=await pool.connect();try{
 await c.query('BEGIN');await lock(c);
 const records=[{id:3,code_structure:'S1',code_med:'001',quantite_livree:8,mois:12,annee:2026,date_livraison:'2026-12-31',num_facture:'102',type_livraison:'MENSUELLE'}];
 await reconcileLocal(c,records);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM livraisons_district WHERE id<0')).rows[0].n,2);
 await c.query("INSERT INTO livraisons_district VALUES(3,'S1','001',8,12,2026,'102','2026-12-31','MENSUELLE',null)");
 await reconcileMsupplyLocal(c,records);await c.query('COMMIT');
 }catch(err){await c.query('ROLLBACK');throw err;}finally{c.release();}
 rows=await read();assert.equal(rows.length,4);assert.equal(rows.filter(row=>row.id<0).length,1);assert.equal(rows.find(row=>row.id<0).num_facture,'103');
 result=await synchronize(pool,monthBounds('2026-12'),source);assert.equal(result.imported,1);assert.equal(result.covered,2);assert.equal((await read()).length,4);
 // Invalid quantity or other server error leaves the old database unchanged.
 const before=await read();await pool.query('ALTER TABLE livraisons_district ADD CONSTRAINT test_limit CHECK(quantite_livree<100)');
 await assert.rejects(synchronize(pool,monthBounds('2026-12'),[...source,inv('i5','105','2026-12-15',100)]));assert.deepEqual(await read(),before);
 console.log('PostgreSQL : import mensuel, lots, répétition, conservation des mois et des factures, rapprochement local et rollback vérifiés.');
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>pool.end());
