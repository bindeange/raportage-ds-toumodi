'use strict';
// Session éphémère : aucun code reçu n'est une écriture de stock. Le PC confirme
// l'article, le lot et la quantité. Les secrets ne sont jamais placés dans une URL API.
const {randomBytes,randomUUID}=require('node:crypto');
const TOKEN=/^[a-f0-9]{32}$/i, UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function installScanner(app,{now=Date.now}={}){
 const sessions=new Map(),byCode=new Map(),base='/api/inventory/scanner';
 const fail=(message,status=400)=>Object.assign(Error(message),{status});
 const actor=req=>String(req.clinicalActor?.id||'');
 const desktop=req=>{if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice)throw fail('Administration du bureau requise.',403);return actor(req)};
 const member=req=>{if(!['ADMIN','USER'].includes(req.clinicalActor?.role))throw fail('Connexion District requise.',403);return actor(req)};
 const sender=req=>member(req)+':'+(req.inventoryDevice?.id||'web');
 function remove(s){sessions.delete(s.id);byCode.delete(s.code)}
 function prune(){for(const s of sessions.values())if(s.expires<=now())remove(s)}
 const route=fn=>(req,res)=>{res.set('Cache-Control','no-store');try{prune();res.json({ok:true,...fn(req)})}catch(e){res.status(e.status||500).json({ok:false,error:e.status?e.message:'Session scanner indisponible.'})}};
 function get(id){const s=sessions.get(id);if(!s)throw fail('Session expirée ou fermée. Créez un nouveau lien.',404);return s}
 function owned(req,id){const owner=desktop(req),s=get(id);if(s.owner!==owner)throw fail('Cette session appartient à un autre compte.',403);return s}
 app.post(base+'/create',route(req=>{
  const owner=desktop(req);if(sessions.size>=200||[...sessions.values()].filter(s=>s.owner===owner).length>=5)throw fail('Trop de sessions ouvertes. Fermez un scanner ou réessayez plus tard.',429);
  const code=randomBytes(16).toString('hex'),id=randomUUID(),expires=now()+60*60*1000;
  const s={owner,id,code,expires,events:[],ids:new Map(),paired:null,key:null};
  sessions.set(id,s);byCode.set(code,s);return {id,code,expires};
 }));
 app.post(base+'/pair',route(req=>{
  const who=sender(req),code=String(req.body?.code||'').trim().toLowerCase();
  if(!TOKEN.test(code))throw fail('Code de liaison invalide.');
  const s=byCode.get(code);if(!s)throw fail('Invitation expirée, utilisée ou inconnue.',404);
  s.paired=who;s.key=randomBytes(16).toString('hex');byCode.delete(code);
  return {id:s.id,key:s.key,expires:s.expires};
 }));
 app.post(base+'/send',route(req=>{
  const who=sender(req),b=req.body||{},s=get(b.id);
  if(s.paired!==who||!TOKEN.test(String(b.key||''))||s.key!==b.key)throw fail('Scanner non appairé.',403);
  if(!UUID.test(String(b.event||''))||typeof b.raw!=='string'||!b.raw.trim()||b.raw.length>512||/[\x00-\x08\x0b\x0c\x0e-\x1c\x1e-\x1f\x7f]/.test(b.raw))throw fail('Code-barres invalide.');
  if(s.ids.has(b.event)){const old=s.ids.get(b.event);if(old.raw!==b.raw)throw fail('Identifiant de scan déjà utilisé.',409);return {seq:old.seq,already:true}}
  if(s.events.length>=2000)throw fail('Limite de scans atteinte. Ouvrez un nouveau scanner.',409);
  if(s.events.slice(-15).filter(e=>now()-e.at<1000).length>=15)throw fail('Cadence trop rapide. Réessayez.',429);
  const event={seq:s.events.length+1,raw:b.raw,at:now()};
  s.events.push(event);s.ids.set(b.event,event);return {seq:event.seq};
 }));
 app.get(base+'/poll',route(req=>{
  const s=owned(req,req.query?.id),after=Number(req.query?.after||0);
  if(!Number.isSafeInteger(after)||after<0||after>s.events.length)throw fail('Curseur invalide.');
  return {paired:!!s.paired,expires:s.expires,events:s.events.slice(after,after+50).map(({seq,raw})=>({seq,raw}))};
 }));
 app.post(base+'/close',route(req=>{const s=owned(req,req.body?.id);remove(s);return {closed:true}}));
}
module.exports={installScanner};
