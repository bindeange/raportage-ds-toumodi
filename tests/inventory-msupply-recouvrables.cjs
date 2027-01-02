'use strict';
const assert=require('node:assert/strict');
const {readRecouvrables,readFullCatalogue,isRecouvrables,installRecouvrablesComparison}=require('../inventory-msupply-recouvrables');
const {recognizeLocal,compare}=require('../inventaire/count-recognition');
const entry=(i)=>({id:'line-'+i,item:{id:'item-'+i,code:'CIP-'+i,name:'Produit '+i,unitName:'Comprimé'}});
const items=Array.from({length:102},(_,i)=>entry(i));
const open=(lists,lines=items,broken=false)=>async()=>({
 store:'district',query:async(q,v)=>{
  const field=q.includes('MasterListsRecouvrables')?'masterLists':'masterListLines',rows=field==='masterLists'?lists:lines;
  return {[field]:{totalCount:rows.length,nodes:broken&&field==='masterListLines'&&v.page.offset===100?[]:rows.slice(v.page.offset,v.page.offset+v.page.first)}};
 }});
function response(){return{code:200,cached:'',set(k,v){if(k==='Cache-Control')this.cached=v;return this},status(n){this.code=n;return this},json(x){this.body=x;return this}}}
(async()=>{
 assert(isRecouvrables('50600020 Recouvrables'));assert(isRecouvrables('REC - Toumodi'));assert(!isRecouvrables('CMU'));
 const lists=[{id:'cmu',name:'CMU'},{id:'rec',name:'Recouvrables'}];
 const result=await readRecouvrables('test','pw',undefined,open(lists));
 assert.equal(result.snapshot.items.length,102);assert.equal(result.snapshot.items[101].code,'CIP-101');assert.equal(result.snapshot.list.id,'rec');
 await assert.rejects(readRecouvrables('test','pw','cmu',open(lists)),/liste Recouvrables/);
 await assert.rejects(readRecouvrables('test','pw',undefined,open(lists,items,true)),/incomplète/);
 const choices=await readRecouvrables('test','pw',undefined,open([...lists,{id:'r2',name:'REC'}]));assert.equal(choices.choices.length,2);assert(!choices.snapshot);
 const explicit=await readRecouvrables('test','pw',undefined,open([{id:'other',name:'Catalogue NPSP'}]));assert(explicit.explicit&&!explicit.snapshot);
 assert.equal((await readRecouvrables('test','pw','other',open([{id:'other',name:'Catalogue NPSP'}]))).snapshot.list.id,'other');
 const local=[{id:'a',name:'Paracétamol 500 mg comprimé'},{id:'b',name:'Paracétamol 100 mg comprimé'},{id:'c',name:'Amoxicilline'}];
 assert.equal(recognizeLocal(' PARACETAMOL 500 mg comprimé ',local).product.id,'a');assert(!recognizeLocal('Paracétamol 50 mg comprimé',local).product);
 assert(recognizeLocal(local[0].name,[...local,{...local[0],id:'duplicate'}]).ambiguous);
 const suggested=compare('Paracetamol 500mg comprimé',local);assert.equal(suggested[0].item.id,'a');assert.equal(suggested[0].exact,false);assert.equal(suggested.find(r=>r.item.id==='b').sameNumbers,false);
 assert.equal(compare('INSULINE',local).length,0);
 const all=await readFullCatalogue('test','pw',undefined,async()=>({store:'district',query:async(q,v)=>{assert.match(q,/items\(storeId:/);assert.doesNotMatch(q,/masterLists|masterListLines|filter:/);return {items:{totalCount:items.length,nodes:items.slice(v.page.offset,v.page.offset+v.page.first).map(x=>x.item)}}}}));
 assert.equal(all.snapshot.scope,'all-items');assert.equal(all.snapshot.items.length,102);assert.equal(all.snapshot.items[101].code,'CIP-101');
 const handlers=new Map(),app={get:(p,h)=>handlers.set('GET',h),post:(p,h)=>handlers.set('POST',h)};
 let persisted=null,reads=0;
 const pool={query:async(sql,params)=>{
  if(sql.startsWith('CREATE TABLE'))return {rows:[]};
  if(sql.startsWith('SELECT payload'))return {rows:persisted?[{payload:persisted}]:[]};
  if(sql.startsWith('INSERT')){persisted=JSON.parse(params[1]);assert(!params[1].includes('motdepasse'));return {rows:[]}}
  throw Error(sql);
 }};
 installRecouvrablesComparison(app,pool,{store:()=> 'district',read:async(username,password)=>{reads++;assert.equal(username,'admin');assert.equal(password,'motdepasse');return all}});
 for(const actor of [{clinicalActor:{role:'USER'}},{clinicalActor:{role:'ADMIN'},inventoryDevice:{}},{}]){
  for(const method of ['GET','POST']){const res=response();await handlers.get(method)(actor,res);assert.equal(res.code,403)}
 }
 const admin={clinicalActor:{role:'ADMIN',id:1}};
 const empty=response();await handlers.get('GET')(admin,empty);assert.equal(empty.body.snapshot,null);
 const invalid=response();await handlers.get('POST')({...admin,body:{}},invalid);assert.equal(invalid.code,400);assert.equal(reads,0);
 const saved=response();await handlers.get('POST')({...admin,body:{username:'admin',password:'motdepasse'}},saved);assert.equal(saved.code,200);assert.equal(persisted.items.length,102);
 const cached=response();await handlers.get('GET')(admin,cached);assert.equal(cached.body.snapshot.items.length,102);assert.equal(cached.cached,'no-store');
 console.log('Recouvrables mSupply : pagination, choix explicite si ambigu, dose distincte, cache privé, contrôle d’accès, aucune donnée d’authentification enregistrée.');
})().catch(e=>{console.error(e);process.exitCode=1});
