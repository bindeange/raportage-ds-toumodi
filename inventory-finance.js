'use strict';
// Vue financière du bureau Inventaire DS. Les comptes et les inventaires restent
// dans leurs journaux existants ; une lecture ne crée aucune écriture comptable.
const reconciliation=require('./account-reconciliation');
const district={id:'toumodi',name:'District sanitaire de Toumodi'};
const schema=`
ALTER TABLE ds_remittances ADD COLUMN IF NOT EXISTS posted DATE;
ALTER TABLE ds_remittances ADD COLUMN IF NOT EXISTS destination TEXT NOT NULL DEFAULT 'UNSPECIFIED';
ALTER TABLE ds_remittances ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 1;
`;
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
function summarize(accounts,from){
 const structures=accounts.map(e=>{
  const payments=round(e.rows.filter(r=>r.type==='ledger'&&r.kind==='PAYMENT').reduce((v,r)=>v+Number(r.amount)*(r.reversal?-1:1),0));
  const physical=e.last?.physical??null,day=e.last?.day??null,gap=e.last?.gap??null;
  // Le comptage est une base propre à chaque ESPC. La différence de soldes
  // reprend uniquement les mouvements postérieurs, même avant le filtre Du.
  // Les opérations du jour du comptage sont déjà incluses dans sa théorie.
  const physical_updated=physical==null?null:round(physical+e.balance-e.last.theoretical);
  return {id:e.id,name:e.name,day,physical,physical_updated,theoretical:e.hasBalance?e.balance:null,payments,
   gap,gap_day:gap==null?null:day,debt:gap==null?null:Math.max(0,-gap),credit:gap==null?null:Math.max(0,gap),
   older:!!day&&day<from};
 });
 const sum=(key)=>{const a=structures.filter(r=>r[key]!=null);return a.length?round(a.reduce((v,r)=>v+r[key],0)):null};
 return {structures,totals:{physical:sum('physical'),physical_updated:sum('physical_updated'),theoretical:sum('theoretical'),payments:sum('payments')??0,
  debt:sum('debt'),credit:sum('credit')},coverage:{expected:structures.length,
  physical:structures.filter(r=>r.physical!=null).length,physical_updated:structures.filter(r=>r.physical_updated!=null).length,theoretical:structures.filter(r=>r.theoretical!=null).length,
  reconciled:structures.filter(r=>r.gap!=null).length,older:structures.filter(r=>r.older).length}};
}
function install(app,base,wrap,{error,str,identifier,day}){
 app.get(base+'/dashboard',wrap(false,async({db,id,admin,entities,input})=>{
  if(!admin)throw error('Tableau de bord réservé au district.',403);
  if(id)throw error('Choisissez le district pour cette synthèse.');
  if(input.district!==district.id)throw error('District sanitaire inconnu.');
  const from=day(input.from),to=day(input.to);
  if(from>to)throw error('La fin de période doit suivre le début.');
  const end=new Date(Date.parse(to+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const summary=summarize(await reconciliation.readTimeline(db,null,entities,from,end),from);
  // Une étape 2 peut être un dépôt en banque. Ne pas l'assimiler à un paiement
  // fournisseur ; les anciennes remises sans date restent à qualifier.
  const transfers=(await db.query(`SELECT m.payment::text,m.sender,m.recipient,m.reference,m.destination,
   m.posted::text AS day,m.revision::text,m.recorded::text,l.entity_id::text,e.nom_entite AS structure,l.amount,l.posted::text AS receipt_day,
   d.posted::text AS district_day
   FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment
   JOIN entites e ON e.id=l.entity_id
   LEFT JOIN ds_remittances d ON d.payment=m.payment AND d.stage=1
   WHERE m.stage=2 AND l.fund='MI' AND l.kind='PAYMENT' AND l.reversal IS NULL
   AND ${reconciliation.accountingEntity('e')}
   AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id)
   AND ((m.posted>=$1::date AND m.posted<$2::date) OR m.posted IS NULL OR m.destination='UNSPECIFIED')
   ORDER BY m.posted DESC NULLS FIRST,m.payment DESC`,[from,end])).rows.map(t=>({...t,amount:Number(t.amount)}));
  summary.totals.supplier=round(transfers.filter(t=>t.destination==='SUPPLIER'&&t.day&&t.day>=from&&t.day<end).reduce((v,t)=>v+t.amount,0));
  summary.coverage.unqualified=transfers.filter(t=>!t.day||t.destination==='UNSPECIFIED').length;
  return {district,districts:[district],from,to,fund:'MI',...summary,transfers};
 }));
 app.post(base+'/dashboard/remittance',wrap(true,async({db,id,actor,input:b})=>{
  const payment=identifier(b.payment),posted=day(b.day),reason=str(b.reason??'',250);
  if(!['BANK','SUPPLIER'].includes(b.destination)||!reason)throw error('Destination, date et motif requis.');
  const old=(await db.query(`SELECT m.*,m.posted::text AS original_day,l.posted::text AS receipt_day,
    d.posted::text AS district_day FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment
    LEFT JOIN ds_remittances d ON d.payment=m.payment AND d.stage=1
    WHERE m.payment=$1 AND m.stage=2 AND l.entity_id=$2 AND l.fund='MI' AND l.kind='PAYMENT'
    AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) FOR UPDATE OF m`,[payment,id])).rows[0];
  if(!old)throw error('Remise introuvable.',404);
  if(String(old.revision)!==String(b.revision))throw error('Remise modifiée. Actualisez avant de confirmer.',409);
  if(posted<old.receipt_day||old.district_day&&posted<old.district_day)throw error('La remise ne peut pas précéder l’encaissement ou la remise au district.');
  if(old.original_day===posted&&old.destination===b.destination)return {saved:true};
  const row=(await db.query(`UPDATE ds_remittances SET posted=$2,destination=$3,revision=revision+1
    WHERE payment=$1 AND stage=2 RETURNING *`,[payment,posted,b.destination])).rows[0];
  await db.query('INSERT INTO ds_recon_audit(entity_id,actor,target,before_data,after_data,reason) VALUES($1,$2,$3,$4,$5,$6)',
   [id,actor.id,'remittance:'+payment,JSON.stringify(old),JSON.stringify(row),reason]);
  return {saved:true};
 }));
}
module.exports={schema,install,summarize};

