'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const URL=process.env.TEST_DATABASE_URL;
test('Catalogue CMU et Recouvrables : migration, import atomique et conservation des comptages', {skip:!URL}, async t=>{
 const express=require('express'),{Pool}=require('pg'),{installInventoryApi}=require('./inventory-api');
 const pool=new Pool({connectionString:URL});let server;
 t.after(async()=>{server?.close();await pool.end()});
 await pool.query(`
 CREATE TABLE familles(id bigint PRIMARY KEY,nom_famille text NOT NULL);
 CREATE TABLE medicaments(id bigint PRIMARY KEY,famille_id bigint,dci text,unite_comptage text,code1 text,code2 text,code3 text,code4 text,code5 text,cmm_theorique numeric);
 CREATE TABLE cmm_structures(code_structure text,medicament_id bigint,valeur_cmm_theorique numeric);
 CREATE TABLE entites(id bigint PRIMARY KEY,code_structure text,role text);
 CREATE TABLE inventory_programs(id bigserial PRIMARY KEY,name text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),updated_by bigint);
 INSERT INTO inventory_programs(name) VALUES('Médicaments essentiels'),('Recouvrables'),('CMU');
 INSERT INTO familles VALUES(1,'Médicaments essentiels'),(2,'Recouvrables'),(3,'CMU');
 INSERT INTO medicaments(id,famille_id,dci,unite_comptage,code1) VALUES
 (10,1,'R1','Boîte','00123'),(11,2,'R2','Boîte','00456'),(12,3,'C1','Boîte','00123'),(13,3,'C2 sans code','Boîte',NULL);
 `);
 const start=async()=>{
  const app=express();app.use(express.json({limit:'12mb'}));app.use((req,_res,next)=>{req.clinicalActor={id:1,role:req.headers['x-role']||'ADMIN',nom_entite:'ESPC test'};next()});
  installInventoryApi(app,pool);
  server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s))});
 };
 const call=async(path,method='GET',body,role='ADMIN')=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/inventory'+path,{method,headers:{'Content-Type':'application/json','x-role':role},body:body?JSON.stringify(body):undefined});
  const data=await r.json();return {status:r.status,data};
 };
 await start();
 let programs=(await call('/programs')).data.programs;
 assert.ok(programs.filter(p=>p.name==='CMU').length===1);
 assert.ok(programs.filter(p=>p.name==='Recouvrables').length===1);
 assert.equal(programs.find(p=>p.name==='Recouvrables').product_count,2);
 assert.equal(programs.find(p=>p.name==='CMU').product_count,2);
 assert.equal(programs.some(p=>p.name==='Médicaments essentiels'),false);
 assert.equal((await call('/programs','POST',{name:'Médicaments essentiels'})).status,409);
 let cat=await call('/catalog');assert.equal(cat.status,200,JSON.stringify(cat.data));
 let products=cat.data.products;
 const rec=products.find(p=>p.name==='R1'),cmu=products.find(p=>p.name==='C1');
 assert.equal(rec.cip,'00123');assert.equal(cmu.cip,'00123');assert.notEqual(rec.id,cmu.id);
 assert.equal(rec.program_name,'Recouvrables');assert.equal(cmu.program_name,'CMU');
 assert.equal(products.find(p=>p.name==='C2 sans code').cip,'');
 // Les deux articles portant le même CIP n'ont pas été écrasés, même avec un code-barres unique.
 assert.equal([rec,cmu].filter(p=>p.barcodes.includes('00123')).length,1);
 const items=[{cip:'00123',program_name:'CMU',name:'C1 actualisé'},{cip:'03000',program_name:'Médicaments essentiels',name:'R3',unit:'Boîte',barcode_details:[{code:'B03000'}]}];
 assert.equal((await call('/catalog/import','POST',{mode:'add',items},'USER')).status,403);
 const preview=await call('/catalog/import','POST',{mode:'add',items});assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.added,1);assert.equal(preview.data.updated,1);
 assert.equal(preview.data.after.CMU,2);assert.equal(preview.data.after.Recouvrables,3);
 const applied=await call('/catalog/import','POST',{mode:'add',items,token:preview.data.token,apply:true});assert.equal(applied.status,200,JSON.stringify(applied.data));
 products=(await call('/catalog')).data.products;
 assert.equal(products.find(p=>p.id===rec.id).name,'R1');assert.equal(products.find(p=>p.id===cmu.id).name,'C1 actualisé');assert.equal(products.length,5);
 // Modification groupée atomique : uniquement DCI, unité et prix, sans toucher aux CIP/programmes.
 const a=products.find(p=>p.id===rec.id),b=products.find(p=>p.id===cmu.id);
 const expected=p=>({name:p.name,unit:p.unit,unit_price_fcfa:Number(p.unit_price_fcfa)});
 const edit=[{id:a.id,name:'R1 ajusté',unit:'Flacon',unit_price_fcfa:100,expected:expected(a)},{id:b.id,name:b.name,unit:'Comprimé',unit_price_fcfa:50,expected:expected(b)}];
 assert.equal((await call('/catalog/articles/bulk','POST',{items:edit},'USER')).status,403);
 let bulk=await call('/catalog/articles/bulk','POST',{items:edit});assert.equal(bulk.status,200,JSON.stringify(bulk.data));assert.equal(bulk.data.updated,2);
 const edited=(await call('/catalog')).data.products;
 assert.equal(edited.find(p=>p.id===rec.id).name,'R1 ajusté');assert.equal(edited.find(p=>p.id===rec.id).unit,'Flacon');
 assert.equal(Number(edited.find(p=>p.id===cmu.id).unit_price_fcfa),50);assert.equal(edited.find(p=>p.id===cmu.id).cip,'00123');
 assert.equal(edited.find(p=>p.id===cmu.id).program_name,'CMU');assert.deepEqual(edited.find(p=>p.id===rec.id).barcodes,a.barcodes);
 assert.equal((await call('/catalog/articles/bulk','POST',{items:edit})).status,409,'un autre enregistrement rend les anciennes valeurs obsolètes');
 const invalid=[{id:rec.id,name:'Ne pas enregistrer',unit:'Boîte',unit_price_fcfa:1,expected:expected(edited.find(p=>p.id===rec.id))},{id:cmu.id,name:'Invalide',unit:'X',unit_price_fcfa:-1,expected:expected(edited.find(p=>p.id===cmu.id))}];
 assert.equal((await call('/catalog/articles/bulk','POST',{items:invalid})).status,400);
 assert.equal((await call('/catalog')).data.products.find(p=>p.id===rec.id).name,'R1 ajusté');

 // Une ligne de comptage historique conserve ses valeurs même si le produit est retiré.
 const inv=randomUUID(),line=randomUUID();
 await pool.query("INSERT INTO inventories(id,structure,inventory_date) VALUES($1,'ESPC test',CURRENT_DATE)",[inv]);
 await pool.query("INSERT INTO inventory_lines(id,inventory_id,product_id,product_name,program_name,quantity,unit_price_fcfa) VALUES($1,$2,$3,'R1','Recouvrables',12,50)",[line,inv,rec.id]);
 // Mobile: same CIP in two programs, prices from the District only, barcode ownership protected.
 const mobile=await call('/mobile/catalog/sync','POST',{barcodes:[{product_id:rec.id,code:'MOBILE-R1',unit_price_fcfa:1},{product_id:cmu.id,code:'MOBILE-R1'},{product_id:randomUUID(),code:'DELETED'}],products:[{id:rec.id,unit_price_fcfa:1}]},'USER');
 assert.equal(mobile.status,200,JSON.stringify(mobile.data));
 assert.equal(mobile.data.added,1);assert.equal(mobile.data.conflicts.length,2);
 assert.equal(Number(mobile.data.products.find(p=>p.id===rec.id).unit_price_fcfa),100);
 assert.equal(Number(mobile.data.products.find(p=>p.id===cmu.id).unit_price_fcfa),50);
 assert.equal(mobile.data.products.find(p=>p.id===rec.id).barcode_details.some(b=>b.code==='MOBILE-R1'),true);
 assert.equal((await call('/mobile/catalog/sync','POST',{},'OTHER')).status,403);
 // Lots autonomes, codes de DCI et codes de LOT: synchronisation sans modifier les tarifs.
 const registered=await call('/mobile/catalog/sync','POST',{lots:[{product_id:cmu.id,lot_number:'L-2027',expiry_date:'2027-12-31'}],barcodes:[{product_id:cmu.id,code:'LOT-CMU-01',type:'LOT',lot_number:'L-2027',expiry_date:'2027-12-31'},{product_id:cmu.id,code:'DCI-CMU-01',type:'PRODUCT'}]},'USER');
 assert.equal(registered.status,200,JSON.stringify(registered.data));assert.equal(registered.data.added,2);assert.equal(registered.data.lots_added,1);
 const cm=registered.data.products.find(p=>p.id===cmu.id);
 assert.equal(Number(cm.unit_price_fcfa),50);assert.deepEqual(cm.lots,[{lot_number:'L-2027',expiry_date:'2027-12-31'}]);
 assert.equal(cm.barcode_details.find(b=>b.code==='LOT-CMU-01').type,'LOT');
 assert.equal(cm.barcode_details.find(b=>b.code==='LOT-CMU-01').lot_number,'L-2027');
 assert.equal(cm.barcode_details.find(b=>b.code==='DCI-CMU-01').type,'PRODUCT');
 const rejected=await call('/mobile/catalog/sync','POST',{lots:[{product_id:cmu.id,lot_number:'L-2027',expiry_date:'2028-12-31'}],barcodes:[{product_id:cmu.id,code:'LOT-CMU-01',type:'PRODUCT'}]},'USER');
 assert.equal(rejected.status,200);assert.equal(rejected.data.conflicts.length,1);assert.equal(rejected.data.lot_conflicts.length,1);
 assert.equal(rejected.data.products.find(p=>p.id===cmu.id).lots[0].expiry_date,'2027-12-31');
 assert.equal(rejected.data.products.find(p=>p.id===cmu.id).barcode_details.find(b=>b.code==='LOT-CMU-01').type,'LOT');
 assert.equal((await call('/mobile/catalog/sync','POST',{barcodes:[{product_id:cmu.id,code:'BAD',type:'LOT'}]},'USER')).status,400);
 assert.equal((await call('/mobile/catalog/sync','POST',{lots:[{product_id:cmu.id,lot_number:'INVALID',expiry_date:'2027-02-30'}]},'USER')).status,400);

 assert.equal(Number((await pool.query('SELECT unit_price_fcfa FROM inventory_lines WHERE id=$1',[line])).rows[0].unit_price_fcfa),50);
 const replaceItems=[{id:cmu.id,cip:'00123',program_name:'CMU',name:'C1 actualisé'}];
 const repl=await call('/catalog/import','POST',{mode:'replace',items:replaceItems});
 assert.equal(repl.status,200,JSON.stringify(repl.data));assert.equal(repl.data.removed,4);
 assert.equal((await call('/catalog/import','POST',{mode:'replace',items:replaceItems,apply:true,token:repl.data.token})).status,400);
 assert.equal((await call('/catalog')).data.products.length,5);
 const removed=await call('/catalog/import','POST',{mode:'replace',items:replaceItems,apply:true,token:repl.data.token,confirm_replace:true});
 assert.equal(removed.status,200,JSON.stringify(removed.data));
 assert.equal((await call('/catalog')).data.products.length,1);
 const old=(await pool.query('SELECT product_id,product_name,quantity::text,unit_price_fcfa::text FROM inventory_lines WHERE id=$1',[line])).rows[0];
 assert.equal(old.product_id,null);assert.equal(old.product_name,'R1');assert.equal(Number(old.quantity),12);assert.equal(Number(old.unit_price_fcfa),50);
 await new Promise(r=>server.close(r));await start();
 assert.equal((await call('/catalog')).data.products.length,1,'les articles supprimés ne reviennent pas après redémarrage');
 programs=(await call('/programs')).data.programs;assert.equal(programs.some(p=>p.name==='Médicaments essentiels'),false);
 // Création réservée à l'administrateur et réessais sans doublon, prix central préservé.
 const article={id:randomUUID(),cip:'00123',name:'Nouveau recouvrable',program_name:'Recouvrables',unit:'Boîte',unit_price_fcfa:125};
 assert.equal((await call('/articles/create','POST',{article},'USER')).status,403);
 const ac=await call('/articles/create','POST',{article});assert.equal(ac.status,200,JSON.stringify(ac.data));assert.equal(ac.data.created,true);
 const repeat=await call('/articles/create','POST',{article});assert.equal(repeat.status,200);assert.equal(repeat.data.created,false);
 const same=await call('/articles/create','POST',{article:{...article,id:randomUUID()}});assert.equal(same.data.article.id,article.id);
 assert.equal((await call('/articles/create','POST',{article:{...article,id:randomUUID(),unit_price_fcfa:999}})).status,409);
 const draft={id:randomUUID(),structure:'ESPC test',date:'2026-12-21',agent:'Test',validated:true,expected_revision:null,lines:[{id:randomUUID(),productId:article.id,productName:article.name,unit:article.unit,programName:'Recouvrables',lot:'A',expiry:'2027-12-31',quantity:4,unitPriceFcfa:125}]};
 const first=await call('/inventories/sync','POST',{inventory:draft});assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.sync_revision,'1');
 const retry=await call('/inventories/sync','POST',{inventory:draft});assert.equal(retry.status,200,JSON.stringify(retry.data));assert.equal(retry.data.sync_revision,'1');
 const changed={...draft,lines:[{...draft.lines[0],quantity:5}]};
 assert.equal((await call('/inventories/sync','POST',{inventory:changed})).status,409);
 const updated=await call('/inventories/sync','POST',{inventory:{...changed,expected_revision:'1'}});assert.equal(updated.status,200,JSON.stringify(updated.data));assert.equal(updated.data.sync_revision,'2');
 const another={...draft,id:randomUUID(),structure:'AUTRE ESPC',lines:[{...draft.lines[0],id:randomUUID()}]};
 assert.equal((await call('/inventories/sync','POST',{inventory:another},'USER')).status,403);
 assert.equal((await call('/inventories/sync','POST',{inventory:another})).status,200);
 // Validation depuis le PC, contrôle de version, prix et absence de doublons.
 const pending={...draft,id:randomUUID(),date:new Date().toISOString().slice(0,10),validated:false,lines:[{...draft.lines[0],id:randomUUID(),lot:'LOT-PC',quantity:3}]};
 const received=await call('/inventories/sync','POST',{inventory:pending});assert.equal(received.status,200,JSON.stringify(received.data));
 const validate='/inventories/'+pending.id+'/validate';
 assert.equal((await call(validate,'POST',{expected_revision:1,complete:true},'USER')).status,403);
 assert.equal((await call(validate,'POST',{expected_revision:1,complete:false})).status,400);
 assert.equal((await call(validate,'POST',{expected_revision:2,complete:true})).status,409);
 const valid=await call(validate,'POST',{expected_revision:1,complete:true});assert.equal(valid.status,200,JSON.stringify(valid.data));assert.equal(valid.data.sync_revision,'2');
 assert.equal((await call(validate,'POST',{expected_revision:1,complete:true})).data.already,true);
 const checked=(await call('/inventories/'+pending.id)).data.inventory;assert.equal(checked.validated,true);assert.equal(Number(checked.lines[0].quantity),3);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM inventory_audit WHERE object_key=$1 AND action='validate'",[pending.id])).rows[0].n,1);
 const noPrice={...pending,id:randomUUID(),lines:[{...pending.lines[0],id:randomUUID(),unitPriceFcfa:0}]};
 assert.equal((await call('/inventories/sync','POST',{inventory:noPrice})).status,200);
 assert.equal((await call('/inventories/'+noPrice.id+'/validate','POST',{expected_revision:1,complete:true})).status,400);
 const pull=await call('/inventories/pull?limit=25','GET',undefined,'USER');assert.equal(pull.status,200,JSON.stringify(pull.data));
 assert.ok(pull.data.inventories.every(i=>i.structure==='ESPC test'));
 assert.equal(Number(pull.data.inventories.find(i=>i.id===draft.id).lines[0].quantity),5);
 assert.equal((await call('/inventories/'+another.id,'GET',undefined,'USER')).status,404);
 const page=await call('/inventories/pull?summary=1&limit=1');assert.equal(page.status,200,JSON.stringify(page.data));assert.ok(page.data.next_cursor);assert.equal(page.data.inventories[0].lines,undefined);
 const next=await call('/inventories/pull?summary=1&limit=1&cursor='+page.data.next_cursor);assert.equal(next.status,200);assert.notEqual(page.data.inventories[0].id,next.data.inventories[0].id);

});
