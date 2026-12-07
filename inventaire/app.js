(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dbName = 'toumodi-inventaire-v1';
let db, user, token, active, products = [], installPrompt, scanStream, requireLotExpiry = false, expiryAlertMonths = 3;

function openDb() {
  return new Promise((resolve,reject) => {
    const request=indexedDB.open(dbName,1);
    request.onupgradeneeded=()=>{const d=request.result;if(!d.objectStoreNames.contains('products'))d.createObjectStore('products',{keyPath:'id'});if(!d.objectStoreNames.contains('inventories'))d.createObjectStore('inventories',{keyPath:'id'});};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
function all(store){return new Promise((resolve,reject)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error);});}
function put(store,value){return new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(value);tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);});}
function remove(store,id){return new Promise((resolve,reject)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
async function api(path,body) {
  const res=await fetch('/api/inventory'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>({}));
  if(!res.ok||!data.ok)throw Error(data.error||'Connexion au serveur impossible.');
  return data;
}
function setOnline(){const online=navigator.onLine;$('network-state').textContent=online?'En ligne':'Hors ligne';$('network-state').className=online?'online':'offline';$('sync-button').hidden=!user;}
async function loadLocal(){products=await all('products');renderProducts();fillOptions();}
function showApp(){ $('login-view').hidden=true;$('app-view').hidden=false;$('logout-button').hidden=false;$('sync-button').hidden=false;$('welcome-user').textContent=user?.nom_entite||'Session enregistrée';$('inventory-structure').disabled=user?.role==='USER';if(user?.role==='USER')$('inventory-structure').value=user.nom_entite||''; }
function showLogin(){ $('login-view').hidden=false;$('app-view').hidden=true;$('logout-button').hidden=true;$('sync-button').hidden=true; }
async function bootstrap(){
  try{const res=await fetch('/api/clinical/bootstrap');const data=await res.json();const admins=(data.structures||[]).filter(x=>x.role==='ADMIN'||x.role==='USER');$('admin-account').innerHTML='<option value="">Choisir un compte</option>'+admins.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.nom_entite)+(x.role==='ADMIN'?' · District admin':' · Structure')+'</option>').join('');}
  catch{$('login-status').textContent='Connexion requise pour la première utilisation.';}
}
async function login(e){e.preventDefault();$('login-status').textContent='Connexion…';try{const res=await fetch('/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:Number($('admin-account').value),password:$('admin-password').value})});const data=await res.json();if(!res.ok||!data.ok)throw Error(data.error||'Connexion refusée.');if(!['ADMIN','USER'].includes(data.user.role))throw Error('Compte non autorisé pour l’inventaire.');token=data.token;user=data.user;localStorage.setItem('toumodi_inventory_auth',JSON.stringify({token,user}));$('admin-password').value='';showApp();await loadLocal();const activeId=localStorage.getItem('toumodi_inventory_active');active=activeId?(await all('inventories')).find(x=>x.id===activeId)||null:null;renderActive();if(navigator.onLine)await syncAll();}catch(err){$('login-status').textContent=err.message;}}
function activeTab(name){document.querySelectorAll('.tabs button').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===name)));document.querySelectorAll('.tab-panel').forEach(p=>p.hidden=p.id!=='tab-'+name);if(name==='history')refreshHistory();}
function fillOptions(){const opts=products.map(p=>'<option value="'+esc(p.name)+'">').join('');$('product-options').innerHTML=opts;}
function applyInventorySettings(settings){requireLotExpiry=settings?.require_lot_expiry==='true'||settings?.require_lot_expiry===true;expiryAlertMonths=Math.max(0,Number(settings?.expiry_alert_months??3)||0);localStorage.setItem('toumodi_inventory_settings',JSON.stringify(settings||{}));$('line-lot').required=requireLotExpiry;$('line-expiry').required=requireLotExpiry;}
function expiryWarning(date){if(!date)return false;const d=new Date(date+'T00:00:00'),today=new Date();today.setHours(0,0,0,0);const limit=new Date(today);limit.setMonth(limit.getMonth()+expiryAlertMonths);return d<=limit;}
function renderProducts(){
 const q=($('catalog-search')?.value||'').toLocaleLowerCase('fr');
 const list=products.filter(p=>!q||(p.name+' '+(p.program_name||'')+' '+(p.barcodes||[]).join(' ')).toLocaleLowerCase('fr').includes(q));
 $('catalog-list').innerHTML=list.length?list.map(p=>'<article class="product-card"><h3>'+esc(p.name)+' <small>'+esc(p.unit||'')+'</small></h3><p>'+esc(p.program_name||'Programme à renseigner')+' · '+(Number(p.unit_price_fcfa)>0?esc(Number(p.unit_price_fcfa).toLocaleString('fr-FR'))+' FCFA':'Prix à renseigner')+'</p><div class="chips">'+(p.barcodes||[]).map(c=>'<span class="chip">'+esc(c)+'</span>').join('')+'</div></article>').join(''):'<p class="empty">Aucun article enregistré sur cet appareil.</p>';
 fillOptions();
}
async function saveProduct(e){
 e.preventDefault();
 const name=$('product-name').value.trim(),unit=$('product-unit').value.trim(),codes=[...new Set($('product-barcodes').value.split(/[;,\n\r]+/).map(x=>x.trim()).filter(Boolean))];
 if(!codes.length){$('product-status').textContent='Saisissez au moins un code-barres.';return;}
 const known=products.find(p=>p.name.toLocaleLowerCase('fr')===name.toLocaleLowerCase('fr'));
 const id=known?.id||crypto.randomUUID(),record={...(known||{}),id,name,unit,family_id:known?.family_id||null,unit_price_fcfa:known?.unit_price_fcfa||0,barcodes:[...new Set([...(known?.barcodes||[]),...codes])],synced:false};
 for(const code of codes){const conflict=products.find(p=>p.id!==id&&(p.barcodes||[]).includes(code));if(conflict){$('product-status').textContent='Ce code est déjà associé à '+conflict.name+'.';return;}}
 await put('products',record);await loadLocal();$('product-form').reset();$('product-status').textContent='Article enregistré sur cet appareil; il sera partagé à la prochaine synchronisation.';
 if(navigator.onLine)syncAll().catch(err=>$('product-status').textContent=err.message);
}
function lookupBarcode(){
 const code=$('line-barcode').value.trim();if(!code)return;
 const p=products.find(x=>(x.barcodes||[]).includes(code));
 if(p){$('line-product').value=p.name;$('line-unit').value=p.unit||'';$('line-product').dataset.id=p.id;$('line-lot').focus();}
 else{$('line-product').focus();$('scan-status').textContent='Code inconnu : choisissez l’article puis ajoutez ce code dans Catalogue et codes.';}
}
function renderActive(){
 if(!active){$('active-inventory').hidden=true;return;}
 $('active-inventory').hidden=false;$('active-title').textContent=active.structure+' · '+active.date;
 $('line-list').innerHTML=active.lines.length?active.lines.map((l,i)=>'<tr><td>'+esc(l.productName)+'</td><td>'+esc(l.programName||'')+'</td><td>'+esc(l.barcode)+'</td><td>'+esc(l.lot)+'</td><td>'+esc(l.expiry)+(expiryWarning(l.expiry)?' <span class="expiry-warning">À surveiller</span>':'')+'</td><td>'+esc(l.quantity)+' '+esc(l.unit)+'</td><td>'+esc(Number(l.unitPriceFcfa||0).toLocaleString('fr-FR'))+' FCFA</td><td><button type="button" data-remove="'+i+'">Supprimer</button></td></tr>').join(''):'<tr><td colspan="8" class="empty">Aucune ligne ajoutée.</td></tr>';
 $('line-list').querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{active.lines.splice(Number(b.dataset.remove),1);active.synced=false;await put('inventories',active);renderActive();});
}
async function startInventory(e){e.preventDefault();active={id:crypto.randomUUID(),structure:$('inventory-structure').value.trim(),date:$('inventory-date').value,lines:[],synced:false};localStorage.setItem('toumodi_inventory_active',active.id);await put('inventories',active);renderActive();}
async function addLine(e){
 e.preventDefault();const name=$('line-product').value.trim(),product=products.find(p=>p.name.toLocaleLowerCase('fr')===name.toLocaleLowerCase('fr')),code=$('line-barcode').value.trim(),quantity=Number($('line-quantity').value);
 if(!name||!Number.isFinite(quantity)||quantity<0)return;
 if(code&&product&&!(product.barcodes||[]).includes(code)){product.barcodes=[...(product.barcodes||[]),code];product.synced=false;await put('products',product);await loadLocal();}
 const line={id:crypto.randomUUID(),productId:product?.id||null,productName:name,unit:$('line-unit').value.trim()||product?.unit||'',familyId:product?.family_id||null,programName:product?.program_name||'',unitPriceFcfa:Number(product?.unit_price_fcfa||0),barcode:code,lot:$('line-lot').value.trim(),expiry:$('line-expiry').value,quantity};
 active.lines.push(line);active.synced=false;await put('inventories',active);renderActive();$('line-form').reset();$('line-barcode').focus();if(navigator.onLine)syncAll().catch(()=>{});
}
function csv(inventory){
 const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
 const rows=[['Structure','Date inventaire','Programme','Produit / DCI','Code-barres','Lot','Date de péremption','Quantité','Unité','Prix unitaire (FCFA)'],...(inventory.lines||[]).map(l=>[inventory.structure,inventory.date,l.programName,l.productName,l.barcode,l.lot,l.expiry,l.quantity,l.unit,l.unitPriceFcfa])];
 const blob=new Blob(['\ufeff'+rows.map(r=>r.map(q).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='inventaire-'+(inventory.structure||'toumodi').toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+inventory.date+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
async function syncAll(){
 if(!navigator.onLine){$('sync-status').textContent='Hors ligne : données conservées sur cet appareil.';return;}
 $('sync-status').textContent='Synchronisation…';
 try{
   const pending=(await all('products')).filter(p=>!p.synced);
   if(pending.length){await api('/barcodes/sync',{items:pending});for(const p of pending){p.synced=true;await put('products',p);}}
   const catalog=await api('/catalog');const settingData=await api('/settings');applyInventorySettings(settingData.settings);
   for(const remote of catalog.products||[]){const local=(await all('products')).find(p=>p.id===remote.id);if(!local||local.synced)await put('products',{...remote,barcodes:remote.barcodes||[],synced:true});}
   for(const inv of (await all('inventories')).filter(x=>!x.synced)){await api('/inventories/sync',{inventory:inv});inv.synced=true;await put('inventories',inv);}
   await loadLocal();$('sync-status').textContent='Synchronisé avec le District · '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
   if(!$('tab-history').hidden)await refreshHistory();
 }catch(err){$('sync-status').textContent=err.message;}
}
async function refreshHistory(){
 const local=await all('inventories');let remote=[];
 try{const data=await api('/inventories');remote=data.inventories||[];}catch{}
 const seen=new Set(local.map(x=>x.id));const merged=[...local,...remote.filter(x=>!seen.has(x.id)).map(x=>({...x,lines:[],synced:true,remote:true}))].sort((a,b)=>(b.date||b.inventory_date||'').localeCompare(a.date||a.inventory_date||''));
 $('history-list').innerHTML=merged.length?merged.map(x=>'<article class="history-card"><div><strong>'+esc(x.structure)+'</strong><p>'+esc(x.date||x.inventory_date)+' · '+(x.lines?.length??x.line_count??0)+' ligne(s) · '+(x.synced?'Synchronisé':'À synchroniser')+'</p></div><button type="button" data-export="'+esc(x.id)+'">Télécharger Excel (CSV)</button></article>').join(''):'<p class="empty">Aucun inventaire enregistré.</p>';
 $('history-list').querySelectorAll('[data-export]').forEach(b=>b.onclick=async()=>{const row=merged.find(x=>x.id===b.dataset.export);if(row.lines?.length||!row.remote)csv(row);else try{const d=await api('/inventories/'+encodeURIComponent(row.id));csv(d.inventory);}catch(err){alert(err.message);}});
}
async function loadRemote(){
 try{const [catalog,settingData]=await Promise.all([api('/catalog'),api('/settings')]);applyInventorySettings(settingData.settings);for(const p of catalog.products||[])await put('products',{...p,barcodes:p.barcodes||[],synced:true});await loadLocal();}catch{}
}
async function scan(){
 if(!('BarcodeDetector'in window)||!navigator.mediaDevices?.getUserMedia){$('scan-status').textContent='Scanner indisponible sur ce navigateur. Saisissez le code ou utilisez un lecteur Bluetooth.';return;}
 try{
  const video=document.createElement('video');video.className='scan-video';video.playsInline=true;video.autoplay=true;video.setAttribute('aria-label','Caméra de lecture code-barres');$('scan-status').before(video);
  scanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});video.srcObject=scanStream;await video.play();
  const detector=new BarcodeDetector({formats:['ean_13','ean_8','upc_a','upc_e','code_128','code_39','itf','qr_code']});
  const tick=async()=>{if(!scanStream)return;try{const hits=await detector.detect(video);if(hits.length){$('line-barcode').value=hits[0].rawValue;stopScan();lookupBarcode();return;}}catch{}requestAnimationFrame(tick);};requestAnimationFrame(tick);$('scan-status').textContent='Placez le code devant la caméra.';
 }catch(err){stopScan();$('scan-status').textContent='Autorisez la caméra ou saisissez le code-barres.';}
}
function stopScan(){if(scanStream){scanStream.getTracks().forEach(t=>t.stop());scanStream=null;}document.querySelector('.scan-video')?.remove();}
async function init(){
 db=await openDb();$('inventory-date').value=new Date().toISOString().slice(0,10);try{applyInventorySettings(JSON.parse(localStorage.getItem('toumodi_inventory_settings')||'{}'));}catch{}
 $('login-form').addEventListener('submit',login);$('product-form').addEventListener('submit',saveProduct);$('start-form').addEventListener('submit',startInventory);$('line-form').addEventListener('submit',addLine);
 $('line-barcode').addEventListener('change',lookupBarcode);$('line-barcode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();lookupBarcode();$('line-lot').focus();}});
 $('catalog-search').addEventListener('input',renderProducts);$('scan-button').addEventListener('click',scan);
 $('sync-button').addEventListener('click',syncAll);$('refresh-history').addEventListener('click',refreshHistory);$('export-current').addEventListener('click',()=>active&&csv(active));
 $('logout-button').addEventListener('click',()=>{localStorage.removeItem('toumodi_inventory_auth');token=null;user=null;showLogin();});
 document.querySelectorAll('.tabs button').forEach(b=>b.addEventListener('click',()=>activeTab(b.dataset.tab)));
 window.addEventListener('online',()=>{setOnline();syncAll();});window.addEventListener('offline',setOnline);setOnline();
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('install-button').hidden=false;});
 $('install-button').addEventListener('click',async()=>{if(installPrompt){installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('install-button').hidden=true;}else alert('Sur Android : menu ⋮ puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».');});
 if('serviceWorker'in navigator)navigator.serviceWorker.register('/inventaire/sw.js',{scope:'/inventaire/'}).catch(()=>{});
 const saved=JSON.parse(localStorage.getItem('toumodi_inventory_auth')||'null');
 if(saved?.token&&['ADMIN','USER'].includes(saved?.user?.role)){token=saved.token;user=saved.user;showApp();await loadLocal();const current=localStorage.getItem('toumodi_inventory_active');if(current){active=(await all('inventories')).find(x=>x.id===current)||null;renderActive();}await loadRemote();if(navigator.onLine)syncAll();}
 else{showLogin();await bootstrap();}
}
init().catch(e=>{$('login-status').textContent=e.message||'Initialisation impossible.';});
})();