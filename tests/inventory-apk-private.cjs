'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {createApkReleaseService,candidate}=require('../inventory-apk-release');
let stored=null,queries=0;
const pool={async query(sql,params){queries++;
 if(sql.startsWith('CREATE TABLE'))return {rows:[]};
 if(sql.startsWith('SELECT 1'))return {rows:stored&&stored.sha===params[0]&&stored.size===params[1]?[{exists:1}]:[]};
 if(sql.startsWith('INSERT')){if(!stored)stored={sha:params[0],size:params[1],apk:params[2]};return {rows:[]}};
 if(sql.startsWith('SELECT apk'))return {rows:stored?[{apk:stored.apk}]:[]};
 throw Error(sql);
}};
function response(){return{statusCode:200,headers:{},set(k,v){this.headers[k]=v;return this},status(n){this.statusCode=n;return this},json(v){this.body=v;return this},download(p,n){this.file=n;return this},attachment(n){this.file=n;return this},type(v){this.contentType=v;return this},send(v){this.body=v;return this}}}
(async()=>{
 const service=createApkReleaseService(pool);
 const admin={clinicalActor:{role:'ADMIN',id:1},query:{}};
 for(const req of [{},{clinicalActor:{role:'USER'}},{clinicalActor:{role:'ADMIN'},inventoryDevice:{}}]){
  let called=false;const res=response();service.admin(req,res,()=>called=true);assert.equal(called,false);assert.equal(res.statusCode,403);
 }
 let called=false;service.admin(admin,response(),()=>called=true);assert(called);
 const initial=response();await service.publicManifest({},initial);assert.equal(initial.body.version,'5.1');assert.equal(initial.headers['Cache-Control'],'no-store');
 const fallback=response();await service.download(admin,fallback);assert.equal(fallback.file,'Inventaire-DS-5.1.apk');
 const q=queries,invalid=response();await service.publish({...admin,body:Buffer.alloc(candidate.size)},invalid);assert.equal(invalid.statusCode,400);assert.equal(stored,null);assert.equal(queries,q);
 const cash=response();await service.download({...admin,query:{caisse:'1'}},cash);assert.equal(cash.file,'Caisse-DS-1.0.apk');
 if(process.env.APPROVED_APK){
  const bytes=fs.readFileSync(process.env.APPROVED_APK);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),candidate.sha256);
  const uploaded=response();await service.publish({...admin,body:bytes},uploaded);assert.equal(uploaded.body.release.version,'5.5.2');
  const published=response();await service.publicManifest({},published);assert.equal(published.body.version,'5.5.2');
  const dl=response();await service.download(admin,dl);assert.equal(dl.file,candidate.file);assert.deepEqual(dl.body,bytes);
  const again=response();await service.publish({...admin,body:bytes},again);assert.equal(again.body.ok,true);
  stored.apk=Buffer.alloc(candidate.size);const corrupt=response();await service.download(admin,corrupt);assert.equal(corrupt.statusCode,503);assert(!Buffer.isBuffer(corrupt.body));
 }
 console.log('APK privé : ADMIN uniquement, rejet du fichier non approuvé, conservation 5.1 avant publication et intégrité vérifiée.');
})().catch(e=>{console.error(e);process.exitCode=1});
