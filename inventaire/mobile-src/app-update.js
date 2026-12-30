/* La version publiée et le téléchargement administrateur partagent le même manifeste. */
const APK_DISTRICT='https://raportage-ds-toumodi.onrender.com';
let apkCheckSequence=0;
function apkInstalledVersion(){try{return window.InventaireAndroid?.runtimeVersion()||''}catch{return ''}}
function apkVersionParts(value){return typeof value==='string'&&/^\d+(?:\.\d+){1,3}$/.test(value)?value.split('.').map(Number):null}
function compareApkVersions(left,right){const a=apkVersionParts(left),b=apkVersionParts(right);if(!a||!b)throw Error('Version Android non reconnue.');for(let i=0;i<Math.max(a.length,b.length);i++){const d=(a[i]||0)-(b[i]||0);if(d)return Math.sign(d)}return 0}
function apkUpdateButton(){return window.InventaireAndroid?'<button class="b alt" onclick="appUpdateDialog()">Mettre à jour l’APK</button>':''}
function appUpdateDialog(){
 stockSheet(sheetHeader('Mise à jour de l’APK')+'<p>Version installée : <strong>'+esc(apkInstalledVersion()||'inconnue')+'</strong></p><p id=apk-update-status role=status aria-live=polite>Vérification en cours…</p><button class=b id=apk-update-download hidden onclick="openApkUpdate()">Ouvrir le téléchargement administrateur</button><button class="b alt" onclick="checkApkUpdate()">Vérifier les mises à jour</button><p>Le téléchargement est réservé à l’administrateur du District. Installez la mise à jour par-dessus l’application actuelle, sans la désinstaller, pour conserver les inventaires.</p>');
 void checkApkUpdate();
}
async function checkApkUpdate(){
 const status=$('#apk-update-status'),download=$('#apk-update-download');if(!status||!download)return;
 const sequence=++apkCheckSequence,controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
 status.textContent='Vérification en cours…';download.hidden=true;delete download.dataset.version;
 try{
  if(navigator.onLine===false)throw Error('Connectez le téléphone à Internet, puis réessayez.');
  const response=await fetch(APK_DISTRICT+'/inventaire/android-release.json',{cache:'no-store',credentials:'omit',signal:controller.signal});
  if(!response.ok)throw Error('Vérification indisponible (HTTP '+response.status+'). Réessayez plus tard.');
  const release=await response.json(),installed=apkInstalledVersion(),bridge=window.InventaireAndroid;
  if(release.package!=='ci.toumodi.inventaireds.unified'||!Number.isSafeInteger(release.versionCode)||release.versionCode<=0||!apkVersionParts(release.version))throw Error('Informations de mise à jour non reconnues.');
  const installedPackage=typeof bridge?.runtimePackage==='function'?bridge.runtimePackage():'';
  if(installedPackage&&installedPackage!==release.package)throw Error('Cette version de l’application nécessite un transfert de données avant installation.');
  const installedCode=typeof bridge?.runtimeVersionCode==='function'?bridge.runtimeVersionCode():0;
  const comparison=Number.isSafeInteger(installedCode)&&installedCode>0?Math.sign(release.versionCode-installedCode):compareApkVersions(release.version,installed);
  if(sequence!==apkCheckSequence||status!==$('#apk-update-status'))return;
  if(comparison>0){status.textContent='Nouvelle version disponible : '+release.version+'.';download.dataset.version=release.version;download.hidden=false;}
  else status.textContent=comparison===0?'Votre application est à jour ('+installed+').':'Votre version '+installed+' est plus récente que la version publiée '+release.version+'. Conservez votre version actuelle.';
 }catch(e){if(sequence===apkCheckSequence&&status===$('#apk-update-status'))status.textContent=e.name==='AbortError'?'Le serveur ne répond pas. Réessayez avec une connexion Internet.':e.message==='Failed to fetch'?'Serveur de mise à jour injoignable. Réessayez avec une connexion Internet.':e.message;}
 finally{clearTimeout(timeout)}
}
function openApkUpdate(){
 const download=$('#apk-update-download');if(!download||download.hidden||!download.dataset.version)return;
 const bridge=window.InventaireAndroid;
 if(typeof bridge?.openApkDownload!=='function')return alert('Installez une première fois l’APK 5.5.2 pour ouvrir le téléchargement depuis l’application.');
 bridge.openApkDownload();
}
