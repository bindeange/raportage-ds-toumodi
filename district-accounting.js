// Comptabilité du district : caisse (versements des ESPC) et compte fournisseur.
const schema=`CREATE TABLE IF NOT EXISTS ds_district_ops(
 id BIGSERIAL PRIMARY KEY, day DATE NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('REPORT','BL','AVOIR','VERSEMENT','CAISSE_OPEN','CHARGE')),
 piece TEXT, label TEXT, amount NUMERIC(14,2) NOT NULL, actor BIGINT, cancelled TIMESTAMPTZ);
CREATE UNIQUE INDEX IF NOT EXISTS ds_district_piece ON ds_district_ops(kind,piece) WHERE piece IS NOT NULL AND cancelled IS NULL;`;
const DELAY=30;
function summary(ops,cash,asOf){
 const sum=(list,f=()=>true)=>Math.round(list.filter(f).reduce((s,x)=>s+Number(x.amount),0)*100)/100;
 const limit=new Date(Date.parse(asOf+'T00:00:00Z')-DELAY*86400000).toISOString().slice(0,10);
 const yearStart=asOf.slice(0,4)+'-01-01';
 const live=ops.filter(o=>!o.cancelled&&o.day>=yearStart&&o.day<=asOf),of=k=>sum(live,o=>o.kind===k);
 const report=of('REPORT'),invoices=of('BL'),credits=of('AVOIR'),paid=of('VERSEMENT'),charges=of('CHARGE');
 const due=sum(live,o=>o.kind==='BL'&&o.day<=limit),base=report+due;
 const received=sum(cash,c=>c.day>=yearStart&&c.day<=asOf)+of('CAISSE_OPEN');
 return {asOf,report,invoices,due,credits,paid,charges,received,
  balance:Math.round((report+invoices+of('ADJUST_D')-of('ADJUST_C')-credits-paid)*100)/100,
  // Les avoirs comptent comme des versements pour le recouvrement, mais pas pour la caisse.
  rate:base>0?Math.round((paid+credits)/base*10000)/100:null,
  // Argent encaissé qui n'est ni versé au fournisseur ni justifié.
  toJustify:Math.round((received-paid-charges)*100)/100};
}
function install(app,base,{pool,prepare,day}){
 let ready;
 const run=write=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  const fail=(m,status=400)=>Object.assign(Error(m),{status});
  let db;
  try{
   if(req.clinicalActor?.role!=='ADMIN')throw fail('Accès réservé au district.',403);
   await require('./billing-common').initialize(pool,prepare);
   db=await pool.connect();await db.query('BEGIN');
   const b=write?req.body:req.query;
   if(write&&b.cancel){
    await db.query('UPDATE ds_district_ops SET cancelled=now() WHERE id=$1 AND cancelled IS NULL',[String(b.cancel)]);
   }else if(write){
    if(!Array.isArray(b.rows)||!b.rows.length||b.rows.length>2000)throw fail('Aucune ligne à enregistrer.');
    let added=0;
    for(const r of b.rows){
     const amount=Number(r.amount),piece=String(r.piece||'').trim().slice(0,60)||null;
     if(!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!Number.isFinite(amount)||amount<=0)throw fail('Date ou montant invalide : '+(piece||r.day));
     if(r.kind==='CHARGE'&&!String(r.label||'').trim())throw fail('Décrivez le justificatif de la charge.');
     // Une pièce déjà enregistrée est ignorée : réimporter le relevé ne double rien.
     added+=(await db.query('INSERT INTO ds_district_ops(day,kind,piece,label,amount,actor) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',[r.day,r.kind,piece,String(r.label||'').slice(0,200),amount,req.clinicalActor.id])).rowCount;
    }
    await db.query('COMMIT');return res.json({ok:true,added});
   }
   const asOf=day(b.day);await require('./fiscal-archive').readable(db,asOf);
   const ops=(await db.query('SELECT id::text,day::text,kind,piece,label,amount,cancelled FROM ds_district_ops ORDER BY day,id')).rows;
   // Une remise Fournisseur historique est déjà une sortie de caisse.
   // Lorsqu’elle est rattachée à une pièce, seule cette pièce reste additionnée.
   const remittances=(await db.query("SELECT m.payment::text AS id,m.posted::text AS day,m.reference AS piece,l.amount,m.recipient AS label FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment WHERE m.stage=2 AND m.destination='SUPPLIER' AND m.posted IS NOT NULL AND l.fund='MI' AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) AND NOT EXISTS(SELECT 1 FROM ds_district_ops o WHERE o.source_remittance=m.payment AND o.cancelled IS NULL)")).rows;
   for(const r of remittances)ops.push({...r,id:'remittance:'+r.id,kind:'VERSEMENT',source:'remittance'});
   const cash=(await db.query(`SELECT l.posted::text AS day,l.amount,l.reference,e.nom_entite AS name FROM ds_ledger l JOIN entites e ON e.id=l.entity_id
     WHERE l.kind='PAYMENT' AND l.fund='MI' AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger r WHERE r.reversal=l.id) ORDER BY l.posted,l.id`)).rows;
   await db.query('COMMIT');
   res.json({ok:true,summary:summary(ops,cash,asOf),ops:ops.filter(o=>!o.cancelled),cash:cash.filter(c=>c.day<=asOf)});
  }catch(e){if(e.code==='P0001'&&e.message.startsWith('Exercice clôturé'))e.status=409;
   if(db)await db.query('ROLLBACK').catch(()=>{});
   if(!e.status)console.error('Comptabilité district',e.code,e.message);
   res.status(e.status||500).json({ok:false,error:e.status?e.message:'Service indisponible.'});
  }finally{db?.release()}
 };
 app.get(base+'/district',run(false));app.post(base+'/district',run(true));
}
module.exports={install,summary,schema};
