/* Shared PDFs are reviewed before becoming durable supplier-payment jobs. */
function parseSupplierReceipt(text){
 const normalized=String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/\r/g,'');
 const distinct=values=>[...new Set(values.filter(Boolean))];
 const amountValue=raw=>{let s=raw.replace(/[\s\u00a0\u202f]/g,'');if(/^\d{1,3}(?:[.,]\d{3})+(?:[.,]00)?$/.test(s))s=s.replace(/[.,]00$/,'').replace(/[.,]/g,'');else s=s.replace(/[.,]00$/,'');return /^\d+$/.test(s)&&Number.isSafeInteger(+s)&&+s>0&&+s<=999999999999?String(+s):''};
 const amounts=distinct([...normalized.matchAll(/(?:MONTANT(?:\s+(?:TOTAL|PAYE|VERSE|DE\s+(?:LA\s+)?TRANSACTION))?|NET\s+PAYE)\s*[:=\-]?\s*(?:XOF|FCFA|F\s*CFA)?\s*([\d][\d \u00a0\u202f.,]*)/g)].map(m=>amountValue(m[1].trim())));
 const dates=distinct([...normalized.matchAll(/\b(20\d{2})[-/](\d{2})[-/](\d{2})\b|\b(\d{2})[-/](\d{2})[-/](20\d{2})\b/g)].map(m=>{const value=m[1]?`${m[1]}-${m[2]}-${m[3]}`:`${m[6]}-${m[5]}-${m[4]}`;return Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value?value:''}));
 const references=distinct([...normalized.matchAll(/(?:REFERENCE(?:\s+(?:DE\s+)?(?:LA\s+)?TRANSACTION)?|ID\s+(?:DE\s+)?TRANSACTION|NUMERO\s+(?:DE\s+)?TRANSACTION)\s*[:#=\-]?\s*([A-Z0-9][A-Z0-9._/\-]{3,99})/g)].map(m=>m[1]));
 const status=/ECHEC|ECHOUE|FAILED|ANNULE|NON\s+(?:EFFECTUE|VALIDE|CONFIRME)/.test(normalized)?'FAILED':/EN\s+ATTENTE|PENDING|EN\s+COURS/.test(normalized)?'PENDING':/REUSSI|SUCCES|SUCCESS|EFFECTUE|CONFIRME/.test(normalized)?'COMPLETED':'';
 const methods=['ORANGE MONEY','MTN MOBILE MONEY','MOBILE MONEY','WAVE','VIREMENT','CHEQUE','ESPECES'];
 return {amount:amounts.length===1?amounts[0]:'',day:dates.length===1?dates[0]:'',external_reference:references.length===1?references[0]:'',collector:/\bNPSP\b|NOUVELLE PHARMACIE DE LA SANTE PUBLIQUE/.test(normalized)?'NPSP':'',currency:/\b(?:XOF|FCFA)\b|F\s+CFA/.test(normalized)?'XOF':'',method:methods.find(m=>normalized.includes(m))||'',payment_status:status,ambiguous:amounts.length>1||dates.length>1||references.length>1};
}
function supplierReceiptAccess(){
 if(!U)return false;
 if(!NativeRuntime.enabled||typeof window.InventaireAndroid?.sharedReceipts!=='function'){alert('Le partage de reçus PDF nécessite la mise à jour Inventaire DS 5.4.');return false}
 if(NativeRuntime.getAuth(U.n)?.user?.role!=='ADMIN'){alert('Autorisez cet appareil avec le compte du District pour gérer les versements fournisseurs.');return false}
 return true;
}
function supplierReceipts(){
 if(!supplierReceiptAccess())return;
 try{const files=NativeRuntime.call('sharedReceipts',U.n);NativeRuntime.applyResults();
  stockSheet(sheetHeader('Reçus fournisseurs','Compte NPSP — justificatifs partagés vers Inventaire DS')+'<p>Depuis votre logiciel de transaction, ouvrez le reçu PDF puis choisissez Partager → Inventaire DS. Chaque reçu doit être vérifié avant comptabilisation.</p>'+
   files.sort((a,b)=>b.created-a.created).map(f=>{const d=S.billingDocuments.find(d=>d.user===U.n&&d.receipt?.source_id===f.id);return '<div class=cd><b>'+esc(f.name)+'</b><span>'+esc(d?NativeRuntime.status(d):'À vérifier — aucune écriture comptable')+'</span>'+(d?'<span>'+esc(Number(d.receipt.amount).toLocaleString('fr-FR'))+' FCFA · '+esc(d.receipt.external_reference)+'</span>':'')+(d?.syncError?'<small class=ex>'+esc(d.syncError)+'</small>':'')+'<button class=b onclick="reviewSupplierReceipt('+arg(f.id)+')">'+(d?'Consulter le reçu':'Vérifier le reçu')+'</button></div>'}).join('')+'<button class="b alt" onclick="closeM();syncAll()">Synchroniser</button><button class="b secondary" onclick=closeM()>Fermer</button>');
 }catch(e){alert(e.message)}
}
function openSupplierPDF(id){try{NativeRuntime.call('openSharedReceipt',U.n,id)}catch(e){alert(e.message)}}
function reviewSupplierReceipt(id){
 if(!supplierReceiptAccess())return;
 try{
  const f=NativeRuntime.call('claimSharedReceipt',U.n,id),existing=S.billingDocuments.find(d=>d.user===U.n&&d.receipt?.source_id===id);
  if(existing){stockSheet(sheetHeader('Reçu fournisseur',f.name)+'<p><b>'+esc(existing.receipt.amount.toLocaleString('fr-FR'))+' FCFA</b> · '+esc(existing.receipt.day)+'<br>'+esc(existing.receipt.external_reference)+'<br>'+esc(NativeRuntime.status(existing))+'</p>'+(existing.result?'<p>Écriture '+esc(existing.result.number)+' confirmée par le District ; PDF archivé.</p>':'<p>Le reçu reste conservé sur ce téléphone jusqu’à confirmation du District.</p>')+'<button class=b onclick="openSupplierPDF('+arg(id)+')">Ouvrir le PDF original</button><button class="b alt" onclick="supplierReceipts()">Retour</button>');return;}
  const p=parseSupplierReceipt(f.text);
  stockSheet(sheetHeader('Vérifier le versement',f.name)+'<p>Vérifiez les champs proposés avec le PDF original. Les données absentes ou ambiguës doivent être complétées.</p>'+(f.warning||p.ambiguous?'<p class=ex>'+esc(f.warning||'Plusieurs valeurs ont été repérées. Vérifiez les champs laissés vides.')+'</p>':'')+'<button class="b alt" onclick="openSupplierPDF('+arg(id)+')">Ouvrir le PDF original</button><label>Fournisseur</label><select id=supplier-beneficiary><option value="">Choisir le bénéficiaire</option><option value=NPSP '+(p.collector==='NPSP'?'selected':'')+'>NPSP</option></select><label>Date de la transaction</label><input id=supplier-day type=date max="'+localDate()+'" value="'+esc(p.day)+'"><label>Montant payé en FCFA</label><input id=supplier-amount type=number min=1 step=1 inputmode=numeric value="'+esc(p.amount)+'"><label>Devise du reçu</label><select id=supplier-currency><option value="">Vérifier la devise</option><option value=XOF '+(p.currency==='XOF'?'selected':'')+'>FCFA (XOF)</option></select><label>Référence de transaction</label><input id=supplier-reference maxlength=100 value="'+esc(p.external_reference)+'"><label>Mode de paiement</label><input id=supplier-method maxlength=100 value="'+esc(p.method)+'"><label>Facture concernée (si indiquée)</label><input id=supplier-invoice maxlength=100><label>Statut de la transaction</label><select id=supplier-status>'+[['','Vérifier le statut'],['COMPLETED','Réussie / effectuée'],['PENDING','En attente'],['FAILED','Échouée / annulée']].map(([v,l])=>'<option value="'+v+'" '+(p.payment_status===v?'selected':'')+'>'+l+'</option>').join('')+'</select><label>Observation</label><input id=supplier-memo maxlength=250><details><summary>Texte reconnu</summary><pre style="white-space:pre-wrap">'+esc(f.text||'Aucun texte reconnu : complétez les champs à partir du PDF.')+'</pre></details><label><input type=checkbox id=supplier-confirm> J’ai vérifié le bénéficiaire, le montant, la date et la référence ; le paiement est réussi.</label><p>Si ce versement existe déjà avec la même référence, la même date et le même montant, son justificatif sera rattaché sans nouvelle écriture.</p><p id=supplier-error class=ex role=alert></p><button class=b onclick="validateSupplierReceipt('+arg(id)+')">Valider le versement et archiver</button><button class="b secondary" onclick="supplierReceipts()">Retour</button>');
 }catch(e){alert(e.message)}
}
function validateSupplierReceipt(source){
 if(!supplierReceiptAccess())return;
 try{
  if(S.billingDocuments.some(d=>d.user===U.n&&d.receipt?.source_id===source))return supplierReceipts();
  const amount=Number($('#supplier-amount').value),day=$('#supplier-day').value,reference=$('#supplier-reference').value.trim(),collector=$('#supplier-beneficiary').value;
  if(collector!=='NPSP'||$('#supplier-currency').value!=='XOF'||!Number.isSafeInteger(amount)||amount<=0||amount>999999999999||!reference||!/^20\d\d-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||day>localDate())throw Error('Vérifiez le fournisseur NPSP, la devise FCFA, le montant, la date et la référence.');
  if($('#supplier-status').value!=='COMPLETED'||!$('#supplier-confirm').checked)throw Error('Seul un paiement réussi et vérifié peut être comptabilisé.');
  const id=crypto.randomUUID(),receipt={id,kind:'SUPPLIER_PAYMENT',source_id:source,day,amount,external_reference:reference,collector,method:$('#supplier-method').value.trim(),invoice_reference:$('#supplier-invoice').value.trim(),memo:$('#supplier-memo').value.trim(),payment_status:'COMPLETED',confirmed:true,link_existing:true};
  const d={id,user:U.n,structure:'NPSP',receipt,nativeStatus:'QUEUED'};S.billingDocuments.push(d);
  try{save()}catch(e){S.billingDocuments.splice(S.billingDocuments.indexOf(d),1);throw e}
  supplierReceipts();
 }catch(e){$('#supplier-error').textContent=e.message}
}
window.invSharedReceiptArrived=()=>{if(U&&NativeRuntime.getAuth(U.n)?.user?.role==='ADMIN'&&!document.querySelector('.md'))supplierReceipts()};
