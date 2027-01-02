const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'}),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(7000);
  const errors=[],dialogs=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async d=>{dialogs.push(d.message());await (d.type()==='confirm'?d.accept():d.dismiss())});
  const admin={id:1,nom_entite:'DIRECTION DU DISTRICT',role:'ADMIN'},centre={id:2,nom_entite:'CSU BINAVA',role:'USER'};
  const structures=[admin,centre],products=[
   {id:'r',cip:'00123',name:'Produit recouvrable',program_name:'Recouvrables',unit:'Boîte',unit_price_fcfa:'100',barcode_details:[],lots:[]},
   {id:'c',cip:'00123',name:'Article CMU',program_name:'CMU',unit:'Flacon',unit_price_fcfa:'50',barcode_details:[],lots:[{lot_number:'CAT-01',expiry_date:'2029-01-31'}]},
   {id:'a',cip:'00234',name:'Alpha CMU',program_name:'CMU',unit:'Comprimé',unit_price_fcfa:'0',barcode_details:[],lots:[]}
  ];
  let transmitted,phoneSent;const published=[];
  const mocks={'clinical/bootstrap':{structures},'clinical/login':{token:'mock-token',user:admin},'clinical/context':{user:admin,structures:[centre]},'inventory/devices':{token:'invdev_mock',user:admin,device_id:'test-device'},'inventory/programs':{programs:[{name:'CMU'},{name:'Recouvrables'}]}};
  await page.route('**/*',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;
   if(path==='/api/inventory/scanner/pair'){assert.equal(req.postDataJSON().code,'12345678901234567890123456789012');return route.fulfill({json:{ok:true,id:'pc',key:'sender'}})}
   if(path==='/api/inventory/scanner/send'){phoneSent=req.postDataJSON();return route.fulfill({json:{ok:true,seq:1}})}
   if(path==='/api/inventory/mobile/catalog/sync'){
    const body=req.postDataJSON();requests.push(body);
    for(const lot of body.lots||[]){const p=products.find(x=>x.id===lot.product_id);if(p&&!p.lots.some(l=>l.lot_number===lot.lot_number))p.lots.push({lot_number:lot.lot_number,expiry_date:lot.expiry_date});}
    for(const b of body.barcodes||[]){const p=products.find(x=>x.id===b.product_id);if(p&&!p.barcode_details.some(d=>d.code===b.code))p.barcode_details.push({code:b.code,type:b.type||'PRODUCT',lot_number:b.lot_number,expiry_date:b.expiry_date});}
    return route.fulfill({json:{ok:true,products,added:body.barcodes?.length||0,lots_added:body.lots?.length||0,conflicts:[],lot_conflicts:[]}})
   }
   if(path==='/api/inventory/audit/sync')return route.fulfill({json:{ok:true,accepted:req.postDataJSON().events.map(e=>e.id)}});
   if(path==='/api/inventory/articles/create'){const a=req.postDataJSON().article;published.push(a);const article={...a,barcode_details:[],lots:[]};products.push(article);return route.fulfill({json:{ok:true,created:true,article}})}
   if(path==='/api/inventory/inventories/pull')return route.fulfill({json:{ok:true,inventories:[{id:'remote',structure:'CSU BINAVA',inventory_date:'2026-12-20',programs:'CMU',line_count:1,total_value_fcfa:'50',validated:true}],next_cursor:null}});
   if(path==='/api/inventory/inventories/sync'){transmitted=req.postDataJSON().inventory;return route.fulfill({json:{ok:true,inventory_id:transmitted.id,lines:transmitted.lines.length,sync_revision:'1'}})}
   if(path.startsWith('/api/'))return route.fulfill({json:{ok:true,...mocks[path.slice(5)]}});
   const name=path.split('/').pop();if(!['mobile.html','xlsx.min.js','manifest.json','collaboratif.js'].includes(name))return route.abort();
   return route.fulfill({path:'inventaire/'+name});
  });
  const click=async name=>{const target=page.getByRole('button',{name,exact:true});const menu=page.locator('.smart-panel').getByRole('button',{name,exact:true,includeHidden:true});if(await menu.count()&&await page.locator('.smart-panel').isHidden())await page.getByRole('button',{name:'Actions',exact:true}).click();await target.click()};
  await page.goto('https://district.test/inventaire/mobile.html');
  await page.locator('#initName').fill('Alice');await page.locator('#init1').fill('test-password');await page.locator('#init2').fill('test-password');await click('Créer mon compte');
  await page.locator('#lp').fill('test-password');await click('Connexion');
  await page.locator('#ca').selectOption('0');await page.locator('#cp').fill('password');await click('Synchroniser');
  await page.locator('.md').waitFor({state:'hidden'});await page.getByText(/Dernière synchronisation/).waitFor();
  await click('Lecteur pour ordinateur');await page.locator('#pc-invite').fill('https://district.test/inventaire/mobile.html#scanner=12345678901234567890123456789012');await click('Appairer');
  await page.locator('#pc-manual-code').fill('SCAN-PC');await click('Envoyer le code');
  await page.waitForFunction(()=>document.querySelector('#pc-scan-info')?.textContent.includes('Code transmis'));
  assert.equal(phoneSent.raw,'SCAN-PC');assert.equal(phoneSent.id,'pc');assert.equal(phoneSent.key,'sender');
  await click('Fermer');
  await click('+ Nouvel inventaire');await page.locator('#ss').selectOption({label:'CSU BINAVA'});await page.locator('#sp').selectOption('CMU');await click('Commencer l’inventaire');
  // New session is deliberately empty. Catalogue only appears in the add sheet.
  await page.getByText('Aucun article inventorié',{exact:true}).waitFor();
  assert.equal(await page.locator('.counted-card').count(),0);
  assert.equal(await page.locator('#inventory-products').getByText('Article CMU').count(),0);
  await click('Ajouter article');
  assert.deepEqual(await page.locator('#picker-list .picker-row b').allTextContents(),['Alpha CMU','Article CMU']);
  assert.equal(await page.locator('#picker-list').getByText('Produit recouvrable').count(),0);
  await page.locator('#picker-query').fill('00123');assert.equal(await page.locator('.picker-row').count(),1);
  // Android adjustResize and WebView overlay keyboards leave results tappable.
  for(const height of [460,360]){
   await page.setViewportSize({width:390,height});await page.locator('#picker-query').focus();
   await page.waitForTimeout(60);
   const box=await page.locator('.picker-row').boundingBox();
   assert.ok(box.y>=0&&box.y+box.height<=height,JSON.stringify({height,box}));
   assert.ok((await page.locator('#picker-list').boundingBox()).height>=60);
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{Object.defineProperty(window.visualViewport,'height',{configurable:true,value:360});window.visualViewport.dispatchEvent(new Event('resize'))});
  const overlayResult=await page.locator('.picker-row').boundingBox();
  assert.ok(overlayResult.y+overlayResult.height<=360,JSON.stringify(overlayResult));
  await page.evaluate(()=>{delete window.visualViewport.height;window.visualViewport.dispatchEvent(new Event('resize'))});

  await page.locator('.picker-row').filter({hasText:'Article CMU'}).click();
  assert.match(await page.locator('.article-summary').innerText(),/50 FCFA/);
  assert.match(await page.locator('.lot-list').innerText(),/CAT-01/);
  await click('+ Nouveau lot');
  await page.locator('#ll').fill('L-2027');await page.locator('#le').fill('2027-12-31');await page.locator('#lq').fill('12');
  assert.equal(await page.locator('#line-value').innerText(),'600 FCFA');
  assert.equal(await page.locator('#lu').inputValue(),'Flacon');assert.equal(await page.locator('#lu').isEditable(),true);
  await page.locator('#lprice-scope').selectOption('lot');await page.locator('#lpv').fill('60');assert.equal(await page.locator('#line-value').innerText(),'720 FCFA');
  await click('+ Code-barres lot');await page.locator('#lc').fill('BARLOT');await click('Enregistrer le comptage');
  await page.getByText('Total : 12 Flacon').waitFor();
  assert.equal(await page.locator('.counted-card').count(),1);
  assert.equal(await page.locator('#inventory-products').getByText('Alpha CMU').count(),0);
  const article=page.locator('.counted-card').filter({hasText:'Article CMU'});
  await article.click();await click('+ Code-barres DCI');await page.locator('#bcnew').fill('BARDCl');await click('Enregistrer le code-barres');
  await page.locator('.article-summary').waitFor();assert.match(await page.locator('.article-summary').innerText(),/50 FCFA/);
  await click('+ Nouveau lot');await page.locator('#ll').fill('L-2028');await page.locator('#le').fill('2028-12-30');await page.locator('#lq').fill('4');await click('Enregistrer le comptage');
  await page.getByText('Total : 16 Flacon').waitFor();
  // Modify local lot expiry and quantity directly from grouped article; no duplicate.
  await article.click();await page.locator('.lot-entry .row-main').filter({hasText:'L-2028'}).click();
  await page.locator('#le').fill('2028-12-31');await page.locator('#lq').fill('5');await page.locator('#lprice-scope').selectOption('lot');await page.locator('#lpv').fill('55,5');assert.match(await page.locator('#line-value').innerText(),/277,5 FCFA/);await click('Enregistrer le comptage');
  await page.getByText('Total : 17 Flacon').waitFor();
  await article.click();await page.locator('.lot-entry .row-main').filter({hasText:'L-2028'}).click();
  await page.locator('#lu').fill('Boîte');await page.locator('#lpv').fill('55,5');await click('Enregistrer le comptage');
  await page.getByText(/Total : .*Flacon.*Boîte|Total : .*Boîte.*Flacon/).waitFor();
  await click('Retrouver un produit compté / ajouter ses codes');assert.equal(await page.locator('#picker-counted').getAttribute('class'),'active');await page.locator('.picker-row').filter({hasText:'Article CMU'}).click();
  await page.locator('.lot-entry .row-main').filter({hasText:'L-2028'}).click();assert.equal(await page.locator('#lu').inputValue(),'Boîte');await page.locator('#lu').fill('Flacon');await page.locator('#lpv').fill('55,5');await click('Enregistrer le comptage');
  await page.getByText('Total : 17 Flacon').waitFor();

  await article.click();await page.locator('.lot-entry').filter({hasText:'L-2028'}).getByRole('button',{name:'+ Code lot',exact:true}).click();
  await page.locator('#bcnew').fill('BARLOT2');await click('Enregistrer le code-barres');await click('Retour à l’inventaire');
  // Scan brut GS1 (sans caméra) : association du GTIN une seule fois, plusieurs lots,
  // préremplissage des dates, refus de DLC incorrecte et absence de doublon.
  const gtin='03453120000117'; // calculer la clé avec le même algorithme standard.
  const base=gtin.slice(0,13),g=base+String((10-[...base].reduce((t,n,j)=>t+Number(n)*(j%2===0?3:1),0)%10)%10);
  const code=(lot,expiry,serial)=>']d2\x1d01'+g+'17'+expiry+'10'+lot+'\x1d21'+serial;
  await page.evaluate(raw=>handleScan(raw),code('DM-A','290131','S1'));
  await page.locator('.picker-row').filter({hasText:'Alpha CMU'}).click();
  assert.equal(await page.locator('#ll').inputValue(),'DM-A');
  assert.equal(await page.locator('#le').inputValue(),'2029-01-31');
  assert.equal(await page.locator('#lc').inputValue(),g);
  assert.equal(await page.locator('#ltype').inputValue(),'PRODUCT');
  await page.locator('#lq').fill('2');await click('Enregistrer le comptage');
  await page.evaluate(raw=>handleScan(raw),code('DM-B','291231','S2'));
  assert.equal(await page.locator('#ll').inputValue(),'DM-B');
  assert.equal(await page.locator('#le').inputValue(),'2029-12-31');
  await page.locator('#lq').fill('3');await click('Enregistrer le comptage');
  await page.evaluate(raw=>handleScan(raw),code('DM-A','290131','S3'));
  assert.equal(await page.locator('#lq').inputValue(),'2');
  await page.locator('#lq').fill('4');await click('Enregistrer le comptage');
  await page.evaluate(raw=>handleScan(raw),code('DM-A','290201','S4'));
  assert.ok(dialogs.some(d=>d.includes('péremption scannée')));
  assert.equal(await page.evaluate(()=>SS().lines.filter(l=>l.lot?.startsWith('DM-')).length),2);
  // Restore fixture scope for the remaining tests; these scans are not sent to the mocked District.
  await page.evaluate(()=>{SS().lines=SS().lines.filter(l=>!l.lot?.startsWith('DM-'));const key=Object.keys(S.cat).find(k=>S.cat[k].cip==='00234');for(const n of ['DM-A','DM-B']){delete S.cat[key].lots[n];delete S.pendingLots[JSON.stringify([key,n])]}for(const [c,d] of Object.entries(S.pendingCodes))if(d.key===key){delete S.pendingCodes[c];delete S.codeDetails[c];delete S.bc[nk(c)]}save();R()});
  // One compact floating button, expanded on demand; last item remains visible.
  for(const width of [320,360,390,430]){
   await page.setViewportSize({width,height:640});await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
   await page.waitForTimeout(70);
   const layout=await page.locator('.stock-dock').evaluate(d=>{
    const box=d.getBoundingClientRect(),button=d.querySelector('.smart-toggle').getBoundingClientRect(),last=document.querySelector('.account-fold')||document.querySelector('#inventory-products');
    return {fixed:getComputedStyle(d).position,panelHidden:d.querySelector('.smart-panel').hidden,button:button.toJSON(),lastBottom:last.getBoundingClientRect().bottom,top:box.top,scroll:document.documentElement.scrollWidth};
   });
   assert.equal(layout.fixed,'fixed');assert.equal(layout.panelHidden,true);assert.ok(layout.scroll<=width);
   assert.ok(layout.button.right<=width&&layout.button.left>=width-160&&layout.button.height>=48);
   assert.ok(layout.lastBottom<=layout.top+2,'last item is not obscured at '+width);
   await page.getByRole('button',{name:'Actions',exact:true}).click();
   const menu=page.locator('.smart-panel');assert.ok(await menu.isVisible());assert.equal(await menu.locator('.dock-action').count(),4);
   const rect=await menu.boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=width);
   await page.keyboard.press('Escape');assert.ok(await menu.isHidden());
  }
  await page.setViewportSize({width:390,height:844});
  if(process.env.SCREENSHOT_PATH)await page.screenshot({path:process.env.SCREENSHOT_PATH});
  // Sync from the home button, verifies both code types and independent lots.
  await page.getByRole('button',{name:'←'}).click();await page.evaluate(()=>automaticSync());
  await page.locator('.md').waitFor({state:'hidden'});await page.getByText(/Dernière synchronisation/).waitFor();
  const sent=requests.flatMap(x=>x.barcodes||[]);
  assert.ok(sent.some(b=>b.code==='BARLOT'&&b.type==='LOT'&&b.lot_number==='L-2027'&&b.product_id==='c'),JSON.stringify(requests));
  assert.ok(sent.some(b=>b.code==='BARDCl'&&b.type==='PRODUCT'&&b.product_id==='c'));
  assert.ok(requests.flatMap(x=>x.lots||[]).some(l=>l.lot_number==='L-2028'&&l.product_id==='c'&&l.expiry_date==='2028-12-31'));
  assert.ok(sent.some(b=>b.code==='BARLOT2'&&b.type==='LOT'&&b.lot_number==='L-2028'));
  // The central sync already sends the unsent inventory and pulls remote inventory summaries.
  assert.equal(transmitted,undefined,'Draft inventories stay local');
  await page.getByText('Inventaires sur Neon',{exact:true}).waitFor();
  // Selected structure is retained when transmitting, no re-selection.
  await page.getByText(/Inventaire CMU —/).first().click();await page.evaluate(()=>automaticSync());
  await page.waitForFunction(()=>!document.querySelector('.md'));
  assert.equal(transmitted,undefined,'Manual sync does not transmit a draft');
  assert.deepEqual(errors,[]);
  // Create a new article with an authenticated District admin, then publish on resync.
  await click('Ajouter article');await click('+ Créer un article');await page.locator('#new-cip').fill('123-NEON');await page.locator('#new-dci').fill('Nouveau CMU');await page.locator('#new-unit').fill('Boîte');await page.locator('#new-price').fill('175');await click('Créer et compter');
  await click('+ Nouveau lot');await page.locator('#ll').fill('LOT-N');await page.locator('#le').fill('2028-12-31');await page.locator('#lq').fill('3');await click('Enregistrer le comptage');
  await page.getByText('Total : 3 Boîte').waitFor();await page.getByRole('button',{name:'←'}).click();await page.evaluate(()=>automaticSync());await page.locator('.md').waitFor({state:'hidden'});
  assert.equal(published.length,1);assert.equal(published[0].program_name,'CMU');assert.equal(published[0].unit_price_fcfa,175);
  assert.equal(transmitted,undefined);
  assert.deepEqual(errors,[]);
  // Unknown code: choose an article, retain code, count zero without hiding it.
  await page.getByText(/Inventaire CMU —/).first().click();
  await click('Scanner');await page.locator('#manual-code').fill('UNKNOWN-ALPHA');await click('Rechercher');
  await page.locator('.picker-row').filter({hasText:'Alpha CMU'}).click();await click('Compter sans lot');
  assert.equal(await page.locator('#lc').inputValue(),'UNKNOWN-ALPHA');assert.equal(await page.locator('#ltype').inputValue(),'PRODUCT');
  await page.locator('#lq').fill('0');await click('Enregistrer le comptage');
  assert.equal(await page.locator('.counted-card').count(),3);await page.getByText('Total : 0 Comprimé').waitFor();
  assert.equal(await page.locator('.stock-progress').getAttribute('aria-valuenow'),'100');
  await click('Valider');await page.waitForFunction(()=>S.sess.some(s=>s.val&&s.sy));
  assert.equal(transmitted.structure,'CSU BINAVA');assert.equal(transmitted.agent,'Alice');assert.ok(transmitted.lines.every(l=>l.modified_by==='Alice'));assert.equal(await page.locator('#cp').count(),0);
  await click('←');
  // Existing synced catalogue/structures remain available offline.
  await page.context().setOffline(true);
  await click('+ Nouvel inventaire');assert.ok(await page.locator('#ss option').filter({hasText:'CSU BINAVA'}).count());
  console.log('Inventaire fluide : catalogue séparé, prix, zéro, lots modifiables, codes DCI/LOT, création admin et synchronisation vérifiés.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});


