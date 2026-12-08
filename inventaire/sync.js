(() => {
'use strict';
const $=id=>document.getElementById(id);
const AUTH_KEY='toumodi_inventory_auth';
let auth=JSON.parse(localStorage.getItem(AUTH_KEY)||'null');
let structures=[];
const request=async(path,body)=>{
 const res=await fetch('/api/inventory'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+auth.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await res.json().catch(()=>({}));
 if(res.status===401){auth=null;localStorage.removeItem(AUTH_KEY);panel(true);throw Error('Session expirée : reconnectez-vous.')}
 if(!res.ok||!data.ok)throw Error(data.error||'Synchronisation impossible.');
 return data;
};
function isoDate(v){
 if(/^\d{4}-\d{2}-\d{2}$/.test(v||''))return v;
 const m=String(v||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
 return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):new Date().toISOString().slice(0,10);
}
async function bootstrap(){
 const r=await fetch('/api/clinical/bootstrap');if(!r.ok)throw Error('bootstrap');const d=await r.json();
 structures=(d.structures||[]).filter(x=>['ADMIN','USER'].includes(x.role));
}
function panel(force=false){
 const main=$('main');
 if(force)$('inventory-sync-panel')?.remove();
 if(!main||S.tab!=='inv'||$('inventory-sync-panel'))return;
 const card=document.createElement('section');card.className='card';card.id='inventory-sync-panel';
 const structOptions=structures.map(x=>'<option value="'+esc(x.nom_entite)+'">'+esc(x.nom_entite)+'</option>').join('');
 if(auth?.token){
  card.innerHTML='<div class="row"><div><h2>Synchronisation avec le District</h2><div class="mu">Connecté : '+esc(auth.user?.nom_entite||'Compte')+'</div></div><button onclick="inventorySyncNow()" class="p">Synchroniser</button></div>'+(auth.user?.role==='ADMIN'?'<select id="inventory-sync-structure"><option value="">Structure de l’inventaire…</option>'+structOptions+'</select>':'')+'<div id="inventory-sync-status" class="mu" role="status">Les données locales restent disponibles hors ligne.</div><a href="/inventaire/options.html" style="display:inline-block;margin-top:6px">⚙️ Page d’options (administrateur)</a><button onclick="inventorySyncLogout()">Changer de compte</button>';
 }else{
  card.innerHTML='<h2>Connexion pour synchroniser</h2><p class="mu">Le comptage reste disponible hors ligne. Connectez-vous pour partager les articles et transmettre les inventaires.</p><select id="inventory-sync-account"><option value="">Choisir un compte</option>'+structures.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.nom_entite)+'</option>').join('')+'</select><input id="inventory-sync-password" type="password" placeholder="Mot de passe" autocomplete="current-password"><button class="p" onclick="inventorySyncLogin()">Se connecter</button><div id="inventory-sync-status" class="mu" role="status"></div>';
 }
 main.prepend(card);
}
async function login(){
 const id=$('inventory-sync-account')?.value,password=$('inventory-sync-password')?.value||'';
 if(!id||!password)throw Error('Choisissez le compte et saisissez le mot de passe.');
 const r=await fetch('/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:Number(id),password})});
 const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Connexion refusée.');
 if(!['ADMIN','USER'].includes(d.user.role))throw Error('Compte non autorisé.');
 auth={token:d.token,user:d.user};localStorage.setItem(AUTH_KEY,JSON.stringify(auth));panel(true);
}
function logout(){auth=null;localStorage.removeItem(AUTH_KEY);panel()}
function status(v){const e=$('inventory-sync-status');if(e)e.textContent=v}
function programFamily(product,programs){
 const n=(S.progs.find(x=>x.id===product.prog)||{}).name;
 const p=programs.find(x=>x.name.toLocaleLowerCase('fr')===(n||'').toLocaleLowerCase('fr'));
 return p?Number(p.id):null;
}
function itemCodes(it){return [...new Set([it.code,...(it.pack||[]).map(x=>x.code),...(it.lots||[]).map(x=>x.code)].map(x=>String(x||'').trim()).filter(Boolean))]}
const OPT_KEY='inv2opts';
async function pullSettings(){const d=await request('/settings');localStorage.setItem(OPT_KEY,JSON.stringify(d.settings||{}))}
async function pullCatalog(){
 if(!auth?.token)throw Error('Connectez-vous avant de synchroniser.');
 const catalog=await request('/catalog'),programsData=await request('/programs'),programs=programsData.programs||[];
 await pullSettings();
 for(const p of programs){if(!S.progs.some(x=>x.name.toLocaleLowerCase('fr')===String(p.name).toLocaleLowerCase('fr')))S.progs.push({id:'remote-'+p.id,name:p.name})}
 for(const remote of catalog.products||[]){
  const details=Array.isArray(remote.barcode_details)?remote.barcode_details:(remote.barcodes||[]).map(code=>({code,factor:1,label:''}));
  const codes=remote.barcodes||details.map(x=>x.code);
  let local=S.items.find(x=>codes.includes(x.code)||(x.pack||[]).some(k=>codes.includes(k.code))||(x.lots||[]).some(k=>codes.includes(k.code)));
  if(!local&&codes.length){
   const familyName=remote.program_name||'';
   let p=S.progs.find(x=>x.name.toLocaleLowerCase('fr')===familyName.toLocaleLowerCase('fr'));
   if(!p){p={id:'remote-'+(remote.family_id||Date.now()),name:familyName};S.progs.push(p)}
   const primary=details.find(x=>x.type==='PRODUCT')?.code||codes[0];
   local={code:primary,name:remote.name,prog:p.id,unit:remote.unit||'u',exp:0,min:0,price:Number(remote.unit_price_fcfa||0),pack:[],lots:[],serverId:remote.id,_synced:true};
   for(const d of details.filter(x=>x.code!==local.code)){if(d.type==='LOT')local.lots.push({code:d.code,lot:d.lot_number||d.label||'',dlc:d.expiry_date||''});else if(d.type==='PACK')local.pack.push({code:d.code,label:d.label||'',f:Number(d.factor||1)});else local.pack.push({code:d.code,label:d.label||'',f:Number(d.factor||1),t:d.type});}
   S.items.push(local);
  }else if(local){
   const wasSynced=Boolean(local._synced);
   local.serverId=remote.id;
   const familyName=remote.program_name||'';
   let mappedProgram=S.progs.find(x=>x.name.toLocaleLowerCase('fr')===familyName.toLocaleLowerCase('fr'));
   if(!mappedProgram){mappedProgram={id:'remote-'+(remote.family_id||Date.now()),name:familyName};S.progs.push(mappedProgram)}
   local.prog=mappedProgram.id;local.name=remote.name;local.unit=remote.unit||local.unit;local.price=Number(remote.unit_price_fcfa||0);
   for(const d of details){if(d.code===local.code)continue;if(d.type==='LOT'){const lot=(local.lots||[]).find(x=>x.code===d.code);if(!lot)(local.lots||=[]).push({code:d.code,lot:d.lot_number||d.label||'',dlc:d.expiry_date||''});else if(wasSynced){lot.lot=d.lot_number||d.label||'';lot.dlc=d.expiry_date||''}}else{const pack=(local.pack||[]).find(x=>x.code===d.code);if(!pack)(local.pack||=[]).push({code:d.code,label:d.label||'',f:Number(d.factor||1),t:d.type});else if(wasSynced){pack.f=Number(d.factor||1);pack.label=d.label||''}}}
   local._synced=true;
  }
 }
 save();return programs;
}
async function sync(){
 const programs=await pullCatalog();
 const items=[];
 for(const it of S.items){
  const barcodes=itemCodes(it);if(!barcodes.length)continue;
  items.push({id:it.serverId||(it.serverId=crypto.randomUUID()),name:it.name||it.code,unit:it.unit||'',family_id:programFamily(it,programs),unit_price_fcfa:Number(it.price||0),barcodes,barcode_details:[{code:it.code,factor:1,label:'',type:'PRODUCT'},...(it.pack||[]).map(x=>({code:x.code,factor:Number(x.f||1),label:x.label||'',type:x.t==='PRODUCT'?'PRODUCT':'PACK'})),...(it.lots||[]).map(x=>({code:x.code,factor:1,label:x.lot||'',type:'LOT',lot_number:x.lot||'',expiry_date:x.dlc||null}))]});
 }
 const conflicts=[];
 for(let i=0;i<items.length;i+=250){const r=await request('/barcodes/sync',{items:items.slice(i,i+250)});conflicts.push(...(r.conflicts||[]))}
 S.items.forEach(it=>{if(items.some(x=>x.id===it.serverId))it._synced=true});save();
 if(items.length)await pullCatalog();
 const note=conflicts.length?' · '+conflicts.length+' code(s) déjà lié(s) à un autre article, non modifié(s) : '+conflicts.slice(0,3).map(c=>c.barcode+' → '+c.linked_product_name).join(' ; '):'';
 if(!S.sessions.some(x=>x.lines?.length)){status('Catalogue synchronisé · '+items.length+' article(s)'+note);return}
 const structure=auth.user.role==='USER'?auth.user.nom_entite:$('inventory-sync-structure')?.value;
 if(!structure)throw Error('Catalogue synchronisé'+note+'. Choisissez la structure pour envoyer les inventaires.');
 for(const session of S.sessions){
  if(!session.lines?.length)continue;
  const id=session.serverId||(session.serverId=crypto.randomUUID());
  const lines=session.lines.map(line=>{
   line.serverId=line.serverId||crypto.randomUUID();
   const it=item(line.code);
   const pr=programs.find(x=>x.name.toLocaleLowerCase('fr')===((S.progs.find(p=>p.id===it?.prog)||{}).name||'').toLocaleLowerCase('fr'));
   return{id:line.serverId,productId:it?.serverId||null,productName:it?.name||line.code,unit:it?.unit||'',familyId:pr?Number(pr.id):null,programName:pr?.name||'',unitPriceFcfa:Number(it?.price||0),barcode:line.code,lot:line.lot||'',expiry:line.dlc||'',quantity:Number(line.qty||0)};
  });
  await request('/inventories/sync',{inventory:{id,structure,date:isoDate(session.date),agent:session.who||'',validated:!!session.closed,lines}});
 }
 save();status('Synchronisation terminée · '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+note);
}
window.inventorySyncLogin=async()=>{try{await bootstrap();await login();if(auth.user.role==='USER')await sync();else status('Choisissez la structure, puis appuyez sur Synchroniser.')}catch(e){status(e.message)}};
window.inventorySyncNow=async()=>{try{if(!navigator.onLine)throw Error('Hors ligne : les données locales restent disponibles.');status('Synchronisation…');await bootstrap();await sync()}catch(e){status(e.message==='Failed to fetch'||e.message==='bootstrap'?'Serveur injoignable : les données locales restent disponibles.':e.message)}};
async function autoPull(){if(!auth?.token||!navigator.onLine)return;try{await pullCatalog();status('Catalogue à jour · '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}))}catch(e){}}
addEventListener('online',autoPull);
window.inventorySyncLogout=logout;
const observer=new MutationObserver(()=>panel());
observer.observe($('main'),{childList:true});
document.querySelectorAll('nav button[data-t="inv"]').forEach(b=>b.addEventListener('click',()=>setTimeout(panel,0)));
bootstrap().then(()=>panel(true)).catch(()=>panel(true));autoPull();
})();
