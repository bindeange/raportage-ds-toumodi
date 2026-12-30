/* Transfert v4 vers application unifiée. Aucun mot de passe ni jeton inclus. */
const MIG_KEYS=['progs','units','prods','sess','items','cat','bc','str','cpt','pendingArticles','codeDetails','pendingCodes','pendingLots','neonLotKeys','neonCodeKeys','neonInventoryCount','districtStructureKeys','catalogProductIds','districtPrograms','catalogSyncAt','neonInventories'];
function migrationPayload(){
 const payload={};for(const k of MIG_KEYS)if(S[k]!==undefined)payload[k]=S[k];
 return JSON.stringify(payload);
}
function migrationStats(d){return {inventories:d.sess.length,lines:d.sess.reduce((n,s)=>n+s.lines.length,0),articles:Object.keys(d.cat).length}}
function migrationSafe(o,depth=0){
 if(depth>50)throw Error('Sauvegarde trop complexe.');
 if(o&&typeof o==='object')for(const k of Object.keys(o)){
  if(['__proto__','constructor','prototype'].includes(k))throw Error('Clé de sauvegarde non autorisée.');
  migrationSafe(o[k],depth+1);
 }
}
function migrationValidate(json){
 if(typeof json!=='string'||json.length>18000000)throw Error('Sauvegarde trop volumineuse.');
 const data=JSON.parse(json);migrationSafe(data);
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!MIG_KEYS.includes(k)))throw Error('Format de sauvegarde non reconnu.');
 for(const k of ['sess','str','progs','units'])if(!Array.isArray(data[k]))throw Error('Sauvegarde incomplète : '+k);
 for(const k of ['cat','bc','items','codeDetails','pendingArticles','pendingCodes','pendingLots'])if(!data[k]||typeof data[k]!=='object'||Array.isArray(data[k]))throw Error('Sauvegarde incomplète : '+k);
 const ids=new Set();
 for(const s of data.sess){
  if(!s||typeof s.id!=='string'||!s.id||ids.has(s.id)||!Array.isArray(s.lines))throw Error('Inventaire invalide ou doublon.');
  ids.add(s.id);const lineIds=new Set();
  for(const l of s.lines){
   if(!l||typeof l.id!=='string'||!l.id||lineIds.has(l.id))throw Error('Identifiant de comptage invalide ou répété.');
   if(l.q!==''&&l.q!=null&&(!Number.isFinite(Number(l.q))||Number(l.q)<0))throw Error('Quantité invalide.');
   lineIds.add(l.id);
  }
 }
 return data;
}
function migrationWorkbook(){
 const json=migrationPayload(),digest=sha(json),d=migrationValidate(json),rows=[['INVENTAIRE-DS-SAUVEGARDE',1,digest]];
 // XLSX limite chaque cellule à 32 767 caractères. Enregistrer par blocs.
 for(let i=0,j=0;i<json.length;j++){let end=Math.min(i+20000,json.length);if(end<json.length&&/^[\uD800-\uDBFF]$/.test(json[end-1]))end--;rows.push([j,json.slice(i,end)]);i=end;}
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Sauvegarde DS');
 const stats=migrationStats(d);XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Inventaires','Lignes','Articles'],[stats.inventories,stats.lines,stats.articles]]),'Contrôle');
 return wb;
}
function migrationRead(wb){
 const sheet=wb.Sheets['Sauvegarde DS'];if(!sheet)throw Error('Ce fichier n’est pas une sauvegarde Inventaire DS.');
 const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true});const head=rows.shift();
 if(head?.[0]!=='INVENTAIRE-DS-SAUVEGARDE'||Number(head[1])!==1||typeof head[2]!=='string')throw Error('Version de sauvegarde inconnue.');
 const json=rows.map((r,i)=>{if(r[0]!==i||typeof r[1]!=='string'||r[1].length>20000)throw Error('Bloc manquant ou invalide.');return r[1]}).join('');
 if(sha(json)!==head[2])throw Error('Fichier incomplet ou altéré (contrôle SHA-256).');
 const d=migrationValidate(json),summary=XLSX.utils.sheet_to_json(wb.Sheets['Contrôle'],{header:1,raw:true})[1],stats=migrationStats(d);
 if(!summary||summary[0]!==stats.inventories||summary[1]!==stats.lines||summary[2]!==stats.articles)throw Error('Les totaux de contrôle ne correspondent pas.');
 return d;
}
function migrationRestore(d){
 if(S.sess.length||Object.keys(S.cat).length||localStorage.getItem('invds-collab-1')||localStorage.getItem('invds-collab-1-pending'))throw Error('Import réservé à une nouvelle installation vide. Aucun comptage existant ne sera écrasé.');
 const previous=S,next={...S};for(const k of MIG_KEYS)if(Object.prototype.hasOwnProperty.call(d,k))next[k]=d[k];
 // Ne pas réutiliser l’autorisation de la v4 avec un autre compte local.
 delete next.districtRole;delete next.districtLocalUser;
 for(const inventory of next.sess){delete inventory.nativeQueuedFingerprint;if(!inventory.sy)delete inventory.nativeStatus;}
 const encoded=JSON.stringify(next);
 try{
  NativeRuntime.persist(next);
  if(NativeRuntime.enabled?!NativeRuntime.verify(next):localStorage.getItem('inv')!==encoded)throw Error('Échec de la vérification de l’écriture.');
  S=next;if(recoverCountPrices())save();return migrationStats(d);
 }catch(e){S=previous;NativeRuntime.persist(previous);throw e;}
}
function migrationDialog(){
 if(U?.r!=='admin')return alert('Réservé à l’administrateur local.');
 const stats=migrationStats(S);
 stockSheet(sheetHeader('Sauvegarde et transfert','Conservez l’ancienne application jusqu’au contrôle de migration.')+
 '<p>'+stats.inventories+' inventaire(s) · '+stats.lines+' ligne(s) · '+stats.articles+' article(s)</p>'+
 '<p>La sauvegarde contient les comptages, les lots, les prix et le catalogue, mais aucun mot de passe. Gardez-la dans un dossier privé.</p>'+
 '<button class=b onclick="migrationExport()">Exporter une sauvegarde complète (.xlsx)</button>'+
 '<label>Importer sur une nouvelle installation vide</label><input type=file id=migration-file accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onchange="migrationImport(this.files[0])">'+
 '<p class=muted>Ne désinstallez pas la v4 avant d’avoir comparé les nombres d’inventaires et de lignes dans les deux applications.</p>');
}
function migrationExport(){
 try{const wb=migrationWorkbook();
  if(window.InventaireAndroid)InventaireAndroid.exportExcel(XLSX.write(wb,{type:'base64',bookType:'xlsx'}));
  else XLSX.writeFile(wb,'Sauvegarde-Inventaire-DS.xlsx');
  if(window.InventaireAndroid)alert('Enregistrez le fichier dans Documents. Vous pouvez le renommer Sauvegarde-Inventaire-DS.xlsx.');
 }catch(e){alert('Export impossible : '+e.message)}
}
async function migrationImport(file){
 if(!file)return;
 try{
  if(file.size>25000000)throw Error('Fichier trop volumineux.');
  const d=migrationRead(XLSX.read(await file.arrayBuffer(),{type:'array'})),n=migrationStats(d);
  if(!confirm('Importer '+n.inventories+' inventaire(s), '+n.lines+' ligne(s) et '+n.articles+' article(s) ? L’ancienne application restera intacte.'))return;
  migrationRestore(d);closeM();R();alert('Transfert vérifié : '+n.inventories+' inventaire(s), '+n.lines+' ligne(s) et '+n.articles+' article(s). Comparez avec votre v4 avant toute désinstallation.');
 }catch(e){alert('Import refusé : '+e.message)}
}

/* Accueil */
function syncStatus(){return S.catalogSyncAt?'Dernière synchronisation Neon : '+new Date(S.catalogSyncAt).toLocaleString('fr-FR')+' · '+activeProducts().length+' articles · '+availableStructures().length+' structures':'Aucune synchronisation. Récupérez d’abord le catalogue du District.'}
function home(){app.innerHTML=hdr('Inventaire DS 5')+`<div class=ct><div class=hero-actions><button class=b onclick="districtCatalogueSync()">⇅ Synchroniser avec le District</button><small class=sync-info>${esc(syncStatus())}</small><button class="b alt" onclick="newSess()">+ Nouvel inventaire</button><button class="b alt" onclick="clientReceipts()">Créer un reçu client</button><button class="b alt" onclick="supplierReceipts()">Reçus fournisseurs PDF</button><button class="b alt" onclick="pcScannerDialog()">Lecteur pour ordinateur</button><button class="b alt" onclick="syncOverview()">État de synchronisation au District</button><button class="b alt" onclick="migrationDialog()">Sauvegarde / transfert des comptages</button></div>${apkUpdateButton()}<h3 class=section-title>Mes inventaires</h3>${S.sess.map(s=>`<div class=cd onclick="go('s',${arg(s.id)})"><b>${esc(s.name)}</b><span>${esc(s.structureName||strName(s.str)||'Sans structure')} · ${esc(s.prog)} · ${s.lines.length} lignes · ${esc(s.date)}</span><i class="${s.sy?'ok':''}">${esc(NativeRuntime.status(s))}</i>${s.syncError?'<small class=ex>'+esc(s.syncError)+'</small>':''}</div>`).join('')||'<p class=em>Aucun inventaire.</p>'}<h3 class=section-title>Inventaires sur Neon</h3>${remoteInventoryCards()}<button class="b alt" onclick="pullOms()">Récupérer un inventaire Open mSupply</button><button class="b alt" onclick="scanSrv()">Configurer le serveur local</button></div>`}
// Scanner de bureau : envoi des codes bruts grâce au lecteur natif de l'APK.
let pcScanner=null,pcScanBusy=false,pcPending=null,pcLinkOpened=false;
function pcInvitation(value){
 const raw=String(value||'').trim();
 const m=raw.match(/(?:#scanner=)?([a-f0-9]{32})$/i);
 return m?m[1].toLowerCase():'';
}
function pcScannerDialog(initial=''){
 if(!U)return;
 if(pcScanner&&pcScanner.owner!==U){pcScanner=null;pcPending=null}
 const token=neonSession?.owner===U?neonSession.token:null;
 if(!token){alert('Synchronisez d’abord cet appareil avec le District pour utiliser le lecteur ordinateur.');return}
 closeM();modal('<h3>Lecteur pour ordinateur</h3><p>Sur le PC, ouvrez un inventaire puis « Téléphone scanner ». Collez le code de liaison ci-dessous. L’APK transmet uniquement le code lu ; le PC confirme l’article et la quantité.</p>'
 +(pcScanner?'<div class="account-live"><b>Téléphone appairé</b><small id="pc-scan-info">Prêt à scanner</small></div><button class=b id="pc-native-scan">Scanner un code-barres / DataMatrix</button><label>Ou saisir le code</label><input id="pc-manual-code" autocomplete="off"><button class="b alt" id="pc-manual-send">Envoyer le code</button><button class="b alt" id="pc-retry">Renvoyer le code en attente</button><button class="b secondary" id="pc-unpair">Déconnecter</button>':
 '<label>Code ou lien d’appairage</label><input id="pc-invite" autocomplete="off" value="'+esc(initial)+'"><button class=b id="pc-pair">Appairer</button><button class="b alt" id="pc-pair-scan">Lire un code de liaison</button>')
 +'<button class="b secondary" onclick="closeM()">Fermer</button>');
 if(pcScanner){
  $('#pc-native-scan').onclick=()=>scan(raw=>pcSend(raw));
  $('#pc-manual-send').onclick=()=>pcSend($('#pc-manual-code').value);
  $('#pc-retry').onclick=()=>pcSend();
  $('#pc-retry').disabled=!pcPending;
  $('#pc-unpair').onclick=()=>{if(pcScanBusy)return;pcScanner=null;pcPending=null;pcScannerDialog()};
 }else{
  $('#pc-pair-scan').onclick=()=>scan(raw=>{if($('#pc-invite'))$('#pc-invite').value=raw});
  $('#pc-pair').onclick=async()=>{
   const code=pcInvitation($('#pc-invite').value);
   if(!code)return alert('Code de liaison invalide.');
   if(pcScanBusy)return;pcScanBusy=true;
   try{const r=await districtAPI('inventory/scanner/pair',{code},token);if(!r.id||!r.key)throw Error('Appairage non confirmé.');pcScanner={id:r.id,key:r.key,owner:U};pcScannerDialog()}
   catch(e){alert(e.message)}finally{pcScanBusy=false}
  };
 }
}
async function pcSend(raw){
 if(!pcScanner||pcScanner.owner!==U||pcScanBusy||neonSession?.owner!==U)return;
 if(raw&&pcPending&&raw!==pcPending.raw)return alert('Un code est en attente. Renvoyez-le avant de lire un autre code.');
 if(!pcPending){if(!raw||!String(raw).trim())return;pcPending={raw:String(raw),event:crypto.randomUUID()}}
 const item=pcPending,link=pcScanner;pcScanBusy=true;
 const show=text=>{const el=$('#pc-scan-info');if(el)el.textContent=text};
 show('Envoi vers le PC…');
 try{const r=await districtAPI('inventory/scanner/send',{id:link.id,key:link.key,...item},neonSession.token);if(!r.seq)throw Error('Envoi non confirmé.');
  if(pcScanner===link){pcPending=null;show('Code transmis : '+item.raw);if($('#pc-manual-code'))$('#pc-manual-code').value='';if($('#pc-retry'))$('#pc-retry').disabled=true}
 }catch(e){show('En attente : '+e.message);if($('#pc-retry'))$('#pc-retry').disabled=false;alert(e.message)}
 finally{pcScanBusy=false}
}
function pcScannerFromLink(){
 if(pcLinkOpened||!U||neonSession?.owner!==U||typeof location==='undefined')return;
 const code=pcInvitation(location.hash);if(!/^#scanner=/.test(location.hash)||!code)return;
 pcLinkOpened=true;try{history.replaceState(null,'',location.pathname+location.search)}catch{}
 pcScannerDialog(code);
}
