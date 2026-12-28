/* Transmission explicite au district, indépendante du serveur local mSupply. */
async function districtAPI(path,body,token){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('/api/'+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
 const data=await r.json();
 if(!r.ok||data.ok===false)throw Object.assign(Error(data.error||'Connexion refusée'),{status:r.status});
 return data;
}
function districtInventory(s,structure){
 if(!s.lines.length||s.lines.some(l=>l.q===''||l.q==null||!Number.isFinite(+l.q)||+l.q<0))throw Error('Complétez le comptage avant la transmission.');
 if(s.structureName&&s.structureName!==structure)throw Error('Ce comptage est associé à '+s.structureName);
 if(s.districtName&&s.districtName!==structure)throw Error('Déjà associé à '+s.districtName);
 if(s.lines.some(l=>S.pendingArticles[l.ic]))throw Error('Article en attente de création sur Neon. Synchronisez avec un administrateur.');
 s.districtId ||= crypto.randomUUID();
 const lines=s.lines.map(l=>({
 id:l.districtId ||= crypto.randomUUID(),productName:l.name||S.cat[l.ic]?.dci||l.ic,
 productId:l.productId&&S.cat[l.ic]?.districtId===l.productId&&S.catalogProductIds?.includes(l.productId)?l.productId:undefined,barcode:l.code||S.cat[l.ic]?.cip||l.ic,quantity:+l.q,lot:l.lot||'',expiry:l.exp||'',unit:l.u||'',
 programName:l.p||s.prog||'',unitPriceFcfa:Number(l.pv||0),modified_by:l.by||s.user||U.n
 }));
 return {id:s.districtId,structure,agent:s.user||U.n,date:s.date,validated:!!s.val,lines,...(s.syncRevision!==undefined?{expected_revision:s.syncRevision}:{})};
}
function restoreDeviceAuth(){
 const auth=U&&(NativeRuntime.enabled?NativeRuntime.getAuth(U.n):S.deviceAuth[U.n]);neonSession=auth?{token:auth.token,user:auth.user,owner:U}:null;
}
function hasPendingSync(){
 return !!U&&(S.sess.some(s=>s.user===U.n&&s.val&&!s.oms&&s.lines.length&&(!s.sy||s.accountPending))
  ||(S.billingDocuments||[]).some(d=>d.user===U.n&&!d.result&&d.nativeStatus!=='CONFLICT')
  ||Object.keys(S.pendingArticles).length>0||Object.keys(S.pendingCodes).length>0||Object.keys(S.pendingLots).length>0
  ||(S.audit||[]).some(e=>!e.sent&&e.by===U.n));
}
async function automaticSync(force=false){
 if(NativeRuntime.recovery())return;
 if(NativeRuntime.enabled){NativeRuntime.applyResults();if(U)save();}
 if(!U||!navigator.onLine||neonBusy)return;
 if(!force&&!hasPendingSync())return;
 restoreDeviceAuth();if(!neonSession)return;
 try{await syncNeon(neonSession.token,neonSession.user);if(!document.querySelector('.md'))R()}
 catch(e){for(const s of S.sess.filter(s=>s.val&&(!s.sy||s.accountPending))){s.syncError=e.status===401?'Autorisation de l’appareil à renouveler.':e.message}save()}
}
async function syncAll(){return neonSession?automaticSync(true):districtCatalogueSync()}
/* Les prix du District sont prioritaires. Les lignes déjà comptées restent intactes. */
function mergeDistrictProducts(products){
 let updated=0,added=0,conflicts=0;
 const ids=new Map(),keys=new Map();
 for(const [k,c] of Object.entries(S.cat)){
  if(c.districtId)ids.set(c.districtId,k);
  const signature=c.cip+'\0'+progKey(c.prog),a=keys.get(signature)||[];a.push(k);keys.set(signature,a);
 }
 const remoteKeys=new Map();
 for(const p of products){const sig=p.cip+'\0'+progKey(p.program_name);remoteKeys.set(sig,(remoteKeys.get(sig)||0)+1)}
 const mapping=new Map();
 for(const p of products){
  const sig=p.cip+'\0'+progKey(p.program_name);
  const matches=p.cip&&remoteKeys.get(sig)===1?(keys.get(sig)||[]).filter(k=>!S.cat[k].districtId||S.cat[k].districtId===p.id):[];
  let k=ids.get(p.id)||(matches.length===1?matches[0]:null);
  if(!k){k=!S.cat[p.cip]&&p.cip?p.cip:'district:'+p.id;added++}
  const c=S.cat[k]||{lots:{}},price=Number(p.unit_price_fcfa);
  if(!Number.isFinite(price)||price<0)throw Error('Prix du District invalide');
  if(S.cat[k]&&Number(c.prix)!==price)updated++;
  Object.assign(c,{cip:p.cip,districtId:p.id,dci:p.name,prog:p.program_name,unit:p.unit,prix:price,lots:c.lots||{}});
  S.cat[k]=c;mapping.set(p.id,k);
  if(c.prog&&!S.progs.includes(c.prog))S.progs.push(c.prog);
  if(c.unit&&!S.units.includes(c.unit))S.units.push(c.unit);
 }
 const proposals=[],lotProposals=[],known=new Map(),remoteCodes=new Map(),remoteLots=new Map();
 for(const p of products){
  const k=mapping.get(p.id),c=S.cat[k];
  const entries=[...(p.lots||[]),...(p.barcode_details||[]).filter(b=>b.type==='LOT'&&b.lot_number)];
  for(const l of entries){const sig=JSON.stringify([k,l.lot_number]),old=remoteLots.get(sig);
   if(!l.lot_number)continue;if(old&&l.expiry_date&&old!==l.expiry_date){conflicts++;continue}
   remoteLots.set(sig,l.expiry_date||old||'');c.lots[l.lot_number]={exp:l.expiry_date||c.lots[l.lot_number]?.exp||''};
  }
  for(const b of p.barcode_details||[]){
   const code=String(b.code),normalized=nk(code),owner=known.get(normalized),entry={key:k,code,type:b.type||'PRODUCT',lot_number:b.lot_number||null,expiry_date:b.expiry_date||null};
   remoteCodes.set(code,entry);S.codeDetails[code]=entry;
   if(known.has(normalized)&&owner!==k){known.set(normalized,null);delete S.bc[normalized];conflicts++;continue}
   known.set(normalized,k);if(S.bc[normalized]&&S.bc[normalized]!==k)conflicts++;S.bc[normalized]=k;
  }
 }
 const previousCodes=S.neonCodeKeys||Object.keys(S.codeDetails).filter(c=>!S.pendingCodes[c]&&!remoteCodes.has(c));
 for(const code of previousCodes)if(!remoteCodes.has(code)&&!S.pendingCodes[code]){delete S.codeDetails[code];if(!known.has(nk(code)))delete S.bc[nk(code)]}
 S.neonCodeKeys=[...remoteCodes.keys()];
 for(const sig of S.neonLotKeys||[])if(!remoteLots.has(sig)&&!S.pendingLots[sig]){const [key,lot]=JSON.parse(sig);if(S.cat[key]?.lots)delete S.cat[key].lots[lot]}
 S.neonLotKeys=[...remoteLots.keys()];
 for(const [code,b] of Object.entries(S.pendingCodes)){
  const c=S.cat[b.key],remote=remoteCodes.get(code);if(!c?.districtId||mapping.get(c.districtId)!==b.key)continue;
  if(remote){if(remote.key!==b.key||remote.type!==b.type||String(remote.lot_number||'')!==String(b.lot_number||''))conflicts++;delete S.pendingCodes[code];continue}
  proposals.push({product_id:c.districtId,code,type:b.type,lot_number:b.lot_number,expiry_date:b.expiry_date});
 }
 for(const [code,k] of Object.entries(S.bc)){
  const c=S.cat[k];if(c?.districtId&&mapping.get(c.districtId)===k&&!known.has(nk(code))&&nk(code)!==nk(c.cip)&&!proposals.some(b=>nk(b.code)===nk(code))&&!Object.values(S.codeDetails).some(b=>nk(b.code)===nk(code)))proposals.push({product_id:c.districtId,code});
 }
 for(const [sig,l] of Object.entries(S.pendingLots)){
  const c=S.cat[l.key];if(!c?.districtId||mapping.get(c.districtId)!==l.key)continue;
  const remote=remoteLots.get(sig);
  if(remote!==undefined&&(!l.expiry_date||remote===l.expiry_date)){delete S.pendingLots[sig];continue}
  lotProposals.push({product_id:c.districtId,lot_number:l.lot_number,expiry_date:l.expiry_date});
 }
 if(S.catalogProductIds!==undefined)S.catalogProductIds=products.map(p=>p.id);
 return {updated,added,conflicts,proposals,lotProposals};
}
function mergeDistrictStructures(context,user){
 const entries=Array.isArray(context.structures)?context.structures.slice():[];
 if(user?.role==='ADMIN'&&user.nom_entite&&!entries.some(x=>String(x.id)===String(user.id)))entries.push(user);
 const allowed=user?.role==='USER'?entries.filter(x=>String(x.id)===String(user.id)):entries;
 S.districtStructureKeys=allowed.map(x=>{const id=String(x.id),nom=String(x.nom_entite||'').trim();if(!nom)return null;
  let local=S.str.find(t=>t.districtId===id)||S.str.find(t=>!t.districtId&&t.nom.trim().toLowerCase()===nom.toLowerCase());
  if(!local){local={id:'district:'+id,nom,cat:'',districtId:id};S.str.push(local)}
  Object.assign(local,{nom,districtId:id});return local.id;
 }).filter(Boolean);
}
async function refreshDistrictCatalogue(token,user){
 const [data,context,programmes]=await Promise.all([districtAPI('inventory/mobile/catalog/sync',{barcodes:[],lots:[]},token),districtAPI('clinical/context',null,token),districtAPI('inventory/programs',null,token)]);
 if(!Array.isArray(data.products)||!Array.isArray(context.structures)||!Array.isArray(programmes.programs))throw Error('Catalogue ou structures incomplets.');
 mergeDistrictStructures(context,user||context.user);S.catalogProductIds=data.products.map(p=>p.id);
 const r=mergeDistrictProducts(data.products);S.districtPrograms=programmes.programs.map(p=>p.name);S.progs=[...new Set(S.districtPrograms.concat(data.products.map(p=>p.program_name).filter(Boolean)))];save();
 let codes=0,lotCount=0,conflicts=r.conflicts;
 for(let i=0;i<Math.max(r.proposals.length,r.lotProposals.length);i+=500){
  const sent=await districtAPI('inventory/mobile/catalog/sync',{barcodes:r.proposals.slice(i,i+500),lots:r.lotProposals.slice(i,i+500)},token);
  codes+=sent.added||0;lotCount+=sent.lots_added||0;conflicts+=(sent.conflicts||[]).length+(sent.lot_conflicts||[]).length;
  const merged=mergeDistrictProducts(sent.products);conflicts+=merged.conflicts;
  // Un conflit est signalé, puis la référence du District reste prioritaire.
  for(const e of sent.conflicts||[])delete S.pendingCodes[e.code];
  for(const e of sent.lot_conflicts||[]){const key=Object.keys(S.cat).find(k=>S.cat[k].districtId===e.product_id);if(key)delete S.pendingLots[JSON.stringify([key,e.lot_number])]}
  save();
 }
 S.catalogSyncAt=new Date().toISOString();save();
 await refreshAccountQuotes(token);return availableStructures().length+' structures · '+availablePrograms().length+' programmes · '+data.products.length+' articles · '+r.updated+' prix actualisés · '+codes+' codes-barres et '+lotCount+' lots transmis'+(conflicts?' · '+conflicts+' conflit(s) à vérifier':'')+'.';
}
function rememberNeonAuth(auth){
 if(String(S.districtAccountId)!==String(auth.user.id)||S.districtLocalUser!==U.n){S.neonInventories=[];S.neonInventoryCount=0;S.accountQuotes={};}
 S.districtAccountId=auth.user.id;S.districtRole=auth.user.role;S.districtLocalUser=U.n;
 if(NativeRuntime.enabled)NativeRuntime.auth(U.n,{token:auth.token,user:auth.user,device_id:auth.device_id});
 S.deviceAuth[U.n]={...(NativeRuntime.enabled?{}:{token:auth.token}),user:auth.user,device_id:auth.device_id};neonSession={token:auth.token,user:auth.user,owner:U};save();
}
async function flushPendingArticles(token,user){
 const errors=[];let created=0;
 for(const [key,a] of Object.entries(S.pendingArticles)){
  if(user.role!=='ADMIN'){errors.push(a.name+' : compte administrateur requis');continue}
  try{
   const data=await districtAPI('inventory/articles/create',{article:a},token),p=data.article;
   if(!p?.id)throw Error('Création non confirmée.');
   const original=S.cat[key],other=Object.keys(S.cat).find(k=>k!==key&&S.cat[k].districtId===p.id),dest=other||key;
   if(other){
    S.cat[other].lots={...original.lots,...S.cat[other].lots};
    for(const code of Object.keys(S.bc))if(S.bc[code]===key)S.bc[code]=other;
    for(const b of Object.values(S.codeDetails))if(b.key===key)b.key=other;
    for(const b of Object.values(S.pendingCodes))if(b.key===key)b.key=other;
    for(const [sig,l] of Object.entries(S.pendingLots))if(l.key===key){delete S.pendingLots[sig];l.key=other;S.pendingLots[JSON.stringify([other,l.lot_number])]=l}
    delete S.cat[key];
   }
   Object.assign(S.cat[dest],{districtId:p.id,cip:p.cip,dci:p.name,unit:p.unit,prog:p.program_name,prix:Number(p.unit_price_fcfa)});
   for(const s of S.sess)for(const l of s.lines)if(l.ic===key){l.ic=dest;l.productId=p.id}
   delete S.pendingArticles[key];created+=data.created?1:0;save();
  }catch(e){errors.push(a.name+' : '+e.message)}
 }
 return {created,errors};
}
async function sendInventoryWithToken(s,structure,token){
 const inventory=districtInventory(s,structure);save();const audit=[];
 const result=await districtAPI('inventory/inventories/sync',{inventory,audit},token);
 if(!result.ok||result.inventory_id!==inventory.id||result.lines!==inventory.lines.length)throw Error('Envoi non confirmé.');
 for(const a of audit)a.sent=true;s.transmittedBy=U.n;s.transmittedAt=new Date().toISOString();s.districtName=structure;s.sy=1;delete s.syncError;
 if(result.sync_revision!=null)s.syncRevision=result.sync_revision;
 save();
 if(isRec(s)&&s.val&&!s.accountResult){
  if(!s.accountFinalization){s.accountPending=true;save();throw Error('Comptage transmis ; ouvrez la finalisation du rapprochement.');}
  s.accountPending=true;save();
  if(neonSession?.user?.role!=='ADMIN')throw Error('Comptage transmis ; rapprochement / versement à confirmer par le District.');
  const f=s.accountFinalization;
  const entity=accountId(s.str);
  if(!entity||f.expected==null)throw Error('Comptage transmis ; actualisez le solde et revoyez la finalisation.');
  const r=await districtAPI('inventory/accounts/reconciliation/finalize',{entity,inventory:inventory.id,payment:f.payment,receipt:f.receipt,expected:f.expected,complete:f.complete},token);
  if(!r.finalized)throw Error('Rapprochement non confirmé.');
  s.accountResult=r;s.accountPending=false;delete s.syncError;save();
 }
}
async function pullNeonInventories(token){
 let cursor=null,count=0,recent=[];
 do{
  const data=await districtAPI('inventory/inventories/pull?summary=1&limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''),null,token);
  if(!Array.isArray(data.inventories)||data.next_cursor&&data.next_cursor===cursor)throw Error('Liste des inventaires Neon incomplète.');
  count+=data.inventories.length;
  recent=recent.concat(data.inventories).sort((a,b)=>String(b.inventory_date).localeCompare(String(a.inventory_date))||String(b.updated_at).localeCompare(String(a.updated_at))).slice(0,500);
  cursor=data.next_cursor;
 }while(cursor);
 S.neonInventories=recent;S.neonInventoryCount=count;save();return count+' inventaire(s) disponible(s) sur Neon.';
}
function remoteInventoryCards(){
 if(!U||S.districtLocalUser!==U.n)return '<p class=em>Synchronisez votre compte du District pour consulter ses inventaires.</p>';
 const rows=S.neonInventories||[];
 return (S.neonInventoryCount>rows.length?'<p>500 inventaires les plus récents sur '+esc(S.neonInventoryCount)+'. Historique complet sur le serveur local.</p>':'')+(rows.map(s=>`<div class=cd onclick="remoteInventoryForm(${arg(s.id)})"><b>${esc(s.structure)}</b><span>${esc(s.programs||'')} · ${esc(s.inventory_date)} · ${esc(s.line_count)} lignes</span><span>${s.validated?'Validé':'Provisoire'} · ${fmt(Number(s.total_value_fcfa)||0)}</span></div>`).join('')||'<p class=em>Aucun inventaire reçu.</p>');
}
async function remoteInventoryForm(id){
 if(!neonSession||neonSession.owner!==U)return alert('Connectez-vous via Synchroniser avec le District pour consulter le détail.');
 try{
  const data=await districtAPI('inventory/inventories/'+encodeURIComponent(id),null,neonSession.token),s=data.inventory;
  modal(`<h3>${esc(s.structure)} — ${esc(s.inventory_date)}</h3>${s.lines.map(l=>`<div class=rw><span>${esc(l.product_name)}<small> · Lot ${esc(l.lot||'—')} · ${esc(l.expiry_date||'—')}</small></span><b>${esc(l.quantity)} ${esc(l.unit)} · ${fmt(Number(l.unit_price_fcfa)||0)}</b></div>`).join('')}<button class=b onclick=closeM()>Fermer</button>`);
 }catch(e){alert(e.message)}
}
async function flushAudit(token){
 for(;;){
  const events=(S.audit||[]).filter(e=>!e.sent&&e.by===U.n).slice(0,20);if(!events.length)return;
  const data=await districtAPI('inventory/audit/sync',{events},token);
  if(!Array.isArray(data.accepted)||events.some(e=>!data.accepted.includes(e.id)))throw Error('Traçabilité non confirmée.');
  events.forEach(e=>e.sent=true);save();
 }
}
async function syncNeon(token,user){
 if(neonBusy)return 'Synchronisation déjà en cours.';
 neonBusy=true;
 try{
  const p=await flushPendingArticles(token,user);let message=await refreshDistrictCatalogue(token,user),sent=0,errors=[...p.errors];
  for(const s of S.sess.filter(s=>s.val&&s.user===U.n&&(!s.sy||s.accountPending)&&s.lines.length)){
   const structure=s.structureName||s.districtName;
   if(!structure||!availableStructures().some(x=>x.nom===structure)){errors.push(s.name+' : structure à sélectionner via État de synchronisation');continue}
   if(s.lines.some(l=>l.q===''||l.q==null)){errors.push(s.name+' : comptage incomplet');continue}
   try{if(NativeRuntime.enabled){save();NativeRuntime.applyResults();}else{await sendInventoryWithToken(s,structure,token);sent++}}catch(e){s.syncError=e.message;save();errors.push(s.name+' : '+e.message)}
  }
  message+='\n'+p.created+' article(s) créé(s) · '+(NativeRuntime.enabled?'Transmissions prises en charge par Android.':sent+' inventaire(s) transmis.');
  try{await flushAudit(token)}catch(e){errors.push(e.message)}
  try{await syncClientReceipts()}catch(e){errors.push(e.message)}
  try{message+='\n'+await pullNeonInventories(token)}catch(e){errors.push(e.message)}
  return message+(errors.length?'\nÀ vérifier / en attente :\n'+errors.join('\n'):'');
 }finally{neonBusy=false}
}
async function districtCatalogueSync(){
 if(neonSession?.owner===U)return automaticSync(true);
 if(!navigator.onLine)return alert('Hors ligne. Les structures, programmes, articles, prix et lots téléchargés restent disponibles.');
 const owner=U;
 try{
  const data=await districtAPI('clinical/bootstrap');if(U!==owner)return;
  const accounts=data.structures.filter(x=>['ADMIN','USER'].includes(x.role));
  modal('<h3>Autoriser cet appareil</h3><p>Saisissez une seule fois les identifiants de rapportage. Après validation, les inventaires seront transmis automatiquement. Hors ligne, ils restent en attente sur cet appareil.</p><label>Compte de rapportage</label><select id=ca><option value="">Choisir…</option>'+accounts.map((a,i)=>'<option value="'+i+'">'+esc(a.nom_entite)+'</option>').join('')+'</select><input id=cp type=password placeholder="Mot de passe du rapportage"><button class=b id=cs>Synchroniser</button><button class=b id=cc>Fermer</button>');
  $('#cc').onclick=closeM;
  $('#cs').onclick=async()=>{
   const a=accounts[$('#ca').value],password=$('#cp').value;if(!a||!password)return alert('Renseignez le compte de rapportage.');
   $('#cs').disabled=$('#cc').disabled=true;
   try{const auth=await districtAPI('clinical/login',{id:Number(a.id),password});$('#cp').value='';if(!auth.token||!['ADMIN','USER'].includes(auth.user?.role))throw Error('Compte non autorisé.');const device=await districtAPI('inventory/devices',{operator_name:U.n},auth.token);if(!device.token)throw Error('Autorisation de l’appareil impossible.');rememberNeonAuth(device);const msg=await syncNeon(auth.token,auth.user);closeM();R();alert(msg)}
   catch(e){closeM();R();alert('Synchronisation incomplète : '+e.message)}
  };
 }catch(e){alert('District inaccessible : '+e.message)}
}
