/* Receipts share the durable native outbox, independently from inventory jobs. */
S.billingDocuments ||= [];
const receiptEntities=()=>S.str.filter(s=>s.districtId&&S.districtStructureKeys?.includes(s.id)&&!/(^|\W)ICCM(\W|$)/i.test(s.nom)&&String(s.districtId)!==String((NativeRuntime.getAuth(U?.n)||neonSession)?.user?.id));
function clientReceipts(){
 if(!U)return;NativeRuntime.applyResults();closeM();
 const rows=S.billingDocuments.filter(d=>d.user===U.n);
 modal('<h3>Reçus clients</h3><p>Le reçu enregistre un versement dans le compte de la structure. Hors connexion, il garde un identifiant provisoire unique.</p><button class=b onclick="newClientReceipt()">+ Créer un reçu client</button>'
 +rows.map(d=>'<div class=cd><b>'+esc(d.result?.number||'PROV-'+d.id)+'</b><span>'+esc(d.structure)+' · '+Number(d.receipt.amount).toLocaleString('fr-FR')+' FCFA</span><small>'+esc(NativeRuntime.status(d))+'</small>'+(d.syncError?'<small class=ex>'+esc(d.syncError)+'</small>':'')+'<button class="b alt" onclick="printClientReceipt('+arg(d.id)+')">Imprimer / réimprimer</button></div>').join('')+'<button class="b secondary" onclick="closeM()">Fermer</button>');
}
function newClientReceipt(){
 const auth=NativeRuntime.enabled?NativeRuntime.getAuth(U.n):neonSession;
 if(auth?.user?.role!=='ADMIN')return alert('Autorisez cet appareil avec le compte administrateur du District avant de créer des reçus.');
 const entities=receiptEntities();if(!entities.length)return alert('Synchronisez d’abord la liste des structures avec le District.');
 closeM();modal('<h3>Créer un reçu client</h3><label>Structure</label><select id=receipt-entity><option value="">Choisir la structure</option>'+entities.map(s=>'<option value="'+esc(s.districtId)+'">'+esc(s.nom)+'</option>').join('')+'</select><label>Date du versement</label><input id=receipt-day type=date value="'+new Date().toISOString().slice(0,10)+'"><label>Compte</label><select id=receipt-fund><option value=MI>Recouvrables</option><option value=CMU>CMU</option></select><label>Montant FCFA</label><input id=receipt-amount type=number min=1 step=1 inputmode=numeric><label>Versant</label><input id=receipt-payer maxlength=100><label>Collecteur</label><input id=receipt-collector maxlength=100 value="'+esc(U.n)+'"><label>Observation</label><input id=receipt-memo maxlength=250><p id=receipt-error class=ex role=status></p><button class=b id=receipt-save>Valider le reçu</button><button class="b secondary" onclick="clientReceipts()">Retour</button>');
 $('#receipt-save').onclick=()=>{
  const button=$('#receipt-save');button.disabled=true;let row;
  try{
   const id=crypto.randomUUID(),entity=$('#receipt-entity').value,amount=Number($('#receipt-amount').value),day=$('#receipt-day').value,payer=$('#receipt-payer').value.trim(),collector=$('#receipt-collector').value.trim(),structure=entities.find(s=>String(s.districtId)===entity)?.nom;
   if(!structure||!Number.isSafeInteger(amount)||amount<=0||amount>999999999999||!payer||!collector||!day||day>new Date().toISOString().slice(0,10))throw Error('Complétez la structure, la date, le montant entier et les noms.');
   if(!confirm('Confirmer ce versement de '+amount.toLocaleString('fr-FR')+' FCFA pour '+structure+' ?')){button.disabled=false;return}
   row={id,user:U.n,structure,receipt:{id,kind:'CLIENT_RECEIPT',entity,day,fund:$('#receipt-fund').value,amount,payer,collector,memo:$('#receipt-memo').value.trim()},nativeStatus:'QUEUED'};
   S.billingDocuments.push(row);try{save()}catch(e){S.billingDocuments.splice(S.billingDocuments.indexOf(row),1);throw e}
   clientReceipts();if(!NativeRuntime.enabled)void syncClientReceipts();
  }catch(e){$('#receipt-error').textContent=e.message;button.disabled=false}
 };
}
function printClientReceipt(id){
 const d=S.billingDocuments.find(d=>d.id===id&&d.user===U?.n);if(!d)return;
 const b=d.receipt,number=d.result?.number||'PROV-'+d.id;
 closeM();modal('<h3>Imprimer le reçu</h3><p>'+esc(number)+'<br>'+esc(d.structure)+'<br><b>'+Number(b.amount).toLocaleString('fr-FR')+' FCFA</b></p>'+(!d.result?'<p class=ex>Provisoire : en attente de réception par le District.</p>':'')+'<label>Papier</label><select id=receipt-width><option value=32>58 mm / 32 colonnes</option><option value=48>80 mm / 48 colonnes</option></select><button class=b id=receipt-print>Imprimer en Bluetooth</button><p>Associez d’abord l’imprimante thermique ESC/POS dans les paramètres Bluetooth du téléphone. Réimprimer conserve le même reçu.</p><button class="b secondary" onclick="clientReceipts()">Retour</button>');
 $('#receipt-print').onclick=()=>{
  if(!window.InventaireAndroid?.printReceipt)return alert('L’impression Bluetooth nécessite l’APK Inventaire DS 5.1. Sur ordinateur, utilisez la page Facturation.');
  const text=['DISTRICT SANITAIRE DE TOUMODI','Pharmacie du district','RECU CLIENT',number,!d.result?'PROVISOIRE - EN ATTENTE SERVEUR':'', 'Date : '+b.day,'Structure : '+d.structure,'Compte : '+b.fund,'MONTANT : '+Number(b.amount).toLocaleString('fr-FR')+' FCFA','Versant : '+b.payer,'Collecteur : '+b.collector,b.memo||'','Signature du versant :','','Signature du collecteur :','','Identifiant : '+d.id].join('\n');
  window.InventaireAndroid.printReceipt(text,Number($('#receipt-width').value));
 };
}
let receiptSyncBusy=false;
async function syncClientReceipts(){
 if(NativeRuntime.enabled||receiptSyncBusy||!U||!navigator.onLine)return;const owner=U.n,auth=neonSession;if(auth?.user?.role!=='ADMIN'||auth.owner!==U)return;receiptSyncBusy=true;
 try{for(const d of S.billingDocuments.filter(d=>d.user===owner&&!d.result&&d.nativeStatus!=='CONFLICT')){
  try{const r=await districtAPI('inventory/billing/receipts',d.receipt,auth.token);if(U?.n!==owner)return;d.result=r.document;d.nativeStatus='RECEIVED';delete d.syncError;save()}
  catch(e){d.syncError=e.message;d.nativeStatus=e.status===409?'CONFLICT':e.status===401?'AUTH':'RETRY';save();break}
 }}finally{receiptSyncBusy=false}
}
if(typeof setInterval==='function')setInterval(()=>{if(U){if(NativeRuntime.enabled)NativeRuntime.applyResults();else void syncClientReceipts()}},15000);
