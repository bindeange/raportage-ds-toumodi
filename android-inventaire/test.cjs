const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('inventaire/mobile.html','utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const nodes={},element=id=>nodes[id]??={value:'',insertAdjacentHTML(){},remove(){}};
const store={getItem(k){return this[k]??null},setItem(k,v){this[k]=v}};
const ctx={window:{},navigator:{onLine:false},document:{getElementById:id=>element('#'+id),querySelector:element,querySelectorAll:()=>[]},localStorage:store,sessionStorage:{...store},crypto:require('node:crypto').webcrypto,alert:s=>{throw Error(s)},console};
vm.createContext(ctx);
vm.runInContext(source,ctx);
assert.match(nodes['#app'].innerHTML,/Créez/);
element('#initName').value='admin';
element('#init1').value=element('#init2').value='test-password';
nodes['#initGo'].onclick();
element('#lp').value='test-password';
vm.runInContext('doLogin()',ctx);
assert.match(nodes['#app'].innerHTML,/Synchroniser avec le District/);assert.match(nodes['#app'].innerHTML,/Nouvel inventaire/);
const map=vm.runInContext('districtInventory',ctx);
const inv={date:'2026-12-20',user:'Agent',lines:[{ic:'123',q:0,name:'Article',lot:'ABC'}]};
const a=map(inv,'Centre'), b=map(inv,'Centre');
assert.equal(a.id,b.id);assert.equal(a.lines[0].id,b.lines[0].id);
assert.equal(a.lines[0].quantity,0);
assert.throws(()=>map({...inv,lines:[{q:''}]},'Centre'));
assert.throws(()=>map({...inv,districtName:'Centre'},'Autre'));
const XLSX=require('../inventaire/xlsx.min.js');
const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['CIP'],['123']]),'Articles');
assert.equal(XLSX.read(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),{type:'buffer'}).Sheets.Articles.A2.v,'123');
console.log('Connexion locale, contrôles de synchronisation et Excel vérifiés');

// DataMatrix GS1 : FNC1 initial et séparateurs, ordre variable, GTIN, DLC et lots.
const parse=vm.runInContext('parseScan',ctx);
const packageCode=parse('(01)08902319060763(10)EPB6BN5009(17)280430(21)64AVL01873173');
assert.equal(packageCode.lot,'EPB6BN5009');assert.equal(packageCode.exp,'2028-04-30');assert.equal(packageCode.code,'08902319060763');
const base='0345312000011';const validGtin=base+String((10-[...base].reduce((sum,n,i)=>sum+Number(n)*(i%2===0?3:1),0)%10)%10);
const GS=String.fromCharCode(29),head='01'+validGtin;
const gs1a=parse(']d2'+GS+head+'1728022910LOT-A'+GS+'21SERIAL1');
const gs1b=parse(GS+'10LOT-B'+GS+'21SERIAL2'+GS+head+'17281231');
assert.equal(gs1a.code,validGtin);assert.equal(gs1a.lot,'LOT-A');assert.equal(gs1a.exp,'2028-02-29');assert.equal(gs1a.serial,'SERIAL1');
assert.equal(gs1b.code,validGtin);assert.equal(gs1b.lot,'LOT-B');assert.equal(gs1b.exp,'2028-12-31');
assert.equal(parse(head+'1728022910LOT-A'+GS+'21OTHER').lotCode,gs1a.lotCode);
assert.notEqual(gs1a.lotCode,gs1b.lotCode);
assert.equal(parse('(01)'+validGtin+'(10)LOT-A(17)280229(21)ABC').exp,'2028-02-29');
assert.equal(parse(']d2'+head+'10LOT171234').lot,'LOT171234'); // No guessed date inside variable lot.
assert.equal(parse(']d2'+head+'17280200').exp,'2028-02-29');
assert.equal(parse(']d2'+head+'17280200').legacyDay,true);
assert.match(parse(']d2'+head+'17270229').error,/Jour/);
assert.match(parse(']d2'+head+'17281301').error,/Mois/);
assert.match(parse(']d2'+head+'172801').error,/invalide/);
assert.match(parse(']d2'+head+'10'+('A'.repeat(21))).error,/invalide/);
assert.match(parse(']d2'+head+'1728010117280102').error,/répété/);
assert.match(parse('(01)'+validGtin.slice(0,-1)+((Number(validGtin.at(-1))+1)%10)+'(10)A').error,/GTIN/);
assert.equal(parse(']d2'+head+'240PROD'+GS+'10LOT-A'+GS+'17280131').exp,'2028-01-31');
assert.equal(parse('1234567890123').code,'1234567890123');
assert.equal(parse('FABRICANT-LOT-X').gs1,undefined);
assert.equal(parse('INVDS1:192.168.10.2:9000:ABC').gs1,undefined);
console.log('GS1 DataMatrix fictif : FNC1/GS, GTIN, ordre variable, DLC bissextile, lots, série et codes classiques vérifiés');

// Run the real scan routing against a fictitious inventory, replacing only the form renderer.
ctx.fakeGtin=validGtin;ctx.fakeA=']d2'+head+'1728022910LOT-A';ctx.fakeB=']d2'+head+'1728123110LOT-B';
vm.runInContext(`{
 const old={S,cur,lineForm,chooseLot};
 try{
  S={...S,cat:{P:{cip:'999',dci:'Produit fictif',prog:'CMU',lots:{}}},codeDetails:{},bc:{},pendingCodes:{},pendingLots:{},sess:[{id:'TEST',prog:'CMU',lines:[]}]};
  cur='TEST';lineForm=(id,p)=>{window.testForm={id,...p}};chooseLot=(key,code,p)=>{window.testForm={key,code,...p}};
  handleScan(fakeA);if(!window.testForm.unknown||window.testForm.code!==fakeGtin||window.testForm.lot!=='LOT-A')throw Error('GTIN inconnu non prérempli');
  registerBarcode('P',fakeGtin,'PRODUCT','','');
  handleScan(fakeB);if(window.testForm.cip!=='P'||window.testForm.lot!=='LOT-B'||window.testForm.exp!=='2028-12-31')throw Error('Association GTIN multi-lots incorrecte');
  S.sess[0].lines=[{id:'A',ic:'P',lot:'LOT-A',exp:'2028-02-29',q:5}];
  handleScan(fakeA);if(window.testForm.id!=='A')throw Error('Un nouveau scan doit ouvrir la ligne existante');
  S.cat.P.lots['LOT-A']={exp:'2028-03-01'};
  let refused=false;try{handleScan(fakeA)}catch(e){refused=e.message.includes('péremption scannée')}
  if(!refused)throw Error('DLC contradictoire non bloquée');
 }finally{S=old.S;cur=old.cur;lineForm=old.lineForm;chooseLot=old.chooseLot;}
}`,ctx);
console.log('Routage DataMatrix fictif : GTIN inconnu, association DCI, deux lots, reprise du lot et conflit DLC vérifiés');

// Catalogue du District : identité programme + CIP, y compris les tarifs zéro.
const refresh=vm.runInContext(`S.cat={'00123':{cip:'00123',dci:'Ancien',prog:'Médicaments essentiels',prix:90,lots:{A:{exp:'2028-01-01'}}}};S.bc={'123':'00123','LOCAL':'00123'};S.sess=[{lines:[{ic:'00123',pv:90,q:2}]}];mergeDistrictProducts`,ctx);
const remote=[{id:'r',cip:'00123',name:'Recouvrable',program_name:'Recouvrables',unit:'Boîte',unit_price_fcfa:'100',barcode_details:[{code:'00123'}]},{id:'c',cip:'00123',name:'CMU',program_name:'CMU',unit:'Flacon',unit_price_fcfa:'50',barcode_details:[{code:'CMU-BAR'}]}];
let r=refresh(remote);assert.equal(r.updated,1);assert.equal(r.added,1);assert.equal(r.proposals[0].code,'LOCAL');
assert.equal(vm.runInContext("S.cat['00123'].prix",ctx),100);
assert.equal(vm.runInContext("S.cat['district:c'].prix",ctx),50);
assert.equal(vm.runInContext("S.bc['CMU-BAR']",ctx),'district:c');
assert.equal(vm.runInContext("S.sess[0].lines[0].pv",ctx),90);
assert.equal(vm.runInContext("S.cat['00123'].lots.A.exp",ctx),'2028-01-01');
remote[1].unit_price_fcfa='0';r=refresh(remote);assert.equal(r.added,0);assert.equal(r.updated,1);
assert.equal(vm.runInContext("S.cat['district:c'].prix",ctx),0);
assert.equal(vm.runInContext("S.sess[0].lines[0].pv",ctx),90);
console.log('Prix District, CMU/Recouvrables, prix zéro et historique vérifiés');
assert.equal(vm.runInContext("resolveArticle('00123','CMU')",ctx),'district:c');
assert.equal(vm.runInContext("resolveArticle('00123','Tous programmes')",ctx),null);
assert.equal(vm.runInContext("resolveArticle(articleLabel('district:c',S.cat['district:c']),'Tous programmes')",ctx),'district:c');

const structures=vm.runInContext('mergeDistrictStructures',ctx);
structures({structures:[{id:4,nom_entite:'CSU BINAVA',role:'USER'},{id:5,nom_entite:'CSR MORONOU',role:'USER'}]},{id:4,nom_entite:'CSU BINAVA',role:'USER'});
assert.equal(vm.runInContext('availableStructures().length',ctx),1);
assert.equal(vm.runInContext('availableStructures()[0].nom',ctx),'CSU BINAVA');
assert.equal(vm.runInContext("productsFor({strict:true,prog:'CMU'}).length",ctx),1);
const register=vm.runInContext('registerBarcode',ctx);
register('district:c','LOT-CMU','LOT','L2027','2027-12-31');
register('district:c','DCI-CMU','PRODUCT','','');
assert.equal(vm.runInContext("codeFor('LOT-CMU').lot_number",ctx),'L2027');
assert.equal(vm.runInContext("S.cat['district:c'].lots.L2027.exp",ctx),'2027-12-31');
assert.throws(()=>register('00123','LOT-CMU','LOT','X','2027-12-31'),/déjà associé/);
const pending=refresh(remote);assert.ok(pending.proposals.some(b=>b.code==='LOT-CMU'&&b.type==='LOT'&&b.lot_number==='L2027'));
assert.ok(pending.lotProposals.some(l=>l.lot_number==='L2027'));
console.log('Structures, programme, lots et associations distinctes vérifiés');


// Transfert hors ligne de v4 : les identifiants, quantités, lots et prix restent exacts.
ctx.XLSX=XLSX;
vm.runInContext(`S.sess=[{id:'FICTIF-1',name:'Inventaire fictif',str:'S1',prog:'CMU',date:'2026-12-21',lines:[
{id:'a',ic:'district:c',lot:'LOT-A',q:0,exp:'2028-01-01',pv:50},{id:'b',ic:'district:c',lot:'LOT-B',q:7.25,exp:'2028-02-01',pv:50}]}];S.oms={token:'SECRET-FICTIF'};S.users=[{n:'admin',h:'SECRET-LOCAL',r:'admin'}]`,ctx);
const wbMigration=vm.runInContext('migrationWorkbook()',ctx);
const reread=XLSX.read(XLSX.write(wbMigration,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
const restored=vm.runInContext('migrationRead',ctx)(reread);
assert.equal(restored.sess[0].lines[0].q,0);
assert.equal(restored.sess[0].lines[1].q,7.25);
assert.equal(restored.sess[0].lines[1].lot,'LOT-B');
assert.equal(restored.sess[0].lines[1].pv,50);
assert.ok(!JSON.stringify(restored).includes('SECRET'));
assert.throws(()=>vm.runInContext('migrationRestore',ctx)(restored),/installation vide/);
vm.runInContext("S.sess=[];S.cat={};S.users=[{n:'nouvel-admin',r:'admin',h:'NOUVEAU'}]",ctx);
const report=vm.runInContext('migrationRestore',ctx)(restored);
assert.equal(report.inventories,1);assert.equal(report.lines,2);
assert.equal(vm.runInContext('S.users[0].n',ctx),'nouvel-admin');
assert.equal(vm.runInContext('JSON.stringify(S.sess)',ctx),JSON.stringify(restored.sess));
assert.throws(()=>vm.runInContext('migrationRestore',ctx)(restored),/installation vide/);
reread.Sheets['Sauvegarde DS'].C1.v='BAD';
assert.throws(()=>vm.runInContext('migrationRead',ctx)(reread),/SHA-256/);
console.log('Migration fictive V4 : Excel, deux lots, quantité zéro, décimale, prix, identifiants, contrôle SHA-256, protection des données existantes et absence de mots de passe vérifiés');

// Contrôles du protocole collaboratif sans dépendance au navigateur.
const collabCtx={window:{},crypto:require('node:crypto').webcrypto,localStorage:store,console};
vm.createContext(collabCtx);
vm.runInContext(fs.readFileSync('inventaire/collaboratif.js','utf8'),collabCtx);
const apply=collabCtx.window.InvCollab.apply;
const h={catalog:{C1:{name:'Produit fictif'}},state:{seq:0,rows:{},acks:{},closed:false}};
const op=(lot,qty,base=0)=>({id:require('node:crypto').randomUUID(),product:'C1',lot,qty,base,exp:'2028-01-01',by:'Agent fictif'});
const a1=op('LOT A',11), b1=op('LOT B',7);
assert.equal(apply(h,a1,()=>{}).ok,true);
assert.equal(apply(h,b1,()=>{}).ok,true);
assert.equal(Object.keys(h.state.rows).length,2);
const edit1=op('lot a',15,1),edit2=op('LOT A',25,1);
assert.equal(apply(h,edit1,()=>{}).ok,true);
assert.equal(apply(h,edit2,()=>{}).conflict,true);
const retry=op('LOT A',19,3);
assert.equal(apply(h,retry,()=>{}).ok,true);
assert.equal(apply(h,retry,()=>{throw Error('ne doit pas réécrire')}).ok,true);
assert.equal(h.state.seq,4);
assert.equal(Object.keys(h.state.rows).length,2);
assert.equal(h.state.rows['["C1","LOT A"]'].qty,19);
const fail=op('LOT C',8);
assert.throws(()=>apply(h,fail,()=>{throw Error('disque plein')}),/disque plein/);
assert.equal(h.state.seq,4);
assert.ok(!h.state.acks[fail.id]);
console.log('Collaboration fictive : deux lots distincts, concurrence, relance idempotente et erreur de persistance vérifiées');

// Affichage du rapprochement : convention mobile théorique - compté et absence de solde.
vm.runInContext(`{
 const old=S;try{
  S={...S,districtLocalUser:U.n,districtAccountId:'9',districtRole:'ADMIN',districtStructureKeys:['s'],str:[{id:'s',districtId:'2',nom:'Centre fictif'}],accountQuotes:{'2:2025-03-01':{balance:1000000,at:'2025-03-01T10:00:00Z'}}};
  const s={strict:true,prog:'Recouvrables',str:'s',date:'2025-03-01'};
  if(!accountPanel(s,950000).includes(signedFcfa(50000)))throw Error('Différence provisoire incorrecte');
  if(accountPanel({...s,prog:'CMU'},950000)!=='')throw Error('Solde CMU indûment affiché');
  S.accountQuotes={};
  if(!accountPanel(s,950000).includes('Non synchronisé'))throw Error('Solde absent assimilé à zéro');
 }finally{S=old}
}`,ctx);
console.log('Entête Recouvrables fictif, signe du reste à compter et solde absent vérifiés.');

// Prix de comptage : préserver le catalogue, le prix zéro, les décimales et le prix d'un lot partagé.
const parsePrice=vm.runInContext('parseCountPrice',ctx);
assert.equal(parsePrice('1 250,50'),1250.5);
assert.equal(parsePrice('0'),0);
assert.equal(parsePrice(''),null);
assert.equal(parsePrice('-1'),null);
assert.equal(parsePrice('1,234'),null);
const pricedHost={catalog:{C1:{price:75}},state:{seq:0,rows:{},acks:{},closed:false}};
const pricedOp={...op('LOT-PRIX',2),price:125.5};
assert.equal(apply(pricedHost,pricedOp,()=>{}).ok,true);
assert.equal(pricedHost.state.rows['["C1","LOT-PRIX"]'].price,125.5);
assert.equal(pricedHost.catalog.C1.price,75);
assert.equal(apply(pricedHost,{...op('LOT-PRIX',2,0),price:10},()=>{}).conflict,true);
assert.equal(apply(pricedHost,{...op('LOT-PRIX',2,1),price:-1},()=>{}).error,'Prix unitaire non valide.');
assert.equal(apply(pricedHost,{...op('LOT-PRIX',2,1),price:0},()=>{}).ok,true);
assert.equal(pricedHost.state.rows['["C1","LOT-PRIX"]'].price,0);
console.log('Prix modifiable : validation des montants, zéro, historique et prix partagé collaboratif vérifiés.');

