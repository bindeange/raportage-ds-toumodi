'use strict';
const {chromium}=require('playwright-core'),{Pool}=require('pg'),fs=require('node:fs'),assert=require('node:assert/strict');
const pool=new Pool(),routes={};
const register=(p,f)=>routes[p]=f;
require('../structure-accounting').installAccounting({get:register,post:register},pool,Promise.resolve());
const people=[{id:'9',role:'ADMIN',nom_entite:'District'},{id:'1',role:'USER',nom_entite:'Centre A'},{id:'2',role:'USER',nom_entite:'Centre B'}];
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'})});const errors=[];
 try{
 for(const actor of people){
  const page=await browser.newPage({viewport:{width:1366,height:870}});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>{console.error(e);errors.push(e.message)});
  page.on('dialog',async d=>{if(d.type()==='prompt'&&d.message().includes('Motif des modifications'))await d.accept('Test correction UI');else{errors.push(d.message());await d.dismiss()}});
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),p=url.pathname;
   if(p==='/api/clinical/bootstrap')return route.fulfill({json:{ok:true,structures:[...people,{id:'4',role:'USER',nom_entite:'ICCM Angonda'}]}});
   if(p==='/api/clinical/login')return route.fulfill({json:{ok:true,token:'test',user:actor}});
   if(routes[p]){
    assert.equal(r.headers().authorization,'Bearer test');
    let status=200,json;
    await routes[p]({clinicalActor:actor,query:Object.fromEntries(url.searchParams),body:r.postDataJSON()||{}},{set(){},status(n){status=n;return this},json(d){json=d}});
    return route.fulfill({status,json});
   }
   if(/^\/inventaire\/(comptabilite.html|compta.js|compta.css|bureau.css|xlsx.min.js)$/.test(p))return route.fulfill({path:'.'+p});
   return route.abort();
  });
  await page.goto('https://district.test/inventaire/comptabilite.html');
  assert.equal(await page.locator('#account option[value="4"]').count(),0);
  await page.selectOption('#account',actor.id);await page.fill('#pass','test');await page.click('#sign button.p');
  await page.waitForSelector('#tables table');await page.selectOption('#year','2025');
  await page.waitForFunction(()=>!document.getElementById('results').hidden);
  if(actor.role==='ADMIN'){
   assert.equal(await page.locator('#entity option[value="4"]').count(),0);
   await page.selectOption('#entity','1');await page.waitForSelector('#recon-edit');
   await page.click('#recon-edit');await page.waitForSelector('#recon-save');await page.click('#recon-cancel');
   await page.click('a[href="#valeurs"]');await page.waitForSelector('#tables button');await page.click('#tables button');
   await page.selectOption('#scope','MI');await page.fill('#note','Test de révision');await page.click('#valueForm button.p');
   await page.waitForFunction(()=>document.querySelector('#tables').innerText.includes('Test de révision'));
   await page.click('#manual-count');await page.fill('#manual-day','2025-08-01');await page.fill('#manual-amount','1 234,50');await page.fill('#manual-reference','PV-UI');await page.fill('#manual-note','Test PV manuel');await page.check('#manual-confirm');
   await page.click('#manual-form button.p');await page.waitForFunction(()=>document.querySelector('#tables').innerText.includes('PV manuel PV-UI'));
   await page.click('#add');await page.selectOption('#kind','SALE');await page.fill('#amount','150');await page.fill('#cost','50');await page.fill('#ref','VENTE-TEST');
   await page.click('#write button.p');await page.waitForFunction(()=>document.querySelector('#tables').innerText.includes('VENTE-TEST'));
   assert.match(await page.innerText('#metrics'),/700/);
   const pending=page.waitForEvent('download');await page.click('#export');const file=await pending;assert.ok(fs.statSync(await file.path()).size>500);
  }else{
   assert.equal(await page.locator('[data-admin]:visible').count(),0);
   await page.waitForFunction(()=>document.querySelector('#title').textContent.startsWith('Mes commandes'));
   const accountRows=await page.innerText('#tables');
   assert.ok(accountRows.includes(actor.id==='1'?'BC-1':'B-1'));
   assert.ok(!accountRows.includes(actor.id==='1'?'B-1':'BC-1'));
   assert.equal(await page.locator('#espc-stock').isVisible(),true);
   await page.click('a[href="#rapprochement"]');
   await page.waitForFunction(()=>document.querySelector('#title').textContent.startsWith('Suivi stock'));
   const rows=await page.innerText('#tables');
   assert.ok(rows.includes('Inventaire physique'));assert.ok(!rows.includes('VENTE-TEST'));assert.ok(!rows.includes('BC-1'));
   assert.equal(await page.locator('#tables button').count(),0);
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.close();
 }
 assert.deepEqual(errors,[]);console.log('Chrome + PostgreSQL : comptes district et structures, valorisation, ventes et export validés');
 }finally{await browser.close();await pool.end()}
})().catch(e=>{console.error(e);process.exitCode=1});