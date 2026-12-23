'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{installScanner}=require('../inventory-scanner');
const routes=new Map(),app={post:(p,f)=>routes.set('POST '+p,f),get:(p,f)=>routes.set('GET '+p,f)};
let now=1000000;installScanner(app,{now:()=>now});
const admin={id:9,role:'ADMIN'},otherAdmin={id:8,role:'ADMIN'},user={id:3,role:'USER'};
function call(method,path,actor,data={},status=200,device){
 let result,actual=200;
 routes.get(method+' /api/inventory/scanner/'+path)({clinicalActor:actor,inventoryDevice:device,query:data,body:data},{set(){return this},status(n){actual=n;return this},json(x){result=x}});
 assert.equal(actual,status,JSON.stringify(result));return result;
}
call('POST','create',user,{},403);call('POST','create',admin,{},403,{id:'device'});
const s=call('POST','create',admin);
assert.match(s.code,/^[a-f0-9]{32}$/);call('GET','poll',otherAdmin,{id:s.id},403);
call('POST','pair',null,{code:s.code},403);call('POST','pair',user,{code:'0123'},400);
const device={id:randomUUID()},link=call('POST','pair',user,{code:s.code},200,device);
call('POST','pair',user,{code:s.code},404);
const e={id:link.id,key:link.key,event:randomUUID(),raw:']d201034009300012341727123110LOT-A'};
call('POST','send',user,e,403);call('POST','send',otherAdmin,e,403,device);
assert.equal(call('POST','send',user,e,200,device).seq,1);
assert.equal(call('POST','send',user,e,200,device).already,true);
call('POST','send',user,{...e,raw:'other'},409,device);
const e2={...e,raw:'12345',event:randomUUID()};assert.equal(call('POST','send',user,e2,200,device).seq,2);
const p=call('GET','poll',admin,{id:s.id,after:0});assert.deepEqual(p.events.map(x=>x.raw),[e.raw,e2.raw]);assert.equal(p.paired,true);
assert.deepEqual(call('GET','poll',admin,{id:s.id,after:2}).events,[]);
assert.equal(call('POST','close',admin,{id:s.id}).closed,true);call('POST','send',user,e,404,device);
const expired=call('POST','create',admin);now+=3600001;call('POST','pair',user,{code:expired.code},404);
console.log('Scanner PC : rôles, appairage à usage unique, idempotence, caractères GS1, fermeture et expiration vérifiés.');
