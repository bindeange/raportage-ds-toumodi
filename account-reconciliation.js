'use strict';
// Journal de suivi du solde financier Recouvrables (MI). Source des soldes : ds_ledger.
// Le solde dû reste le cumul des écritures. À chaque inventaire, le stock théorique
// reprend le physique et l'écart cumulé (solde − physique) devient la dette.
// Invariant : solde dû = stock théorique + dette (dette négative = avoir).
const schema=`
-- Normaliser uniquement la casse, les accents et séparateurs des noms historiques.
CREATE OR REPLACE FUNCTION ds_account_key(value text) RETURNS text LANGUAGE SQL IMMUTABLE AS $key$
 SELECT regexp_replace(translate(lower(coalesce(value,'')),'éèêëàâäîïôöùûüç','eeeeaaaiioouuuc'),'[^a-z0-9]+','','g')
$key$;
ALTER TABLE ds_ledger ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;
ALTER TABLE ds_ledger DROP CONSTRAINT IF EXISTS ds_ledger_kind_check;
CREATE TABLE IF NOT EXISTS ds_sub_accounts(id bigserial PRIMARY KEY, entity_id bigint NOT NULL, name text NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ds_sub_accounts_name ON ds_sub_accounts(entity_id,lower(name));
CREATE TABLE IF NOT EXISTS ds_sub_split(entity_id bigint NOT NULL, day date NOT NULL, extra numeric NOT NULL DEFAULT 0, memo text, shares jsonb NOT NULL, PRIMARY KEY(entity_id,day));
CREATE TABLE IF NOT EXISTS ds_sub_payer(entry_id bigint PRIMARY KEY, sub_id bigint NOT NULL);
ALTER TABLE ds_ledger ADD CONSTRAINT ds_ledger_kind_check CHECK(kind IN ('ORDER','PAYMENT','SALE','OPEN_D','OPEN_C','ADJUST_D','ADJUST_C','RETURN'));
CREATE TABLE IF NOT EXISTS ds_recon_counts (
 id BIGSERIAL PRIMARY KEY, entity_id BIGINT NOT NULL, inventory_id UUID UNIQUE,
 day DATE NOT NULL, physical NUMERIC(24,2) NOT NULL CHECK(physical>=0),
 note TEXT NOT NULL DEFAULT '', actor BIGINT NOT NULL, revision BIGINT NOT NULL DEFAULT 1,
 recorded TIMESTAMPTZ NOT NULL DEFAULT now(), source_modified TIMESTAMPTZ,
 payment BIGINT NOT NULL DEFAULT 0 CHECK(payment>=0), receipt TEXT NOT NULL DEFAULT '',
 payment_entry_id BIGINT REFERENCES ds_ledger(id), theory_at_validation NUMERIC(24,2)
);
ALTER TABLE ds_recon_counts ADD COLUMN IF NOT EXISTS manual_request UUID;
CREATE UNIQUE INDEX IF NOT EXISTS ds_recon_manual_request ON ds_recon_counts(manual_request) WHERE manual_request IS NOT NULL;
CREATE INDEX IF NOT EXISTS ds_recon_counts_entity ON ds_recon_counts(entity_id,day);
CREATE TABLE IF NOT EXISTS ds_recon_audit (
 id BIGSERIAL PRIMARY KEY, entity_id BIGINT NOT NULL, actor BIGINT NOT NULL,
 target TEXT NOT NULL, before_data JSONB, after_data JSONB NOT NULL,
 reason TEXT NOT NULL, recorded TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON ds_recon_counts,ds_recon_audit FROM PUBLIC;
`;
const debit=new Set(['ORDER','OPEN_D','ADJUST_D']),credit=new Set(['PAYMENT','OPEN_C','ADJUST_C','RETURN']);
const kinds=new Set([...debit,...credit]);
const numeric=v=>Number(v);
const round=v=>Math.round((v+Number.EPSILON)*100)/100;
const eventEffect=r=>(r.reversal?-1:1)*(debit.has(r.kind)?numeric(r.amount):credit.has(r.kind)?-numeric(r.amount):0);
const effectSQL="(CASE WHEN reversal IS NULL THEN 1 ELSE -1 END)*(CASE WHEN kind IN ('ORDER','OPEN_D','ADJUST_D') THEN amount WHEN kind IN ('PAYMENT','OPEN_C','ADJUST_C','RETURN') THEN -amount ELSE 0 END)";
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const recouvrablePattern='^(mi|recouvrables?|medicaments?essentiels?(et)?recouvrables?|medicaments?essentiels?|medicamentsetintrants|recouvrables?(et)?medicaments?essentiels?)$';
function recouvrable(p){return new RegExp(recouvrablePattern).test(String(p||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,''))}
// Les ICCM ne possèdent pas de compte indépendant : ne jamais assimiler un
// comptage communautaire partiel au comptage complet de la structure mère.
const accountingEntity = alias => `${alias}.role='USER' AND ${alias}.nom_entite !~* '(^|[^[:alnum:]])ICCM([^[:alnum:]]|$)'`;
const inventoryEntity = (i,e) => `ds_account_key(${e}.nom_entite)=ds_account_key(${i}.structure)
 AND NOT EXISTS (SELECT 1 FROM entites dup WHERE dup.role='USER' AND ds_account_key(dup.nom_entite)=ds_account_key(${e}.nom_entite) AND dup.id<>${e}.id)`;
const transmittedCounts = `
 SELECT i.id,i.inventory_date AS day,e.id AS entity_id,round(sum(l.quantity*l.unit_price_fcfa),2) AS physical,
 i.updated_at AS modified
 FROM inventories i JOIN entites e ON ${accountingEntity('e')} AND ${inventoryEntity('i','e')}
 JOIN inventory_lines l ON l.inventory_id=i.id
 WHERE i.validated IS TRUE AND NOT i.archival_baseline AND ($1::bigint IS NULL OR e.id=$1) AND i.inventory_date<$2::date
 AND NOT EXISTS (SELECT 1 FROM ds_recon_counts c WHERE c.inventory_id=i.id)
 AND NOT EXISTS (SELECT 1 FROM ds_valuations v WHERE v.inventory_id=i.id AND v.scope='MI')
 GROUP BY i.id,i.inventory_date,e.id,i.updated_at
 HAVING bool_and(ds_account_key(l.program_name) ~ '${recouvrablePattern}'
 AND l.quantity IS NOT NULL AND l.quantity>=0 AND l.unit_price_fcfa IS NOT NULL
 AND l.unit_price_fcfa>=0 AND (l.quantity=0 OR l.unit_price_fcfa>0))
 AND sum(l.quantity*l.unit_price_fcfa)<=999999999999
`;
function timeline(entities,ledger,counts,start,end){
 const maps=new Map(entities.map(e=>[String(e.id),{...e,events:[]}]));
 for(const l of ledger.filter(l=>!l.carry_year))maps.get(String(l.entity_id))?.events.push({...l,type:'ledger'});
 for(const c of counts)maps.get(String(c.entity_id))?.events.push({...c,type:'count'});
 return [...maps.values()].map(e=>{
  const seed=e.carry;let balance=seed?.balance||0,last=seed?.last||null,opening=seed?.balance||0,entries=seed?.hasBalance?1:0,stock=seed?.stock||0,debt=seed?.debt||0,shares=seed?.shares?{...seed.shares}:null;const rows=[];
  // Une écriture annulée et son annulation ne doivent laisser aucune trace dans la ventilation.
  const voided=new Set(e.events.filter(x=>x.type==='ledger'&&x.reversal).map(x=>String(x.reversal)));
  // Commandes : d'abord l'avoir, puis le stock. Versements : d'abord la dette, puis le stock ; le surplus devient un avoir.
  const allocate=x=>{
   if(x.reversal||voided.has(String(x.id)))return;
   const a=numeric(x.amount);
   if(debit.has(x.kind)){
    const onCredit=Math.min(a,Math.max(-debt,0));
    debt=round(debt+onCredit);stock=round(stock+a-onCredit);
   }
   else if(x.kind==='RETURN'){
    // Retour de produits : seul le stock baisse ; au-delà du stock, le reste devient un avoir.
    const back=Math.min(a,Math.max(stock,0));
    stock=round(stock-back);debt=round(debt-(a-back));
   }
   else if(credit.has(x.kind)){
    let onDebt=Math.min(a,Math.max(debt,0));
    if(shares){
     // Après répartition : un versement ne touche que la part du payeur (sinon la dette non répartie).
     const payer=e.payers?.[x.id];
     const part=payer!=null?shares[payer]||0:round(debt-Object.values(shares).reduce((s,v)=>s+v,0));
     onDebt=Math.min(onDebt,Math.max(part,0));
     if(payer!=null&&onDebt)shares[payer]=round(part-onDebt);
    }
    const onStock=Math.min(round(a-onDebt),Math.max(stock,0));
    stock=round(stock-onStock);debt=round(debt-(a-onStock));
   }
  };
  e.events.sort((a,b)=>a.day.localeCompare(b.day)||(a.type!==b.type?(a.type==='ledger'?-1:1):(a.type==='count'?(String(a.observed||'').localeCompare(String(b.observed||''))||String(a.id).localeCompare(String(b.id),undefined,{numeric:true})):Number(a.id)-Number(b.id))));
  for(const x of e.events){
   if(x.day>=end)continue;
   if(x.type==='ledger'){balance+=eventEffect(x);entries++;allocate(x);if(!Number.isSafeInteger(balance))throw Error('Solde cumulé hors limites.');
    if(x.day<start){opening=balance;continue}
    rows.push({...x,amount:numeric(x.amount),theoretical:balance,stock,debt,physical:null,gap:last?.gap??null,gapDay:last?.day??null,variation:null});
   }else{
    const split=e.splits?.[x.day],extra=split?numeric(split.extra):0;
    shares=split?{...split.shares}:null;
    const physical=round(numeric(x.physical)+extra),gap=entries?round(physical-balance):null,variation=last?.gap!=null&&gap!=null?round(gap-last.gap):null;
    stock=physical;debt=entries?round(balance-physical):0;
    const r={...x,extra,physical,theoretical:balance,stock,debt:entries?debt:null,gap,gapDay:x.day,variation,hasBalance:entries>0};
    last=r;if(x.day>=start)rows.push(r);
   }
  }
  return {id:e.id,name:e.name,opening,balance,stock:entries||last?stock:null,debt:entries?debt:null,hasBalance:entries>0,rows,last,shares};
 });
}
const countSql=`
SELECT c.id::text,c.entity_id::text,c.day::text,c.physical,c.note,c.revision::text,
 'count' AS source,c.inventory_id::text,c.theory_at_validation AS original_theory,c.payment,c.receipt,c.recorded::text AS observed
 FROM ds_recon_counts c WHERE ($1::bigint IS NULL OR c.entity_id=$1) AND c.day<$2::date
 UNION ALL
 SELECT v.id::text,v.entity_id::text,v.inventory_day::text,v.physical,v.note,v.id::text,
 'legacy' AS source,v.inventory_id::text,v.theoretical AS original_theory,0::bigint,''::text,v.recorded::text
 FROM (SELECT DISTINCT ON(entity_id,inventory_id) * FROM ds_valuations WHERE scope='MI' ORDER BY entity_id,inventory_id,id DESC) v
 WHERE ($1::bigint IS NULL OR v.entity_id=$1) AND v.inventory_day<$2::date
 AND NOT EXISTS(SELECT 1 FROM ds_recon_counts c WHERE c.inventory_id=v.inventory_id)
 UNION ALL
 SELECT t.id::text,t.entity_id::text,t.day::text,t.physical,
 'Inventaire transmis · rapprochement automatique (versement à confirmer si nécessaire)',t.modified::text,
 'transmitted',t.id::text,NULL::numeric,0::bigint,''::text,t.modified::text
 FROM (${transmittedCounts}) t
`;
async function readLedger(db,id,end){
 return (await db.query(`SELECT l.id::text,l.entity_id::text,l.posted::text AS day,l.kind,l.amount,l.reference,l.memo,
 l.reversal::text,l.revision::text,l.carry_year,r.id::text AS cancelled FROM ds_ledger l LEFT JOIN ds_ledger r ON r.reversal=l.id
 WHERE l.fund='MI' AND l.kind<>'SALE' AND ($1::bigint IS NULL OR l.entity_id=$1) AND l.posted<$2::date`,[id,end])).rows;
}
async function readTimeline(db,id,entities,start,end){
 const carry=(await db.query('SELECT summary FROM ds_fiscal_years WHERE make_date(year+1,1,1)<$1::date ORDER BY year DESC LIMIT 1',[end])).rows[0]?.summary?.accounts||[];
 entities=entities.map(e=>({...e,carry:carry.find(c=>String(c.id)===String(e.id))}));
 const splits=(await db.query('SELECT entity_id::text,day::text,extra,memo,shares FROM ds_sub_split WHERE $1::bigint IS NULL OR entity_id=$1',[id])).rows;
 const payers=Object.fromEntries((await db.query('SELECT entry_id::text,sub_id::text FROM ds_sub_payer')).rows.map(r=>[r.entry_id,r.sub_id]));
 entities=entities.map(e=>({...e,payers,splits:Object.fromEntries(splits.filter(s=>s.entity_id===String(e.id)).map(s=>[s.day,s]))}));
 return timeline(entities,await readLedger(db,id,end),(await db.query(countSql,[id,end])).rows,start,end);
}
async function quotes(db,id,d,entities){
 const rows=(await db.query(`SELECT entity_id::text,sum(${effectSQL}) AS balance,count(*)::int AS entries FROM ds_ledger
  WHERE fund='MI' AND kind<>'SALE' AND ($1::bigint IS NULL OR entity_id=$1) AND posted<=$2::date GROUP BY entity_id`,[id,d])).rows;
 const m=new Map(rows.map(r=>[r.entity_id,r]));
 const carry=(await db.query('SELECT summary FROM ds_fiscal_years WHERE make_date(year+1,1,1)<=$1::date ORDER BY year DESC LIMIT 1',[d])).rows[0]?.summary?.accounts||[];
 return entities.map(e=>{const seed=carry.find(c=>String(c.id)===String(e.id));return {id:e.id,name:e.name,day:d,balance:m.has(String(e.id))?numeric(m.get(String(e.id)).balance):seed?.hasBalance?seed.balance:null}});
}
function install(app,base,wrap,{error,str,identifier,day,money}){
 const physical=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>999999999999||Math.abs(v*100-Math.round(v*100))>0.0001)throw error('Montant physique valide requis (2 décimales au maximum).');return round(v)};
 const audit=async(db,id,actor,target,before,after,reason)=>db.query('INSERT INTO ds_recon_audit(entity_id,actor,target,before_data,after_data,reason) VALUES($1,$2,$3,$4,$5,$6)',[id,actor.id,target,before?JSON.stringify(before):null,JSON.stringify(after),reason]);
 app.get(base+'/reconciliation/quote',wrap(false,async({db,id,entities,input})=>{
  const d=day(input.day),end=new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const split=new Map((await readTimeline(db,id,entities,'2000-01-01',end)).map(e=>[String(e.id),e]));
  // balance reste le solde dû (contrôlé à la finalisation APK) ; stock et debt le ventilent.
  return {quotes:(await quotes(db,id,d,entities)).map(q=>({...q,stock:split.get(String(q.id))?.stock??null,debt:split.get(String(q.id))?.debt??null}))};
 }));
 app.get(base+'/reconciliation',wrap(false,async({db,id,admin,entities,input})=>{
  if(!/^20\d{2}$/.test(input.year))throw error('Exercice invalide.');
  const start=input.year+'-01-01',end=(Number(input.year)+1)+'-01-01';
  const a=await readTimeline(db,id,entities,start,end);
  const ranks=a.map(e=>({id:e.id,name:e.name,day:e.last?.day??null,theoretical:e.last?.theoretical??null,physical:e.last?.physical??null,
   gap:e.last?.hasBalance?e.last.gap:null,variation:e.last?.hasBalance?e.last.variation:null,current:e.balance,hasBalance:e.hasBalance}));
  ranks.sort((a,b)=>(a.gap==null)-(b.gap==null)||(a.gap??0)-(b.gap??0)||a.name.localeCompare(b.name,'fr'));
  const detail=id?a[0]:null;
  // La structure ne reçoit ni identifiant de pièce modifiable, ni notes privées ni métadonnées de correction.
  if(!admin&&detail){const safe=r=>({type:r.type,day:r.day,kind:r.kind,amount:r.amount,theoretical:r.theoretical,stock:r.stock,debt:r.debt,physical:r.physical,gap:r.gap,gapDay:r.gapDay,variation:r.variation,reversal:!!r.reversal,hasBalance:r.hasBalance});detail.rows=detail.rows.map(safe);detail.last=detail.last?safe(detail.last):null}
  return {admin,year:input.year,ranking:ranks,detail};
 }));
 // Saisie directe d'un PV manuel : aucun mouvement financier n'est créé.
 // Sous-comptes d'une structure : le district les crée et les renomme.
 app.post(base+'/sub-accounts',wrap(true,async({db,admin,id,input})=>{
  const fail=(m,status=400)=>Object.assign(Error(m),{status});
  if(!admin)throw fail('Réservé au district.',403);
  if(input.name!=null){
   const name=String(input.name).trim().slice(0,60);
   if(!name)throw fail('Saisissez un nom.');
   if((await db.query('SELECT 1 FROM ds_sub_accounts WHERE entity_id=$1 AND lower(name)=lower($2) AND id IS DISTINCT FROM $3::bigint',[id,name,input.sub||null])).rowCount)throw fail('Ce nom existe déjà dans la structure.',409);
   if(input.sub)await db.query('UPDATE ds_sub_accounts SET name=$3 WHERE entity_id=$1 AND id=$2',[id,input.sub,name]);
   else await db.query('INSERT INTO ds_sub_accounts(entity_id,name) VALUES($1,$2)',[id,name]);
  }
  return {subs:(await db.query('SELECT id::text,name FROM ds_sub_accounts WHERE entity_id=$1 ORDER BY id',[id])).rows};
 }));
 // Répartition de la dette du dernier inventaire entre les sous-comptes.
 app.post(base+'/sub-split',wrap(true,async({db,admin,id,entities,input})=>{
  const fail=(m,status=400)=>Object.assign(Error(m),{status});
  if(!admin)throw fail('Réservé au district.',403);
  const read=async()=>(await readTimeline(db,id,entities,'2000-01-01','2100-01-01'))[0];
  const subs=(await db.query('SELECT id::text,name FROM ds_sub_accounts WHERE entity_id=$1 ORDER BY id',[id])).rows;
  let t=await read();
  if(input.shares){
   if(!t.last||t.debt==null)throw fail('Faites d’abord un inventaire.');
   const extra=Number(input.extra||0),memo=String(input.memo||'').trim().slice(0,200);
   if(!Number.isFinite(extra)||extra<0)throw fail('Majoration invalide.');
   if(extra&&!memo)throw fail('Ajoutez une observation pour la majoration.');
   const shares={};
   for(const s of subs){const v=Number(input.shares[s.id]||0);if(!Number.isFinite(v)||v<0)throw fail('Part invalide.');shares[s.id]=v;}
   await db.query('INSERT INTO ds_sub_split VALUES($1,$2,$3,$4,$5) ON CONFLICT(entity_id,day) DO UPDATE SET extra=$3,memo=$4,shares=$5',[id,t.last.day,extra,memo,JSON.stringify(shares)]);
   for(const [entry,payer] of Object.entries(input.payers||{})){
    if(!/^\d+$/.test(entry)||!(await db.query("SELECT 1 FROM ds_ledger WHERE id=$1 AND entity_id=$2 AND kind='PAYMENT'",[entry,id])).rowCount)throw fail('Versement introuvable.');
    if(!payer)await db.query('DELETE FROM ds_sub_payer WHERE entry_id=$1',[entry]);
    else if(shares[payer]!=null)await db.query('INSERT INTO ds_sub_payer VALUES($1,$2) ON CONFLICT(entry_id) DO UPDATE SET sub_id=$2',[entry,payer]);
   }
   t=await read();
   const due=Math.max(0,Number(t.last.debt||0)),sum=Object.values(shares).reduce((a,b)=>a+b,0);
   // L'erreur annule la transaction : rien n'est enregistré.
   if(Math.abs(sum-due)>0.01)throw fail('La somme des parts doit être égale à la dette de l’inventaire : '+due+' FCFA.');
  }
  const saved=t.last?(await db.query('SELECT extra,memo,shares FROM ds_sub_split WHERE entity_id=$1 AND day=$2',[id,t.last.day])).rows[0]:null;
  const payers=Object.fromEntries((await db.query('SELECT entry_id::text,sub_id::text FROM ds_sub_payer')).rows.map(r=>[r.entry_id,r.sub_id]));
  return {day:t.last?.day??null,inventoryDebt:t.last?.debt??null,extra:Number(saved?.extra||0),memo:saved?.memo||'',debt:t.debt,stock:t.stock,
   subs:subs.map(s=>({...s,part:Number(saved?.shares?.[s.id]||0),current:t.shares?.[s.id]??0})),
   payments:t.rows.filter(r=>r.kind==='PAYMENT'&&!r.cancelled&&!r.reversal&&t.last&&r.day>t.last.day).map(r=>({id:r.id,day:r.day,amount:r.amount,sub:payers[r.id]||''}))};
 }));
 app.post(base+'/reconciliation/manual',wrap(true,async({db,id,actor,input:b})=>{
  if(!uuid(b.request)||b.complete!==true)throw error('Référence de demande et comptage complet attesté requis.');
  const d=day(b.day),p=physical(b.physical),ref=str(b.reference,80),memo=str(b.note,150);
  if(!ref||!memo)throw error('Référence de PV et observation obligatoires.');
  const note='PV manuel '+ref+' · '+memo;
  const old=(await db.query('SELECT *,day::text AS manual_day FROM ds_recon_counts WHERE manual_request=$1',[b.request])).rows[0];
  if(old){
   if(String(old.entity_id)!==id||old.manual_day!==d||numeric(old.physical)!==p||old.note!==note)throw error('Cette demande a déjà été utilisée. Actualisez.',409);
   return {saved:true,already:true};
  }
  // Ne pas compter deux fois la même référence pour le même jour.
  if((await db.query("SELECT 1 FROM ds_recon_counts WHERE entity_id=$1 AND day=$2 AND manual_request IS NOT NULL AND split_part(note,' · ',1)=$3",[id,d,'PV manuel '+ref])).rowCount)throw error('Ce PV est déjà enregistré pour cette date.',409);
  const row=(await db.query('INSERT INTO ds_recon_counts(entity_id,day,physical,note,actor,manual_request) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[id,d,p,note,actor.id,b.request])).rows[0];
  await audit(db,id,actor,'count:'+row.id,null,row,'Saisie manuelle du PV '+ref);
  return {saved:true};
 }));
 app.post(base+'/reconciliation/bulk',wrap(true,async({db,id,actor,input:b})=>{
  const reason=str(b.reason,250);if(!reason)throw error('Justification obligatoire pour la validation groupée.');
  if(!Array.isArray(b.rows)||!b.rows.length||b.rows.length>1000)throw error('Entre 1 et 1000 corrections sont autorisées.');
  const seen=new Set();
  for(const r of b.rows){
   const key=r.source+':'+r.id;if(r.source!=='new'&&seen.has(key))throw error('Ligne répétée.');seen.add(key);
   const posted=day(r.day);
   if(r.source==='ledger'){
    const old=(await db.query(`SELECT l.*, l.posted::text AS original_day, r.id AS cancelled FROM ds_ledger l LEFT JOIN ds_ledger r ON r.reversal=l.id WHERE l.entity_id=$1 AND l.id=$2 AND l.fund='MI' FOR UPDATE OF l`,[id,identifier(r.id)])).rows[0];
    if(!old||old.reversal||old.cancelled||old.kind==='SALE')throw error('Écriture non modifiable.');
    if(String(old.revision)!==String(r.revision))throw error('Journal modifié. Actualisez avant de valider.',409);
    if(!kinds.has(r.kind)||r.kind.startsWith('OPEN_')!==old.kind.startsWith('OPEN_'))throw error('Nature du report initial non modifiable.');
    if(r.kind.startsWith('OPEN_')&&!posted.endsWith('-01-01'))throw error('Le report initial doit être au 1er janvier.');
    const ref=str(r.reference,80),memo=str(r.memo??'',250);if(!ref)throw error('Référence obligatoire.');
    const a=money(r.amount);
    if(old.document_key||(await db.query('SELECT 1 FROM ds_remittances WHERE payment=$1',[old.id])).rowCount){
     if(old.original_day===posted&&old.kind===r.kind&&Number(old.amount)===a&&old.reference===ref&&old.memo===memo)continue;
     throw error('Pièce numérotée. Annulez-la depuis le journal avant correction.');
    }
    if(/^(FAC|REC)-DS-/i.test(ref))throw error('Préfixe réservé.');
    const row=(await db.query(`UPDATE ds_ledger SET posted=$3,kind=$4,amount=$5,reference=$6,memo=$7,revision=revision+1 WHERE entity_id=$1 AND id=$2 RETURNING *`,[id,old.id,posted,r.kind,a,ref,memo])).rows[0];
    await audit(db,id,actor,'ledger:'+old.id,old,row,reason);
   }else if(['count','legacy','transmitted','new'].includes(r.source)){
    const p=physical(r.physical),note=str(r.note??'',250);let old=null,row;
    if(r.source==='count'){
     old=(await db.query('SELECT * FROM ds_recon_counts WHERE entity_id=$1 AND id=$2 FOR UPDATE',[id,identifier(r.id)])).rows[0];
     if(!old||String(old.revision)!==String(r.revision))throw error('Inventaire modifié. Actualisez.',409);
     row=(await db.query('UPDATE ds_recon_counts SET day=$3,physical=$4,note=$5,revision=revision+1 WHERE entity_id=$1 AND id=$2 RETURNING *',[id,old.id,posted,p,note])).rows[0];
    }else if(r.source==='legacy'){
     old=(await db.query(`SELECT * FROM ds_valuations WHERE entity_id=$1 AND id=$2 AND scope='MI' AND NOT EXISTS (SELECT 1 FROM ds_recon_counts c WHERE c.inventory_id=ds_valuations.inventory_id) AND id=(SELECT max(v.id) FROM ds_valuations v WHERE v.entity_id=$1 AND v.inventory_id=ds_valuations.inventory_id AND v.scope='MI')`,[id,identifier(r.id)])).rows[0];
     if(!old||String(old.id)!==String(r.revision))throw error('Valorisation modifiée. Actualisez.',409);
     row=(await db.query('INSERT INTO ds_recon_counts(entity_id,inventory_id,day,physical,note,actor,source_modified,theory_at_validation) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[id,old.inventory_id,posted,p,note,actor.id,old.source_modified,old.theoretical])).rows[0];
    }else if(r.source==='transmitted'){
     if(!uuid(r.id))throw error('Identifiant inventaire invalide.');
     await db.query('SELECT id FROM inventories WHERE id=$1 FOR SHARE',[r.id]);
     old=(await db.query(`SELECT t.*,t.modified::text AS revision FROM (${transmittedCounts}) t WHERE t.id=$3`,[id,'2100-01-01',r.id])).rows[0];
     if(!old||old.revision!==String(r.revision))throw error('Inventaire modifié ou déjà rapproché. Actualisez.',409);
     row=(await db.query('INSERT INTO ds_recon_counts(entity_id,inventory_id,day,physical,note,actor,source_modified) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[id,old.id,posted,p,note,actor.id,old.modified])).rows[0];
    }else{
     row=(await db.query('INSERT INTO ds_recon_counts(entity_id,day,physical,note,actor) VALUES($1,$2,$3,$4,$5) RETURNING *',[id,posted,p,note,actor.id])).rows[0];
    }
    await audit(db,id,actor,'count:'+row.id,old,row,reason);
   }else throw error('Type de ligne invalide.');
  }
  // La chronologie doit rester cohérente après l'ensemble des modifications.
  const invalid=(await db.query(`SELECT 1 FROM ds_ledger o JOIN ds_ledger l ON l.entity_id=o.entity_id AND l.fund=o.fund AND l.posted<o.posted
   WHERE o.entity_id=$1 AND o.fund='MI' AND o.kind IN ('OPEN_D','OPEN_C') AND o.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger x WHERE x.reversal=o.id) LIMIT 1`,[id])).rowCount;
  if(invalid)throw error('Des opérations précèdent le report initial.');
  return {saved:b.rows.length};
 }));
 app.post(base+'/reconciliation/finalize',wrap(true,async({db,id,actor,entities,input:b})=>{
  if(!uuid(b.inventory)||b.complete!==true)throw error('Inventaire complet attesté requis.');
  const payment=money(b.payment??0,true),receipt=str(b.receipt??'',80);
  if(payment&&!receipt)throw error('Référence du reçu de versement obligatoire.');
  if(!payment&&receipt)throw error('Référence sans montant de versement.');
  const i=(await db.query(`SELECT i.id,i.inventory_date::text AS day,i.validated,i.updated_at::text AS modified,
    i.structure FROM inventories i JOIN entites e ON e.id=$2 AND ${accountingEntity('e')} AND ${inventoryEntity('i','e')}
    WHERE i.id=$1 FOR SHARE OF i`,[b.inventory,id])).rows[0];
  if(!i?.validated)throw error('Inventaire validé de cette structure requis.');
  day(i.day);
  const lines=(await db.query('SELECT program_name,quantity,unit_price_fcfa FROM inventory_lines WHERE inventory_id=$1',[i.id])).rows;
  if(!lines.length||lines.some(l=>!recouvrable(l.program_name)||numeric(l.quantity)>0&&numeric(l.unit_price_fcfa)<=0))throw error('Inventaire exclusivement Recouvrables, non vide, avec prix renseignés requis.');
  const p=physical(round(lines.reduce((v,l)=>v+numeric(l.quantity)*numeric(l.unit_price_fcfa),0)));
  const old=(await db.query('SELECT *,source_modified::text AS modified FROM ds_recon_counts WHERE inventory_id=$1 FOR UPDATE',[i.id])).rows[0];
  if(old){
   if(String(old.entity_id)!==id||Number(old.payment)!==payment||old.receipt!==receipt||old.modified!==i.modified||old.theory_at_validation==null)throw error('Inventaire déjà valorisé. Le District doit examiner les corrections.',409);
   return {finalized:true,already:true,physical:numeric(old.physical),theoretical:numeric(old.theory_at_validation),gap:round(numeric(old.physical)-numeric(old.theory_at_validation)),day:i.day};
  }
  if((await db.query("SELECT 1 FROM ds_valuations WHERE entity_id=$1 AND inventory_id=$2 AND scope='MI' LIMIT 1",[id,i.id])).rowCount)throw error('Inventaire déjà valorisé par le District. Aucun versement ajouté.',409);
  const q=(await quotes(db,id,i.day,entities))[0];
  if(q.balance==null)throw error('Le compte Recouvrables doit être initialisé par le District.');
  if(typeof b.expected!=='number'||b.expected!==q.balance)throw error('Solde théorique modifié ou non confirmé. Actualisez et revérifiez le versement avant la valorisation.',409);
  let paymentId=null;
  if(payment){
   const r=(await db.query(`INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor) VALUES($1,'MI',$2,'PAYMENT',$3,$4,$5,$6) RETURNING id`,[id,i.day,payment,receipt,'Versement avant valorisation inventaire '+i.id,actor.id])).rows[0];paymentId=r.id;
  }
  const theoretical=q.balance-payment;
  const record=(await db.query(`INSERT INTO ds_recon_counts(entity_id,inventory_id,day,physical,note,actor,source_modified,payment,receipt,payment_entry_id,theory_at_validation)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[id,i.id,i.day,p,'Inventaire complet attesté · APK',actor.id,i.modified,payment,receipt,paymentId,theoretical])).rows[0];
  await audit(db,id,actor,'count:'+record.id,null,record,'Finalisation APK avec valorisation après versement');
  return {finalized:true,physical:p,theoretical,gap:round(p-theoretical),day:i.day};
 }));
}
module.exports={schema,install,timeline,readTimeline,recouvrable,accountingEntity,inventoryEntity};
