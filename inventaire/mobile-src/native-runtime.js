/* Android 5: migration, secure authorization, Room persistence and outbox status. */
const NativeRuntime=(()=>{
 const bridge=window.InventaireAndroid;
 const enabled=!!(bridge&&typeof bridge.commitState==='function'&&typeof bridge.runtimeVersion==='function');
 let issue='',health={},busy=false,omsCache=null;
 const call=(method,...args)=>{const result=JSON.parse(bridge[method](...args));if(!result.ok)throw Error(result.error||'Opération Android indisponible.');return result.value};
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
 const strip=value=>{const state=JSON.parse(JSON.stringify(value));for(const name of ['cat','bc','codeDetails','pendingArticles','pendingCodes','pendingLots','deviceAuth'])state[name]||={};state.audit||=[];state.billingDocuments||=[];for(const auth of Object.values(state.deviceAuth||{}))delete auth.token;if(state.oms)delete state.oms.token;return state};
 function load(legacy){
  if(!enabled){try{return legacy?JSON.parse(legacy):null}catch{issue='Les données locales ne sont pas lisibles. Conservez votre sauvegarde avant toute restauration.';return null}}
  try{
   const raw=call('loadState');health=call('storageHealth');if(raw){const state=JSON.parse(raw);if(state.oms){try{state.oms.token=call('secret','oms')||''}catch{state.oms.token=''}omsCache=state.oms.token}return state;}
   if(!legacy)return null;
   const state=JSON.parse(legacy);if(!Array.isArray(state.users)||!Array.isArray(state.sess))throw Error('Les données de la version 4 sont incomplètes.');
   call('commitState',JSON.stringify(state),'[]');const restored=JSON.parse(call('loadState'));
   if(JSON.stringify(canonical(strip(state)))!==JSON.stringify(canonical(strip(restored))))throw Error('Le contrôle de migration ne correspond pas. Les données originales sont conservées.');
   try{localStorage.setItem('inv-v4-recovery',JSON.stringify(strip(state)));localStorage.removeItem('inv')}catch{}
   health=call('storageHealth');if(restored.oms){try{restored.oms.token=call('secret','oms')||''}catch{restored.oms.token=''}omsCache=restored.oms.token}return restored;
  }catch(e){issue=e.message;return null}
 }
 function getAuth(owner){if(!enabled)return null;try{const raw=call('getDeviceAuth',owner);return raw?JSON.parse(raw):null}catch{return null}}
 function auth(owner,value){if(!enabled)return;call('putDeviceAuth',owner,JSON.stringify(value));}
 function descriptors(state){
  if(!enabled||!U||busy)return [];
  const jobs=[];
  for(const s of state.sess.filter(s=>s.val&&s.user===U.n&&s.lines.length&&!s.oms)){
   if(s.sy&&!s.accountPending)continue;
   const structure=s.structureName||s.districtName||state.str.find(x=>x.id===s.str)?.nom;if(!structure){s.nativeStatus='REVIEW';s.syncError='Choisissez la structure de cet inventaire pour permettre son envoi.';continue;}
   s.districtId ||= crypto.randomUUID();
   const lines=s.lines.map(l=>({id:l.districtId ||= crypto.randomUUID(),productName:l.name||state.cat[l.ic]?.dci||l.ic,productId:state.pendingArticles[l.ic]?state.cat[l.ic]?.districtId:(l.productId&&state.cat[l.ic]?.districtId===l.productId&&state.catalogProductIds?.includes(l.productId)?l.productId:undefined),barcode:l.code||state.cat[l.ic]?.cip||l.ic,quantity:+l.q,lot:l.lot||'',expiry:l.exp||'',unit:l.u||'',programName:l.p||s.prog||'',unitPriceFcfa:Number(l.pv||0),modified_by:l.by||s.user||U.n}));
   if(lines.some(l=>!Number.isFinite(l.quantity)||l.quantity<0))continue;
   const inventory={id:s.districtId,structure,agent:s.user||U.n,date:s.date,validated:true,lines,expected_revision:s.syncRevision??null};
   const f=s.accountFinalization,entity=state.str.find(x=>x.id===s.str)?.districtId,authorization=getAuth(U.n),canFinalize=authorization?.user?.role==='ADMIN'&&f&&entity&&f.expected!=null;
   const fingerprint=(typeof bridge.contentFingerprint==='function'?text=>bridge.contentFingerprint(text):sha)(JSON.stringify(canonical({finalizer:canFinalize?authorization.user.id:null,inventory:{...inventory,expected_revision:undefined,lines:lines.map(({productId,...line})=>line)},finalization:s.accountFinalization||null})));
   if(s.nativeQueuedFingerprint===fingerprint)continue;
   if(s.sy&&!s.accountPending){s.nativeQueuedFingerprint=fingerprint;continue;}
   const keys=new Set(s.lines.map(l=>l.ic));
   const articles=Object.entries(state.pendingArticles||{}).filter(([key])=>keys.has(key)).map(([key,article])=>({key,article}));
   const barcodes=Object.values(state.pendingCodes||{}).filter(b=>keys.has(b.key)&&state.cat[b.key]?.districtId).map(b=>({code:b.code,product_id:state.cat[b.key].districtId,type:b.type,lot_number:b.lot_number||null,expiry_date:b.expiry_date||null}));
   const lots=Object.values(state.pendingLots||{}).filter(l=>keys.has(l.key)&&state.cat[l.key]?.districtId).map(l=>({product_id:state.cat[l.key].districtId,lot_number:l.lot_number,expiry_date:l.expiry_date||null}));
   jobs.push({key:s.id,owner:U.n,fingerprint,inventory,articles,catalog:{barcodes,lots},requiresReconciliation:isRec(s)&&!s.accountResult,
    reconciliation:canFinalize?{entity,inventory:inventory.id,payment:f.payment,receipt:f.receipt,expected:f.expected,complete:f.complete}:null,
    audit:jobs.length===0?(state.audit||[]).filter(e=>!e.sent&&e.by===U.n).slice(0,500):[]});
   s.nativeQueuedFingerprint=fingerprint;s.nativeStatus='QUEUED';
  }
  for(const d of (state.billingDocuments||[]).filter(d=>d.user===U.n&&!d.result)){
   const fingerprint=bridge.contentFingerprint(JSON.stringify(canonical(d.receipt)));
   if(d.nativeQueuedFingerprint===fingerprint)continue;
   jobs.push({key:'receipt:'+d.id,owner:U.n,fingerprint,receipt:d.receipt});d.nativeQueuedFingerprint=fingerprint;d.nativeStatus='QUEUED';
  }return jobs;
 }
 function persist(state){
  if(!enabled){localStorage.setItem('inv',JSON.stringify(state));return;}
  if(issue||health.recovery)throw Error(issue||'Restaurez la copie de secours avant de poursuivre.');
  for(const [owner,value] of Object.entries(state.deviceAuth||{}))if(value.token){auth(owner,value);delete value.token;}
  if(state.oms&&state.oms.token!==omsCache){call('setSecret','oms',state.oms.token||'');omsCache=state.oms.token||'';}
  const fingerprints=[...state.sess,...(state.billingDocuments||[])].map(s=>[s,s.nativeQueuedFingerprint,s.nativeStatus]);
  const jobs=descriptors(state);
  try{const result=call('commitState',JSON.stringify(strip(state)),JSON.stringify(jobs));health=call('storageHealth');if(result.backupWarning)health.backupWarning=result.backupWarning;}
  catch(e){for(const [s,fingerprint,status] of fingerprints){s.nativeQueuedFingerprint=fingerprint;s.nativeStatus=status;}throw e;}
 }
 function applyResults(){
  if(!enabled||!U||busy)return [];
  const jobs=JSON.parse(call('nativeJobs',U.n));busy=true;let changed=false;
  try{
   for(const job of jobs){
    if(job.key.startsWith('receipt:')){const d=(S.billingDocuments||[]).find(d=>'receipt:'+d.id===job.key&&d.user===U.n);if(!d||d.nativeQueuedFingerprint!==job.fingerprint)continue;
     const result=job.progress?.receipt;if(d.nativeStatus!==job.status||d.syncError!==(job.error||undefined)||result&&!d.result){d.nativeStatus=job.status;if(job.error)d.syncError=job.error;else delete d.syncError;if(result)d.result=result;if(job.progress?.attachment)d.attachment=job.progress.attachment;changed=true}continue;
    }
    const s=S.sess.find(s=>s.id===job.key&&s.user===U.n);if(!s||s.nativeQueuedFingerprint!==job.fingerprint)continue;
    if(s.nativeStatus!==job.status||s.syncError!==(job.error||undefined)){s.nativeStatus=job.status;if(job.error)s.syncError=job.error;else delete s.syncError;changed=true;}
    const progress=job.progress||{},response=progress.inventory;
    if(response&&s.nativeAcknowledgedAt!==job.receivedAt){s.sy=1;s.transmittedAt=new Date(job.receivedAt).toISOString();s.transmittedBy=U.n;s.districtName=s.structureName||s.districtName;if(response.sync_revision!=null)s.syncRevision=response.sync_revision;s.nativeAcknowledgedAt=job.receivedAt;changed=true;}
    if(progress.accountResult&&!s.accountResult){s.accountResult=progress.accountResult;s.accountPending=false;changed=true;}
    if(response&&isRec(s)&&!progress.accountResult&&!s.accountResult)s.accountPending=true;
    for(const created of progress.createdArticles||[]){const c=S.cat[created.key],p=created.article;if(!c||!p)continue;if(S.pendingArticles[created.key]){const old=c.districtId;c.districtId=p.id;for(const inventory of S.sess)for(const line of inventory.lines)if(line.ic===created.key&&line.productId===old)line.productId=p.id;delete S.pendingArticles[created.key];if(Array.isArray(S.catalogProductIds)&&!S.catalogProductIds.includes(p.id))S.catalogProductIds.push(p.id);changed=true;}}
    const catalog=progress.catalogAccepted||{};
    for(const accepted of catalog.barcodes||[]){const pending=S.pendingCodes[accepted.code];if(pending&&S.cat[pending.key]?.districtId===accepted.product_id&&pending.type===accepted.type&&(pending.lot_number||null)===(accepted.lot_number||null)&&(pending.expiry_date||null)===(accepted.expiry_date||null)){delete S.pendingCodes[accepted.code];changed=true;}}
    for(const [key,pending] of Object.entries(S.pendingLots))if((catalog.lots||[]).some(accepted=>S.cat[pending.key]?.districtId===accepted.product_id&&pending.lot_number===accepted.lot_number&&(pending.expiry_date||null)===(accepted.expiry_date||null))){delete S.pendingLots[key];changed=true;}
    if(progress.auditSent){const ids=new Set(progress.auditIds||[]);for(const event of S.audit||[])if(event.by===U.n&&!event.sent&&ids.has(event.id)){event.sent=true;changed=true;}}
   }
   if(changed)save();return jobs;
  }finally{busy=false;}
 }
 function status(s){if(s.oms)return omsStatus(s);const names={QUEUED:'En attente d’envoi',SENDING:'Transmission en cours',RETRY:'En attente de réseau',RECEIVED:'Reçu par le District',REVIEW:'À confirmer par le District',CONFLICT:'Conflit à examiner',AUTH:'Autorisation à renouveler'};return names[s.nativeStatus]||(s.sy?'Reçu par le District':s.val?'En attente d’envoi':'Enregistré sur le téléphone');}
 function recovery(){return issue||(health.recovery?'Une copie de secours a été retrouvée. Confirmez sa restauration avant de poursuivre.':'')}
 function restore(){if(!enabled)return;if(!confirm('Reprendre la dernière copie de secours ? La base actuelle sera conservée à part sur cet appareil.'))return;call('restoreSnapshot');location.reload();}
 const verify=state=>JSON.stringify(canonical(strip(state)))===JSON.stringify(canonical(strip(JSON.parse(call('loadState')))));
 return {enabled,call,load,getAuth,auth,persist,applyResults,status,recovery,restore,verify,health:()=>health};
})();
