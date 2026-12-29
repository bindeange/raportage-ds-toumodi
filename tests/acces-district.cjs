const {chromium}=require('playwright-core'),{Pool}=require('pg'),assert=require('node:assert/strict');
const pool=new Pool(),C=require('../billing-common'),routes={};
const app={get(){},post:(p,f)=>routes[p]=f};
async function storage(actor){
 let status=200,data;
 await routes['/api/inventory/billing/account-storage']({clinicalActor:actor},{set(){},status(n){status=n;return this},json(d){data=d}});
 return {status,data};
}
async function main(){
 await pool.query('CREATE TABLE inventory_products(id uuid primary key)');
 await C.ensure(pool);C.initialize=async()=>{};
 require('../billing-api').install(app,{pool,prepare:async()=>{}});
 const user={id:'7',role:'ADMIN',nom_entite:'District test'},auth={token:'demo-session',user};
 assert.equal((await storage({role:'USER',id:8})).status,403);
 const a=await storage(user),b=await storage(user),c=await storage({...user,id:'9'});
 assert(a.status===200&&a.data.secret&&a.data.secret===b.data.secret&&a.data.secret!==c.data.secret);
 const browser=await chromium.launch({channel:'chrome'});
 try{
 const page=await browser.newPage({serviceWorkers:'block'}),errors=[];
 page.setDefaultTimeout(8500);page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
 const context={user:{id:'7',name:'District test',role:'ADMIN'},stock:[],products:[],entities:[],programs:[],remittances:[]};
 await page.route('**/*',async route=>{
  const r=route.request(),p=new URL(r.url()).pathname;
  if(p==='/api/clinical/bootstrap')return route.fulfill({json:{structures:[user]}});
  if(p==='/api/clinical/login')return route.fulfill({json:{ok:true,...auth}});
  if(p.startsWith('/api/')){
   if(r.headers().authorization!=='Bearer demo-session')return route.fulfill({status:401,json:{ok:false}});
   if(p.endsWith('/account-storage'))return route.fulfill({json:(await storage(user)).data});
   return route.fulfill({json:{ok:true,...context,documents:[],factures:[],summary:null}});
  }
  if(/^\/inventaire\/(facturation\.(js|css|html)|billing-(barcode|vault)\.js)$/.test(p))return route.fulfill({path:'.'+p});
  return route.abort();
 });
 const url='https://district.test/inventaire/facturation.html?create=';
 await page.goto(url+'CLIENT_INVOICE');
 assert(!await page.isVisible('#local-code'));
 await page.selectOption('#account','7');await page.fill('#password','1234');await page.click('#login');
 await page.waitForSelector('#editor');assert.equal(await page.innerText('#editor-title'),'Facture client');
 for(const kind of ['CLIENT_RECEIPT','SUPPLIER_PAYMENT','SUPPLIER_INVOICE','CLIENT_INVOICE']){
  await page.goto(url+kind);await page.waitForSelector('#editor');assert(!await page.isVisible('#access'));
 }
 await page.evaluate(async context=>{await BillingVault.unlock('legacy-test',{auth:{token:'demo-session'},context,documents:[],summary:null});BillingVault.lock()},context);
 await page.goto(url);await page.waitForSelector('#previous');await page.click('#previous');
 await page.fill('#local-code','legacy-test');await page.click('#unlock');await page.waitForSelector('#workspace');
 await page.click('#lock');await page.waitForSelector('#login');
 await page.evaluate(()=>sessionStorage.setItem('toumodi_inventory_auth',JSON.stringify({token:'expired',user:{role:'ADMIN'}})));
 await page.goto(url);await page.waitForFunction(()=>!document.querySelector('#login').disabled&&!sessionStorage.getItem('toumodi_inventory_auth'));
 assert(!await page.isVisible('#workspace'));assert.deepEqual(errors,[]);
 console.log('Connexion unique, création des quatre pièces, droits, session expirée et ancienne copie vérifiés.');
 }catch(e){console.error(e);throw e}finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());