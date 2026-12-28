'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto'),C=require('./billing-common');
const schema=`CREATE TABLE IF NOT EXISTS ds_document_files(
 id uuid PRIMARY KEY,document_id uuid NOT NULL,kind text NOT NULL,day date NOT NULL,
 name text NOT NULL,size integer NOT NULL CHECK(size>0),sha256 text NOT NULL,
 archived_year integer,actor bigint NOT NULL,created timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS ds_document_files_document ON ds_document_files(document_id);
 REVOKE ALL ON ds_document_files FROM PUBLIC;`;
const digest=b=>createHash('sha256').update(b).digest('hex');
function root(){const dir=process.env.BILLING_DOCUMENT_DIR;if(!dir||!path.isAbsolute(dir)||path.resolve(dir).startsWith(__dirname+path.sep))throw C.fail('Le stockage permanent des PDF doit être configuré sur le serveur.',503);return dir}
function pdf(data){if(typeof data!=='string'||data.length>12*1024*1024||data.length%4||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data))throw C.fail('PDF invalide ou trop volumineux.');const b=Buffer.from(data,'base64');if(b.length>8*1024*1024||b.length<12||b.subarray(0,5).toString()!=='%PDF-'||!b.subarray(-1024).toString('latin1').includes('%%EOF'))throw C.fail('Choisissez un PDF valide de 8 Mo maximum.');return b}
async function document(db,id){
 const rows=(await db.query(`SELECT document_id AS id,'SUPPLIER_INVOICE' AS kind,COALESCE(NULLIF(data->>'date_fac',''),data->>'date_bl')::date::text AS day FROM ds_npsp WHERE document_id=$1
 UNION ALL SELECT id,kind,day::text FROM ds_billing_documents WHERE id=$1 AND kind='SUPPLIER_PAYMENT'`,[id])).rows;
 if(rows.length!==1)throw C.fail('Enregistrez et synchronisez d’abord le BL ou le versement fournisseur.',409);return rows[0];
}
function install(app,{pool,prepare}){
 const base='/api/inventory/attachments';
 const run=fn=>async(req,res)=>{res.set('Cache-Control','no-store');try{if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice)throw C.fail('Accès réservé au District.',403);await C.initialize(pool,prepare);await fn(req,res)}catch(e){if(!e.status)console.error('Pièces justificatives',e.code||e.name);res.status(e.status||500).json({ok:false,error:e.status?e.message:'Pièce momentanément indisponible.'})}};
 app.get(base,run(async(req,res)=>{if(!C.uuid(req.query.document))throw C.fail('Document invalide.');res.json({ok:true,files:(await pool.query('SELECT id::text,document_id::text,kind,day::text,name,size,sha256,archived_year FROM ds_document_files WHERE document_id=$1 ORDER BY created,id',[req.query.document])).rows})}));
 app.post(base,run(async(req,res)=>{
  const b=req.body||{};if(!C.uuid(b.id)||!C.uuid(b.document))throw C.fail('Identifiants invalides.');const bytes=pdf(b.data),sha=digest(bytes),dir=root();let db;
  try{db=await pool.connect();await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attachment:'+b.id]);
   const old=(await db.query('SELECT *,id::text FROM ds_document_files WHERE id=$1',[b.id])).rows[0];
   if(old){if(old.document_id!==b.document||old.sha256!==sha)throw C.fail('Cette pièce est déjà utilisée pour un autre fichier.',409);await db.query('COMMIT');return res.json({ok:true,file:old,already:true})}
   const d=await document(db,b.document);await require('./fiscal-archive').assertOpen(db,d.day);
   const name=C.text(b.name||'Piece-fournisseur.pdf',160).replace(/[\/\\]/g,'_');
   await fs.mkdir(dir,{recursive:true,mode:0o700});const dest=path.join(dir,b.id+'.pdf');
   try{await fs.writeFile(dest,bytes,{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e;if(digest(await fs.readFile(dest))!==sha)throw C.fail('Fichier existant différent : choisissez une nouvelle référence.',409)}
   const file=(await db.query('INSERT INTO ds_document_files(id,document_id,kind,day,name,size,sha256,actor) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text,document_id::text,kind,day::text,name,size,sha256',[b.id,b.document,d.kind,d.day,name,bytes.length,sha,req.clinicalActor.id])).rows[0];
   await db.query('COMMIT');res.json({ok:true,file});
  }catch(e){if(db)await db.query('ROLLBACK');throw e}finally{db?.release()}
 }));
 app.get(base+'/:id',run(async(req,res)=>{if(!C.uuid(req.params.id))throw C.fail('Pièce invalide.');const f=(await pool.query('SELECT * FROM ds_document_files WHERE id=$1',[req.params.id])).rows[0];if(!f)throw C.fail('Pièce introuvable.',404);if(f.archived_year)throw C.fail('Pièce archivée sur Linux Mint, exercice '+f.archived_year+'.',410);let bytes;try{bytes=await fs.readFile(path.join(root(),f.id+'.pdf'))}catch(e){if(e.code==='ENOENT')throw C.fail('Fichier absent du stockage permanent. Vérifiez la sauvegarde.',503);throw e}if(bytes.length!==f.size||digest(bytes)!==f.sha256)throw C.fail('Le contrôle d’intégrité du PDF a échoué.',503);res.type('application/pdf').set('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f.name)).send(bytes)}));
}
module.exports={install,schema,pdf,digest,root};
