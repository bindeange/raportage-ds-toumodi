'use strict';
// Le rôle et l'identifiant viennent du middleware de session du rapportage.
const reconciliation=require('./account-reconciliation');
const schema=`
CREATE TABLE IF NOT EXISTS ds_ledger (
 id BIGSERIAL PRIMARY KEY, entity_id BIGINT NOT NULL, fund TEXT NOT NULL CHECK(fund IN ('MI','CMU')),
 posted DATE NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('ORDER','PAYMENT','SALE','OPEN_D','OPEN_C')),
 amount BIGINT NOT NULL CHECK(amount>0 AND amount<=999999999999),
 cost BIGINT CHECK(cost IS NULL OR (cost BETWEEN 0 AND 999999999999 AND kind='SALE')),
 reference TEXT NOT NULL, memo TEXT NOT NULL DEFAULT '', actor BIGINT NOT NULL,
 reversal BIGINT UNIQUE REFERENCES ds_ledger(id), recorded TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ds_ledger ADD COLUMN IF NOT EXISTS document_key UUID;
CREATE UNIQUE INDEX IF NOT EXISTS ds_document_key ON ds_ledger(document_key,kind) WHERE document_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ds_document_number ON ds_ledger(reference) WHERE document_key IS NOT NULL;
CREATE SEQUENCE IF NOT EXISTS ds_invoice_number;
CREATE SEQUENCE IF NOT EXISTS ds_receipt_number;
CREATE INDEX IF NOT EXISTS ds_ledger_period ON ds_ledger(entity_id,posted,fund);
CREATE UNIQUE INDEX IF NOT EXISTS ds_ledger_reference ON ds_ledger(entity_id,fund,kind,upper(reference),date_part('year',posted::timestamp)) WHERE reversal IS NULL;
CREATE TABLE IF NOT EXISTS ds_valuations (
 id BIGSERIAL PRIMARY KEY, entity_id BIGINT NOT NULL, inventory_id UUID NOT NULL,
 inventory_day DATE NOT NULL, agent TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('MI','CMU','ALL')),
 physical NUMERIC(24,2) NOT NULL, theoretical NUMERIC(24,2) NOT NULL,
 balance_mi NUMERIC(24,2) NOT NULL, balance_cmu NUMERIC(24,2) NOT NULL,
 source_modified TIMESTAMPTZ NOT NULL, actor BIGINT NOT NULL, recorded TIMESTAMPTZ NOT NULL DEFAULT now(),
 note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ds_valuations_entity ON ds_valuations(entity_id,inventory_day);
REVOKE ALL ON ds_ledger,ds_valuations FROM PUBLIC;
`+reconciliation.schema;
const error=(message,status=400)=>Object.assign(new Error(message),{status});
const str=(v,n)=>{if(typeof v!=='string'||v.trim().length>n)throw error('Texte absent ou trop long.');return v.trim()};
const identifier=v=>{if(!/^[1-9][0-9]{0,15}$/.test(String(v)))throw error('Identifiant incorrect.');return String(v)};
function day(v){
 if(typeof v!=='string'||!/^20\d\d-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v>new Date().toISOString().slice(0,10))throw error('Date incorrecte ou future.');
 return v;
}
function money(n,zero=false){
 if(!Number.isSafeInteger(n)||n<(zero?0:1)||n>999999999999)throw error('Saisissez un montant entier en FCFA.');
 return n;
}
const effect="(CASE WHEN reversal IS NULL THEN 1 ELSE -1 END)*(CASE WHEN kind IN ('ORDER','OPEN_D','ADJUST_D') THEN amount WHEN kind IN ('PAYMENT','OPEN_C','ADJUST_C') THEN -amount ELSE 0 END)";
const aggregate=`
WITH a AS (SELECT entity_id,fund,posted,kind,amount, cost, ${effect} AS effect,CASE WHEN reversal IS NULL THEN 1 ELSE -1 END AS sign
 FROM ds_ledger WHERE ($1::bigint IS NULL OR entity_id=$1) AND posted<$3::date)
SELECT entity_id::text AS entity_id,fund,
 COALESCE(sum(effect) FILTER(WHERE posted<$2::date OR kind IN ('OPEN_D','OPEN_C')),0) AS opening,
 COALESCE(sum(amount*sign) FILTER(WHERE posted>=$2 AND kind='ORDER'),0) AS orders,
 COALESCE(sum(amount*sign) FILTER(WHERE posted>=$2 AND kind='PAYMENT'),0) AS payments,
 sum(effect) AS balance,
 COALESCE(sum(amount*sign) FILTER(WHERE posted>=$2 AND kind='SALE'),0) AS sales,
 COALESCE(sum(cost*sign) FILTER(WHERE posted>=$2 AND kind='SALE'),0) AS costs,
 COALESCE(sum(sign) FILTER(WHERE posted>=$2 AND kind='SALE' AND cost IS NULL),0) AS missing
 FROM a GROUP BY entity_id,fund`;
const empty=()=>({opening:0,orders:0,payments:0,balance:0,sales:0,costs:0,missing:0});
function summary(entities,rows,admin){
 const lookup=new Map(rows.map(r=>[r.entity_id+':'+r.fund,r]));
 return entities.map(e=>{
 const funds={};
 for(const f of ['MI','CMU']){
  const a=empty(),row=lookup.get(e.id+':'+f);
  for(const k of Object.keys(a)){a[k]=Number(row?.[k]||0);if(!Number.isSafeInteger(a[k]))throw error('Montant cumulé trop élevé.')}
  if(admin)a.margin=a.missing?null:a.sales-a.costs;
  else for(const k of ['sales','costs','missing'])delete a[k];
  funds[f]=a;
 }
 return {...e,funds};
 });
}
const counts=`
WITH inventories_for_entity AS (
 SELECT i.id,i.inventory_date,i.agent,i.validated,i.updated_at,
 COALESCE(sum(l.quantity*l.unit_price_fcfa),0) physical,
 count(l.id)::int lines,count(l.id) FILTER(WHERE l.quantity>0 AND l.unit_price_fcfa=0)::int no_price,
 string_agg(DISTINCT NULLIF(l.program_name,''),', ') programs
 FROM inventories i JOIN entites e ON e.id=$1 AND ${reconciliation.accountingEntity('e')} AND ${reconciliation.inventoryEntity('i','e')}
 LEFT JOIN inventory_lines l ON l.inventory_id=i.id
 WHERE i.inventory_date>=$2::date AND i.inventory_date<$3::date AND ($4::uuid IS NULL OR i.id=$4)
 GROUP BY i.id
)
SELECT i.id::text,i.inventory_date::text AS day,i.agent,i.validated,i.updated_at::text AS modified,
 i.physical,i.lines,i.no_price,i.programs,
 COALESCE(b.mi,0) mi,COALESCE(b.cmu,0) cmu
 FROM inventories_for_entity i LEFT JOIN LATERAL (
 SELECT sum(${effect}) FILTER(WHERE fund='MI') mi,sum(${effect}) FILTER(WHERE fund='CMU') cmu
 FROM ds_ledger WHERE entity_id=$1 AND posted<=i.inventory_date
 ) b ON TRUE ORDER BY i.inventory_date DESC,i.updated_at DESC`;
function installAccounting(app,pool,inventoryReady){
 const base='/api/inventory/accounts';
 let init;
 const prepare=()=>init||(init=Promise.resolve(inventoryReady).then(()=>pool.query(schema)).catch(e=>{init=null;throw e}));
 const wrap=(write,fn)=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  let db;
  try{
   const actor=req.clinicalActor,admin=actor?.role==='ADMIN';
   if(!admin&&(write||actor?.role!=='USER'))throw error('Accès réservé au district.',403);
   const input=write?req.body:req.query;
   const requested=input?.entity;
   if(!admin&&requested!=null&&String(requested)!==String(actor.id))throw error('Accès limité à votre structure.',403);
   const id=admin?(requested?identifier(requested):null):identifier(actor.id);
   if(write&&!id)throw error('Choisissez une structure.');
   await prepare();
   db=await pool.connect();
   await db.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   if(write)await db.query('SELECT pg_advisory_xact_lock($1::bigint)',[id]);
   const entities=(await db.query(`SELECT id::text,nom_entite AS name FROM entites e WHERE ${reconciliation.accountingEntity('e')} AND ($1::bigint IS NULL OR id=$1) ORDER BY nom_entite,id`,[id])).rows;
   if(id&&!entities.length)throw error('Compte comptable introuvable. Les ICCM ne disposent pas d’un compte indépendant ; consultez la structure de rattachement.',404);
   const result=await fn({db,admin,actor,id,entities,input});
   await db.query('COMMIT');res.json({ok:true,...result});
  }catch(e){
   if(db)await db.query('ROLLBACK').catch(()=>{});
   const duplicate=e.code==='23505';
   if(!e.status&&!duplicate)console.error('Comptabilité du district',e.code,e.message);
   res.status(duplicate?409:e.status||500).json({ok:false,error:duplicate?'Cette référence, ce report initial ou cette annulation existe déjà.':e.status?e.message:'Service comptable indisponible.'});
  }finally{db?.release()}
 };
 reconciliation.install(app,base,wrap,{error,str,identifier,day,money});
 app.get(base,wrap(false,async({db,id,admin,entities,input})=>{
  if(!/^20\d{2}$/.test(input.year))throw error('Exercice invalide.');
  const start=input.year+'-01-01',end=(Number(input.year)+1)+'-01-01',params=[id,start,end];
  const sums=(await db.query(aggregate,params)).rows;
  const result={admin,year:input.year,entities:summary(entities,sums,admin)};
  if(!id)return result;
  result.entries=(await db.query(`SELECT l.id::text,l.fund,l.posted::text AS day,l.kind,l.amount,l.reference,l.memo,l.document_key,
    (SELECT x.reference FROM ds_ledger x WHERE x.document_key=l.document_key AND x.kind<>l.kind) AS counterpart,
    l.reversal::text,l.recorded, r.id::text AS cancelled ${admin?',l.cost,l.actor::text':''}
    FROM ds_ledger l LEFT JOIN ds_ledger r ON r.reversal=l.id
    WHERE l.entity_id=$1 AND l.posted>=$2 AND l.posted<$3 ${admin?'':"AND l.kind<>'SALE'"}
    ORDER BY l.posted,l.id`,params)).rows;
  if(admin){
   result.counts=(await db.query(counts,[...params,null])).rows;
   result.history=(await db.query(`SELECT id::text,inventory_id::text,inventory_day::text AS day,agent,scope,physical,theoretical,
    balance_mi,balance_cmu,source_modified::text,actor::text,recorded,note FROM ds_valuations WHERE entity_id=$1 AND inventory_day>=$2 AND inventory_day<$3 ORDER BY ds_valuations.id DESC`,params)).rows;
  }
  return result;
 }));
 app.post(base+'/entry',wrap(true,async({db,id,input:b,actor})=>{
  const {fund}=b;
  const paid=b.kind==='PAID';
  const kind=paid||b.kind==='INVOICE'?'ORDER':b.kind==='RECEIPT'?'PAYMENT':b.kind;
  const automatic=paid||b.kind==='INVOICE'||b.kind==='RECEIPT';
  if(!['MI','CMU'].includes(fund)||!['ORDER','PAYMENT','SALE','OPEN_D','OPEN_C','ADJUST_D','ADJUST_C'].includes(kind))throw error('Programme ou opération invalide.');
  const posted=day(b.day),ref=automatic?'auto':str(b.reference,80),memo=str(b.memo??'',250);
  if(!automatic&&/^(FAC|REC)-DS-/i.test(ref))throw error('Préfixe réservé aux pièces automatiques.');
  if(!ref)throw error('Référence obligatoire.');
  if(kind.startsWith('OPEN_')){
   if((await db.query(`SELECT 1 FROM ds_ledger l WHERE entity_id=$1 AND fund=$2 AND kind IN ('OPEN_D','OPEN_C') AND reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) LIMIT 1`,[id,fund])).rowCount)throw error('Un report initial existe déjà pour ce compte.');
   if(!posted.endsWith('-01-01'))throw error('Le solde initial doit être inscrit au 1er janvier.');
   if((await db.query('SELECT 1 FROM ds_ledger WHERE entity_id=$1 AND fund=$2 AND posted<$3 LIMIT 1',[id,fund,posted])).rowCount)throw error('Les exercices antérieurs sont déjà reportés.');
  }
  if((await db.query("SELECT 1 FROM ds_ledger l WHERE entity_id=$1 AND fund=$2 AND posted>$3 AND kind IN ('OPEN_D','OPEN_C') AND reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) LIMIT 1",[id,fund,posted])).rowCount)throw error('Date antérieure au report initial.');
  if(automatic){
   if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(b.key))throw error('Identifiant de pièce invalide.');
   const amount=money(b.amount);
   const previous=(await db.query('SELECT *,posted::text AS date FROM ds_ledger WHERE document_key=$1',[b.key])).rows;
   const types=paid?['ORDER','PAYMENT']:[kind];
   if(previous.length){
    if(previous.length!==types.length||previous.some(r=>String(r.entity_id)!==String(id)||r.fund!==fund||r.date!==posted||Number(r.amount)!==amount||r.memo!==memo||!types.includes(r.kind)))throw error('Pièce déjà utilisée.',409);
    return {numbers:previous.map(r=>r.reference)};
   }
   const numbers=[];
   for(const type of types){
    const invoice=type==='ORDER';
    const seq=invoice?'ds_invoice_number':'ds_receipt_number';
    const n=(await db.query('SELECT nextval($1::regclass) AS n',[seq])).rows[0].n;
    const number=(invoice?'FAC-DS-':'REC-DS-')+String(n).padStart(7,'0');
    await db.query('INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor,document_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,fund,posted,type,amount,number,memo,actor.id,b.key]);
    numbers.push(number);
   }
   return {numbers};
  }
  const cost=kind==='SALE'&&b.cost!=null?money(b.cost,true):null;
  await db.query('INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,cost,reference,memo,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,fund,posted,kind,money(b.amount),cost,ref,memo,actor.id]);
 }));
 app.post(base+'/reverse',wrap(true,async({db,id,input:b,actor})=>{
  const reason=str(b.reason,250);if(!reason)throw error('Motif requis.');
  const r=await db.query(`INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,cost,reference,memo,actor,reversal)
   SELECT entity_id,fund,posted,kind,amount,cost,reference,$3,$4,id FROM ds_ledger
   WHERE entity_id=$1 AND (id=$2 OR document_key=(SELECT document_key FROM ds_ledger WHERE id=$2 AND entity_id=$1)) AND reversal IS NULL`,[id,identifier(b.entry),reason,actor.id]);
  if(!r.rowCount)throw error('Écriture introuvable.',404);
 }));
 app.post(base+'/value',wrap(true,async({db,id,input:b,actor})=>{
  if(!['MI','CMU','ALL'].includes(b.scope)||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(b.inventory))throw error('Inventaire ou périmètre invalide.');
  await db.query('SELECT id FROM inventories WHERE id=$1 FOR SHARE',[b.inventory]);
  if((await db.query('SELECT 1 FROM ds_recon_counts WHERE entity_id=$1 AND inventory_id=$2',[id,b.inventory])).rowCount)throw error('Rapprochement déjà validé. Corrigez dans le journal de rapprochement.',409);
  const i=(await db.query(counts,[id,'2000-01-01','2100-01-01',b.inventory])).rows[0];
  if(!i?.validated||!i.lines)throw error('Inventaire validé et non vide requis.');
  if(i.no_price)throw error('Des lignes positives sont sans prix. Vérifiez les tarifs avant de valoriser.');
  if(i.modified!==b.modified||String(i.mi)!==String(b.mi)||String(i.cmu)!==String(b.cmu))throw error('Les données ont changé. Actualisez la balance.',409);
  const theory=b.scope==='MI'?Number(i.mi):b.scope==='CMU'?Number(i.cmu):Number(i.mi)+Number(i.cmu);
  const last=(await db.query('SELECT * FROM ds_valuations WHERE entity_id=$1 AND inventory_id=$2 ORDER BY id DESC LIMIT 1',[id,i.id])).rows[0];
  const note=str(b.note??'',250);
  if(last&&!note)throw error('Précisez le motif de la nouvelle valorisation.');
  if(last&&last.scope===b.scope&&Number(last.physical)===Number(i.physical)&&Number(last.theoretical)===theory&&Number(last.balance_mi)===Number(i.mi)&&Number(last.balance_cmu)===Number(i.cmu))throw error('Valorisation déjà enregistrée.',409);
  await db.query(`INSERT INTO ds_valuations(entity_id,inventory_id,inventory_day,agent,scope,physical,theoretical,balance_mi,balance_cmu,source_modified,actor,note)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[id,i.id,i.day,i.agent,b.scope,i.physical,theory,i.mi,i.cmu,i.modified,actor.id,note]);
 }));
}
module.exports={installAccounting};
