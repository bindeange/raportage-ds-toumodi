'use strict';
const C=require('./billing-common');
const base='/api/inventory/billing';
function install(app,{pool,prepare}){
 const run=(write,fn)=>async(req,res)=>{
  res.set('Cache-Control','no-store');let db;
  try{
   if(req.clinicalActor?.role!=='ADMIN')throw C.fail('Compte administrateur du District requis.',403);
   await C.initialize(pool,prepare);db=await pool.connect();await db.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   if(write)await db.query("SELECT pg_advisory_xact_lock(hashtext('billing-stock-global'))");
   const result=await fn(req,db);await db.query('COMMIT');res.json({ok:true,...result});
  }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});if(!e.status)console.error('Facturation',e.code||e.name);res.status(e.status||(e.code==='23505'?409:500)).json({ok:false,error:e.status?e.message:e.code==='23505'?'Référence déjà utilisée. Actualisez pour vérifier.':'Facturation momentanément indisponible.'})}finally{db?.release()}
 };
 // Clé indépendante pour les nouveaux brouillons de chaque administrateur.
 app.post(base+'/account-storage',run(true,async(req,db)=>{
  const actor=String(req.clinicalActor.id);
  const secret=require('node:crypto').randomBytes(32).toString('base64');
  await db.query('INSERT INTO ds_billing_account_storage(actor,secret) VALUES($1,$2) ON CONFLICT(actor) DO NOTHING',[actor,secret]);
  const result=await db.query('SELECT secret FROM ds_billing_account_storage WHERE actor=$1',[actor]);
  return {actor,secret:result.rows[0].secret};
 }));
 app.get(base+'/context',run(false,async(req,db)=>{
  const entities=(await db.query("SELECT id::text,nom_entite AS name FROM entites WHERE role='USER' AND nom_entite!~*'(^|[^[:alnum:]])ICCM([^[:alnum:]]|$)' ORDER BY nom_entite")).rows;
  const products=(await db.query(`SELECT p.id::text,p.cip,p.name,p.unit,p.unit_price_fcfa,p.program_id::text,ip.name AS program_name,
   COALESCE((SELECT json_agg(json_build_object('code',b.barcode,'lot',b.lot_number,'expiry',b.expiry_date::text) ORDER BY b.barcode) FROM inventory_barcodes b WHERE b.product_id=p.id),'[]') AS barcodes
   FROM inventory_products p LEFT JOIN inventory_programs ip ON ip.id=p.program_id ORDER BY p.name`)).rows;
  const stock=(await db.query(`SELECT product_id::text,lot,expiry::text,unit,sum(quantity)::text AS quantity,max(buy_price)::text AS buy_price,max(sale_price)::text AS sale_price
   FROM ds_district_stock_moves GROUP BY product_id,lot,expiry,unit HAVING sum(quantity)<>0 ORDER BY expiry,lot`)).rows;
  const remittances=(await db.query("SELECT m.payment::text AS id,m.posted::text AS day,l.amount,m.reference FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment WHERE m.stage=2 AND m.destination='SUPPLIER' AND l.fund='MI' AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id) AND NOT EXISTS(SELECT 1 FROM ds_district_ops o WHERE o.source_remittance=m.payment AND o.cancelled IS NULL) ORDER BY m.posted DESC")).rows;
  return {remittances,user:{id:String(req.clinicalActor.id),name:req.clinicalActor.nom_entite||'District',role:'ADMIN'},entities,products,stock,programs:(await db.query('SELECT id::text,name FROM inventory_programs ORDER BY name')).rows,asOf:new Date().toISOString()};
 }));
 app.get(base+'/documents',run(false,async(req,db)=>{
  if(req.inventoryDevice)throw C.fail('Consultez les reçus de cet appareil dans l’APK.',403);
  const rows=(await db.query('SELECT id::text,kind,entity_id::text,day::text,number,amount,body,actor::text,created::text FROM ds_billing_documents ORDER BY created DESC LIMIT 500')).rows;
  return {documents:rows};
 }));
 const save=async(req,db,receiptOnly=false,supplierReceipt=false)=>{
  const b=req.body||{},id=b.id,kind=b.kind;
  if(!C.uuid(id)||!['CLIENT_INVOICE','CLIENT_RECEIPT','SUPPLIER_PAYMENT'].includes(kind))throw C.fail('Type de document ou identifiant invalide.');
  if((receiptOnly||req.inventoryDevice&&!supplierReceipt)&&kind!=='CLIENT_RECEIPT')throw C.fail('Cet appareil peut seulement transmettre des reçus clients.',403);
  if(supplierReceipt&&kind!=='SUPPLIER_PAYMENT')throw C.fail('Versement fournisseur requis.');
  const day=C.date(b.day),entity=kind==='SUPPLIER_PAYMENT'?null:String(b.entity||'');
  if(kind!=='SUPPLIER_PAYMENT'&&!entity)throw C.fail('Choisissez une structure.');
  if(b.remittance&&!/^[1-9]\d{0,15}$/.test(String(b.remittance)))throw C.fail('Remise fournisseur invalide.');
  let customer;
  if(entity){if(!/^[1-9]\d{0,15}$/.test(entity))throw C.fail('Structure requise.');customer=(await db.query("SELECT id::text,nom_entite AS name FROM entites WHERE id=$1 AND role='USER' AND nom_entite!~*'(^|[^[:alnum:]])ICCM([^[:alnum:]]|$)'",[entity])).rows[0];if(!customer)throw C.fail('ESPC introuvable.',404)}
  const normalized={id,kind,day,entity,payer:C.text(b.payer,100),collector:C.text(b.collector,100),memo:C.text(b.memo,250),external_reference:C.text(b.external_reference,100),fund:b.fund==='CMU'?'CMU':'MI',delivery:b.delivery===true,remittance:b.remittance?String(b.remittance):null};
  // A payment may stand alone. This reference is descriptive, not an invoice allocation.
  // Omit empty references to preserve request hashes for documents created by older clients.
  if(kind!=='CLIENT_INVOICE'&&b.invoice_reference){const reference=C.text(b.invoice_reference,100);if(reference)normalized.invoice_reference=reference;}
  if(kind==='CLIENT_INVOICE'){
   if(!Array.isArray(b.lines)||!b.lines.length||b.lines.length>500)throw C.fail('Ajoutez au moins une ligne.');
   normalized.lines=b.lines.map(l=>{if(!C.uuid(l.product_id))throw C.fail('Choisissez un article du catalogue.');const quantity=C.qty(l.quantity),unit_price=C.money(l.unit_price);if(quantity<=0)throw C.fail('Quantité positive requise.');return {product_id:l.product_id,lot:C.text(l.lot,100),quantity,unit_price,barcode:C.text(l.barcode,300)}});
   normalized.amount=Math.round(normalized.lines.reduce((n,l)=>n+C.scaled(C.lineTotal(l.quantity,l.unit_price),2),0)/100);
  }else normalized.amount=C.money(b.amount);
  if(normalized.amount<=0||normalized.amount>999999999999||!Number.isSafeInteger(normalized.amount))throw C.fail('Montant positif en FCFA entiers requis.');
  if(kind==='CLIENT_RECEIPT'&&(!normalized.payer||!normalized.collector))throw C.fail('Versant et collecteur requis.');
  if(kind==='SUPPLIER_PAYMENT'&&(!normalized.external_reference||!normalized.collector))throw C.fail('Référence du versement et bénéficiaire requis.');
  const fingerprint=C.hash(normalized),old=(await db.query('SELECT *,id::text,day::text,entity_id::text FROM ds_billing_documents WHERE id=$1',[id])).rows[0];
  if(old){if(old.request_hash!==fingerprint||String(old.actor)!==String(req.clinicalActor.id))throw C.fail('Identifiant déjà utilisé pour un autre document.',409);return {already:true,document:old}}
  if((await db.query('SELECT 1 FROM ds_ledger WHERE document_key=$1',[id])).rowCount)throw C.fail('Identifiant déjà utilisé dans le journal comptable.',409);
  let number;
  if(kind==='SUPPLIER_PAYMENT'){
   if((await db.query("SELECT 1 FROM ds_district_ops WHERE kind='VERSEMENT' AND cancelled IS NULL AND (upper(piece)=upper($1) OR upper(external_reference)=upper($1))",[normalized.external_reference])).rowCount)throw C.fail('Ce versement figure déjà dans le compte fournisseur. Vérifiez le journal.',409);
   const n=(await db.query("SELECT nextval('ds_supplier_payment_number') AS n")).rows[0].n;number='VFN-DS-'+String(n).padStart(7,'0');
   let source=null;
   if(b.remittance){
    const r=(await db.query(`SELECT m.payment::text,l.amount,m.posted::text AS day FROM ds_remittances m JOIN ds_ledger l ON l.id=m.payment WHERE m.payment=$1 AND m.stage=2 AND m.destination='SUPPLIER' AND l.fund='MI' AND l.reversal IS NULL AND NOT EXISTS(SELECT 1 FROM ds_ledger v WHERE v.reversal=l.id)`,[String(b.remittance)])).rows[0];
    if(!r||Number(r.amount)!==normalized.amount||r.day!==day)throw C.fail('La remise fournisseur choisie diffère en date ou montant.',409);
    if((await db.query('SELECT 1 FROM ds_district_ops WHERE source_remittance=$1 AND cancelled IS NULL',[r.payment])).rowCount)throw C.fail('Cette remise est déjà rattachée à un versement.',409);source=r.payment;
   }
   await db.query("INSERT INTO ds_district_ops(day,kind,piece,label,amount,actor,source_remittance,external_reference) VALUES($1,'VERSEMENT',$2,$3,$4,$5,$6,$7)",[day,number,normalized.memo,normalized.amount,req.clinicalActor.id,source,normalized.external_reference]);
  }else{
   const invoice=kind==='CLIENT_INVOICE',seq=invoice?'ds_invoice_number':'ds_receipt_number',n=(await db.query('SELECT nextval($1::regclass) AS n',[seq])).rows[0].n;
   number=(invoice?'FAC-DS-':'REC-DS-')+String(n).padStart(7,'0');
   await db.query('INSERT INTO ds_ledger(entity_id,fund,posted,kind,amount,reference,memo,actor,document_key,payer,collector) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[entity,normalized.fund,day,invoice?'ORDER':'PAYMENT',normalized.amount,number,normalized.memo,req.clinicalActor.id,id,normalized.payer,normalized.collector]);
   if(invoice){
    const resolved=[];
    for(let i=0;i<normalized.lines.length;i++){
     const l=normalized.lines[i],p=(await db.query(`SELECT p.id::text,p.name,p.unit,ip.name AS program_name FROM inventory_products p LEFT JOIN inventory_programs ip ON ip.id=p.program_id WHERE p.id=$1`,[l.product_id])).rows[0];
     if(!p)throw C.fail('Article retiré du catalogue : actualisez.',409);
     const program=String(p.program_name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
     if(normalized.fund==='CMU'?!program.includes('cmu'):!/^recouvrables?$/.test(program))throw C.fail('Le programme de l’article diffère du compte facturé.',409);
     if(normalized.delivery){
      if(!l.lot)throw C.fail('Choisissez le lot à livrer.');
      const lot=(await db.query(`SELECT expiry::text,unit,sum(quantity)::text AS quantity,max(buy_price)::text AS buy_price FROM ds_district_stock_moves WHERE product_id=$1 AND lot=$2 GROUP BY expiry,unit HAVING sum(quantity)>0 ORDER BY expiry`,[l.product_id,l.lot])).rows;
      if(lot.length!==1||lot[0].expiry<day||Number(lot[0].quantity)<l.quantity)throw C.fail('Lot périmé, ambigu ou stock insuffisant pour '+p.name+'.',409);
      await db.query(`INSERT INTO ds_district_stock_moves VALUES($1,$2,$3,$4,$5,$6,$7,$8,'CLIENT',$9,$10,now())`,[id,i,l.product_id,l.lot,lot[0].expiry,-l.quantity,lot[0].buy_price,l.unit_price,number,lot[0].unit]);
     }
     resolved.push({...l,name:p.name,unit:p.unit,program_name:p.program_name});
    }
    normalized.lines=resolved;
   }
  }
  const body={...normalized,structure:customer?.name||'NPSP',operator:req.inventoryDevice?.operator_name||req.clinicalActor.nom_entite||normalized.collector};
  const document=(await db.query('INSERT INTO ds_billing_documents(id,kind,entity_id,day,number,amount,body,request_hash,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text,kind,entity_id::text,day::text,number,amount,body,actor::text,created::text',[id,kind,entity,day,number,normalized.amount,JSON.stringify(body),fingerprint,req.clinicalActor.id])).rows[0];
  await C.audit(db,id,req.clinicalActor.id,kind,{number,entity,amount:normalized.amount,delivery:normalized.delivery,device:req.inventoryDevice?.id||null});return {document};
 };
 app.post(base+'/documents',run(true,(req,db)=>save(req,db)));
 app.post(base+'/receipts',run(true,(req,db)=>save(req,db,true)));
 require('./billing-supplier-receipts').install(app,{run,save});
}
module.exports={install};
