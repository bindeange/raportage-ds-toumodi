/* Catalogue index, transmission diagnostics and field acceptance tests. */
let productIndex=null,indexSource=null,indexCount=-1;
function storageWriteFailure(message){if(typeof document.createElement!=='function')return;document.querySelector('.professional-toast')?.remove();const box=document.createElement('div');box.className='professional-toast';box.setAttribute('role','alert');box.innerHTML='<b>Enregistrement non confirmé</b><p>'+esc(message)+'</p><small>Le formulaire reste ouvert. Vérifiez l’espace disponible puis réessayez. Gardez une sauvegarde de vos comptages.</small><button type=button onclick="this.parentElement.remove()">Fermer ce message</button>';document.body.appendChild(box)}
function invalidateCatalogCache(){productIndex=null}
function buildCatalogIndex(){
 const count=Object.keys(S.cat||{}).length;if(productIndex&&indexSource===S.cat&&indexCount===count)return productIndex;
 const allowed=Array.isArray(S.catalogProductIds)?new Set(S.catalogProductIds):null;
 const all=Object.entries(S.cat).map(([key,product])=>({key,product,program:progKey(product.prog),search:searchKey([product.dci,product.cip,product.unit].join(' ')),active:!allowed||allowed.has(product.districtId)||!!S.pendingArticles[key]}));
 all.sort((a,b)=>(a.product.dci||'').localeCompare(b.product.dci||'','fr'));
 productIndex={all,byKey:new Map(all.map(row=>[row.key,row]))};indexSource=S.cat;indexCount=count;return productIndex;
}
function indexedProducts(){return buildCatalogIndex().all.filter(row=>row.active).map(row=>[row.key,row.product])}
function indexedProgramProducts(s){const program=progKey(s?.prog);return buildCatalogIndex().all.filter(row=>(!s?.strict||row.active)&&(!s||s.prog==='Tous programmes'||row.program===program)).map(row=>[row.key,row.product])}
function catalogueSearchText(key,product){const row=buildCatalogIndex().byKey.get(key);return row?.product===product?row.search:searchKey([product.dci,product.cip,product.unit].join(' '))}
function storageRecoveryScreen(){app.innerHTML='<div class=lg><h1>Reprise des données</h1><p class=ex>'+esc(NativeRuntime.recovery())+'</p><p>Les données existantes sont conservées. Aucun nouvel inventaire ne sera enregistré avant la reprise.</p>'+(NativeRuntime.enabled?'<button class=b onclick="NativeRuntime.restore()">Restaurer la copie de secours</button>':'')+'<button class="b alt" onclick="location.reload()">Réessayer l’ouverture</button></div>'}
function syncOverview(){
 let jobs=[];try{jobs=NativeRuntime.applyResults()}catch(e){alert(e.message)}
 const mine=S.sess.filter(s=>s.user===U.n);
 stockSheet(sheetHeader('Suivi des transmissions','Chaque étape reste enregistrée sur cet appareil')+
  '<p class=muted>'+(NativeRuntime.enabled?'Android reprend les envois en attente, y compris après fermeture, selon le réseau et les restrictions du téléphone.':'Gardez cette page ouverte pour permettre les envois automatiques.')+'</p>'+
  mine.map(s=>{const job=jobs.find(j=>j.key===s.id);return '<div class="sync-status '+esc(s.nativeStatus||'')+'"><b>'+esc(s.name)+'</b><span>'+esc(NativeRuntime.status(s))+'</span><small>'+esc(s.structureName||s.districtName||'')+' · '+esc(s.prog)+'</small>'+(s.transmittedAt?'<small>Réception confirmée le '+esc(new Date(s.transmittedAt).toLocaleString('fr-FR'))+'</small>':'')+(s.syncError?'<small class=ex>'+esc(s.syncError)+'</small>':'')+(job?'<small>'+job.attempts+' tentative(s)</small>':'')+(job&&['RETRY','AUTH','REVIEW'].includes(job.status)?'<button class="b alt" onclick="retryTransmission('+arg(s.id)+')">Reprendre après vérification</button>':'')+(job?.status==='CONFLICT'?'<small>Conservez cet inventaire et faites examiner le conflit par le District. Aucun écrasement automatique.</small>':'')+'</div>'}).join('')+
  '<button class=b onclick="closeM();syncAll()">Actualiser et synchroniser</button>'+(jobs.some(job=>job.status==='AUTH')?'<button class="b alt" onclick="renewDeviceAuthorization()">Renouveler l’autorisation du District</button>':'')+'<button class="b alt" onclick="professionalSettings()">Sauvegarde et diagnostic</button>');
}
function retryTransmission(id){try{NativeRuntime.call('retryJob',U.n,id);syncOverview()}catch(e){alert(e.message)}}
function renewDeviceAuthorization(){if(!U)return;if(!confirm('Renouveler l’autorisation de synchronisation pour votre compte ? Vos inventaires restent conservés.'))return;try{if(NativeRuntime.enabled)NativeRuntime.call('forgetDeviceAuth',U.n);delete S.deviceAuth[U.n];neonSession=null;if(S.districtLocalUser===U.n){delete S.districtRole;delete S.districtLocalUser;}save();closeM();void districtCatalogueSync()}catch(e){alert(e.message)}}
function professionalSettings(){
 const native=NativeRuntime.enabled;let health={},lock={},stats={};if(native)try{health=NativeRuntime.call('storageHealth');lock=NativeRuntime.call('lockSettings');stats=NativeRuntime.call('scannerStats')}catch(e){alert(e.message)}
 stockSheet(sheetHeader('Fiabilité et sécurité','Inventaire DS 5.0')+
  '<div class=account-live><b>Comptages enregistrés sur cet appareil</b><small>'+S.sess.length+' inventaire(s) · '+S.sess.reduce((n,s)=>n+s.lines.length,0)+' ligne(s)</small><small>'+(native?'Base locale transactionnelle Android':'Stockage de ce navigateur')+'</small><small>Copie de secours : '+(health.backupAt?esc(new Date(health.backupAt).toLocaleString('fr-FR')):'non encore créée')+'</small><small>Cette copie locale protège la reprise sur ce téléphone. Exportez aussi votre sauvegarde pour un autre appareil.</small></div>'+
  '<div class=professional-actions><button class=b onclick="migrationDialog()">Exporter / importer mes comptages</button><button class="b alt" onclick="syncOverview()">Consulter les transmissions</button><button class="b alt" onclick="renewDeviceAuthorization()">Renouveler l’autorisation du District</button><button class="b alt" onclick="scannerDiagnostics()">Tester la lecture DataMatrix</button></div>'+
  (native?'<label for=auto-lock>Verrouillage par empreinte ou code Android</label><select id=auto-lock onchange="saveLockSetting(this)">'+[[0,'Désactivé'],[60,'Après 1 minute'],[300,'Après 5 minutes'],[900,'Après 15 minutes']].map(([value,label])=>'<option value="'+value+'" '+(lock.seconds===value?'selected':'')+'>'+label+'</option>').join('')+'</select><small>'+(lock.available?'Le verrouillage protège l’accès à l’écran ; les envois en attente continuent séparément.':'Configurez d’abord le code ou l’empreinte dans les réglages Android.')+'</small><button class="b alt" onclick="InventaireAndroid.lockNow()">Verrouiller maintenant</button><p class=version-note>Dernier scanner : '+(stats.frames||0)+' images analysées, moyenne '+(stats.averageMs||0)+' ms par image. Cette mesure dépend du téléphone et des conditions.</p>':'')+
  '<button class="b secondary" onclick=closeM()>Fermer</button>');
}
function saveLockSetting(input){try{NativeRuntime.call('setLockTimeout',Number(input.value))}catch(e){alert(e.message);professionalSettings()}}
let currentTrial=null;
function scannerDiagnostics(){
 const trials=S.scanTrials||[];const ok=trials.filter(t=>t.read).length;
 stockSheet(sheetHeader('Essais DataMatrix','Les essais n’ajoutent aucun produit à un inventaire')+
  '<p>Testez des emballages réels, sans Internet : lumière normale, faible lumière, petits codes et reflets. Répétez sur les téléphones utilisés par les équipes.</p><label for=trial-condition>Condition de l’essai</label><select id=trial-condition><option>Lumière normale</option><option>Faible lumière</option><option>Emballage brillant / reflets</option><option>Petit DataMatrix</option><option>Code incliné ou froissé</option></select><button class=b onclick="beginScannerTrial()">Scanner un emballage de test</button><p>'+ok+' code(s) lu(s) sur '+trials.length+' essai(s) enregistrés. Les annulations sont séparées dans l’export.</p>'+
  trials.slice(-8).reverse().map(t=>'<div class=trial-row><b>'+esc(t.condition)+' — '+(t.read?'Code lu':'Non lu / annulé')+'</b><small>'+esc(t.code||t.error||'')+' · '+t.elapsed+' ms</small>'+(t.lot?'<small>Lot '+esc(t.lot)+' · DLC '+esc(t.exp||'—')+'</small>':'')+'</div>').join('')+
  '<button class="b alt" onclick="exportScannerTrials()">Exporter les résultats des essais</button><button class="b secondary" onclick="professionalSettings()">Retour</button>');
}
function beginScannerTrial(){const condition=$('#trial-condition').value;currentTrial={condition,start:Date.now()};closeM();scan(raw=>{const p=parseScan(raw);finishScannerTrial({read:!p.error,code:p.code,lot:p.lot||'',exp:p.exp||'',error:p.error||''})},'MEDICINE')}
window.scanDiagnosticCancelled=()=>{if(currentTrial)finishScannerTrial({read:false,error:'Lecture annulée ou code non reconnu'})};
function finishScannerTrial(result){if(!currentTrial)return;S.scanTrials=(S.scanTrials||[]).concat({...result,condition:currentTrial.condition,at:new Date().toISOString(),elapsed:Date.now()-currentTrial.start}).slice(-100);currentTrial=null;save();scannerDiagnostics()}
function exportScannerTrials(){
 const rows=[['Date','Condition','Résultat','Code','Lot','Péremption','Durée ms'],...(S.scanTrials||[]).map(t=>[t.at,t.condition,t.read?'Lu':'Non lu / annulé',t.code||'',t.lot||'',t.exp||'',t.elapsed])];
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Essais DataMatrix');
 if(window.InventaireAndroid)InventaireAndroid.exportExcel(XLSX.write(wb,{bookType:'xlsx',type:'base64'}));else XLSX.writeFile(wb,'Essais-DataMatrix-Inventaire-DS.xlsx');
}
if(typeof window.addEventListener==='function'){
 window.addEventListener('focus',()=>{if(NativeRuntime.enabled&&U)try{NativeRuntime.applyResults()}catch{}});
 if(NativeRuntime.enabled)setInterval(()=>{if(U&&document.visibilityState==='visible')try{const modal=document.querySelector('.md');NativeRuntime.applyResults();if(!modal&&view==='h')R()}catch{}},15000);
}
