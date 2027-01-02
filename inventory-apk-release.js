'use strict';
const crypto=require('node:crypto'),path=require('node:path');
const candidate=require('./inventory-apk-candidate.json');
const previous=require('./inventory-apk-previous.json');
const fallback=require('./inventaire/android-release.json');
const APK_TYPE='application/vnd.android.package-archive';
function createApkReleaseService(pool,base=path.join(__dirname,'inventaire','telechargements')){
 let ready;
 function ensure(){
  if(!ready)ready=pool.query(`CREATE TABLE IF NOT EXISTS inventory_android_apks (
    sha256 text PRIMARY KEY, size integer NOT NULL, apk bytea NOT NULL,
    uploaded_by bigint NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now(),
    CHECK (size=octet_length(apk) AND size>0)
  ); REVOKE ALL ON inventory_android_apks FROM PUBLIC;`).catch(e=>{ready=null;throw e});
  return ready;
 }
 const approved=(bytes,release=candidate)=>Buffer.isBuffer(bytes)&&bytes.length===release.size&&crypto.createHash('sha256').update(bytes).digest('hex')===release.sha256;
 async function manifest(){
  await ensure();
  for(const release of [candidate,previous]){
   const r=await pool.query('SELECT 1 FROM inventory_android_apks WHERE sha256=$1 AND size=$2',[release.sha256,release.size]);
   if(r.rows.length)return release;
  }
  return fallback;
 }
 const admin=(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice)return res.status(403).json({ok:false,error:'Accès réservé à l’administration du rapportage.'});
  next();
 };
 const failed=(res,e)=>{console.error('APK release:',e.code||e.name);return res.status(503).json({ok:false,error:'Distribution momentanément indisponible. Réessayez plus tard.'})};
 async function publish(req,res){
  if(!approved(req.body))return res.status(400).json({ok:false,error:'Le fichier ne correspond pas à l’APK 5.5.3 signé et approuvé.'});
  try{
   await ensure();
   await pool.query('INSERT INTO inventory_android_apks(sha256,size,apk,uploaded_by) VALUES($1,$2,$3,$4) ON CONFLICT(sha256) DO UPDATE SET size=EXCLUDED.size,apk=EXCLUDED.apk,uploaded_by=EXCLUDED.uploaded_by,uploaded_at=now()',[candidate.sha256,candidate.size,req.body,req.clinicalActor.id]);
   const release=await manifest();
   if(release.sha256!==candidate.sha256)throw Error('Release not stored');
   return res.json({ok:true,release});
  }catch(e){return failed(res,e)}
 }
 async function publicManifest(_req,res){
  res.set('Cache-Control','no-store');
  try{return res.json(await manifest())}catch(e){return failed(res,e)}
 }
 async function download(req,res){
  try{
   if(req.query.caisse==='1')return res.download(path.join(base,'Caisse-DS-1.0.apk'),'Caisse-DS-1.0.apk');
   const release=await manifest();
   if(!release.sha256)return res.download(path.join(base,release.file),release.file);
   const r=await pool.query('SELECT apk FROM inventory_android_apks WHERE sha256=$1 AND size=$2',[release.sha256,release.size]);
   const bytes=r.rows[0]?.apk;
   if(!approved(bytes,release))throw Error('APK integrity failure');
   return res.attachment(release.file).type(APK_TYPE).set('Content-Length',String(bytes.length)).send(bytes);
  }catch(e){return failed(res,e)}
 }
 return {admin,publish,publicManifest,download,manifest};
}
module.exports={createApkReleaseService,APK_TYPE,candidate,previous};
