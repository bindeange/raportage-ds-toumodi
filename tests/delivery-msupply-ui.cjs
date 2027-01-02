'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright-core');
async function run(){
 const html=fs.readFileSync('index.html','utf8');
 const section=html.slice(html.indexOf('<div id="district-livraisons-view"'),html.indexOf('<div id="district-period-view"'));
 const browser=await chromium.launch({channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.setContent('<!doctype html><style>'+fs.readFileSync('portal.css','utf8')+'</style>'+section);
  await page.evaluate(()=>{
   window.clinicalToken='test';window.loadDistrictLivraisons=async()=>{window.loaded=(window.loaded||0)+1};
   document.querySelector('#livraisons-period').innerHTML='<option value="12/2026">12/2026</option><option value="2/2028">2/2028</option>';
   window.fetch=async (url,opts)=>{
    window.called=JSON.parse(opts.body);window.calledUrl=url;window.calledAuth=opts.headers.Authorization;
    if(window.called.password==='invalid')return {ok:false,status:422,json:async()=>({ok:false,error:'Identifiants mSupply refusés.'})};
    return {ok:true,json:async()=>({ok:true,month:window.called.month,from:'2026-12-01',to:'2026-12-31',invoices:3,imported:2,covered:1,issues:[{structure:'CSU',code:'X',reason:'Inconnu'}],issueCount:1})};
   };
  });
  await page.addScriptTag({path:'delivery-msupply-ui.js'});await page.locator('#delivery-msupply-open').click();
  assert.match(await page.locator('#delivery-msupply-range').innerText(),/01\/12\/2026.*31\/12\/2026/);
  await page.locator('#delivery-msupply-username').fill('test');await page.locator('#delivery-msupply-password').fill('invalid');await page.locator('#delivery-msupply-submit').click();
  await page.waitForFunction(()=>document.querySelector('#delivery-msupply-dialog-status').textContent.includes('refusés'));
  assert.equal(await page.locator('#delivery-msupply-password').inputValue(),'');assert(await page.locator('#delivery-msupply-dialog').isVisible());
  await page.locator('#delivery-msupply-password').fill('dummy');await page.locator('#delivery-msupply-submit').click();await page.waitForFunction(()=>window.loaded===1);
  assert.deepEqual(await page.evaluate(()=>[window.calledUrl,window.called.month,window.calledAuth]),['/api/deliveries/msupply','2026-12','Bearer test']);
  assert.equal(await page.locator('#delivery-msupply-password').inputValue(),'');assert(await page.locator('#delivery-msupply-status').isVisible());assert.match(await page.locator('#delivery-msupply-status').innerText(),/2 ligne\(s\)/);
  await page.locator('#delivery-msupply-issue-count').click();assert(await page.getByText('Inconnu',{exact:true}).isVisible());
  await page.locator('#livraisons-period').selectOption('2/2028');assert(!await page.locator('#delivery-msupply-status').isVisible());
  await page.locator('#delivery-msupply-open').click();assert.match(await page.locator('#delivery-msupply-range').innerText(),/29\/02\/2028/);
  assert.deepEqual(errors,[]);console.log('Chromium : dates, authentification, retour au tableau, diagnostic, changement de mois et effacement du mot de passe vérifiés.');
 }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
