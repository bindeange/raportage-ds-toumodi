'use strict';
const C=require('./billing-common'),{createHash}=require('node:crypto');
const schema=`CREATE TABLE IF NOT EXISTS ds_supplier_receipt_files(
 id uuid PRIMARY KEY,document_id uuid NOT NULL REFERENCES ds_billing_documents(id),
 sha256 text UNIQUE NOT NULL,name text NOT NULL,data bytea NOT NULL,
 payment_hash text NOT NULL,metadata jsonb NOT NULL,actor bigint NOT NULL,
 created timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS ds_supplier_receipt_document ON ds_supplier_receipt_files(document_id);
REVOKE ALL ON ds_supplier_receipt_files FROM PUBLIC;`;
function pdf(input){
 const a=input||{};
 if(typeof a.data!=='string'||a.data.length>11200000||!a.data.length||a.data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(a.data))throw C.fail('PDF absent, invalide ou supérieur à 8 Mo.');
 const data=Buffer.from(a.data,'base64');
 if(data.length>8*1024*1024||data.length<12||data.subarray(0,5).toString()!=='%PDF-'||!data.subarray(-1024).toString('latin1').includes('%%EOF')||data.toString('base64')!==a.data)throw C.fail('Choisissez un PDF valide de 8 Mo maximum.');
 const sha256=createHash('sha256').update(data).digest('hex');if(sha256!==a.sha256)throw C.fail('Le contrôle du PDF a échoué.');
 const name=C.text(a.name||'Recu-fournisseur.pdf',160).replace(/[\\/]/g,'_');return {data,sha256,name};
}
function payment(body){
 if(body.kind!=='SUPPLIER_PAYMENT'||body.confirmed!==true||body.payment_status!=='COMPLETED')throw C.fail('Vérifiez le reçu et confirmez une transaction réussie avant comptabilisation.');
 if(!C.uuid(body.id)||String(body.collector||'').trim().toUpperCase()!=='NPSP')throw C.fail('Ce compte fournisseur concerne la NPSP. Vérifiez le bénéficiaire.');
 const day=C.date(body.day),amount=C.money(body.amount),reference=C.text(body.external_reference,100);
 if(!Number.isSafeInteger(amount)||amount<=0||!reference)throw C.fail('Date, montant entier positif et référence requis.');
 return {day,amount,reference:reference.toUpperCase()};
}
function install(app,{run,save}){
 const base='/api/inventory/billing/supplier-receipts';
 app.post(base,run(true,async(req,db)=>{
  const b=req.body||{},p=payment(b),file=pdf(b.attachment),paymentHash=C.hash(p);
  if(b.source_id!==file.sha256)throw C.fail('Le PDF ne correspond pas au reçu vérifié.');
  const previous=(await db.query('SELECT id::text,document_id::text,payment_hash,sha256,name FROM ds_supplier_receipt_files WHERE sha256=$1',[file.sha256])).rows[0];
  if(previous){
   if(previous.payment_hash!==paymentHash)throw C.fail('Ce PDF est déjà archivé pour une transaction différente. Vérifiez les informations.',409);
   const document=(await db.query('SELECT *,id::text,day::text FROM ds_billing_documents WHERE id=$1',[previous.document_id])).rows[0];
   return {already:true,document,attachment:{id:previous.id,sha256:previous.sha256,name:previous.name}};
  }
  const existing=(await db.query("SELECT id::text,day::text,amount FROM ds_district_ops WHERE kind='VERSEMENT' AND cancelled IS NULL AND (upper(piece)=$1 OR upper(external_reference)=$1)",[p.reference])).rows;
  let document,linked=false;
  if(existing.length){
   if(existing.length!==1||Number(existing[0].amount)!==p.amount||existing[0].day!==p.day)throw C.fail('Un versement porte déjà cette référence avec une date ou un montant différent. Rapprochement à vérifier.',409);
   if(b.link_existing!==true)throw C.fail('Ce versement existe déjà. Confirmez son rattachement au reçu.',409);
   const docs=(await db.query("SELECT *,id::text,day::text FROM ds_billing_documents WHERE kind='SUPPLIER_PAYMENT' AND upper(body->>'external_reference')=$1 AND day=$2 AND amount=$3",[p.reference,p.day,p.amount])).rows;
   if(docs.length>1)throw C.fail('Plusieurs pièces correspondent : faites vérifier ce versement.',409);
   document=docs[0];
   if(!document){
    const n=(await db.query("SELECT nextval('ds_supplier_payment_number') AS n")).rows[0].n,number='VFN-DS-'+String(n).padStart(7,'0');
    const body={id:b.id,kind:'SUPPLIER_PAYMENT',day:p.day,amount:p.amount,external_reference:C.text(b.external_reference,100),collector:'NPSP',structure:'NPSP',memo:C.text(b.memo,250),linked_operation:existing[0].id,operator:req.inventoryDevice?.operator_name||req.clinicalActor.nom_entite};
    document=(await db.query('INSERT INTO ds_billing_documents(id,kind,day,number,amount,body,request_hash,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *,id::text,day::text',[b.id,'SUPPLIER_PAYMENT',p.day,number,p.amount,JSON.stringify(body),C.hash(body),req.clinicalActor.id])).rows[0];
   }linked=true;
  }else document=(await save(req,db,false,true)).document;
  const metadata={method:C.text(b.method,100),invoice_reference:C.text(b.invoice_reference,100),device:req.inventoryDevice?.id||null,linked_existing:linked};
  const attachment=(await db.query('INSERT INTO ds_supplier_receipt_files(id,document_id,sha256,name,data,payment_hash,metadata,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text,sha256,name',[b.id,document.id,file.sha256,file.name,file.data,paymentHash,JSON.stringify(metadata),req.clinicalActor.id])).rows[0];
  await C.audit(db,document.id,req.clinicalActor.id,'SUPPLIER_RECEIPT_ARCHIVED',{...metadata,sha256:file.sha256,size:file.data.length});
  return {document,attachment,linked_existing:linked};
 }));
 app.get(base,run(false,async(req,db)=>{
  if(!C.uuid(req.query.document))throw C.fail('Document invalide.');
  return {files:(await db.query('SELECT id::text,name,sha256,octet_length(data) AS size,metadata,created::text FROM ds_supplier_receipt_files WHERE document_id=$1 ORDER BY created',[req.query.document])).rows};
 }));
 app.get(base+'/:id',run(false,async(req,db)=>{
  if(!C.uuid(req.params.id))throw C.fail('Justificatif invalide.');
  const row=(await db.query('SELECT id::text,name,sha256,data FROM ds_supplier_receipt_files WHERE id=$1',[req.params.id])).rows[0];
  if(!row)throw C.fail('Justificatif introuvable.',404);
  if(createHash('sha256').update(row.data).digest('hex')!==row.sha256)throw C.fail('Le contrôle du PDF a échoué.',503);
  return {file:{id:row.id,name:row.name,sha256:row.sha256,data:row.data.toString('base64')}};
 }));
}
module.exports={install,schema,pdf,payment};
