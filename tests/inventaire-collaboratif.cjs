const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const body='0345312000011',gtin=body+String((10-[...body].reduce((v,n,i)=>v+Number(n)*(i%2===0?3:1),0)%10)%10);
const invite='INVDS1:192.168.10.2:9000:'+'A'.repeat(43);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),args:['--no-sandbox']});
 const errors=[],alerts=[],published=[];let host,hostId,server=false,dropAck=false,writes=0;
 try{
 const setup=async(name,role)=>{
  const page=await browser.newPage({viewport:{width:390,height:780},serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{alerts.push(d.message());return d.accept()});
  await page.route('**/*',async route=>{
   const file=new URL(route.request().url()).pathname.split('/').pop();
   if(['mobile.html','collaboratif.js','xlsx.min.js'].includes(file))return route.fulfill({body:fs.readFileSync('inventaire/'+file),contentType:file.endsWith('.js')?'application/javascript':'text/html'});
   published.push(route.request().url());return route.abort();
  });
  await page.exposeFunction('mockLan',async(method,...args)=>{
   if(method==='start'){hostId=args[0];server=true;return {invite,qr:'AA=='}}
   if(method==='close'){server=false;return null}
   if(method==='send'){
    if(!server)throw Error('Hôte indisponible');
    assert.equal(args[0],invite);
    const req=JSON.parse(args[1]);
    if(req.kind==='write')writes++;
    const answer=await host.evaluate(([raw,hostId])=>new Promise(resolve=>{
     window.mockReplies.set('req',resolve);window.invLanHostRequest('req',hostId,raw);
    }),[args[1],hostId]);
    if(req.kind==='write'&&dropAck){dropAck=false;throw Error('Accusé perdu après enregistrement');}
    return JSON.parse(answer);
   }
  });
  await page.addInitScript(({name,role,gtin})=>{
   if(!localStorage.getItem('inv')){
    localStorage.setItem('inv',JSON.stringify({users:[{n:name,r:'admin'}],progs:['CMU'],units:['Boîte'],prods:{},sess:[],server:'',str:[{id:'S1',nom:'CSU FICTIF'}],cat:role==='host'?{C1:{cip:gtin,dci:'Produit fictif',prog:'CMU',unit:'Boîte',prix:75,lots:{'LOT-CAT':{exp:'2028-11-30'}}}}: {}}));
    sessionStorage.setItem('u',name);
   }
   window.mockReplies=new Map();
   const reply=(id,p)=>p.then(o=>window.invLanResult(id,JSON.stringify(o),''),e=>window.invLanResult(id,'',e.message));
   window.InventaireAndroid={
    lanStart(id,hostId){reply(id,window.mockLan('start',hostId))},lanClose(){window.mockLan('close')},
    lanSend(id,code,req){reply(id,window.mockLan('send',code,req))},
    lanReply(id,body){const fn=window.mockReplies.get(id);window.mockReplies.delete(id);fn?.(body)}
   };
  },{name,role,gtin});
  await page.goto('https://fixture.test/inventaire/mobile.html');return page;
 };
 const click=async(p,name)=>{const target=p.getByRole('button',{name,exact:true});const menu=p.locator('.smart-panel').getByRole('button',{name,exact:true,includeHidden:true});if(await menu.count()&&await p.locator('.smart-panel').isHidden())await p.getByRole('button',{name:'Actions',exact:true}).click();await target.click()};
 const add=async(p,lot,qty,price)=>{
  await p.evaluate(raw=>{window.InventaireAndroid.scanBarcode=()=>window.nativeBarcodeResult(raw);InvCollab.scanProduct()},']d2\x1d01'+gtin+'10'+lot+'\x1d17280430');
  assert.equal(await p.locator('#collab-lot').inputValue(),lot);assert.equal(await p.locator('#collab-exp').inputValue(),'2028-04-30');await p.locator('#collab-qty').fill(String(qty));
  assert.match(await p.locator('.unit-label').innerText(),/Boîte/);await p.locator('#collab-price-scope').selectOption('lot');await p.locator('#collab-price').fill(String(price));await click(p,'Enregistrer');
 };
 host=await setup('Hôte','host');const guest=await setup('Agent','guest');
 const join=async p=>{await click(p,'+ Nouvel inventaire');await click(p,'Inventaire collaboratif');await click(p,'Rejoindre avec un QR code');await p.locator('#collab-invite').fill(invite);await click(p,'Rejoindre');await p.getByText('Inventaire collaboratif',{exact:true}).waitFor()};
 await click(host,'+ Nouvel inventaire');await click(host,'Inventaire collaboratif');await click(host,'Héberger une session');
 await host.locator('#ss').selectOption('S1');await host.locator('#sp').selectOption('CMU');await click(host,'Commencer l’inventaire');
 await host.getByAltText('QR code de connexion').waitFor();await click(host,'Compter');
 await join(guest);
 await add(host,'LOT-A',11,80);await guest.locator('.counted-card').filter({hasText:'LOT-A'}).waitFor();
 await click(guest,'Ajouter article');await guest.locator('.picker-row').filter({hasText:'Produit fictif'}).click();
 assert.match(await guest.locator('.lot-entry').filter({hasText:'LOT-CAT'}).innerText(),/2028-11-30/);assert.match(await guest.locator('.lot-entry').filter({hasText:'LOT-A'}).innerText(),/80 FCFA/);
 await click(guest,'+ Nouveau lot');await guest.locator('#collab-lot').fill('LOT-B');await guest.locator('#collab-exp').fill('2028-04-30');await guest.locator('#collab-qty').fill('7');await guest.locator('#collab-price-scope').selectOption('lot');await guest.locator('#collab-price').fill('90');await click(guest,'Enregistrer');await host.locator('.counted-card').filter({hasText:'LOT-B'}).waitFor();
 assert.equal(await host.locator('.counted-card').count(),2);
 const lot=p=>p.locator('.counted-card').filter({hasText:'LOT-A'});
 await lot(host).click();await lot(guest).click();
 await host.locator('#collab-qty').fill('15');await host.locator('#collab-price').fill('85');await guest.locator('#collab-qty').fill('25');await guest.locator('#collab-price').fill('95');
 await click(host,'Enregistrer');await click(guest,'Enregistrer');
 await guest.waitForFunction(()=>!document.body.innerText.includes('attend la confirmation'));
 assert.ok(alerts.some(x=>x.includes('Ce lot a été modifié')&&x.includes('Votre saisie : 25')));
 assert.match(await lot(host).innerText(),/15 Boîte/);
 dropAck=true;const before=writes;
 await lot(guest).click();await guest.locator('#collab-qty').fill('19');await guest.locator('#collab-price').fill('100');await click(guest,'Enregistrer');
 await host.getByText('19 Boîte',{exact:true}).waitFor();
 await guest.reload();await join(guest);
 await guest.waitForFunction(()=>!document.body.innerText.includes('attend la confirmation'));
 assert.equal(writes-before,2);assert.equal(await host.locator('.counted-card').count(),2);
 assert.equal(await host.evaluate(()=>JSON.parse(localStorage.getItem('invds-collab-1')).state.seq),4);
 await click(host,'Clôturer');
 assert.equal(await host.evaluate(()=>JSON.parse(localStorage.getItem('inv')).sess[0].lines.length),2);
 assert.deepEqual(await host.evaluate(()=>Object.fromEntries(JSON.parse(localStorage.getItem('inv')).sess[0].lines.map(l=>[l.lot,l.pv]))),{'LOT-A':100,'LOT-B':90});
 assert.equal(await guest.evaluate(()=>JSON.parse(localStorage.getItem('inv')).sess.length),0);
 await guest.getByText('Clôturé',{exact:true}).waitFor();
 assert.deepEqual(published,[]);
 assert.deepEqual(errors,[]);
 console.log('OK : structure et programme, QR (interface simulée), deux lots, écriture concurrente, reconnexion après perte d’accusé, clôture locale sans API.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

