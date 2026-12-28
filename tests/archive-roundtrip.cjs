'use strict';
const assert=require('node:assert/strict'),{Pool}=require('pg'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process'),{archive}=require('../local-inventaire/annual-archive.cjs');
async function run(){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'toumodi-roundtrip-')),documents=path.join(root,'source-documents');await fs.mkdir(documents);
 const r=spawnSync(process.execPath,['tests/fiscal-archive.cjs'],{env:{...process.env,ARCHIVE_FIXTURE_ONLY:'1',ARCHIVE_TEST_DOCUMENT_DIR:documents},encoding:'utf8'});assert.equal(r.status,0,r.stderr+r.stdout);
 const sourceUrl=new URL('postgresql://localhost/'+process.env.PGDATABASE);sourceUrl.hostname=process.env.PGHOST||'localhost';sourceUrl.port=process.env.PGPORT||'5432';sourceUrl.username=process.env.PGUSER||'postgres';sourceUrl.password=process.env.PGPASSWORD||'';
 const admin=new URL(sourceUrl);admin.pathname='/postgres';process.env.ARCHIVE_NEON_URL=sourceUrl.href;process.env.ARCHIVE_LOCAL_ADMIN_URL=admin.href;process.env.ARCHIVE_ROOT=path.join(root,'archives');process.env.ARCHIVE_SOURCE_DOCUMENT_DIR=documents;
 const source=new Pool({connectionString:sourceUrl.href});try{
  const count=async()=>Number((await source.query('SELECT count(*) n FROM ds_ledger')).rows[0].n),initial=await count();
  const files=await fs.readdir(documents),file=path.join(documents,files[0]);await fs.rename(file,file+'.missing');await assert.rejects(()=>archive({year:2025,apply:true}),/ENOENT/);assert.equal(await count(),initial);assert.equal((await source.query('SELECT count(*)::int n FROM ds_fiscal_years')).rows[0].n,0);await fs.rename(file+'.missing',file);
  await archive({year:2025,apply:false});assert.equal(await count(),initial);
  await archive({year:2025,apply:true});assert.equal((await source.query('SELECT count(*)::int n FROM ds_fiscal_years')).rows[0].n,1);assert.equal((await source.query("SELECT count(*)::int n FROM ds_ledger WHERE posted<'2026-01-01'")).rows[0].n,0);
  const y=(await source.query('SELECT local_database,manifest_sha256 FROM ds_fiscal_years')).rows[0],localUrl=new URL(admin);localUrl.pathname='/'+y.local_database;
  const local=new Pool({connectionString:localUrl.href});try{assert.equal(Number((await local.query('SELECT count(*) n FROM ds_ledger')).rows[0].n),initial);assert.equal((await local.query('SELECT count(*)::int n FROM ds_fiscal_years')).rows[0].n,0);assert.equal((await local.query('SELECT count(*)::int n FROM ds_document_files')).rows[0].n,1)}finally{await local.end()}
  const dirs=await fs.readdir(path.join(process.env.ARCHIVE_ROOT,'2025'));let found=false;for(const dir of dirs){const base=path.join(process.env.ARCHIVE_ROOT,'2025',dir);let manifest;try{manifest=JSON.parse(await fs.readFile(path.join(base,'manifest.json'),'utf8'))}catch{continue}if(manifest.local_database===y.local_database){assert.equal(require('node:crypto').createHash('sha256').update(await fs.readFile(path.join(base,'manifest.json'))).digest('hex'),y.manifest_sha256);assert((await fs.readFile(path.join(base,'Bilan-2025.pdf'))).subarray(0,5).equals(Buffer.from('%PDF-')));assert.deepEqual(await fs.readFile(path.join(base,'documents',files[0])),await fs.readFile(file));found=true}}assert(found);
  const n=await count();await archive({year:2025,apply:true});assert.equal(await count(),n);
  console.log('Dump/restauration : PDF manquant bloque la purge, essai conserve Neon, toutes les tables restaurées sont identiques, bilan/PDF/manifeste vérifiés, clôture idempotente.');
 }finally{await source.end()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
