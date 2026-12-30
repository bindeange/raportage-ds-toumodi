'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const status={textContent:''},download={hidden:true,dataset:{}},requests=[],messages=[];
let release={version:'5.6',versionCode:21,package:'ci.toumodi.inventaireds.unified'},online=true,opens=0,fail=false,code=20,version='5.5.2',packageName=release.package;
const ctx={window:{InventaireAndroid:{runtimeVersion:()=>version,runtimeVersionCode:()=>code,runtimePackage:()=>packageName,openApkDownload:()=>{opens++}}},navigator:{get onLine(){return online}},$:(s)=>s==='#apk-update-status'?status:s==='#apk-update-download'?download:null,AbortController,setTimeout,clearTimeout,alert:m=>messages.push(m),esc:s=>s,console,
 fetch:async(url,options)=>{requests.push({url,options});if(fail)throw Error('Failed to fetch');return{ok:true,json:async()=>release}}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('inventaire/mobile-src/app-update.js','utf8'),ctx);
(async()=>{
 for(const [a,b,expected] of [['5.10','5.9',1],['5.5.2','5.5.1',1],['5.5','5.5.0',0],['5.1','5.5.2',-1]])assert.equal(vm.runInContext(`compareApkVersions('${a}','${b}')`,ctx),expected);
 await vm.runInContext('checkApkUpdate()',ctx);assert.equal(download.hidden,false);assert.match(status.textContent,/5.6/);assert.equal(requests.length,1);assert.equal(requests[0].url,'https://raportage-ds-toumodi.onrender.com/inventaire/android-release.json');assert.equal(requests[0].options.credentials,'omit');assert.equal(requests[0].options.cache,'no-store');assert.equal(requests[0].options.headers,undefined);
 vm.runInContext('openApkUpdate()',ctx);assert.equal(opens,1);
 release={...release,version:'5.1',versionCode:14};await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/plus récente/);vm.runInContext('openApkUpdate()',ctx);assert.equal(opens,1,'no downgrade download');
 release={...release,version:'5.5.2',versionCode:20};await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/à jour/);
 release={...release,version:'5.5.2',versionCode:21};await vm.runInContext('checkApkUpdate()',ctx);assert.equal(download.hidden,false,'higher Android versionCode matters even with the same version name');
 code=0;release={...release,version:'5.10'};await vm.runInContext('checkApkUpdate()',ctx);assert.equal(download.hidden,false,'legacy bridge uses numeric version components');code=20;
 const before=requests.length;online=false;await vm.runInContext('checkApkUpdate()',ctx);assert.equal(requests.length,before);assert(download.hidden);assert.match(status.textContent,/Internet/);online=true;
 fail=true;await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/injoignable/);fail=false;
 for(const bad of [{...release,package:'other.app'},{...release,versionCode:'21'},{...release,version:'5.6<script>'}]){release=bad;await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/non reconnues/)}
 release={version:'5.6',versionCode:21,package:'ci.toumodi.inventaireds.unified'};packageName='ci.toumodi.inventaireds.pilot';await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/transfert/);packageName=release.package;
 let firstResolve;ctx.fetch=()=>new Promise(resolve=>firstResolve=resolve);const stale=vm.runInContext('checkApkUpdate()',ctx);ctx.fetch=async()=>({ok:true,json:async()=>({...release,version:'5.1',versionCode:14})});await vm.runInContext('checkApkUpdate()',ctx);firstResolve({ok:true,json:async()=>release});await stale;assert(download.hidden);assert.match(status.textContent,/plus récente/,'a stale reply cannot expose a download');
 ctx.fetch=async()=>({ok:false,status:503});await vm.runInContext('checkApkUpdate()',ctx);assert(download.hidden);assert.match(status.textContent,/503/);
 const published=JSON.parse(fs.readFileSync('inventaire/android-release.json'));assert(fs.existsSync('inventaire/telechargements/'+published.file));assert.equal(published.package,'ci.toumodi.inventaireds.unified');
 console.log('Mise à jour APK : version Android et comparaison numérique, vérification publique sans secrets, téléchargement explicite, refus des retours en arrière et autres packages, hors ligne, erreur serveur et réponses retardées vérifiés.');
})().catch(e=>{console.error(e);process.exitCode=1});
