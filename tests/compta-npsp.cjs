'use strict';
// Tests sur PostgreSQL de test uniquement. Aucun envoi réel à l'IA.
const assert=require('node:assert/strict'),{Pool}=require('pg');
const pool=new Pool(),routes={},base='/api/inventory/accounts',admin={id:'9',role:'ADMIN'},user={id:'1',role:'USER'};
async function call(path,actor,input={},method='GET',expected=200){
 let status=200,result;
 await routes[method+' '+base+path]({clinicalActor:actor,query:input,body:input},{set(){},status(n){status=n;return this},json(v){result=v}});
 assert.equal(status,expected,JSON.stringify(result));return result;
}
(async()=>{
 await pool.query(`CREATE TABLE entites(id bigint primary key,nom_entite text,role text);
 INSERT INTO entites VALUES(1,'ESPC test','USER'),(9,'District','ADMIN');
 CREATE TABLE inventories(id uuid primary key,structure text,inventory_date date,agent text,validated boolean,updated_at timestamptz);
 CREATE TABLE inventory_lines(id uuid primary key,inventory_id uuid,program_name text,quantity numeric,unit_price_fcfa numeric);`);
 require('../structure-accounting').installAccounting({get:(p,h)=>routes['GET '+p]=h,post:(p,h)=>routes['POST '+p]=h},pool,Promise.resolve());
 for(const actor of [null,user]){
  await call('/district',actor,{day:'2025-12-31'},'GET',403);
  await call('/npsp',actor,{},'GET',403);
  await call('/npsp',actor,{},'POST',403);
  await call('/npsp/ia',actor,{},'POST',403);
 }
 await call('/district',admin,{day:'2025-12-31'});
 const opening={rows:[{day:'2025-01-01',kind:'CAISSE_OPEN',piece:'CAISSE-TEST-2025',amount:5000}]};
 assert.equal((await call('/district',admin,opening,'POST')).added,1);
 assert.equal((await call('/district',admin,opening,'POST')).added,0);
 const invoice={bl:'BL01-REC-2512-1055',fac:'FAC2512-4529',date_bl:'2025-12-01',date_fac:'2025-12-01',brut:10000,remise:8,net:9200,
  lignes:[{code:'MED-TEST',designation:'Article fictif',lot:'LOT-TEST',peremption:'2028-01-31',quantite:10,unite:'Boîte',prix_achat:1000,prix_vente:1200,barcode:'3400930001234'}]};
 await call('/npsp',admin,{...invoice,bl:'incorrect'},'POST',400);
 assert.equal((await call('/npsp',admin,invoice,'POST')).added,1);
 assert.equal((await call('/npsp',admin,invoice,'POST')).added,0);
 const list=await call('/npsp',admin);
 assert.equal(list.factures.length,1);assert.equal(list.factures[0].releve,true);
 assert.deepEqual(list.factures[0].data.lignes,invoice.lignes);
 const supplier=await call('/district',admin,{day:'2025-12-31'});
 assert.equal(supplier.summary.invoices,9200);assert.equal(supplier.summary.due,9200);assert.equal(supplier.summary.received,5000);
 const originalFetch=global.fetch,oldKey=process.env.ANTHROPIC_API_KEY;
 delete process.env.ANTHROPIC_API_KEY;
 let requests=0;
 global.fetch=async(url,options)=>{requests++;assert.equal(url,'https://api.anthropic.com/v1/messages');const body=JSON.parse(options.body);assert.equal(body.messages[0].content[0].source.media_type,'image/png');return {ok:true,json:async()=>({content:[{text:JSON.stringify(invoice)}]})}};
 try{
  await call('/npsp/ia',admin,{type:'image/png',data:'ZmljdGlm'},'POST',400);
  await call('/npsp/ia',admin,{key:'cle-fictive-test',type:'text/plain',data:'ZmljdGlm'},'POST',400);
  const read=await call('/npsp/ia',admin,{key:'cle-fictive-test',type:'image/png',data:'ZmljdGlm'},'POST');
  assert.deepEqual(read.facture,invoice);assert.equal(requests,1);
  global.fetch=async()=>({ok:true,json:async()=>({content:[{text:'Réponse sans JSON'}]})});
  await call('/npsp/ia',admin,{key:'cle-fictive-test',type:'image/png',data:'ZmljdGlm'},'POST',502);
 }finally{global.fetch=originalFetch;if(oldKey==null)delete process.env.ANTHROPIC_API_KEY;else process.env.ANTHROPIC_API_KEY=oldKey}
 console.log('NPSP : droits, saisie, données de lot/prix/code conservées, réimport sans doublon, échéance et transport IA simulé validés.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());
