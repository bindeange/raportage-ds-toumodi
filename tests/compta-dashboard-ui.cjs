'use strict';
const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'}),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:900},serviceWorkers:'block'}),errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
  let corrected=false,fail=false,posted;
  const dashboard=()=>({ok:true,district:{id:'toumodi',name:'District sanitaire de Toumodi'},from:'2025-01-01',to:'2025-01-31',fund:'MI',
   totals:{physical:2100,due:1330,theoretical:2100,payments:170,debt:130,credit:300,supplier:corrected?120:100},
   coverage:{expected:3,physical:3,due:2,theoretical:3,reconciled:2,older:1,unqualified:corrected?0:1},
   structures:[{id:'1',name:'Centre A',day:'2025-01-10',physical:700,due:830,theoretical:700,payments:170,debt:130,credit:0,older:false},{id:'4',name:'Centre D',day:'2024-12-01',physical:600,due:null,theoretical:600,payments:0,debt:null,credit:null,older:true}],
   transfers:[{entity_id:'1',payment:'3',revision:'1',structure:'Centre A',recipient:'NPSP',reference:'LEGACY',amount:20,day:corrected?'2025-01-31':null,receipt_day:'2025-01-28',district_day:'2025-01-29',destination:corrected?'SUPPLIER':'UNSPECIFIED'}]});
  await page.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url()),p=u.pathname;
   if(p==='/api/clinical/bootstrap')return route.fulfill({json:{structures:[{id:9,role:'ADMIN',nom_entite:'District'}]}});
   if(p==='/api/clinical/login')return route.fulfill({json:{token:'test',user:{id:9,role:'ADMIN',nom_entite:'District'}}});
   if(p==='/api/inventory/accounts/dashboard'){
    assert.equal(request.headers().authorization,'Bearer test');requests.push(Object.fromEntries(u.searchParams));
    return fail?route.fulfill({status:503,json:{ok:false,error:'Indisponibilité test'}}):route.fulfill({json:dashboard()});
   }
   if(p==='/api/inventory/accounts/dashboard/remittance'){
    posted=request.postDataJSON();corrected=true;return route.fulfill({json:{ok:true,saved:true}});
   }
   if(p.startsWith('/api/'))return route.fulfill({json:{ok:true,settings:{},programs:[],products:[],inventories:[]}});
   const name=p.split('/').pop()||'index.html';
   if(name==='xlsx.min.js')return route.fulfill({body:"window.XLSX={utils:{book_new:()=>({sheets:[]}),aoa_to_sheet:r=>r,book_append_sheet:(b,s,n)=>b.sheets.push({name:n,rows:s})},writeFile:(b,n)=>window.exported={book:b,name:n}}",contentType:'text/javascript'});
   if(['index.html','bureau.css','bureau.js','finance.js'].includes(name))return route.fulfill({path:'inventaire/'+name});
   return route.abort();
  });
  await page.goto('https://district.test/inventaire/');
  await page.selectOption('#account','9');await page.fill('#password','test');await page.click('.auth button');
  await page.waitForSelector('#finance-results:not([hidden])');
  assert.match(await page.innerText('#finance-status'),/Synthèse partielle/);
  assert.match(await page.innerText('#finance-metrics'),/2\s*100/);
  assert.match(await page.innerText('#finance-metrics .updated-stock'),/1\s*330/);
  assert.match(await page.innerText('#finance-metrics .updated-stock'),/Total dû au district/);
  assert.match(await page.innerText('#finance-structures tr:first-child td:nth-child(5)'),/830/);
  assert.match(await page.innerText('#finance-structures'),/Antérieur à la période/);
  assert.match(await page.innerText('#finance-structures'),/Non renseigné/);
  await page.fill('#finance-from','2025-01-01');await page.fill('#finance-to','2025-01-31');await page.click('#finance-filters button');
  await page.waitForFunction(()=>!document.querySelector('#finance-results').hidden);
  assert.deepEqual(requests.at(-1),{district:'toumodi',from:'2025-01-01',to:'2025-01-31'});
  await page.click('#finance-export');
  const exported=await page.evaluate(()=>window.exported);
  assert.match(exported.name,/2025-01-01-2025-01-31/);
  assert.equal(exported.book.sheets[0].rows.find(r=>r[0]==='Versements fournisseur confirmés')[1],100);
  assert.equal(exported.book.sheets[1].rows[2][4],null);
  assert.equal(exported.book.sheets[0].rows.find(r=>r[0]==='Total dû au district')[1],1330);
  assert.equal(exported.book.sheets[0].rows.find(r=>r[0]==='Comptes au solde dû renseignés')[1],2);
  assert.equal(exported.book.sheets[1].rows[1][4],830);
  await page.click('#finance-results summary');await page.click('#finance-transfers button');
  await page.selectOption('#finance-remit-destination','SUPPLIER');await page.fill('#finance-remit-day','2025-01-31');await page.click('#finance-remit-save');
  await page.waitForFunction(()=>!document.querySelector('#finance-remit-dialog').open);
  assert.deepEqual(posted,{entity:'1',payment:'3',revision:'1',destination:'SUPPLIER',day:'2025-01-31',reason:'Qualification de la remise'});
  await page.waitForFunction(()=>document.querySelector('#finance-metrics .supplier strong')?.textContent.includes('120'));
  for(const width of [1366,768,390]){
   await page.setViewportSize({width,height:900});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Débordement à '+width);
  }
  fail=true;await page.evaluate(()=>window.loadInventoryFinance());
  assert.equal(await page.innerText('#finance-status'),'Indisponibilité test');
  assert.equal(await page.locator('#finance-metrics article').count(),0);
  assert.equal(await page.locator('#finance-export').isDisabled(),true);
  await page.evaluate(()=>window.logout(true));
  assert.equal(await page.innerText('#finance-structures'),'');assert.equal(await page.innerText('#finance-status'),'');
  assert.deepEqual(errors,[]);console.log('Chrome : filtres, synthèse partielle, qualification, export, erreurs, mobile et déconnexion validés.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

