'use strict';
// Parcours complet sur HTTP local : vraie PWA, API comptable et base de test.
const {chromium}=require('playwright-core'),{Pool}=require('pg'),http=require('node:http');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const pool=new Pool(),routes={},base='/api/inventory/accounts',day=new Date().toISOString().slice(0,10);
const people=[{id:'1',role:'USER',nom_entite:'ESPC Alpha'},{id:'2',role:'USER',nom_entite:'ESPC Beta'},{id:'9',role:'ADMIN',nom_entite:'District'}];
const admin=people[2],passwords={'1':'demo-alpha','2':'demo-beta'};
async function call(route,actor,input){
 let status=200,json;
 await routes[route]({clinicalActor:actor,query:input,body:input},{set(){},status(n){status=n;return this},json(v){json=v}});
 return {status,json};
}
let server,browser,origin;
(async()=>{
 await pool.query(`DROP TABLE IF EXISTS ds_recon_audit,ds_recon_counts,ds_valuations,ds_remittances,ds_ledger,inventory_lines,inventories,entites CASCADE;
 CREATE TABLE entites(id bigint primary key,nom_entite text,role text);
 INSERT INTO entites VALUES(1,'ESPC Alpha','USER'),(2,'ESPC Beta','USER'),(9,'District','ADMIN');
 CREATE TABLE inventories(id uuid primary key,structure text,inventory_date date,agent text,validated boolean,updated_at timestamptz);
 CREATE TABLE inventory_lines(id uuid primary key,inventory_id uuid,program_name text,quantity numeric,unit_price_fcfa numeric);`);
 require('../structure-accounting').installAccounting({get:(p,h)=>routes[p]=h,post:(p,h)=>routes[p]=h},pool,Promise.resolve());
 const entry=async(entity,kind,amount,reference)=>{
  const r=await call(base+'/entry',admin,{entity,day,kind,amount,reference,fund:'MI',memo:'NOTE-INTERNE-DISTRICT'});assert.equal(r.status,200,JSON.stringify(r));
 };
 await entry('1','ORDER',125000,'CMD-ALPHA-001');await entry('1','PAYMENT',25000,'VERS-ALPHA-001');
 await entry('2','ORDER',800000,'CMD-BETA-001');await entry('2','PAYMENT',200000,'VERS-BETA-001');
 let accountReads=0;
 server=http.createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,origin||'http://localhost'),p=u.pathname;
   const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
   let body='';for await(const c of req)body+=c;const input=body?JSON.parse(body):Object.fromEntries(u.searchParams);
   if(p==='/api/clinical/bootstrap')return json(200,{ok:true,structures:people});
   if(p==='/api/clinical/login'){
    const user=people.find(a=>a.id===String(input.id)&&passwords[a.id]===input.password);
    return user?json(200,{ok:true,token:'test-'+user.id,user}):json(401,{ok:false,error:'Mot de passe incorrect.'});
   }
   if(routes[p]){
    accountReads++;const actor=people.find(a=>req.headers.authorization==='Bearer test-'+a.id);
    const r=await call(p,actor,input);return json(r.status,r.json);
   }
   if(!p.startsWith('/inventaire/')||p.includes('..'))return res.writeHead(404).end();
   const file=path.join(__dirname,'..',decodeURIComponent(p),p.endsWith('/')?'index.html':'');
   const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
   const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);
  }catch(e){res.writeHead(404);res.end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'}),headless:true});
 const context=await browser.newContext({viewport:{width:1366,height:900}}),page=await context.newPage(),errors=[];
 page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install();
 await page.goto(origin+'/inventaire/comptabilite.html?espc=1');
 await page.waitForSelector('#account option[value="1"]',{state:'attached'});
 assert.equal(await page.locator('#account option[value="9"]').count(),0);
 const manifest=await page.evaluate(async()=>await(await fetch(document.querySelector('link[rel="manifest"]').href)).json());
 assert.equal(manifest.id,'/inventaire/comptabilite-espc');assert.match(manifest.start_url,/comptabilite\.html\?espc=1/);
 await page.selectOption('#account','1');
 await page.evaluate(()=>{window.installCalled=false;const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=async()=>{window.installCalled=true};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e)});
 await page.click('#install-compta');assert.equal(await page.evaluate(()=>window.installCalled),true);
 assert.equal(await page.innerText('#bound-structure'),'ESPC Alpha');assert.equal(await page.locator('#account-label').isVisible(),false);
 await page.fill('#pass','erreur');await page.click('#sign button.p');await page.waitForFunction(()=>document.querySelector('#loginError').textContent.includes('incorrect'));
 assert.equal(await page.locator('#app').isVisible(),false);
 await page.fill('#pass','demo-alpha');await page.click('#sign button.p');await page.waitForSelector('#results:not([hidden])');
 assert.equal(await page.innerText('#espc-stock-value'),'100\u202f000 FCFA');
 assert.equal(await page.locator('#espc-stock-value').evaluate(e=>getComputedStyle(e).color),'rgb(180, 35, 24)');
 assert.equal(await page.locator('[data-admin]:visible').count(),0);
 assert.match(await page.innerText('#tables'),/CMD-ALPHA-001/);assert.match(await page.innerText('#tables'),/VERS-ALPHA-001/);
 assert.doesNotMatch(await page.innerText('#app'),/CMD-BETA|VERS-BETA|ESPC Beta|NOTE-INTERNE-DISTRICT/);
 const own=await page.evaluate(async()=>await(await fetch('/api/inventory/accounts?year='+new Date().getFullYear(),{headers:{Authorization:'Bearer test-1'}})).json());
 assert.deepEqual(own.entities.map(e=>e.id),['1']);assert(own.entries.every(r=>!('memo' in r)&&!('actor' in r)&&!('payer' in r)));
 const forbidden=await page.evaluate(async()=>{const r=await fetch('/api/inventory/accounts?entity=2&year='+new Date().getFullYear(),{headers:{Authorization:'Bearer test-1'}});return {status:r.status,body:await r.text()}});
 assert.equal(forbidden.status,403);assert.doesNotMatch(forbidden.body,/CMD-BETA|800000|600000/);
 const storage=await page.evaluate(()=>({local:JSON.stringify(localStorage),session:JSON.stringify(sessionStorage)}));
 assert.doesNotMatch(storage.local+storage.session,/demo-alpha|test-1|password|mot_de_passe/);
 await entry('1','PAYMENT',10000,'VERS-ALPHA-002');
 await page.clock.runFor(45000);
 await page.waitForFunction(()=>document.querySelector('#espc-stock-value').textContent.replace(/\s/g,'')==='90000FCFA');
 assert.match(await page.innerText('#tables'),/VERS-ALPHA-002/);
 const counted=await call(base+'/reconciliation/manual',admin,{entity:'1',day,request:'12345678-1234-4234-8234-123456789012',physical:80000,reference:'PV-PWA',note:'Comptage fictif complet',complete:true});
 assert.equal(counted.status,200);
 await page.clock.runFor(45000);
 await page.waitForFunction(()=>document.querySelector('#espc-stock-value').textContent.replace(/\s/g,'')==='80000FCFA');
 assert.match(await page.innerText('#espc-stock-updated'),/Dette.*10\s*000/);
 await entry('1','PAYMENT',6000,'VERS-ALPHA-DETTE');
 await page.clock.runFor(45000);
 await page.waitForFunction(()=>document.querySelector('#espc-stock-updated').textContent.replace(/\s/g,'').includes('Dette:4000FCFA'));
 assert.equal((await page.innerText('#espc-stock-value')).replace(/\s/g,''),'80000FCFA');
 await entry('1','PAYMENT',9000,'VERS-ALPHA-DETTE-ET-STOCK');
 await page.clock.runFor(45000);
 await page.waitForFunction(()=>document.querySelector('#espc-stock-value').textContent.replace(/\s/g,'')==='75000FCFA');
 const afterCount=(await call(base+'/reconciliation',people[0],{year:day.slice(0,4)})).json.detail;
 assert.equal(afterCount.stock,75000);assert.equal(afterCount.debt,0);
 assert.doesNotMatch(await page.innerText('#espc-stock-updated'),/Dette|Avoir/);
 await page.selectOption('#year',String(Number(day.slice(0,4))-1));
 await page.waitForFunction(y=>document.querySelector('#title').textContent.endsWith(y),String(Number(day.slice(0,4))-1));
 assert.equal((await page.innerText('#espc-stock-value')).replace(/\s/g,''),'75000FCFA');
 await page.selectOption('#year',day.slice(0,4));await page.waitForFunction(()=>document.querySelector('#tables').textContent.includes('CMD-ALPHA-001'));
 const download=page.waitForEvent('download');await page.click('#export');assert((await download).suggestedFilename().includes('Comptabilite-'));
 for(const width of [1366,390]){
  await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(process.env.PWA_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.PWA_SCREENSHOT_DIR,'compta-espc-'+width+'.png'),fullPage:true});
 }
 await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
 assert.equal(await page.locator('#login-card').isVisible(),true);assert.equal(await page.innerText('#tables'),'');assert.equal(await page.innerText('#espc-stock-value'),'—');
 // Même une session District présente ailleurs ne déverrouille pas la PWA liée.
 await page.evaluate(()=>sessionStorage.setItem('toumodi_inventory_auth',JSON.stringify({token:'test-9',user:{id:'9',role:'ADMIN'}})));
 const before=accountReads;await page.reload();await page.waitForSelector('#login-card:not([hidden])');
 assert.equal(accountReads,before);assert.equal(await page.innerText('#bound-structure'),'ESPC Alpha');assert.equal(await page.locator('#app').isVisible(),false);
 await page.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration())?.active);
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const cached=await page.evaluate(async()=>{const out=[];for(const n of await caches.keys())for(const r of await(await caches.open(n)).keys())out.push(r.url);return out});
 assert(!cached.some(u=>u.includes('/api/')));assert(cached.some(u=>u.includes('comptabilite.html')));
 // Hors ligne, seule l'enveloppe de l'application s'ouvre ; aucun compte n'est déverrouillé.
 await context.setOffline(true);await page.reload();await page.waitForSelector('#login-card:not([hidden])');
 assert.equal(await page.innerText('#tables'),'');assert.equal(await page.innerText('#bound-structure'),'ESPC Alpha');
 await context.setOffline(false);
 // La structure peut être changée, mais son propre mot de passe est indispensable.
 await page.click('#change-structure');await page.waitForSelector('#account option[value="2"]',{state:'attached'});await page.selectOption('#account','2');
 await page.fill('#pass','demo-alpha');await page.click('#sign button.p');await page.waitForFunction(()=>document.querySelector('#loginError').textContent.includes('incorrect'));
 await page.fill('#pass','demo-beta');await page.click('#sign button.p');await page.waitForSelector('#results:not([hidden])');
 assert.match(await page.innerText('#tables'),/CMD-BETA-001/);assert.doesNotMatch(await page.innerText('#tables'),/ALPHA/);
 // Une réouverture impose à nouveau le mot de passe, sans relire les comptes.
 const last=accountReads;await page.reload();await page.waitForSelector('#login-card:not([hidden])');assert.equal(accountReads,last);
 assert.deepEqual(errors,[]);
 console.log('PWA ESPC : installation liée, mot de passe à réouverture, montant rouge, références, isolation serveur, actualisation, export, mobile et absence de cache financier validés.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();await new Promise(resolve=>server?server.close(resolve):resolve());await pool.end()});
