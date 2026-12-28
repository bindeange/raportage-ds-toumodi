#!/usr/bin/env node
'use strict';
// Backend-only maintenance command. Never pass connection strings on a command line.
const {Pool}=require('pg'),fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash,randomBytes}=require('node:crypto');
const fiscal=require('../fiscal-archive'),{digest}=require('../billing-attachments');
const q=s=>'"'+s.replace(/"/g,'""')+'"';
const hash=b=>createHash('sha256').update(b).digest('hex');
async function hashFile(file){const h=createHash('sha256');for await(const chunk of require('node:fs').createReadStream(file))h.update(chunk);return h.digest('hex')}
function pgEnv(url){const u=new URL(url);return {...process.env,PGHOST:u.hostname,PGPORT:u.port||'5432',PGDATABASE:decodeURIComponent(u.pathname.slice(1)),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:u.searchParams.get('sslmode')||'prefer',PGOPTIONS:'-c timezone=UTC'}}
async function tool(command,args,url){await new Promise((resolve,reject)=>{const p=spawn(command,args,{env:pgEnv(url),stdio:['ignore','ignore','pipe']});let error='';p.stderr.on('data',b=>{error+=b.toString().slice(0,4000)});p.on('error',reject);p.on('exit',n=>n===0?resolve():reject(Error(command+' a échoué : '+error.slice(0,1500))))})}
async function fingerprints(db,tables){const result={};for(const t of tables){const r=(await db.query(`SELECT count(*)::text AS count,md5(COALESCE(string_agg(h,'' ORDER BY h COLLATE "C"),'')) AS hash FROM(SELECT md5(to_jsonb(t)::text) h FROM public.${q(t)} t) s`)).rows[0];result[t]=r}return result}
async function pdfReport(file,b){const {jsPDF}=require('jspdf'),pdf=new jsPDF();let y=24;const line=(s,size=10)=>{if(y>275){pdf.addPage();y=22}pdf.setFontSize(size);pdf.text(String(s).slice(0,115),16,y);y+=7};line('District sanitaire de Toumodi',17);line('Bilan annuel - exercice '+b.year,14);line('Cloture au '+b.to);y+=5;line('Compte fournisseur : '+b.district.balance+' FCFA');line('Caisse a reporter : '+b.district.toJustify+' FCFA');line('Factures : '+b.district.invoices+' FCFA');line('Versements fournisseur : '+b.district.paid+' FCFA');y+=5;line('Structure | Solde | Stock theorique | Dette / avoir',11);for(const a of b.accounts)line(a.name+' | '+a.balance+' | '+(a.stock??'non connu')+' | '+(a.debt??'non connu'));line('Lots de stock reportes : '+b.stock.length);await fs.writeFile(file,Buffer.from(pdf.output('arraybuffer')),{mode:0o600})}
async function archive({year,apply=false,compact=false}){
 const next=fiscal.boundary(year),sourceUrl=process.env.ARCHIVE_NEON_URL,localAdminUrl=process.env.ARCHIVE_LOCAL_ADMIN_URL,root=process.env.ARCHIVE_ROOT;
 if(!sourceUrl||!localAdminUrl||!root||!path.isAbsolute(root))throw Error('Configurer ARCHIVE_NEON_URL, ARCHIVE_LOCAL_ADMIN_URL et ARCHIVE_ROOT (chemin prive absolu).');
 const host=new URL(localAdminUrl).hostname;
 if(!/^(localhost|127\.0\.0\.1|\[?::1\]?|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(host))throw Error('La restauration doit viser PostgreSQL sur Linux Mint ou son reseau prive.');
 const source=new Pool({connectionString:sourceUrl,max:2,options:'-c timezone=UTC'}),localAdmin=new Pool({connectionString:localAdminUrl,max:1,options:'-c timezone=UTC'});let db,local,committed=false;
 try{
  await require('../billing-common').initialize(source,()=>source.query(require('../structure-accounting').schema));
  await fiscal.migrate(source);
  const existing=await fiscal.preflight(source,year);if(existing.already){console.log('Exercice '+year+' deja cloture.');return}
  const tables=(await source.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename);
  const stamp=new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14)+'_'+randomBytes(3).toString('hex'),name='toumodi_archive_'+year+'_'+stamp,dir=path.join(root,String(year),stamp);
  await fs.mkdir(dir,{recursive:true,mode:0o700});await fs.chmod(dir,0o700);
  const docs=(await source.query('SELECT id::text,size,sha256 FROM ds_document_files WHERE archived_year IS NULL ORDER BY id')).rows;
  const documentDir=path.join(dir,'documents');await fs.mkdir(documentDir,{mode:0o700});
  let token=process.env.ARCHIVE_API_TOKEN;const base=String(process.env.ARCHIVE_API_URL||'https://raportage-ds-toumodi.onrender.com').replace(/\/$/,'');
  if(!base.startsWith('https://')&&!/^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(base))throw Error('HTTPS requis pour recuperer les PDF.');
  if(docs.length&&!process.env.ARCHIVE_SOURCE_DOCUMENT_DIR&&!token){
   const r=await fetch(base+'/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:Number(process.env.INVENTORY_NEON_ACCOUNT_ID),password:process.env.INVENTORY_NEON_PASSWORD}),signal:AbortSignal.timeout(30000)});const a=await r.json();if(!r.ok||a.user?.role!=='ADMIN'||!a.token)throw Error('Connexion District requise pour recuperer les PDF.');token=a.token;
  }
  for(const d of docs){let bytes;if(process.env.ARCHIVE_SOURCE_DOCUMENT_DIR)bytes=await fs.readFile(path.join(process.env.ARCHIVE_SOURCE_DOCUMENT_DIR,d.id+'.pdf'));else{const r=await fetch(base+'/api/inventory/attachments/'+d.id,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error('PDF non recupere : '+d.id+' (HTTP '+r.status+')');bytes=Buffer.from(await r.arrayBuffer())}if(bytes.length!==d.size||digest(bytes)!==d.sha256)throw Error('PDF different de sa reference : '+d.id);await fs.writeFile(path.join(documentDir,d.id+'.pdf'),bytes,{mode:0o600});if(digest(await fs.readFile(path.join(documentDir,d.id+'.pdf')))!==d.sha256)throw Error('Ecriture PDF non verifiee.');}
  const stagedDocuments=JSON.stringify(docs);
  db=await source.connect();await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');await db.query("SET LOCAL lock_timeout='10s'");
  // Lock before the first snapshot read. The archive is an annual maintenance window.
  await db.query('LOCK TABLE '+tables.map(t=>'public.'+q(t)).join(',')+' IN SHARE ROW EXCLUSIVE MODE');
  const check=await fiscal.preflight(db,year);if(check.already)throw Error('Une autre cloture vient de terminer.');
  const snapshot=(await db.query('SELECT pg_export_snapshot() AS id')).rows[0].id,summary=await fiscal.bilan(db,year),expected=await fingerprints(db,tables);
  const major=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num)/10000|0;
  const localMajor=Number((await localAdmin.query('SHOW server_version_num')).rows[0].server_version_num)/10000|0;
  if(localMajor!==major)throw Error('PostgreSQL local et Neon doivent avoir la meme version majeure avant restauration.');
  const dump=path.join(dir,'database.dump');await tool('pg_dump',['--format=custom','--no-owner','--no-acl','--snapshot='+snapshot,'--file='+dump],sourceUrl);await fs.chmod(dump,0o600);
  await localAdmin.query('CREATE DATABASE '+q(name)+' TEMPLATE template0');const localUrl=new URL(localAdminUrl);localUrl.pathname='/'+name;
  await tool('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--no-acl','--dbname='+name,dump],localUrl.href);
  local=new Pool({connectionString:localUrl.href,max:1,options:'-c timezone=UTC'});const actual=await fingerprints(local,tables);
  if(JSON.stringify(expected)!==JSON.stringify(actual))throw Error('Le contenu restaure differe de Neon : aucune purge.');
  const snapshotDocs=(await db.query('SELECT id::text,size,sha256 FROM ds_document_files WHERE archived_year IS NULL ORDER BY id')).rows;
  if(JSON.stringify(snapshotDocs)!==stagedDocuments)throw Error('La liste des PDF a change pendant la preparation : relancer pour une copie complete.');
  // Validate the dump and local files before creating a deletion receipt.
  await tool('pg_restore',['--list',dump],localUrl.href);
  const manifest={format:'toumodi-annual-archive-v1',year,next,created:new Date().toISOString(),local_database:name,postgres_major:major,dump_sha256:await hashFile(dump),tables:expected,documents:docs,summary};
  const bytes=Buffer.from(JSON.stringify(manifest,null,2));await fs.writeFile(path.join(dir,'manifest.json'),bytes,{mode:0o600});await pdfReport(path.join(dir,'Bilan-'+year+'.pdf'),summary);
  // fsync every artifact and its directory before touching Neon.
  for(const f of [dump,path.join(dir,'manifest.json'),path.join(dir,'Bilan-'+year+'.pdf'),...docs.map(d=>path.join(documentDir,d.id+'.pdf'))]){const h=await fs.open(f,'r');await h.sync();await h.close()}
  for(const folder of [documentDir,dir]){const h=await fs.open(folder,'r');await h.sync();await h.close()}
  if(apply){await fiscal.purge(db,year,{verified:true,manifest_sha256:hash(bytes),local_database:name},summary);await db.query('COMMIT');committed=true;await fs.writeFile(path.join(dir,'CLOTURE-NEON.json'),JSON.stringify({year,closed:new Date().toISOString(),manifest_sha256:hash(bytes)}),{mode:0o600});console.log('Cloture '+year+' terminee ; archive verifiee dans '+dir);if(compact)for(const table of ['inventory_lines','inventories','ds_ledger','ds_remittances','ds_recon_counts','ds_valuations','ds_sub_split','ds_sub_payer','ds_npsp','ds_npsp_statements','ds_npsp_statement_lines','ds_billing_documents','ds_district_ops','ds_district_stock_moves','ds_billing_audit','ds_recon_audit','inventory_audit'])await source.query('VACUUM (FULL, ANALYZE) '+q(table))}
  else{await db.query('ROLLBACK');console.log('Archive restauree et verifiee dans '+dir+'. Neon conserve integralement. Utiliser --apply pour cloturer apres les essais.');}
 }catch(e){if(db&&!committed)await db.query('ROLLBACK').catch(()=>{});if(committed)e.message='Cloture deja enregistree ; finition a reprendre : '+e.message;throw e}finally{db?.release();await source.end();await localAdmin.end();await local?.end()}
}
if(require.main===module){const arg=process.argv.find(x=>/^--year=/.test(x));archive({year:arg?Number(arg.split('=')[1]):new Date().getUTCFullYear()-1,apply:process.argv.includes('--apply'),compact:process.argv.includes('--compact')}).catch(e=>{console.error('Archivage interrompu : '+e.message);process.exitCode=1})}
module.exports={archive,fingerprints,pgEnv,pdfReport};
