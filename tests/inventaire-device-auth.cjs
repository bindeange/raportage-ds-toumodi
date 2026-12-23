const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const handlers=new Map();let middleware,device;const actor={id:1,role:'ADMIN',nom_entite:'District'};
const pool={query:async(sql,args=[])=>{
 if(sql.startsWith('SELECT to_regclass'))return {rows:[{name:null}]};
 if(sql.startsWith('SELECT id,nom_entite'))return {rows:[actor]};
 if(sql.startsWith('INSERT INTO inventory_devices')){device={id:args[0],hash:args[1],entity_id:args[2],operator_name:args[3],revoked:false};return {rows:[]};}
 if(sql.startsWith('SELECT id,entity_id'))return {rows:device&&!device.revoked&&device.hash===args[0]?[device]:[]};
 if(sql.startsWith('UPDATE inventory_devices'))device.revoked=true;
 return {rows:[],rowCount:1};
}};
const app={get:(p,h)=>handlers.set('GET '+p,h),post:(p,h)=>handlers.set('POST '+p,h),delete:(p,h)=>handlers.set('DELETE '+p,h),use:(p,h)=>middleware=h};
const moduleObject={exports:{}};
const context={module:moduleObject,exports:moduleObject.exports,require:name=>name==='crypto'?crypto:name==='pg'?{Pool:class{}}:{fields:{}},process:{env:{SESSION_SECRET:'test-secret'}},console,URL,Buffer,setInterval:()=>({unref(){}})};
vm.runInNewContext(fs.readFileSync('clinical-api.js','utf8'),context);
const service=moduleObject.exports(app,pool,'postgres://user:password@localhost/db',[]);
const response=()=>({statusCode:200,set(){return this},status(n){this.statusCode=n;return this},json(data){this.data=data;return this}});
(async()=>{
 await service.ready;
 let res=response();await handlers.get('POST /api/inventory/devices')({body:{operator_name:'Alice'},clinicalActor:actor},res);
 assert.ok(res.data.token.startsWith('invdev_'));assert.notEqual(device.hash,res.data.token);assert.equal(device.operator_name,'Alice');
 const token=res.data.token;
 for(const [path,status] of [['/inventory/inventories/sync',200],['/clinical/context',200],['/clinical/reports',403],['/query',403],['/inventory/apk',403],['/inventory/devices',403]]){
  res=response();let next=false;const req={path,headers:{authorization:'Bearer '+token}};await middleware(req,res,()=>next=true);assert.equal(res.statusCode,status,path);assert.equal(next,status===200,path);if(next)assert.equal(req.inventoryDevice.operator_name,'Alice');
 }
 res=response();await handlers.get('DELETE /api/inventory/devices/:id')({params:{id:device.id},clinicalActor:actor},res);
 res=response();await middleware({path:'/inventory/programs',headers:{authorization:'Bearer '+token}},res,()=>assert.fail('Revoked device admitted'));assert.equal(res.statusCode,401);
 console.log('OK device enrollment stores only token hash, binds operator, limits API scope, blocks APK, supports revocation');
})().catch(e=>{console.error(e);process.exitCode=1});
