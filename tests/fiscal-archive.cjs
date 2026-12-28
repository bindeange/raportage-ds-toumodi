'use strict';
const assert=require('node:assert/strict'),{Pool}=require('pg'),{randomUUID}=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const F=require('../fiscal-archive'),R=require('../account-reconciliation'),A=require('../billing-attachments');
const pool=new Pool(),routes={},app={get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f};
async function run(){
 await pool.query(`CREATE TABLE entites(id bigint PRIMARY KEY,nom_entite text,role text);INSERT INTO entites VALUES(1,'ESPC test','USER'),(9,'District test','ADMIN');
 CREATE TABLE inventory_programs(id bigserial PRIMARY KEY,name text);INSERT INTO inventory_programs(name) VALUES('Recouvrables'),('CMU');
 CREATE TABLE inventory_products(id uuid PRIMARY KEY,name text,unit text,program_id bigint,cip text,unit_price_fcfa numeric,updated_by bigint,updated_at timestamptz DEFAULT now());
 CREATE TABLE inventory_product_lots(product_id uuid,lot_number text,expiry_date date,updated_by bigint,PRIMARY KEY(product_id,lot_number));
 CREATE TABLE inventory_barcodes(barcode text PRIMARY KEY,product_id uuid,barcode_type text,lot_number text,expiry_date date,updated_by bigint);
 CREATE TABLE inventories(id uuid PRIMARY KEY,structure text,inventory_date date,agent text,validated boolean,updated_at timestamptz DEFAULT now());
 CREATE TABLE inventory_lines(id uuid PRIMARY KEY,inventory_id uuid REFERENCES inventories(id),program_name text,quantity numeric,unit_price_fcfa numeric);
 CREATE TABLE inventory_audit(event_id text PRIMARY KEY,recorded_at timestamptz DEFAULT now());`);
 await require('../billing-common').initialize(pool,()=>pool.query(require('../structure-accounting').schema));await F.migrate(pool);
 const product=randomUUID(),old=randomUUID(),latest=randomUUID();
 await pool.query("INSERT INTO inventory_products(id,name,unit,program_id,cip,unit_price_fcfa) VALUES($1,'Produit','UN',1,'001',1)",[product]);
 await pool.query("INSERT INTO inventory_barcodes VALUES('CODE-TEST',$1,'PRODUCT',NULL,NULL,9)",[product]);
 for(const [id,day,quantity] of [[old,'2024-12-15',200],[latest,'2025-12-15',500]]){await pool.query("INSERT INTO inventories(id,structure,inventory_date,agent,validated) VALUES($1,'ESPC test',$2,'Test',true)",[id,day]);await pool.query("INSERT INTO inventory_lines VALUES($1,$2,'Recouvrables',$3,1)",[randomUUID(),id,quantity]);}
 await pool.query(`INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor) VALUES
 (1,'MI','2025-01-01','ORDER',1000,'MI-OLD','',9),(1,'MI','2025-02-01','PAYMENT',300,'MI-PAY','',9),
 (1,'CMU','2025-01-01','ORDER',200,'CMU-OLD','',9),(1,'CMU','2025-02-01','PAYMENT',50,'CMU-PAY','',9),
 (1,'MI','2026-01-03','ORDER',100,'MI-NEW','',9),(1,'MI','2026-01-04','PAYMENT',50,'MI-NEW-PAY','',9),
 (1,'CMU','2026-01-04','PAYMENT',20,'CMU-NEW-PAY','',9);
 INSERT INTO ds_district_ops(day,kind,piece,amount,actor) VALUES
 ('2025-01-01','REPORT','RAN',400,9),('2025-02-01','BL','FAC-OLD',200,9),('2025-03-01','VERSEMENT','PAY-OLD',100,9),('2025-04-01','CHARGE','CASH-OLD',20,9),('2026-01-03','BL','FAC-NEW',80,9);`);
 await pool.query("INSERT INTO ds_recon_counts(entity_id,inventory_id,day,physical,actor) VALUES(1,$1,'2025-12-15',500,9)",[latest]);
 for(const [day,quantity] of [['2025-01-01',10],['2025-02-01',-2],['2026-01-03',-1]])await pool.query("INSERT INTO ds_district_stock_moves(document_id,line_no,product_id,lot,expiry,quantity,buy_price,sale_price,source_kind,source_ref,unit,fiscal_day) VALUES($1,0,$2,'LOT','2028-01-01',$3,5,10,'TEST','TEST','UN',$4)",[randomUUID(),product,quantity,day]);
 // Exercise real authorization, file bytes, idempotency, corruption, and metadata-only DB storage.
 const dir=process.env.ARCHIVE_TEST_DOCUMENT_DIR||await fs.mkdtemp(path.join(os.tmpdir(),'toumodi-pdf-test-'));await fs.mkdir(dir,{recursive:true});process.env.BILLING_DOCUMENT_DIR=dir;A.install(app,{pool,prepare:()=>Promise.resolve()});
 const payment=randomUUID(),file=randomUUID();await pool.query("INSERT INTO ds_billing_documents(id,kind,day,number,amount,body,request_hash,actor) VALUES($1,'SUPPLIER_PAYMENT','2025-03-01','VFN-TEST',100,'{}','test',9)",[payment]);
 const pdf=Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
 async function call(method,p,body,actor={role:'ADMIN',id:'9'}){let status=200,result;await routes[method+' /api/inventory/attachments'+p]({clinicalActor:actor,body,query:body,params:{id:file}},{set(){return this},type(){return this},status(n){status=n;return this},json(x){result=x},send(x){result=x}});return {status,result}}
 const input={id:file,document:payment,name:'Recu.pdf',data:pdf.toString('base64')};assert.equal((await call('POST','',input,{role:'USER',id:'1'})).status,403);assert.equal((await call('POST','',input)).status,200);assert((await call('POST','',input)).result.already);assert.equal((await call('POST','',{...input,data:Buffer.from('%PDF-1.4\nchanged\n%%EOF').toString('base64')})).status,409);assert.equal((await call('GET','/:id',{})).result.toString(),pdf.toString());
 assert.equal((await pool.query('SELECT count(*)::int n FROM ds_document_files')).rows[0].n,1);assert(!JSON.stringify((await pool.query('SELECT to_jsonb(f) j FROM ds_document_files f')).rows).includes(input.data));assert.throws(()=>A.pdf(Buffer.from('not-pdf').toString('base64')));
 const entities=[{id:'1',name:'ESPC test'}],before=(await R.readTimeline(pool,null,entities,'2026-01-01','2027-01-01'))[0];assert.equal(before.balance,750);assert.equal(before.stock,600);assert.equal(before.debt,150);
 assert.equal((await F.preflight(pool,2025)).already,false);const b=await F.bilan(pool,2025);assert.equal(b.district.balance,500);assert.equal(b.district.toJustify,180);assert.equal(b.stock[0].quantity,'8.000');
 if(process.env.ARCHIVE_FIXTURE_ONLY==='1'){console.log('Jeu de test annuel préparé.');return}
 const db=await pool.connect();try{await db.query('BEGIN');await assert.rejects(()=>F.purge(db,2025,{},b),/non vérifiées/);await db.query('ROLLBACK');await db.query('BEGIN');await F.purge(db,2025,{verified:true,manifest_sha256:'a'.repeat(64),local_database:'archive_test_restore'},b);await db.query('COMMIT')}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
 const after=(await R.readTimeline(pool,null,entities,'2026-01-01','2027-01-01'))[0];for(const k of ['balance','stock','debt','hasBalance'])assert.equal(after[k],before[k],k);assert.equal(after.last.day,before.last.day);assert.equal(after.last.physical,before.last.physical);
 assert.equal((await pool.query('SELECT sum(quantity)::text n FROM ds_district_stock_moves')).rows[0].n,'7.000');assert.equal((await pool.query('SELECT count(*)::int n FROM inventory_barcodes')).rows[0].n,1);assert.equal((await pool.query('SELECT count(*)::int n FROM inventory_lines')).rows[0].n,1);assert.equal((await pool.query('SELECT sum((CASE WHEN kind=\'OPEN_C\' OR kind=\'PAYMENT\' THEN -1 ELSE 1 END)*amount)::text n FROM ds_ledger WHERE fund=\'CMU\'')).rows[0].n,'130');
 assert((await F.preflight(pool,2025)).already);await assert.rejects(()=>F.assertOpen(pool,'2025-12-01'),/clôturé/);await assert.rejects(()=>pool.query("INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor) VALUES(1,'MI','2025-12-01','ORDER',1,'REPLAY','',9)"),/clôturé/);
 await assert.rejects(()=>pool.query("UPDATE inventories SET agent='Modified' WHERE id=$1",[latest]),/clôturé/);await pool.query("UPDATE inventory_barcodes SET barcode='CODE-UPDATED' WHERE barcode='CODE-TEST'");
 assert.equal((await call('GET','/:id',{})).status,410);
 await fs.rm(dir,{recursive:true,force:true});console.log('Archives : PDF privés et idempotents, bilan, stocks, soldes MI/CMU, dette, caisse, catalogue préservé et blocage des écritures clôturées vérifiés.');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());
