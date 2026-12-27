'use strict';
// Chaque base créée ici est temporaire. DATABASE_URL de l'application n'est jamais utilisé.
const {spawnSync}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'tests');
const reportDir=path.resolve(process.env.TEST_REPORT_DIR||path.join(os.tmpdir(),'toumodi-tests-'+randomUUID()));
fs.mkdirSync(reportDir,{recursive:true});
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.cjs')).sort();
const ordered=['compta.cjs','compta-ui.cjs',...files.filter(f=>!['compta.cjs','compta-ui.cjs'].includes(f))];
const outcomes=[],databases=new Map();let admin;
function execute(label,command,args,env=process.env){
 const result=spawnSync(command,args,{cwd:root,env,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
 const output=(result.stdout||'')+(result.stderr||'')+(result.error?'\n'+result.error.message:'');
 fs.writeFileSync(path.join(reportDir,label.replace(/[^a-z0-9.-]/gi,'_')+'.log'),output);
 const ok=result.status===0&&!result.error;
 outcomes.push({test:label,ok,exit:result.status,signal:result.signal});
 console.log((ok?'OK  ':'ECHEC  ')+label);if(!ok)process.stdout.write(output.slice(-14000));
 return ok;
}
async function databaseEnvironment(name){
 if(!process.env.TEST_DATABASE_URL)throw Error('TEST_DATABASE_URL requis : utilisez un serveur PostgreSQL de test autorisant la création de bases temporaires.');
 const {Pool}=require('pg'),url=new URL(process.env.TEST_DATABASE_URL);
 if(!admin)admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const group=name==='compta-ui.cjs'?'compta.cjs':name;
 if(!databases.has(group)){
  const db='toumodi_test_'+randomUUID().replace(/-/g,'');
  await admin.query('CREATE DATABASE "'+db+'"');databases.set(group,db);
 }
 return {...process.env,PGHOST:url.hostname,PGPORT:url.port||'5432',PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:databases.get(group)};
}
(async()=>{
 if(!files.length)throw Error('Aucun test trouvé.');
 for(const file of ordered){
  try{
   const needsDB=/require\(['"]pg['"]\)/.test(fs.readFileSync(path.join(dir,file),'utf8'));
   const env=needsDB?await databaseEnvironment(file):process.env;
   execute(file,process.execPath,[path.join('tests',file)],env);
  }catch(e){outcomes.push({test:file,ok:false,error:e.message});console.error('ECHEC  '+file+': '+e.message)}
 }
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'toumodi-java-'));
 try{
  const source='android-inventaire/src/main/java/ci/toumodi/inventaireds/';
  if(execute('LocalCountSmoke compilation','javac',['-d',out,source+'LocalCount.java','tests/LocalCountSmoke.java']))execute('LocalCountSmoke','java',['-cp',out,'ci.toumodi.inventaireds.LocalCountSmoke']);
  const jar=process.env.ZXING_JAR;
  if(!jar||!fs.existsSync(jar)){outcomes.push({test:'ScanDecoderSmoke',ok:false,error:'ZXING_JAR requis'});console.error('ECHEC  ScanDecoderSmoke : ZXING_JAR requis')}
  else if(execute('ScanDecoderSmoke compilation','javac',['-cp',jar,'-d',out,source+'ScanDecoder.java','tests/ScanDecoderSmoke.java']))execute('ScanDecoderSmoke','java',['-cp',out+path.delimiter+jar,'ci.toumodi.inventaireds.ScanDecoderSmoke']);
 }finally{fs.rmSync(out,{recursive:true,force:true})}
})().catch(e=>{console.error(e.message);outcomes.push({test:'préparation',ok:false,error:e.message})}).finally(async()=>{
 if(admin){for(const db of databases.values())try{await admin.query('DROP DATABASE "'+db+'" WITH (FORCE)')}catch(e){outcomes.push({test:'nettoyage base temporaire',ok:false,error:e.message})}await admin.end()}
 const failed=outcomes.filter(r=>!r.ok);
 fs.writeFileSync(path.join(reportDir,'results.json'),JSON.stringify({scripts:files.length,results:outcomes},null,2)+'\n');
 console.log(files.length+' scripts JavaScript découverts ; '+failed.length+' échec(s). Rapports : '+reportDir);
 if(failed.length)process.exitCode=1;
});
