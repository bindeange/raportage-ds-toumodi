/* Scan : Android natif si disponible, sinon détection Web ou saisie manuelle. */
let st,tm,nativeScanCallback;window.nativeBarcodeResult=raw=>{const cb=nativeScanCallback;nativeScanCallback=null;if(cb&&raw)cb(raw)};
function stopScan(){clearInterval(tm);st&&st.getTracks().forEach(x=>x.stop());st=null;$('#scan-layer')?.remove()}
async function scan(cb,mode='AUTO'){
 if(window.InventaireAndroid?.startScanner){nativeScanCallback=cb;InventaireAndroid.startScanner(mode);return}
 if(window.InventaireAndroid?.scanBarcode){nativeScanCallback=cb;InventaireAndroid.scanBarcode();return}
 if(!('BarcodeDetector' in window))return cb(prompt('Saisir le code-barres :')||'');
 const m=document.createElement('div');m.id='scan-layer';m.className='md';m.innerHTML='<div class=bx><video id=vd autoplay playsinline muted></video><button class=b onclick=stopScan()>Annuler</button></div>';document.body.appendChild(m);
 try{st=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});$('#vd').srcObject=st;const d=new BarcodeDetector({formats:['data_matrix','qr_code','ean_13','ean_8','upc_a','code_128','code_39','itf']});tm=setInterval(async()=>{try{const r=await d.detect($('#vd'));if(r.length){const v=r[0].rawValue;stopScan();cb(v)}}catch(e){}},250)}
 catch(e){stopScan();cb(prompt('Caméra indisponible. Saisir le code-barres :')||'')}
}
function scanInto(id){scan(raw=>{if(!raw)return;const input=$('#'+id);if(!input)return;const p=parseScan(raw);if(!scanAccepted(p))return;
  if(p.gs1){
   const key=id==='bcnew'?barcodeContext?.key:$('#li')?.value,type=id==='bcnew'?$('#bctype').value:$('#ltype').value;
   const owners=scanKeys(p,raw).map(codeFor).filter(Boolean);
   if(key&&owners.some(x=>x.key!==key))return alert('Ce GTIN ou ce lot appartient à un autre article.');
   const existingLot=id==='bcnew'?$('#bclot')?.value:$('#ll')?.value;
   const expiry=id==='bcnew'?$('#bcexp'):$('#le');
   if(type==='LOT'&&!p.lot)return alert('Ce DataMatrix ne contient pas de numéro de lot.');
   if(p.lot&&existingLot&&p.lot!==existingLot)return alert('Le lot du DataMatrix diffère du lot sélectionné.');
   if(p.exp&&expiry?.value&&expiry.value!==p.exp)return alert('La péremption du DataMatrix diffère de la date renseignée.');
   // GTIN sur la DCI ; clé stable GTIN + lot pour une association LOT explicite.
   input.value=type==='LOT'?p.lotCode:p.code;input.dataset.gs1='1';
   if(id==='lc'){if(p.lot)$('#ll').value=p.lot;if(p.exp)$('#le').value=p.exp}
   if(id==='bcnew'&&type==='LOT'){if(p.lot)$('#bclot').value=p.lot;if(p.exp)$('#bcexp').value=p.exp}
   return;
  }
  input.value=raw;input.dataset.gs1='';
 })}

 /* Synchronisation serveur local */
function scanSrv(){if(U.r!='admin'&&S.server){return syncAll()}scan(v=>{if(v&&/^https?:\/\//.test(v)){S.server=v.replace(/\/+$/,'');save();alert('Serveur mSupply : '+S.server)}else if(v)alert('QR non valide (URL attendue)')})}

window.nativeBarcodeCandidate=raw=>{
 const p=parseScan(raw);
 if(p.error){InventaireAndroid.scanDecision(false,'Code lu, données GS1 invalides : '+p.error);return}
 const match=codeFor(p.code);
 InventaireAndroid.scanDecision(true,match&&S.cat[match.key]?'Article reconnu : '+S.cat[match.key].dci:'Code lu — DCI à associer');
};
window.nativeBarcodeCancelled=()=>{nativeScanCallback=null;if(window.scanDiagnosticCancelled)window.scanDiagnosticCancelled()};
