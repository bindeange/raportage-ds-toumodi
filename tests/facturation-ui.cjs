'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const ctx={user:{id:'9',name:'District test',role:'ADMIN'},entities:[{id:'1',name:'ESPC test'}],programs:[{id:'1',name:'Recouvrables'}],products:[{id:'00000000-0000-4000-8000-000000000001',cip:'TEST',name:'Article de test',unit:'UN',program_id:'1',program_name:'Recouvrables',unit_price_fcfa:125,barcodes:[{code:'1234567890123'}]}],stock:[],remittances:[],asOf:'2026-01-02T10:00:00Z'};
const documents=new Map();let receiptRequests=0,loseAck=true;
const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+decodeURI(new URL(req.url,'http://local').pathname));if(!p.startsWith(root+path.sep)){res.writeHead(403).end();return}try{const file=fs.readFileSync(fs.statSync(p).isDirectory()?path.join(p,'index.html'):p);res.setHeader('Content-Type',p.endsWith('.js')?'application/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':p.endsWith('webmanifest')?'application/manifest+json':'text/html');res.end(file)}catch{res.writeHead(404).end()}});
async function run(){await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',headless:true,args:['--no-sandbox']});
 try{const context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/api/**',async route=>{const u=new URL(route.request().url()),p=u.pathname,b=route.request().postDataJSON();let d;
  if(p.endsWith('/bootstrap'))d={structures:[{id:'9',nom_entite:'District test',role:'ADMIN'}]};
  else if(p.endsWith('/login'))d={token:'test-token-not-real',user:{id:'9',nom_entite:'District test',role:'ADMIN'}};
  else if(p.endsWith('/billing/context'))d={ok:true,...ctx};
  else if(p.endsWith('/accounts/district'))d={ok:true,summary:{rate:42.5,balance:1000,asOf:'2026-01-02'}};
  else if(p.endsWith('/accounts/npsp'))d={ok:true,factures:[]};
  else if(p.endsWith('/billing/documents')&&route.request().method()==='GET')d={ok:true,documents:[...documents.values()]};
  else if(p.endsWith('/billing/documents')){receiptRequests++;if(!documents.has(b.id))documents.set(b.id,{id:b.id,day:b.day,number:'REC-DS-0000001',amount:b.amount,kind:b.kind,body:{...b,structure:'ESPC test'}});if(loseAck){loseAck=false;await route.abort();return}d={ok:true,document:documents.get(b.id)}}
  else d={ok:false,error:'Unexpected '+p};await route.fulfill({contentType:'application/json',body:JSON.stringify(d)});
 });
 await page.goto(origin+'/inventaire/facturation.html');await page.waitForSelector('#account option[value="9"]',{state:'attached'});await page.fill('#local-code','local-test-code');await page.selectOption('#account','9');await page.fill('#password','test-password-never-saved');await page.click('#login');await page.waitForSelector('#workspace:not([hidden])');await page.waitForFunction(()=>document.querySelector('#rate').textContent.includes('42'));
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);await context.setOffline(true);
 await page.click('[data-kind="CLIENT_RECEIPT"]');await page.selectOption('#entity','1');await page.fill('#amount','500');await page.fill('#payer','Versant test');await page.fill('#collector','Collecteur test');page.on('dialog',d=>d.accept());await page.click('#validate');await page.waitForFunction(()=>document.querySelector('#documents').textContent.includes('En attente'));
 assert.equal(documents.size,0);await page.evaluate(()=>window.print=()=>{window.printCalled=true});await page.click('[data-print]');assert(await page.evaluate(()=>window.printCalled));assert.match(await page.locator('#print-area').textContent(),/PROVISOIRE/);
 await page.click('#lock');await page.fill('#local-code','incorrect-code');await page.click('#unlock');await page.waitForFunction(()=>document.querySelector('#message').textContent.includes('Code local incorrect'));
 await page.fill('#local-code','local-test-code');await page.click('#unlock');await page.waitForSelector('#workspace:not([hidden])');assert.match(await page.locator('#documents').textContent(),/500/);
 const stored=await page.evaluate(async()=>{const r=indexedDB.open('ds-billing-v1');const db=await new Promise(a=>r.onsuccess=()=>a(r.result));const q=db.transaction('vault').objectStore('vault').get('main');const row=await new Promise(a=>q.onsuccess=()=>a(q.result));return JSON.stringify(row)+'|'+new TextDecoder().decode(row.bytes)});assert(!stored.includes('Versant test'));assert(!stored.includes('test-token-not-real'));assert(!stored.includes('test-password-never-saved'));
 await page.reload();await page.waitForSelector('#local-code');await page.fill('#local-code','local-test-code');await page.click('#unlock');await page.waitForSelector('#workspace:not([hidden])');assert.match(await page.locator('#documents').textContent(),/En attente/);
 await context.setOffline(false);await page.waitForFunction(()=>document.querySelector('#message').textContent.includes('interrompue'));await page.click('#sync');await page.waitForFunction(()=>document.querySelector('#documents').textContent.includes('REC-DS-0000001'));assert.equal(documents.size,1);assert.equal(receiptRequests,2);
 await page.click('[data-print]');assert.match(await page.locator('#print-area').textContent(),/REC-DS-0000001/);assert(!/PROVISOIRE/.test(await page.locator('#print-area').textContent()));
 await page.click('[data-kind="SUPPLIER_INVOICE"]');await page.fill('#search','1234567890123');await page.press('#search','Enter');assert.equal(await page.locator('[data-k=designation]').last().inputValue(),'Article de test');assert.equal(await page.locator('#lines tr').count(),1);
 await context.setOffline(true);await page.click('[data-kind="CLIENT_INVOICE"]');await page.selectOption('#entity','1');await page.fill('#search','1234567890123');await page.press('#search','Enter');assert.equal(await page.locator('#lines tr').count(),1);await page.click('#draft');await page.waitForFunction(()=>document.querySelector('#documents').textContent.includes('Brouillon'));assert.match(await page.locator('#documents').textContent(),/125/);
 const scan=await page.evaluate(()=>BillingBarcode.parse('(01)03400912345678(17)281200(10)LOT-TEST'));assert(scan.error||scan.exp==='2028-12-31');
 assert.equal(await page.locator('.quick button').count(),4);assert.equal(await page.locator('#rate').evaluate(e=>getComputedStyle(e).color),'rgb(189, 32, 55)');
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
 console.log('PWA : création hors connexion, coffre chiffré, code incorrect, réouverture hors ligne, reprise après accusé perdu, même reçu imprimé, recherche code-barres et écran mobile vérifiés.');
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
