'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes={},store={},element=id=>nodes[id]??={value:'',insertAdjacentHTML(){},remove(){}};
const ctx={window:{},navigator:{onLine:false},document:{getElementById:id=>element('#'+id),querySelector:element,querySelectorAll:()=>[]},localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>store[k]=v},sessionStorage:{getItem:()=>null,setItem(){}},crypto:require('node:crypto').webcrypto,structuredClone,URL,setTimeout,clearTimeout,console,alert:m=>{throw Error(m)},confirm:()=>true};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('inventaire/mobile.html','utf8').split('<script>')[1].split('</script>')[0],ctx);
vm.runInContext(`U={n:'Agent',r:'user'};S.cat={};S.sess=[];S.progs=['PNLP','CMU'];S.units=[];S.items={};S.pendingLots={};S.pendingCodes={};S.codeDetails={};S.bc={};S.oms={store:'STORE'};
 const item=(id,code)=>({id,code,name:'Article '+code,unitName:'UN'}),a=item('a','001'),b=item('b','002'),c=item('c','003'),d=item('d','004');
 const lines=[{id:'l1',item:a,batch:'LOT1',expiryDate:'2028-01-01',packSize:1,snapshotNumberOfPacks:1.5,countedNumberOfPacks:null},{id:'l2',item:a,batch:'LOT2',expiryDate:'2028-02-01',packSize:1,snapshotNumberOfPacks:.5,countedNumberOfPacks:null},{id:'l3',item:b,batch:'ONE',packSize:1,snapshotNumberOfPacks:1,countedNumberOfPacks:null},{id:'l4',item:c,batch:'PACK',packSize:10,snapshotNumberOfPacks:.2,countedNumberOfPacks:.1}];
 const session=importOmsStocktake({id:'S1',status:'NEW',stocktakeNumber:1},lines,{id:'ML',name:'Liste PNLP',program:'PNLP'},[a,b,c,d].map(item=>({item})));S.sess=[session];cur=session.id;
 globalThis.result={list:productsFor(session).map(([k])=>S.cat[k].cip),catalogue:catalogueFor(session).map(([k])=>S.cat[k].cip),q:session.lines[3].q};
 stockSheet=html=>{window.sheet=html};chooseLot('002');globalThis.zeroAllowed=productsFor(session).some(([k])=>k==='002');
 registerBarcode('004','GTIN-ZERO','PRODUCT','','');registerBarcode('004','LOT-ZERO','LOT','ZERO','2029-01-01');
 const remote=[a,b,c,d].map(it=>({id:'district-'+it.id,cip:it.code,name:it.name,program_name:'PNLP',unit:'UN',unit_price_fcfa:0,lots:[],barcode_details:[]}));
 const merged=mergeDistrictProducts(remote);globalThis.proposals=JSON.parse(JSON.stringify(merged));
 const before=JSON.stringify({cat:S.cat,pendingLots:S.pendingLots});let refused=false;try{importOmsStocktake({id:'X',status:'FINALISED'},lines,{name:'PNLP'},[a].map(item=>({item})))}catch{refused=true}globalThis.refused=refused&&before===JSON.stringify({cat:S.cat,pendingLots:S.pendingLots});
 const second=importOmsStocktake({id:'S2',status:'NEW',stocktakeNumber:2},[],{id:'CMU',name:'CMU'},[{item:a}]);globalThis.otherKey=second.oms.catalogKeys[0];
 globalThis.persisted=JSON.stringify(S);`,ctx);
assert.deepEqual(Array.from(ctx.result.list),['001','003']);assert.deepEqual(Array.from(ctx.result.catalogue),['001','002','003','004']);assert.equal(ctx.result.q,1);assert(ctx.zeroAllowed);assert(ctx.refused);assert.notEqual(ctx.otherKey,'001');
assert(ctx.proposals.proposals.some(p=>p.code==='GTIN-ZERO'&&p.product_id==='district-d'&&p.type==='PRODUCT'));
assert(ctx.proposals.proposals.some(p=>p.code==='LOT-ZERO'&&p.product_id==='district-d'&&p.lot_number==='ZERO'));
assert(ctx.proposals.lotProposals.some(p=>p.product_id==='district-d'&&p.lot_number==='ZERO'));
assert(JSON.parse(ctx.persisted).pendingCodes['LOT-ZERO']);
(async()=>{
 assert.equal(vm.runInContext("omsCloudConfig('https://ci-web.msupply.org/51D5E6E0858F994EAC2EA2BA9CF50574/distribution/outbound-shipment').store",ctx),'51D5E6E0858F994EAC2EA2BA9CF50574');
 for(const url of ['https://ci-web.msupply.org.evil.test/51D5E6E0858F994EAC2EA2BA9CF50574','http://ci-web.msupply.org/51D5E6E0858F994EAC2EA2BA9CF50574','https://user:pass@ci-web.msupply.org/51D5E6E0858F994EAC2EA2BA9CF50574','https://ci-web.msupply.org/'])assert.throws(()=>vm.runInContext('omsCloudConfig('+JSON.stringify(url)+')',ctx));
 vm.runInContext(`S.oms.mode='CLOUD';S.oms.token='fixture';globalThis.cloudRequests=[];window.InventaireAndroid={omsGraphql:(id,body,token)=>{cloudRequests.push({body:JSON.parse(body),token});window.invOmsResponse(id,200,JSON.stringify({data:{stocktakes:{totalCount:1}}}),'')}}`,ctx);
 assert.equal((await vm.runInContext("gql('query{stocktakes{totalCount}}',{})",ctx)).stocktakes.totalCount,1);assert.equal(ctx.cloudRequests[0].token,'fixture');assert.equal(vm.runInContext('omsPending.size',ctx),0);
 vm.runInContext(`window.InventaireAndroid.omsGraphql=(id)=>window.invOmsResponse(id,401,'{}','')`,ctx);await assert.rejects(()=>vm.runInContext("gql('query{me}',{})",ctx),/AUTH/);
 vm.runInContext(`window.InventaireAndroid.omsGraphql=(id)=>{S.oms.store='OTHER';window.invOmsResponse(id,200,'{"data":{"authToken":{"token":"old-connection"}}}','')}`,ctx);await assert.rejects(()=>vm.runInContext("gql('query{me}',{})",ctx),/connexion mSupply a changé/);vm.runInContext("S.oms.store='STORE'",ctx);
 vm.runInContext(`window.InventaireAndroid=undefined;delete S.oms.mode;S.oms.token=''`,ctx);

 vm.runInContext(`
 globalThis.requests=[];globalThis.header={id:'S1',status:'NEW',isLocked:false};globalThis.serverLines=new Map(lines.map(l=>[l.id,structuredClone(l)]));
 session.lines[3].omsJustification='Recomptage confirmé';session.lines[3].omsComment='Observation antérieure';session.lines[3].omsBase.comment='Observation antérieure';serverLines.get('l4').comment='Observation antérieure';
 globalThis.loseAck=false;
 omsQ=async(q,v)=>{requests.push({q,v:structuredClone(v)});
 if(q.startsWith('mutation')){if(!q.includes('StocktakeLineInput'))throw Error('Finalisation interdite depuis APK');const input=v.i,existing=serverLines.get(input.id),operation=existing?'updateStocktakeLine':'insertStocktakeLine';
 serverLines.set(input.id,{...(existing||{id:input.id,item:[a,b,c,d].find(it=>it.id===input.itemId),batch:input.batch,packSize:1,snapshotNumberOfPacks:0,countedNumberOfPacks:null}),countedNumberOfPacks:input.countedNumberOfPacks,comment:input.comment,reasonOption:input.reasonOptionId?{id:input.reasonOptionId}:existing?.reasonOption||null});
 if(loseAck){loseAck=false;throw Error('Accusé perdu')}return {[operation]:{__typename:'StocktakeLineNode',id:input.id}}}
 if(q.includes('stocktakeLines('))return {stocktakeLines:{totalCount:serverLines.size,nodes:[...serverLines.values()].slice(v.page.offset,v.page.offset+v.page.first)}};
 if(q.includes('stocktake('))return {stocktake:structuredClone(header)};
 throw Error('Requête inattendue : '+q);
 };`,ctx);
 await vm.runInContext('pushOms(session)',ctx);
 const mutations=()=>ctx.requests.filter(r=>r.q.startsWith('mutation'));
 assert.equal(mutations().length,1);assert.equal(mutations()[0].v.i.countedNumberOfPacks,.1);assert.match(mutations()[0].v.i.comment,/Observation antérieure[\s\S]*Manquant/);assert.match(mutations()[0].v.i.comment,/Recomptage confirmé/);
 assert.equal(vm.runInContext('session.oms.transmissionStatus',ctx),'SENT');assert.equal(vm.runInContext('session.fin',ctx),undefined);assert.equal(ctx.header.status,'NEW');
 assert.equal(ctx.serverLines.get('l1').countedNumberOfPacks,null,'Non compté ne doit pas devenir zéro');
 await vm.runInContext('pushOms(session)',ctx);assert.equal(mutations().length,1,'Rejeu sans écriture inutile');
 vm.runInContext(`session.oms.reasons=[{id:'POS',reason:'Entrée corrigée',type:'POSITIVE_INVENTORY_ADJUSTMENT',isActive:true},{id:'NEG',reason:'Sortie corrigée',type:'NEGATIVE_INVENTORY_ADJUSTMENT',isActive:true}];session.lines[3].reasonOptionId='POS';`,ctx);
 await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/motif de manquant/);assert.equal(mutations().length,1);
 vm.runInContext(`session.lines[3].reasonOptionId='NEG'`,ctx);await vm.runInContext('pushOms(session)',ctx);assert.equal(mutations().at(-1).v.i.reasonOptionId,'NEG');
 vm.runInContext(`session.lines.push({id:'local-new',ic:'004',ii:'d',name:'Article 004',u:'UN',lot:'NEW-LOT',exp:'2029-01-01',q:3,omsJustification:'Entrée physique vérifiée',reasonOptionId:'POS'});loseAck=true;`,ctx);
 await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/Accusé perdu/);const stable=vm.runInContext('session.lines.at(-1).omsLineId',ctx),before=mutations().length;
 assert(stable);assert.equal(ctx.serverLines.get(stable).countedNumberOfPacks,3);
 await vm.runInContext('pushOms(session)',ctx);assert.equal(mutations().length,before);assert.equal(vm.runInContext('session.lines.at(-1).omsLineId',ctx),stable);
 vm.runInContext(`session.lines.push({id:'collision',ic:'004',ii:'d',name:'Article 004',u:'UN',lot:'NEW-LOT',q:3,omsJustification:'Vérifié',reasonOptionId:'POS'})`,ctx);await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/éviter un doublon/);assert.equal(mutations().length,before);vm.runInContext('session.lines.pop()',ctx);
 vm.runInContext(`serverLines.get('l4').comment='Correction depuis mSupply'`,ctx);await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/modifié dans mSupply/);assert.equal(mutations().length,before);
 ctx.header.isLocked=true;await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/contrôle/);ctx.header.isLocked=false;ctx.header.status='FINALISED';
 await assert.rejects(()=>vm.runInContext('pushOms(session)',ctx),/déjà validé/);assert.equal(mutations().length,before);
 vm.runInContext(`omsQ=async(q,v)=>({items:{totalCount:201,nodes:Array.from({length:v.page.offset?1:200},(_,i)=>({id:String(v.page.offset+i)}))}})`,ctx);
 assert.equal((await vm.runInContext("omsPages('items','query',{})",ctx)).length,201);
 vm.runInContext(`omsQ=async()=>({items:{totalCount:1,nodes:[]}})`,ctx);await assert.rejects(()=>vm.runInContext("omsPages('items','query',{})",ctx),/incomplète/);
 // Stock, CMM and existing comments are read-only, source-labelled and committed together.
 vm.runInContext(`
 globalThis.reads=[];globalThis.failStock=false;
 omsQ=async(q,v)=>{reads.push(q);if(q.startsWith('mutation'))throw Error('Lecture seule attendue');
 if(q.includes('stocktake('))return {stocktake:{id:'S1',status:'FINALISED',finalisedDatetime:'2026-12-28T12:00:00Z'}};
 if(q.includes('masterListLines('))return {masterListLines:{totalCount:2,nodes:[{id:'ML1',item:{...a,stats:{averageMonthlyConsumption:0}}},{id:'ML2',item:{...d,stats:{averageMonthlyConsumption:2}}}]}};
 if(q.includes('stockLines(')){if(failStock)throw Error('Réseau interrompu');return {stockLines:{totalCount:4,nodes:[{id:'ST1',item:a,packSize:10,availableNumberOfPacks:2,expiryDate:'2099-01-01',onHold:false},{id:'ST2',item:a,packSize:1,availableNumberOfPacks:100,expiryDate:'2020-01-01',onHold:false},{id:'ST3',item:a,packSize:1,availableNumberOfPacks:100,expiryDate:'2099-01-01',onHold:true},{id:'ST4',item:d,packSize:1,availableNumberOfPacks:3,expiryDate:null,onHold:false}]}}}
 if(q.includes('requisitionLines('))return {requisitionLines:{totalCount:2,nodes:[{id:'R1',itemId:'a',comment:'Commentaire CMM déjà saisi <script>',averageMonthlyConsumption:7,availableStockOnHand:12},{id:'R2',itemId:'d',comment:null,averageMonthlyConsumption:0,availableStockOnHand:0}]}};
 throw Error('Requête de lecture inconnue');};`,ctx);
 const downloaded=await vm.runInContext("downloadOmsProducts(session,{id:'REQ',requisitionNumber:9,createdDatetime:'2026-11-30T00:00:00Z',comment:'Commentaire global'})",ctx);
 assert.equal(downloaded.rows[0].sdu,20);assert.equal(downloaded.rows[0].cmm,0);assert.equal(downloaded.rows[0].comments[0].cmm,7);assert.equal(downloaded.rows[0].comments[0].text,'Commentaire CMM déjà saisi <script>');assert.equal(downloaded.rows[1].unknownExpiry,3);assert.equal(downloaded.requisition.number,9);
 vm.runInContext('showOmsProducts()',ctx);assert(ctx.window.sheet.includes('&lt;script&gt;'));assert(!ctx.window.sheet.includes('<script>'));
 const snapshot=vm.runInContext('JSON.stringify(session.oms.products)',ctx);ctx.failStock=true;await assert.rejects(()=>vm.runInContext('downloadOmsProducts(session)',ctx),/interrompu/);assert.equal(vm.runInContext('JSON.stringify(session.oms.products)',ctx),snapshot);
 assert(ctx.reads.every(q=>!q.startsWith('mutation')));
 console.log('mSupply : programme complet, seuil >1, écarts signés et colis, motifs adaptés, commentaires conservés, aucun FINALISE depuis APK, reprise après accusé perdu sans doublon, modifications externes protégées, SDU hors périmés/bloqués et commentaires CMM sourcés, lecture atomique et textes échappés vérifiés.');
})().catch(e=>{console.error(e);process.exitCode=1});
