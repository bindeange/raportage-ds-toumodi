// Régression avec données fictives : exécute les fonctions réelles de l'APK hors ligne.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const nodes={},node=id=>nodes[id]??={value:'',dataset:{},insertAdjacentHTML(){},remove(){}};
const storage=()=>({getItem(k){return this[k]??null},setItem(k,v){this[k]=v}});
const localStorage=storage();
const ctx={window:{},navigator:{onLine:false},document:{getElementById:id=>node('#'+id),querySelector:node,querySelectorAll:()=>[]},localStorage,sessionStorage:storage(),crypto:crypto.webcrypto,console,alert:s=>{throw Error(s)},confirm:()=>true};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('inventaire/mobile.html','utf8').split('<script>')[1].split('</script>')[0],ctx);
const run=s=>vm.runInContext(s,ctx);
run(`S.cat={A:{cip:'A',districtId:'a',dci:'DCI fictive A',prog:'CMU',unit:'Boîte',prix:100,lots:{}},B:{cip:'B',dci:'Autre DCI',prog:'CMU',unit:'Boîte',prix:400,lots:{}}};
 S.sess=[{id:'active',prog:'CMU',lines:[],sy:0},{id:'validated',val:1,lines:[{ic:'A',pv:100,q:1,priceSource:'dci'}],sy:1}];
 U={n:'Agent fictif'};cur='active';R=()=>{};`);
function enter(lot,price,scope='dci',id='',unit='Boîte'){
 const initial=run(`lotCountPrice('A',${JSON.stringify(lot)},SS().lines.find(l=>l.id===${JSON.stringify(id)}))`);
 for(const [key,value] of Object.entries({li:'A',lnm:'DCI fictive A',lpg:'CMU',lu:unit,ll:lot,le:'',lq:'2',lpv:String(price??initial??''),lc:'',ltype:'','lprice-scope':scope}))node('#'+key).value=value;
 node('#lpv').dataset.initial=initial==null?'':String(initial);
 run(`saveLine(${JSON.stringify(id)})`);
 return run(`SS().lines.find(l=>l.lot===${JSON.stringify(lot)}).id`);
}
assert.equal(run("defaultCountPrice('A')"),100);
const a=enter('LOT-A',125);
assert.equal(run("S.cat.A.localPrice"),125);
const b=enter('LOT-B');
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-B').pv"),125);
const c=enter('LOT-C',150,'lot');
assert.equal(run("lotCountPrice('A','LOT-C')"),150);
assert.equal(run("defaultCountPrice('A')"),125,'le prix DCI reste prioritaire sur une exception de lot');
enter('LOT-D');
enter('LOT-A',200,'dci',a);
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-B').pv"),200);
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-D').pv"),200);
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-C').pv"),150);
assert.equal(run("S.sess[1].lines[0].pv"),100);
assert.equal(run("defaultCountPrice('B')"),400);
const alternate=enter('LOT-UNITE',12,'dci','','Comprimé');
assert.equal(run("SS().lines.find(l=>l.id==='"+alternate+"').u"),'Comprimé');
assert.equal(run("defaultCountPrice('A')"),200,'unité différente : ne pas écraser le prix DCI');
enter('LOT-A',201,'dci',a);
assert.equal(run("SS().lines.find(l=>l.id==='"+alternate+"').pv"),12,'le prix d’une autre unité ne change pas');
enter('LOT-A',200,'dci',a);
assert.match(run("countUnitTotals(SS().lines.filter(l=>l.ic==='A'))"),/Boîte.*Comprimé|Comprimé.*Boîte/);

assert.equal(run("S.cat.A.prix"),100,'prix central indépendant du prix local');
run(`mergeDistrictProducts([{id:'a',cip:'A',name:'DCI fictive A',program_name:'CMU',unit:'Boîte',unit_price_fcfa:'90',lots:[],barcode_details:[]}]);save();S=JSON.parse(localStorage.getItem('inv'));`);
assert.equal(run("lotCountPrice('A','LOT-C')"),150,'exception après rechargement et resynchronisation');
assert.equal(run("defaultCountPrice('A')"),200,'dernier prix conservé après rechargement');
assert.equal(run("S.cat.A.localPrice"),200);
const transmitted=run("districtInventory(SS(),'Centre fictif')");
assert.equal(transmitted.lines.find(l=>l.lot==='LOT-C').unitPriceFcfa,150);
assert.equal(transmitted.lines.find(l=>l.lot==='LOT-B').unitPriceFcfa,200);
enter('LOT-C',0,'lot',c);enter('LOT-ZERO');
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-C').pv"),0,'zéro est un vrai prix de lot');
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-ZERO').pv"),200,'le prix DCI reste prioritaire');
enter('LOT-C',210,'dci',c);
assert.equal(run("lotCountPrice('A','LOT-C')"),210);
assert.equal(run("SS().lines.find(l=>l.lot==='LOT-B').pv"),210);
run(`S.cat.M={dci:'Sans prix',lots:{}};S.sess[0].lines.push({ic:'M',q:1,pv:''});`);
assert.equal(run("defaultCountPrice('M')"),null,'prix absent sans assimilation à zéro');
assert.equal(run("storedPrice('')"),null);
assert.equal(run("storedPrice(0)"),0);
// Anciennes lignes : même prix catalogue = hérité ; autre prix = exception conservée.
run(`S.cat.A={prix:100,lots:{}};S.sess[0].lines=[{id:'old',ic:'A',q:1,pv:100,lot:'ANCIEN'},{id:'specific',ic:'A',q:1,pv:75,lot:'SPECIAL'}];`);
enter('NOUVEAU',130);
assert.equal(run("SS().lines.find(l=>l.id==='old').pv"),130);
assert.equal(run("SS().lines.find(l=>l.id==='specific').pv"),75);
// Deux inventaires successifs, migration des anciens prix et redémarrage réel du script.
run(`S.cat={A:{prix:100,lots:{}},M:{lots:{}}};
 S.sess=[{id:'ancien',val:1,lines:[
 {id:'a',ic:'A',lot:'A1',q:2,pv:175},
 {id:'m1',ic:'M',lot:'M1',q:1,pv:60,priceSource:'lot',priceUpdatedAt:20},
 {id:'m2',ic:'M',lot:'M2',q:1,pv:40,priceSource:'lot',priceUpdatedAt:10}]}];`);
const frozen=run('JSON.stringify(S.sess)');
assert.equal(run('recoverCountPrices()'),true);
assert.equal(run("defaultCountPrice('A')"),175,'récupération du prix saisi dans un ancien inventaire');
assert.equal(run("defaultCountPrice('M')"),60,'prix du lot le plus récemment saisi si DCI sans prix');
assert.equal(run('JSON.stringify(S.sess)'),frozen,'historique jamais revalorisé');
run(`S.sess.unshift({id:'nouveau',prog:'CMU',lines:[]});cur='nouveau';save();`);
assert.equal(run("lotCountPrice('A','A2')"),175,'nouvel inventaire prérempli');
enter('A2');
assert.equal(run('S.cat.A.localPrice'),175,'prix accepté mémorisé même sans changement');
// Une nouvelle instance relit seulement le stockage persistant, hors connexion.
const restarted={...ctx,window:{},sessionStorage:storage()};vm.createContext(restarted);
vm.runInContext(fs.readFileSync('inventaire/mobile.html','utf8').split('<script>')[1].split('</script>')[0],restarted);
assert.equal(vm.runInContext("defaultCountPrice('A')",restarted),175);
run(`S.cat.A={prix:100,localPrice:175,lastCountPrice:900,lotPrices:{'"SPECIAL"':900},lots:{}};`);
assert.equal(run("lotCountPrice('A','SPECIAL')"),900);
assert.equal(run("lotCountPrice('A','STANDARD')"),175,'une exception ne remplace pas le tarif DCI');
run(`S.cat.A={prix:null,lastCountPrice:90,lots:{}};S.cat.Z={prix:0,lastCountPrice:50};`);
assert.equal(run("defaultCountPrice('A')"),90,'dernier lot utilisé en absence de prix DCI');
assert.equal(run("defaultCountPrice('Z')"),0,'prix DCI nul conservé');
console.log('OK prix APK hors ligne : DCI, exceptions, dernier lot, zéro, ancien historique, rechargement, catalogue et transmission.');

const lan={window:{},crypto:crypto.webcrypto,localStorage:storage(),console};vm.createContext(lan);
vm.runInContext(fs.readFileSync('inventaire/collaboratif.js','utf8'),lan);
const {apply,snapshot}=lan.window.InvCollab;
const host={id:'test',catalog:{A:{price:100}},state:{seq:0,rows:{},acks:{},closed:false}};
const op=(lot,price,priceMode,base=0,priceBase=host.state.prices?.A?.rev||0)=>({id:crypto.randomUUID(),product:'A',lot,exp:'',qty:2,price,priceMode,base,priceBase});
const write=o=>assert.equal(apply(host,o,()=>{}).ok,true);
write(op('A',125,'dci'));write(op('B',125,'inherit'));write(op('C',150,'lot'));
const stale=op('D',150,'inherit');
write(op('A',200,'dci',1));
assert.equal(host.state.rows['["A","A"]'].price,200);
assert.equal(host.state.rows['["A","B"]'].price,200);
assert.equal(host.state.rows['["A","C"]'].price,150);
assert.equal(apply(host,stale,()=>{}).conflict,true,'saisie de prix périmée refusée');
const update=snapshot(host,3);
assert.equal(update.rows.length,2,'tous les lots revalorisés sont diffusés');
assert.equal(update.prices.A.general,200);
const retry=op('D',200,'inherit');write(retry);
assert.equal(apply(host,retry,()=>{throw Error('doublon')}).ok,true);
const before=JSON.stringify(host.state);
assert.throws(()=>apply(host,op('E',0,'lot'),()=>{throw Error('disque plein')}),/disque plein/);
assert.equal(JSON.stringify(host.state),before,'aucune modification après échec de stockage');
const saved=JSON.parse(JSON.stringify(host));
assert.equal(saved.state.prices.A.last,200);
assert.equal(saved.state.rows['["A","C"]'].price,150);
console.log('OK prix collaboratifs : propagation atomique, exceptions, conflit de prix, reconnexion sans doublons et reprise locale.');
