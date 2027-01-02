const {chromium}=require('playwright-core'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'}),headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
 page.setDefaultTimeout(6000);
 let posted,bulkPosted,pcInventory,validation,catalogSynced=[],scannerPolls=0,cachedMsupply=true,createdMsupply=0;const errors=[];
 page.on('dialog',async d=>d.type()==='confirm'?d.accept():d.dismiss());
 page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
 const user={id:1,role:'ADMIN',nom_entite:'District test'},structure='Centre de test',now=new Date().toISOString();
 const row={id:'abcd',structure,agent:'Agent test',updated_at:now,inventory_date:now.slice(0,10),line_count:1,validated:true,total_value_fcfa:600};
 const product={id:'article',cip:'101',name:'Article test',unit:'Boîte',unit_price_fcfa:100,lots:[{lot_number:'EXISTANT',expiry_date:'2028-12-31'},{lot_number:'NOUVEAU',expiry_date:'2029-06-30'}],program_id:1,program_name:'PNLP',barcodes:['101','LOT-N'],barcode_details:[{code:'101',type:'PRODUCT'},{code:'LOT-N',type:'LOT',lot_number:'NOUVEAU',expiry_date:'2029-06-30'}],lignes_inventaire:1,stock_disponible:0};
 const productCMU={id:'article-cmu',cip:'101',name:'Article CMU sans code-barres',unit:'Boîte',program_id:2,program_name:'CMU',barcodes:[],barcode_details:[],lignes_inventaire:0};
 const productAlpha={id:'article-alpha',cip:'100',name:'Alpha',unit:'Comprimé',unit_price_fcfa:20,program_id:1,program_name:'PNLP',barcodes:[],barcode_details:[],lignes_inventaire:0};
 const recLocal={id:'rec-local',cip:'R001',name:'Libellé local',unit:'Comprimé',unit_price_fcfa:50,program_id:3,program_name:'Recouvrables',barcodes:[],barcode_details:[],lots:[]};
 const msupply={store:'store-test',scope:'all-items',list:{id:'all-items',name:'Catalogue complet mSupply'},refreshedAt:now,items:[{id:'r1',code:'R001',name:'Paracétamol 500 mg comprimé',unit:'Comprimé'},{id:'r2',code:'R700',name:'Produit inconnu',unit:'Boîte'},{id:'r3',code:'R003',name:'Paracétamol 100 mg comprimé',unit:'Comprimé'}]};
 const mock={'clinical/bootstrap':{structures:[user,{id:2,nom_entite:structure,role:'USER'}]},'clinical/login':{token:'test',user},'inventory/inventories':{inventories:[row]},'inventory/inventories/abcd':{inventory:{...row,lines:[{product_name:product.name,quantity:2,unit_price_fcfa:300}]}},'inventory/settings':{settings:{}},'inventory/programs':{programs:[{name:'PNLP',id:1,product_count:2},{name:'CMU',id:2,product_count:1},{name:'Recouvrables',id:3,product_count:1}]},'inventory/catalog':{products:[product,productCMU,productAlpha,recLocal]}};
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url()),path=u.pathname;
  if(path==='/api/inventory/count-reference'){
   assert.equal(u.searchParams.get('structure'),structure);if(u.searchParams.get('program_id')==='3')return r.fulfill({json:{ok:true,references:[]}});assert.equal(u.searchParams.get('program_id'),'1');
   return r.fulfill({json:{ok:true,references:[
    {product_id:'article',lot_number:'EXISTANT',expiry_date:'2028-12-31',unit:'Boîte',unit_price_fcfa:'200',same_structure:true},
    {product_id:'article',lot_number:'NOUVEAU',expiry_date:'2029-06-30',unit:'Boîte',unit_price_fcfa:'210',same_structure:false}
   ]}});
  }
  if(path==='/api/inventory/msupply-recouvrables'){
   assert.equal(r.request().headers().authorization,'Bearer test');
   if(r.request().method()==='POST'){const b=r.request().postDataJSON();assert.equal(b.username,'msupply-test');assert.equal(b.password,'secret-fictif');cachedMsupply=true}
   return r.fulfill({json:{ok:true,snapshot:cachedMsupply?msupply:null}});
  }
  if(path==='/api/inventory/articles/create'){
   const {article}=r.request().postDataJSON();assert.equal(article.cip,'R700');assert.equal(article.program_name,'Recouvrables');assert.equal(article.unit_price_fcfa,0);createdMsupply++;
   const saved={...article,program_id:'3',lots:[],barcodes:[],barcode_details:[]};mock['inventory/catalog'].products.push(saved);
   return r.fulfill({json:{ok:true,created:true,article:saved}});
  }
  if(path==='/api/inventory/scanner/create')return r.fulfill({json:{ok:true,id:'scanner-test',code:'12345678901234567890123456789012',expires:Date.now()+3600000}});
  if(path==='/api/inventory/scanner/poll')return r.fulfill({json:{ok:true,paired:true,events:scannerPolls++===0?[{seq:1,raw:'LOT-N'}]:[]}});
  if(path==='/api/inventory/scanner/close')return r.fulfill({json:{ok:true,closed:true}});
  if(path==='/api/inventory/mobile/catalog/sync'){catalogSynced.push(r.request().postDataJSON());return r.fulfill({json:{ok:true,conflicts:[],lot_conflicts:[],products:mock['inventory/catalog'].products}})};
  if(path==='/api/inventory/inventories/sync'){
   pcInventory=r.request().postDataJSON().inventory;
   return r.fulfill({json:{ok:true,inventory_id:pcInventory.id,lines:pcInventory.lines.length,sync_revision:'1'}});
  }
  if(pcInventory&&path==='/api/inventory/inventories/'+pcInventory.id+'/validate'){
   validation=r.request().postDataJSON();pcInventory.validated=true;
   return r.fulfill({json:{ok:true,validated:true,sync_revision:'2'}});
  }
  if(pcInventory&&path==='/api/inventory/inventories/'+pcInventory.id){
   return r.fulfill({json:{ok:true,inventory:{id:pcInventory.id,structure:pcInventory.structure,agent:pcInventory.agent,inventory_date:pcInventory.date,validated:pcInventory.validated,sync_revision:pcInventory.validated?'2':'1',lines:pcInventory.lines.map(l=>({product_name:l.productName,program_name:l.programName,lot:l.lot,expiry_date:l.expiry,quantity:l.quantity,unit:l.unit,unit_price_fcfa:l.unitPriceFcfa}))}}});
  }
  if(path==='/api/inventory/catalog/articles/bulk'){
   bulkPosted=r.request().postDataJSON();
   for(const item of bulkPosted.items){const target=mock['inventory/catalog'].products.find(p=>p.id===item.id);Object.assign(target,{name:item.name,unit:item.unit,unit_price_fcfa:item.unit_price_fcfa})}
   return r.fulfill({json:{ok:true,updated:bulkPosted.items.length}});
  }
  if(path==='/api/inventory/catalog/import'){
   posted=r.request().postDataJSON();
   return r.fulfill({json:{ok:true,token:'test',added:2,updated:0,unchanged:0,removed:0,before:{PNLP:1,CMU:1},after:{PNLP:2,CMU:2}}});
  }
  if(path==='/api/inventory/apk'){assert.equal(r.request().headers().authorization,'Bearer test');return r.fulfill({body:Buffer.from('apk-test'),contentType:'application/vnd.android.package-archive',headers:{'Content-Disposition':'attachment; filename="Inventaire-DS-5.1.apk"'}});}
  if(path.startsWith('/api/'))return r.fulfill({json:{ok:true,...mock[path.slice(5)]}});
  const name=path.split('/').pop()||'index.html';
  if(!['index.html','bureau.css','bureau.js','xlsx.min.js','mobile.html','bureau.webmanifest','apk-installation.svg','android-release.json','count-recognition.js'].includes(name))return r.abort();
  return r.fulfill({path:'inventaire/'+name});
 });
 await page.goto('https://district.test/inventaire/');
 assert.equal(await page.locator('#login-card a[href="/inventaire/telecharger-apk"]').count(),0);
 const click=s=>page.locator(s).first().click(),visible=s=>page.locator(s).first().waitFor({state:'visible'});
 await page.waitForSelector('#account option:nth-child(2)',{state:'attached'});
 await page.selectOption('#account','1');await page.fill('#password','test');await click('.auth button');
 await visible('#recent button');
 assert.equal(await page.locator('#metrics strong').first().textContent(),'1');
 await click('#recent button');await visible('#detail-body tr');assert.match(await page.innerText('#detail-body'),/Article test/);
 await click('nav a[href="#bord"]');await click('[data-tone=red]');await visible('#art-body button');assert.equal(await page.inputValue('#risk'),'red');
 await click('#art-body button');await visible('#art-form');assert.equal(await page.inputValue('#f-name'),'Article test');
 for(const width of [1366,1024,1920]){
  await page.setViewportSize({width,height:880});
  for(const key of ['bord','receptions','saisie','structures','articles','catalogue','programmes','mobile','parametres']){
   await click('nav a[href="#'+key+'"]');await visible('#'+key);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key+' overflow '+width);
  }
 }
 await click('nav a[href="#articles"]');await page.selectOption('#articles-program','1');
 assert.equal(await page.locator('#articles-body tr').count(),2);assert.match(await page.locator('#articles-body tr').first().innerText(),/Alpha/);
 assert.equal(await page.locator('#articles-body button').count(),0);
 assert.equal(await page.locator('#articles button#articles-edit').count(),1);
 await click('#articles-edit');
 assert.equal(await page.locator('#articles-body input').count(),6);
 await page.locator('#articles-body tr').first().locator('[data-field=name]').fill('A Alpha actualisé');
 await page.locator('#articles-body tr').last().locator('[data-field=price]').fill('200');
 assert.equal(await page.locator('#articles-save').isEnabled(),true);await click('#articles-save');
 await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('enregistré(s)'));
 assert.equal(bulkPosted.items.length,2);assert.equal(bulkPosted.items[0].name,'A Alpha actualisé');
 assert.equal(bulkPosted.items[1].unit_price_fcfa,200);
 assert.equal(await page.locator('#articles-body input').count(),0);
 await click('nav a[href="#structures"]');await click('#team button');await visible('#receptions');assert.equal(await page.inputValue('#inv-struct'),structure);
 await click('nav a[href="#mobile"]');
 assert.equal(await page.locator('#mobile a[href$=".apk"]').count(),0);
 assert.equal(await page.locator('#mobile a[href="mobile.html"].p').count(),1);
 assert.equal(await page.locator('.apk-qr img').count(),1);
 await page.waitForFunction(()=>{const i=document.querySelector('.apk-qr img');return i.complete&&i.naturalWidth>0});
 assert.equal(await page.locator('.apk-qr a').getAttribute('href'),'https://raportage-ds-toumodi.onrender.com/inventaire/#mobile');
 assert.match(await page.locator('.apk-qr').innerText(),/compte administrateur/);
 const apkDownload=page.waitForEvent('download');await click('[onclick="downloadApk()"]');
 assert.equal((await apkDownload).suggestedFilename(),'Inventaire-DS-5.1.apk');
 assert.match(await page.locator('#mobile').innerText(),/Synchroniser avec le District/);
 const wait=page.waitForEvent('download');await click('[onclick="mobileExport()"]');const file=await wait;
 const x=require('../inventaire/xlsx.min.js'),book=x.read(fs.readFileSync(await file.path()),{type:'buffer'});
 assert.equal(book.Sheets.Articles.A2.v,'101');
 const exported=x.utils.sheet_to_json(book.Sheets.Articles,{defval:''});
 assert.ok(exported.some(r=>r.Programme==='CMU'&&r.CIP==='101'&&r['Codes-barres']===''));
 assert.ok(book.Sheets.CIP_partages);
 const mobile=x.utils.book_new();
 x.utils.book_append_sheet(mobile,x.utils.aoa_to_sheet([['CIP','DCI','Programme','Prix de vente','Codes-barres','Lot'],['0123','Aspirine','PNLP',123,'0045;test56','Lot 1'],['0123','Aspirine','PNLP',123,'','Lot 2']]),'Articles');
 x.utils.book_append_sheet(mobile,x.utils.aoa_to_sheet([['Code CIP','DCI'],['0123','Aspirine CMU']]),'CMU');
 const uploaded={name:'articles.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(x.write(mobile,{type:'buffer',bookType:'xlsx'}))};
 await page.setInputFiles('#xfile',uploaded);
 await visible('#import-preview');assert.match(await page.innerText('#import-programs'),/CMU/);
 assert.equal(posted.items.length,2);assert.equal(posted.items[0].unit_price_fcfa,123);
 assert.deepEqual(posted.items[0].barcode_details.map(d=>d.code),['0045','test56']);
 assert.equal(posted.items[1].program_name,'CMU');assert.equal(posted.items[1].cip,'0123');
 await click('#import-confirm');
 await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('ajouté(s)'));
 assert.equal(posted.apply,true);assert.equal(posted.mode,'add');
 await page.locator('button[onclick="chooseImport(\'replace\')"]').evaluate(el=>el.click());
 await page.setInputFiles('#xfile',uploaded);
 await visible('#import-preview');assert.equal(await page.locator('#import-confirm').isEnabled(),false);
 const backup=page.waitForEvent('download');await click('#import-backup');await backup;assert.equal(await page.locator('#import-confirm').isEnabled(),true);
 await click('#import-preview button[onclick="cancelImport()"]');
 // Le PWA du bureau conserve son menu et le comptage sur PC.
 assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'),'bureau.webmanifest');
 await click('nav a[href="#saisie"]');await page.selectOption('#count-structure',structure);await page.selectOption('#count-program','1');await page.fill('#count-agent','Agent PC');
 await click('#count-start button');await visible('#count-work');await page.waitForFunction(()=>!document.querySelector('#count-code').disabled);
 const countRow=i=>page.locator('#count-rows tr[data-index="'+i+'"]');
 const cell=(i,f)=>countRow(i).locator('[data-field="'+f+'"]');
 // Recherche semi-automatique DCI dans le seul programme, puis lot et code.
 await page.fill('#count-code','article');await visible('#count-suggestions button');assert.equal(await page.locator('#count-suggestions button').count(),1);
 assert.doesNotMatch(await page.innerText('#count-suggestions'),/CMU/);
 await click('#count-suggestions button');
 assert.equal(await cell(0,'lot').inputValue(),'EXISTANT');assert.equal(await cell(0,'expiry').inputValue(),'2028-12-31');
 assert.equal(await cell(0,'unit').inputValue(),'Boîte');assert.equal(await cell(0,'unitPriceFcfa').inputValue(),'200');
 assert.equal(await cell(0,'quantity').inputValue(),'');
 await page.fill('#count-code','EXIST');await visible('#count-suggestions button');assert.match(await page.innerText('#count-suggestions'),/Lot EXISTANT/);
 await click('#count-suggestions button');assert.equal(await page.locator('#count-rows tr[data-index]').count(),1);
 await cell(0,'quantity').fill('3');await cell(0,'unit').fill('Comprimé');
 await countRow(0).locator('[data-barcode]').click();await page.fill('#count-barcode-value','CODE-AJOUTE');await page.locator('#count-barcode button[type=submit]').click();
 await page.waitForFunction(()=>document.querySelector('#count-barcode').hidden);
 assert.equal(await cell(0,'quantity').inputValue(),'3');assert.equal(await cell(0,'unit').inputValue(),'Comprimé');assert.equal(catalogSynced[0].barcodes[0].code,'CODE-AJOUTE');await cell(0,'unit').fill('Boîte');
 await page.fill('#count-code','101');await page.locator('#count-code').press('Enter');assert.equal(await page.locator('#count-rows tr[data-index]').count(),1);
 // Le téléphone ajoute un deuxième lot distinct ; pas d'incrément automatique.
 await click('#count-phone');await page.waitForFunction(()=>document.querySelectorAll('#count-rows tr[data-index]').length===2);
 assert.equal(await cell(1,'lot').inputValue(),'NOUVEAU');assert.equal(await cell(1,'expiry').inputValue(),'2029-06-30');assert.equal(await cell(1,'unitPriceFcfa').inputValue(),'210');
 await cell(1,'quantity').fill('2');
 // Ajout manuel d'un autre lot, sans fusionner ni modifier les quantités existantes.
 await countRow(0).locator('[data-other]').click();
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),3);
 await cell(2,'lot').fill('LOT-MANUEL');await cell(2,'lot').press('Tab');
 assert.equal(await cell(2,'lot').inputValue(),'LOT-MANUEL');
 await countRow(2).locator('[data-remove]').click();
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),2);
 // Import Excel : ignorer explicitement un absent, reconnaître une DCI accentuée,
 // ne pas dupliquer un article déjà présent et conserver la quantité vide.
 await click('#count-paste-open');await page.fill('#count-paste-text','DCI\r\nArticle test\r\nA ALPHA ACTUALISE\r\nProduit inconnu');
 await click('#count-paste-preview');await visible('#count-paste-review');
 assert.equal(await page.locator('#count-paste-apply').isEnabled(),false);
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),3,'recognized rows added immediately');
 await page.waitForFunction(()=>document.querySelector('#count-paste-rows').textContent.includes('R700'));
 assert.match(await page.innerText('#count-paste-rows'),/À traiter dans un inventaire Recouvrables/);
 assert.equal(await page.locator('[data-msupply]').count(),0,'no cross-program additions');
 await click('[data-paste-ignore]');
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),3);
 assert.equal(await cell(2,'unit').inputValue(),'Comprimé');assert.equal(await cell(2,'unitPriceFcfa').inputValue(),'20');assert.equal(await cell(2,'quantity').inputValue(),'');
 await click('#count-final');await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('quantité physique à renseigner'));
 assert.equal(pcInventory,undefined);
 await cell(2,'quantity').fill('0');
 assert.match(await page.innerText('#count-value'),/1\s?020/);
 // Les données saisies restent après rechargement ; modifier la ligne reste possible.
 await click('#phone-close');
 await page.reload();await visible('#count-work');await page.waitForFunction(()=>!document.querySelector('#count-code').disabled);
 assert.equal(await cell(2,'quantity').inputValue(),'0');assert.equal(await cell(0,'quantity').inputValue(),'3');
 await cell(0,'unit').fill('Boîte');await cell(1,'unitPriceFcfa').fill('210');
 await cell(1,'expiry').fill('2029-07-31');
 if(process.env.COUNT_SCREENSHOT)await page.screenshot({path:process.env.COUNT_SCREENSHOT,fullPage:true});
 await click('#count-save');await page.waitForFunction(()=>document.querySelector('#count-sync').textContent.includes('version 1'));
 assert.equal(pcInventory.validated,false);assert.equal(pcInventory.lines.length,3);
 assert.equal(pcInventory.lines[0].lot,'EXISTANT');assert.equal(pcInventory.lines[1].expiry,'2029-07-31');assert.equal(pcInventory.lines[2].quantity,0);assert.ok(catalogSynced.every(s=>s.lots.every(l=>l.lot_number!=='NOUVEAU')));
 await click('#count-final');await page.waitForFunction(()=>document.querySelector('#detail-title').textContent.includes('Agent PC'));
 assert.deepEqual(validation,{expected_revision:1,complete:true});assert.match(await page.innerText('#detail-state'),/Inventaire validé/);
 // Une nouvelle saisie Recouvrables : la liste distante non synchronisée
 // est téléchargée avec les identifiants mSupply, puis compare les DCI restantes.
 cachedMsupply=false;await click('nav a[href="#saisie"]');await visible('#count-start');
 await page.selectOption('#count-structure',{label:structure});await page.selectOption('#count-program','3');await page.fill('#count-agent','Agent PC');
 await click('#count-start button');await page.waitForFunction(()=>!document.querySelector('#count-code').disabled);
 await click('#count-paste-open');await page.fill('#count-paste-text','Libellé local\nParacetamol 500 mg comprimé\nProduit inconnu');
 await click('#count-paste-preview');await visible('#count-msupply-login');
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),1);
 await page.fill('#count-msupply-user','msupply-test');await page.fill('#count-msupply-password','secret-fictif');await click('#count-msupply-sync');
 await page.waitForFunction(()=>document.querySelectorAll('[data-msupply]').length===2);
 assert.match(await page.innerText('#count-paste-rows'),/R001/);assert.match(await page.innerText('#count-paste-rows'),/Catalogue : Libellé local/);assert.match(await page.innerText('#count-paste-rows'),/À créer dans le catalogue/);
 await page.setViewportSize({width:1024,height:880});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'paste overflow 1024');
 if(process.env.PASTE_SCREENSHOT)await page.screenshot({path:process.env.PASTE_SCREENSHOT,fullPage:true});await page.setViewportSize({width:1440,height:900});
 assert.equal(await page.inputValue('#count-msupply-password'),'');
 await page.selectOption('[data-msupply="0"]','r1');await click('[data-ms-all="1"]');await visible('#count-msupply-browser');
 await page.fill('#count-msupply-search','R700');await page.selectOption('#count-msupply-browser-results','r2');await click('#count-msupply-choose');assert.equal(await page.inputValue('[data-msupply="1"]'),'r2');await click('#count-paste-apply');
 await page.waitForFunction(()=>document.querySelector('#count-paste').hidden);
 assert.equal(createdMsupply,1);assert.equal(await page.locator('#count-rows tr[data-index]').count(),2);
 assert.equal(await cell(0,'unitPriceFcfa').inputValue(),'50');assert.equal(await cell(1,'unitPriceFcfa').inputValue(),'');assert.equal(await cell(1,'quantity').inputValue(),'');assert.equal(await cell(1,'unit').inputValue(),'Boîte');
 await click('#count-paste-open');await page.fill('#count-paste-text','Produit inconnu\nProduit inconnu');await click('#count-paste-preview');
 assert.equal(await page.locator('#count-rows tr[data-index]').count(),2);assert.equal(createdMsupply,1);
 await click('footer button');await visible('#login-card');
 await page.goto('https://district.test/inventaire/mobile.html');await visible('#initGo');
 assert.deepEqual(errors,[]);console.log('Bureau 1024/1366/1920, filtres, transmission, catalogue Excel et saisie mobile vérifiés');
 }catch(e){console.error(e);throw e}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

