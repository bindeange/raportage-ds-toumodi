'use strict';
const {randomUUID}=require('node:crypto');
const schema=`CREATE TABLE IF NOT EXISTS ds_fiscal_years(
 year integer PRIMARY KEY CHECK(year BETWEEN 2000 AND 2099),closed_at timestamptz NOT NULL DEFAULT now(),
 manifest_sha256 text NOT NULL,local_database text NOT NULL,summary jsonb NOT NULL);
 REVOKE ALL ON ds_fiscal_years FROM PUBLIC;`;
const fail=(m,status=409)=>Object.assign(Error(m),{status});
const boundary=y=>{if(!Number.isInteger(y)||y<2000||y>=new Date().getUTCFullYear())throw fail('Choisissez un exercice entièrement terminé.');return (y+1)+'-01-01'};
async function readable(db,day){if(process.env.ARCHIVE_READ_ONLY!=='1'&&typeof day==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(day)&&(await db.query('SELECT 1 FROM ds_fiscal_years WHERE year>=extract(year FROM $1::date)::int LIMIT 1',[day])).rowCount)throw fail('Exercice archivé : consultez le bilan annuel ou la base Linux Mint.',410);}
async function assertOpen(db,day){if((await db.query('SELECT 1 FROM ds_fiscal_years WHERE year>=extract(year FROM $1::date)::int LIMIT 1',[day])).rowCount)throw fail('Exercice clôturé : consultez les archives locales.');}
const dated={inventories:'inventory_date',ds_ledger:'posted',ds_district_ops:'day',ds_recon_counts:'day',ds_valuations:'inventory_day',ds_sub_split:'day',ds_npsp:'@invoice',ds_npsp_statements:'day',ds_npsp_statement_lines:'day',ds_billing_documents:'day',ds_district_stock_moves:'fiscal_day',ds_document_files:'day',inventory_lines:'@line'};
async function migrate(db){
 await db.query(schema);await db.query(`ALTER TABLE ds_ledger ADD COLUMN IF NOT EXISTS carry_year integer;
 ALTER TABLE inventories ADD COLUMN IF NOT EXISTS archival_baseline boolean NOT NULL DEFAULT false;
 ALTER TABLE ds_district_stock_moves ADD COLUMN IF NOT EXISTS fiscal_day date;
 UPDATE ds_district_stock_moves m SET fiscal_day=COALESCE((SELECT d.day FROM ds_billing_documents d WHERE d.id=m.document_id),
 (SELECT (n.data->>'date_bl')::date FROM ds_npsp n WHERE n.document_id=m.document_id),m.recorded::date) WHERE fiscal_day IS NULL;
 CREATE OR REPLACE FUNCTION ds_fiscal_guard() RETURNS trigger LANGUAGE plpgsql AS $guard$
 DECLARE r jsonb; d date; i integer;
 BEGIN
  IF current_setting('toumodi.archive_maintenance',true)='on' THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  FOR i IN 1..2 LOOP
   r:=CASE WHEN i=1 AND TG_OP<>'INSERT' THEN to_jsonb(OLD) WHEN i=2 AND TG_OP<>'DELETE' THEN to_jsonb(NEW) ELSE NULL END;
   IF r IS NULL THEN CONTINUE; END IF;
   IF TG_ARGV[0]='@line' THEN SELECT inventory_date INTO d FROM inventories WHERE id=(r->>'inventory_id')::uuid;
   ELSIF TG_ARGV[0]='@invoice' THEN d:=(r->'data'->>'date_bl')::date;
   ELSE d:=(r->>TG_ARGV[0])::date; END IF;
   IF EXISTS(SELECT 1 FROM ds_fiscal_years WHERE year>=extract(year FROM d)::int) THEN RAISE EXCEPTION 'Exercice clôturé : consultez les archives locales.'; END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END $guard$;`);
 for(const [table,field] of Object.entries(dated))await db.query(`DROP TRIGGER IF EXISTS ds_closed_year ON ${table};CREATE TRIGGER ds_closed_year BEFORE INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION ds_fiscal_guard('${field}')`);
}
async function preflight(db,year){
 const next=boundary(year);
 if((await db.query('SELECT 1 FROM ds_fiscal_years WHERE year=$1',[year])).rowCount)return {already:true};
 if((await db.query('SELECT 1 FROM ds_fiscal_years WHERE year>$1',[year])).rowCount)throw fail('Un exercice plus récent est déjà clôturé.');
 const checks=[
  ["SELECT 1 FROM ds_npsp WHERE (data->>'date_bl')::date<$1 AND (NOT posted OR NOT stock_posted) LIMIT 1",'Des BL anciens sont encore en brouillon ou en attente de réception.'],
  ['SELECT 1 FROM inventories WHERE inventory_date<$1 AND NOT validated LIMIT 1','Des inventaires anciens ne sont pas validés.'],
  ["SELECT 1 FROM ds_remittances a JOIN ds_ledger l ON l.id=a.payment WHERE l.posted<$1 AND a.stage=1 AND NOT EXISTS(SELECT 1 FROM ds_remittances b WHERE b.payment=a.payment AND b.stage=2) LIMIT 1",'Des remises anciennes sont encore en transit.'],
  ['SELECT 1 FROM ds_ledger a JOIN ds_ledger b ON b.id=a.reversal WHERE a.posted>=$1 AND b.posted<$1 LIMIT 1','Une annulation traverse la clôture : vérification comptable requise.'],
  ['SELECT 1 FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment WHERE l.posted<$1 AND m.posted>=$1 LIMIT 1','Une remise fournisseur traverse la clôture.'],
  ['SELECT 1 FROM ds_recon_counts c JOIN ds_ledger l ON l.id=c.payment_entry_id WHERE c.day>=$1 AND l.posted<$1 LIMIT 1','Un rapprochement traverse la clôture.'],
  ['SELECT 1 FROM ds_npsp_statement_lines l JOIN ds_npsp_statements s ON s.id=l.statement_id WHERE s.day<$1 AND l.day>=$1 LIMIT 1','Un relevé contient des lignes du prochain exercice.']
 ];
 for(const [sql,message] of checks)if((await db.query(sql,[next])).rowCount)throw fail(message);
 return {already:false,next};
}
async function bilan(db,year){
 const next=boundary(year),from=year+'-01-01',end=year+'-12-31';
 const entities=(await db.query("SELECT id::text,nom_entite AS name FROM entites e WHERE "+require('./account-reconciliation').accountingEntity('e')+' ORDER BY id')).rows;
 const accounts=await require('./account-reconciliation').readTimeline(db,null,entities,from,next);
 const funds=(await db.query(`SELECT entity_id::text,fund,sum((CASE WHEN reversal IS NULL THEN 1 ELSE -1 END)*(CASE WHEN kind IN ('ORDER','OPEN_D','ADJUST_D') THEN amount WHEN kind IN ('PAYMENT','OPEN_C','ADJUST_C','RETURN') THEN -amount ELSE 0 END))::text AS balance FROM ds_ledger WHERE posted<$1 GROUP BY entity_id,fund ORDER BY entity_id,fund`,[next])).rows;
 const ops=(await db.query('SELECT *,day::text FROM ds_district_ops WHERE day<$1',[next])).rows;
 const remittances=(await db.query("SELECT m.posted::text AS day,l.amount FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment WHERE m.stage=2 AND m.destination='SUPPLIER' AND l.fund='MI' AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) AND NOT EXISTS(SELECT 1 FROM ds_district_ops o WHERE o.source_remittance=m.payment AND o.cancelled IS NULL) AND m.posted<$1",[next])).rows;
 ops.push(...remittances.map(r=>({...r,kind:'VERSEMENT'})));
 const cash=(await db.query("SELECT posted::text AS day,amount FROM ds_ledger l WHERE kind='PAYMENT' AND fund='MI' AND reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger r WHERE r.reversal=l.id) AND posted<$1",[next])).rows;
 const district=require('./district-accounting').summary(ops,cash,end);
 const latest=(kind)=>ops.filter(o=>!o.cancelled&&o.kind===kind).map(o=>o.day).sort().at(-1)||'2000-01-01';
 const supplierStart=latest('REPORT'),cashStart=latest('CAISSE_OPEN');
 district.balance=Math.round(ops.filter(o=>!o.cancelled&&o.day>=supplierStart).reduce((n,o)=>n+Number(o.amount)*(['REPORT','BL','ADJUST_D'].includes(o.kind)?1:['VERSEMENT','AVOIR','ADJUST_C'].includes(o.kind)?-1:0),0)*100)/100;
 district.toJustify=Math.round((cash.filter(c=>c.day>=cashStart).reduce((n,c)=>n+Number(c.amount),0)+ops.filter(o=>!o.cancelled&&o.day>=cashStart).reduce((n,o)=>n+Number(o.amount)*(o.kind==='CAISSE_OPEN'?1:['VERSEMENT','CHARGE'].includes(o.kind)?-1:0),0))*100)/100;
 const stock=(await db.query(`SELECT product_id::text,lot,expiry::text,unit,sum(quantity)::text AS quantity,max(buy_price)::text AS buy_price,max(sale_price)::text AS sale_price FROM ds_district_stock_moves WHERE fiscal_day<$1 GROUP BY product_id,lot,expiry,unit HAVING sum(quantity)<>0 ORDER BY product_id,lot,expiry,unit`,[next])).rows;
 return {year,from,to:end,next,accounts:accounts.map(({rows,...a})=>a),funds,district,stock};
}
async function purge(db,year,proof,summary){
 const next=boundary(year);if(!/^[a-f0-9]{64}$/.test(proof.manifest_sha256)||!proof.local_database||!proof.verified)throw fail('Restauration locale et pièces PDF non vérifiées.');
 await db.query("SELECT set_config('toumodi.archive_maintenance','on',true)");
 // Keep the latest complete inventory per structure and programme as the live stock reference.
 await db.query(`CREATE TEMP TABLE archive_keep ON COMMIT DROP AS SELECT DISTINCT id FROM (
 SELECT DISTINCT ON(i.structure,l.program_name) i.id FROM inventories i JOIN inventory_lines l ON l.inventory_id=i.id WHERE i.validated AND i.inventory_date<$1 ORDER BY i.structure,l.program_name,i.inventory_date DESC,i.updated_at DESC,i.id DESC) s`,[next]);
 await db.query('UPDATE inventories SET archival_baseline=true WHERE id IN(SELECT id FROM archive_keep)');
 await db.query('DELETE FROM ds_sub_payer WHERE entry_id IN(SELECT id FROM ds_ledger WHERE posted<$1)',[next]);
 await db.query('DELETE FROM ds_remittances WHERE payment IN(SELECT id FROM ds_ledger WHERE posted<$1)',[next]);
 await db.query('DELETE FROM ds_recon_counts WHERE day<$1',[next]);await db.query('DELETE FROM ds_valuations WHERE inventory_day<$1',[next]);
 await db.query('DELETE FROM ds_sub_split WHERE day<$1',[next]);
 await db.query('DELETE FROM inventory_lines WHERE inventory_id IN(SELECT id FROM inventories WHERE inventory_date<$1 AND id NOT IN(SELECT id FROM archive_keep))',[next]);
 await db.query('DELETE FROM inventories WHERE inventory_date<$1 AND id NOT IN(SELECT id FROM archive_keep)',[next]);
 await db.query('DELETE FROM ds_npsp_statement_lines WHERE day<$1',[next]);await db.query('DELETE FROM ds_npsp_statements WHERE day<$1',[next]);
 await db.query("DELETE FROM ds_npsp WHERE COALESCE(NULLIF(data->>'date_fac',''),data->>'date_bl')::date<$1",[next]);await db.query('DELETE FROM ds_billing_documents WHERE day<$1',[next]);
 await db.query('DELETE FROM ds_district_ops WHERE day<$1',[next]);
 // Remove reversals first, so the journal's self-reference cannot block deletion.
 await db.query('DELETE FROM ds_ledger WHERE posted<$1 AND reversal IS NOT NULL',[next]);await db.query('DELETE FROM ds_ledger WHERE posted<$1',[next]);
 await db.query('DELETE FROM ds_district_stock_moves WHERE fiscal_day<$1',[next]);
 await db.query('DELETE FROM ds_billing_audit WHERE recorded<$1::date',[next]);await db.query('DELETE FROM ds_recon_audit WHERE recorded<$1::date',[next]);await db.query('DELETE FROM inventory_audit WHERE recorded_at<$1::date',[next]);
 for(const f of summary.funds){const n=Number(f.balance);if(!Number.isSafeInteger(n)||Math.abs(n)>999999999999)throw fail('Solde de report hors limites.');if(n)await db.query('INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor,carry_year) VALUES($1,$2,$3,$4,$5,$6,$7,0,$8)',[f.entity_id,f.fund,next,n>0?'OPEN_D':'OPEN_C',Math.abs(n),'CLOTURE-'+year+'-'+f.entity_id+'-'+f.fund,'Report annuel vérifié',year]);}
 for(const [kind,n] of [['REPORT',summary.district.balance],['CAISSE_OPEN',summary.district.toJustify]])if(n)await db.query('INSERT INTO ds_district_ops(day,kind,piece,label,amount,actor) VALUES($1,$2,$3,$4,$5,0)',[next,kind,'CLOTURE-'+year+'-'+kind,'Report annuel vérifié',n]);
 const doc=randomUUID();for(let i=0;i<summary.stock.length;i++){const s=summary.stock[i];await db.query(`INSERT INTO ds_district_stock_moves(document_id,line_no,product_id,lot,expiry,quantity,buy_price,sale_price,source_kind,source_ref,unit,fiscal_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'OPEN',$9,$10,$11)`,[doc,i,s.product_id,s.lot,s.expiry,s.quantity,s.buy_price,s.sale_price,'CLOTURE-'+year,s.unit,next]);}
 await db.query('UPDATE ds_document_files SET archived_year=$1 WHERE day<$2 AND archived_year IS NULL',[year,next]);
 await db.query('INSERT INTO ds_fiscal_years(year,manifest_sha256,local_database,summary) VALUES($1,$2,$3,$4)',[year,proof.manifest_sha256,proof.local_database,JSON.stringify(summary)]);
}
function install(app,{pool,prepare}){app.get('/api/inventory/archives',async(req,res)=>{res.set('Cache-Control','no-store');try{if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice)throw fail('Accès District requis.',403);await require('./billing-common').initialize(pool,prepare);const years=(await pool.query('SELECT year,closed_at,manifest_sha256,summary FROM ds_fiscal_years ORDER BY year DESC')).rows;res.json({ok:true,years,local_host:process.env.ARCHIVE_LOCAL_HOST||'192.168.1.118'})}catch(e){res.status(e.status||500).json({ok:false,error:e.status?e.message:'Archives indisponibles.'})}})}
module.exports={schema,boundary,assertOpen,readable,migrate,preflight,bilan,purge,install,dated};
