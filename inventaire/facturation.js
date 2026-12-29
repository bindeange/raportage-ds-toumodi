'use strict';
(()=>{
 const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),today=()=>new Date().toISOString().slice(0,10),fmt=n=>Number(n||0).toLocaleString('fr-FR')+' FCFA';
 const titles={CLIENT_INVOICE:'Facture client',SUPPLIER_INVOICE:'Facture / BL NPSP',CLIENT_RECEIPT:'Reçu client',SUPPLIER_PAYMENT:'Versement NPSP'};
 let requestedKind=new URLSearchParams(location.search).get('create');
 const sessionKey='toumodi_inventory_auth';
 let vault=null,opening=false;
 let data=null,current=null,syncing=false,serial=Promise.resolve(),generation=0,aiInvoices=[],statementId=crypto.randomUUID(),installer;
 const msg=(text,error=false)=>{$('message').textContent=text;$('message').className=error?'error':''};
 const run=fn=>async(...args)=>{try{return await fn(...args)}catch(e){msg(e.message||'Opération interrompue.',true)}};
 const mutate=fn=>{const expected=generation;const result=serial.catch(()=>{}).then(async()=>{if(!data||expected!==generation)throw Error('La copie locale est verrouillée.');const next=structuredClone(data);fn(next);await vault.write(next);if(expected!==generation)throw Error('Session fermée.');data=next;render();return data});serial=result;return result};
 async function api(path,body,token=data?.auth?.token){
  if(!token)throw Object.assign(Error('Renouvelez la connexion du compte District.'),{status:401});
  const r=await fetch('/api/inventory/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'}),d=await r.json().catch(()=>({}));
  if(!r.ok||d.ok===false)throw Object.assign(Error(d.error||'Service indisponible.'),{status:r.status});return d;
 }
 async function accounts(){const r=await fetch('/api/clinical/bootstrap',{cache:'no-store'});if(!r.ok)return;const d=await r.json();$('account').innerHTML='<option value="">Choisir le compte District</option>'+(d.structures||[]).filter(x=>x.role==='ADMIN').map(x=>`<option value="${esc(x.id)}">${esc(x.nom_entite)}</option>`).join('')}
 async function enter(initial,store,pass){
  if(current)throw Error('Fermez le document avant de changer de connexion.');
  const [initialView,initialKind]=location.hash.slice(1).split('/');if(viewInfo[initialView]){navigation.view=initialView;navigation.kind=kindsFor(initialView).includes(initialKind)?initialKind:kindsFor(initialView)[0]||navigation.kind;}
  data=await store.unlock(pass,initial);vault=store;generation++;$('password').value='';$('access').hidden=true;$('workspace').hidden=false;$('lock').hidden=false;render();msg('Compte District connecté.');void sync();if(titles[requestedKind]){edit({kind:requestedKind});requestedKind=null}
 }
 async function start(mode){
  if(opening||data)return;if(!navigator.onLine)throw Error('Reconnectez-vous à Internet pour ouvrir le compte. Les brouillons sont conservés.');
  opening=true;$('login').disabled=true;
  try{

   let a;
   if(mode==='session'){
    try{a=JSON.parse(sessionStorage.getItem(sessionKey))}catch{}
    if(!a?.token||a.user?.role!=='ADMIN')return;
   }else{
    const id=Number($('account').value),password=$('password').value;
    if(!id||!password)throw Error('Choisissez le compte et saisissez son code d’accès.');
    const r=await fetch('/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,password})});
    a=await r.json();if(!r.ok||a.user?.role!=='ADMIN'||!a.token)throw Error(a.error||'Compte District requis.');
   }
   const context=await api('billing/context',null,a.token);
   if(context.user?.role!=='ADMIN'||!context.user.id)throw Error('Compte District requis.');
   const initial={auth:{token:a.token,user:a.user},context,documents:[],summary:null};
   const storage=await api('billing/account-storage',{},a.token);
   if(String(context.user.id)!==String(storage.actor)||!storage.secret)throw Error('Stockage du compte indisponible.');
   const personal=createBillingVault('ds-billing-account-v1-'+storage.actor);
   await enter(initial,personal,storage.secret);
   sessionStorage.setItem(sessionKey,JSON.stringify(initial.auth));
  }catch(e){
   if(mode==='session'&&[401,403].includes(e.status))sessionStorage.removeItem(sessionKey);
   throw e;
  }finally{opening=false;$('login').disabled=false;}
 }
 $('login').onclick=run(()=>start('account'));
 $('password').onkeydown=e=>{if(e.key==='Enter')$('login').click()};
 $('lock').onclick=()=>{if(current&&!confirm('Les changements non enregistrés seront perdus. Verrouiller ?'))return;generation++;data=null;current=null;vault.lock();sessionStorage.removeItem(sessionKey);$('password').value='';$('workspace').hidden=true;$('access').hidden=false;$('lock').hidden=true;$('editor').hidden=true;$('print-area').replaceChildren();msg('Session verrouillée.');location.reload();};
 const label=p=>`${p.name} · ${p.cip||''} · ${p.program_name||''} [${p.id}]`;
 // Même affectation que le contrôle des factures ESPC dans billing-api.js.
 function allowedProduct(p){
  if(current?.kind!=='CLIENT_INVOICE')return true;
  const name=String(p.program_name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  return $('fund').value==='CMU'?name.includes('cmu'):$('fund').value==='MI'&&/^recouvrables?$/.test(name);
 }
 const productFor=v=>data?.context.products.find(p=>(p.id===v||label(p)===v)&&allowedProduct(p));
 function updateCatalog(){
  const available=data.context.products.filter(allowedProduct);
  $('catalog-options').innerHTML=available.map(p=>`<option value="${esc(label(p))}"></option>`).join('');
  const info=$('program-count');
  info.hidden=current?.kind!=='CLIENT_INVOICE';
  if(!info.hidden)info.textContent=$('fund').selectedOptions[0].textContent+' · '+available.length+' article'+(available.length>1?'s':'');
 }
 $('fund').addEventListener('change',()=>{
  if(current?.kind!=='CLIENT_INVOICE'||current.fund===$('fund').value)return;
  const rows=[...$('lines').rows].filter(tr=>!emptyRow(tr));
  if(rows.length&&!confirm('Changer de programme retirera les articles déjà saisis sur cette facture. Continuer ?')){
   $('fund').value=current.fund;checkLines();return;
  }
  current.fund=$('fund').value;$('search').value='';msg('');updateCatalog();
  if(rows.length){$('lines').replaceChildren();addLine()}
  checkLines();
 });
 const navigation={view:'overview',kind:'CLIENT_RECEIPT',limit:50};
 const viewInfo={overview:['PILOTAGE','Vue d’ensemble','Les actions essentielles et vos derniers documents.'],clients:['ENCAISSEMENTS ET FACTURATION','Clients / ESPC','Retrouvez les reçus et les factures de vos structures.'],npsp:['ACHATS ET RÈGLEMENTS','NPSP','Suivez vos factures, bons de livraison et versements fournisseur.'],stock:['INVENTAIRE','Stocks du district','Lots reçus et sorties confirmées dans le module de facturation.']};
 const kindsFor=view=>view==='clients'?['CLIENT_RECEIPT','CLIENT_INVOICE']:view==='npsp'?['SUPPLIER_INVOICE','SUPPLIER_PAYMENT']:[];
 const journalTitle={CLIENT_RECEIPT:'Reçus clients',CLIENT_INVOICE:'Factures clients',SUPPLIER_INVOICE:'Factures et BL NPSP',SUPPLIER_PAYMENT:'Versements NPSP'};
 const newLabel={CLIENT_RECEIPT:'Nouveau reçu',CLIENT_INVOICE:'Nouvelle facture',SUPPLIER_INVOICE:'Saisir une facture / BL',SUPPLIER_PAYMENT:'Nouveau versement'};
 const documentDay=d=>d.body.day||d.body.date_fac||d.body.date_bl||'';
 const documentReference=d=>d.result?.number||d.body.fac||d.body.bl||'PROV-'+d.id;
 const documentParty=d=>d.result?.body?.structure||data.context.entities.find(e=>e.id===d.body.entity)?.name||'NPSP';
 function visibleDocuments(){
  const q=$('document-query').value.trim().toLocaleLowerCase('fr'),status=$('document-status').value,from=$('document-from').value,to=$('document-to').value;
  return [...data.documents].filter(d=>(!kindsFor(navigation.view).length||d.kind===navigation.kind)&&(!status||d.status===status)&&(!from||documentDay(d)>=from)&&(!to||documentDay(d)<=to)&&(!q||[documentReference(d),documentParty(d),d.body.bl,d.body.payer,d.body.collector,d.body.external_reference,d.body.invoice_reference,d.result?.amount??d.body.amount??d.body.net].join(' ').toLocaleLowerCase('fr').includes(q))).sort((a,b)=>documentDay(b).localeCompare(documentDay(a))||a.id.localeCompare(b.id));
 }
 function renderNavigation(){
  if(!data)return;const info=viewInfo[navigation.view],editing=!!current,statement=!$('statement').hidden;
  $('page-eyebrow').textContent=info[0];$('page-title').textContent=editing?titles[current.kind]:info[1];$('page-description').textContent=editing?'Complétez les informations, puis enregistrez ou validez la pièce.':info[2];
  document.querySelectorAll('[data-view]').forEach(b=>{if(b.dataset.view===navigation.view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  $('overview-panel').hidden=editing||navigation.view!=='overview'||statement;
  $('documents-panel').hidden=editing||navigation.view==='stock'||statement;
  $('stock-panel').hidden=editing||navigation.view!=='stock'||statement;
  $('new-document').hidden=editing||!kindsFor(navigation.view).length||statement;$('new-document').textContent=newLabel[navigation.kind];
  $('statement-open').hidden=navigation.view!=='npsp'||editing;$('account-link').hidden=navigation.view!=='npsp'||editing;
  $('document-tabs').hidden=!kindsFor(navigation.view).length;
  $('document-tabs').innerHTML=kindsFor(navigation.view).map(k=>`<button role="tab" aria-selected="${k===navigation.kind}" data-document-kind="${k}">${journalTitle[k]} <span>${data.documents.filter(d=>d.kind===k).length}</span></button>`).join('');
  $('document-tabs').querySelectorAll('[data-document-kind]').forEach(b=>b.onclick=()=>{navigation.kind=b.dataset.documentKind;history.replaceState(null,'','#'+navigation.view+'/'+navigation.kind);navigation.limit=50;render()});
  $('list-description').textContent=['CLIENT_RECEIPT','SUPPLIER_PAYMENT'].includes(navigation.kind)&&navigation.view!=='overview'?'Enregistrez un mouvement libre, avec ou sans référence de facture.':'Retrouvez une pièce, reprenez un brouillon ou imprimez un document.';
  $('list-title').textContent=navigation.view==='overview'?'Journal des documents':journalTitle[navigation.kind];
  if(editing)renderPreview();
  const total=visibleDocuments().length;$('document-count').textContent=Math.min(total,navigation.limit)+' sur '+total+' document(s)';$('document-more').hidden=total<=navigation.limit;
 }
 function changeView(view){
  if(!viewInfo[view])return;if(current&&!confirm('Quitter la saisie ? Les modifications non enregistrées seront perdues.'))return;
  current=null;$('editor').hidden=true;$('statement').hidden=true;navigation.view=view;navigation.kind=kindsFor(view)[0]||navigation.kind;navigation.limit=50;
  for(const id of ['document-query','document-status','document-from','document-to'])$(id).value='';
  history.replaceState(null,'','#'+view);render();$('page-title').focus();
 }
 document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>changeView(b.dataset.view));
 $('new-document').onclick=()=>edit({kind:navigation.kind});
 for(const id of ['document-query','document-status','document-from','document-to'])$(id).addEventListener(id==='document-query'?'input':'change',()=>{navigation.limit=50;render()});
 $('document-reset').onclick=()=>{for(const id of ['document-query','document-status','document-from','document-to'])$(id).value='';navigation.limit=50;render()};
 $('document-more').onclick=()=>{navigation.limit+=50;render()};
 function render(){
  if(!data)return;const s=data.summary;$('rate').textContent=s?.rate==null?'—':s.rate.toLocaleString('fr-FR')+' %';$('debt').textContent=s?fmt(s.balance):'À synchroniser';$('asof').textContent=s?'Situation au '+s.asOf+' · dernier état reçu':'État fournisseur indisponible hors connexion';
  $('stock-rows').innerHTML=data.context.stock.map(l=>'<tr><td>'+esc(data.context.products.find(p=>p.id===l.product_id)?.name||'Article')+'</td><td>'+esc(l.lot)+'</td><td>'+esc(l.expiry)+'</td><td>'+esc(Number(l.quantity).toLocaleString('fr-FR')+' '+l.unit)+'</td><td>'+esc(fmt(l.buy_price))+'</td><td>'+esc(fmt(l.sale_price))+'</td></tr>').join('')||'<tr><td colspan=6>Aucun lot reçu dans ce module.</td></tr>';
  $('queue-state').textContent=data.documents.filter(d=>d.status==='QUEUED').length+' document(s) en attente · '+(data.context.asOf?'Catalogue reçu le '+new Date(data.context.asOf).toLocaleString('fr-FR'):'');
  $('documents').innerHTML=visibleDocuments().slice(0,navigation.limit).map(d=>`<tr><td>${esc(d.body.day||d.body.date_fac||d.body.date_bl)}</td><td>${esc(d.result?.number||d.body.fac||d.body.bl||'PROV-'+d.id.slice(0,8))}<br><small>${esc(titles[d.kind])}</small></td><td>${esc(d.result?.body?.structure||data.context.entities.find(e=>e.id===d.body.entity)?.name||'NPSP')}</td><td>${esc(fmt(d.result?.amount??d.body.amount??d.body.net))}</td><td><span class="badge ${esc(d.status)}">${esc(({DRAFT:'Brouillon',QUEUED:'En attente d’envoi',SENT:'Reçu par le serveur',CONFLICT:'À vérifier'})[d.status])}</span>${d.error?'<br>'+esc(d.error):''}${d.reconciliation?'<br>'+esc(d.reconciliation):''}</td><td>${d.status==='DRAFT'?`<button data-edit="${d.id}">Reprendre</button>`:''}${['CLIENT_RECEIPT','CLIENT_INVOICE','SUPPLIER_PAYMENT'].includes(d.kind)&&d.status!=='DRAFT'?`<button data-print="${d.id}">Imprimer</button>`:''}${d.kind==='SUPPLIER_INVOICE'&&d.status==='SENT'&&!d.stock_posted?`<button data-receive="${d.id}">Réceptionner</button>`:''}${d.kind==='SUPPLIER_PAYMENT'&&d.status==='SENT'?`<button data-supplier-pdf="${d.id}">Justificatifs PDF</button>`:''}${d.status==='CONFLICT'?`<button data-retry="${d.id}">Réessayer la même pièce</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6" class="empty-state">Aucun document dans cette sélection. Modifiez les filtres ou créez une nouvelle pièce.</td></tr>';
  $('documents').querySelectorAll('[data-supplier-pdf]').forEach(b=>b.onclick=run(async()=>{
   const result=await api('billing/supplier-receipts?document='+encodeURIComponent(b.dataset.supplierPdf));
   if(!result.files.length)return msg('Aucun justificatif PDF rattaché à ce versement.');
   $('supplier-pdf-list')?.remove();const box=document.createElement('div');box.id='supplier-pdf-list';box.className='card';
   const title=document.createElement('h3');title.textContent='Justificatifs du versement';box.append(title);
   for(const f of result.files){const button=document.createElement('button');button.textContent='Télécharger '+f.name;button.onclick=run(async()=>{const r=await api('billing/supplier-receipts/'+encodeURIComponent(f.id)),bytes=Uint8Array.from(atob(r.file.data),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),link=document.createElement('a');link.href=url;link.download=r.file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000)});box.append(button)}
   const close=document.createElement('button');close.textContent='Fermer';close.onclick=()=>box.remove();box.append(close);$('documents').closest('table').insertAdjacentElement('beforebegin',box);
  }));
  $('documents').querySelectorAll('[data-edit]').forEach(b=>b.onclick=run(()=>edit(data.documents.find(d=>d.id===b.dataset.edit))));
  $('documents').querySelectorAll('[data-print]').forEach(b=>b.onclick=()=>printDocument(data.documents.find(d=>d.id===b.dataset.print)));
  $('documents').querySelectorAll('[data-receive]').forEach(b=>b.onclick=run(()=>edit({...data.documents.find(d=>d.id===b.dataset.receive),receiveMode:true})));
  $('documents').querySelectorAll('[data-retry]').forEach(b=>b.onclick=run(async()=>{await mutate(s=>{const d=s.documents.find(d=>d.id===b.dataset.retry);d.status='QUEUED';delete d.error});await sync()}));
  renderNavigation();
 }
 async function refresh(){
  const expected=generation;const [context,docs,npsp,district]=await Promise.all([api('billing/context'),api('billing/documents'),api('accounts/npsp'),api('accounts/district?day='+today())]);if(!data||expected!==generation)return;
  await mutate(s=>{s.context=context;s.summary=district.summary;
   for(const d of docs.documents){const old=s.documents.find(x=>x.id===d.id);if(old&&old.status!=='SENT')continue;const row={id:d.id,kind:d.kind,status:'SENT',body:{...d.body,day:d.day},result:d};if(old)Object.assign(old,row);else s.documents.push(row)}
   for(const d of npsp.factures){if(!d.document_id)continue;const old=s.documents.find(x=>x.id===d.document_id);if(old&&old.status==='QUEUED')continue;const row={id:d.document_id,kind:'SUPPLIER_INVOICE',status:d.posted?'SENT':'DRAFT',body:{...d.data,day:d.data.date_fac||d.data.date_bl,id:d.document_id,revision:d.revision},stock_posted:d.stock_posted,reconciliation:d.reconciliation.status};if(old)Object.assign(old,row);else s.documents.push(row)}
  });
  if(current&&data&&expected===generation)updateCatalog();
 }
 async function sync(){
  if(!data||syncing||!navigator.onLine)return;syncing=true;const expected=generation;
  try{
   const pending=data.documents.filter(d=>d.status==='QUEUED').map(d=>d.id);
   for(const id of pending){if(!data||expected!==generation)break;const row=data.documents.find(d=>d.id===id);try{
     const path=row.kind==='SUPPLIER_INVOICE'?(row.receiveMode?'accounts/npsp/receive':'accounts/npsp'):'billing/documents',r=await api(path,row.body);
     if(!data||expected!==generation)break;
     await mutate(s=>{const d=s.documents.find(d=>d.id===id);d.status='SENT';d.result=r.document||null;delete d.error;if(d.kind==='SUPPLIER_INVOICE'){d.body={...r.invoice,id,revision:r.revision||d.body.revision,day:r.invoice.date_fac||r.invoice.date_bl};d.stock_posted=r.invoice.received;d.reconciliation=r.reconciliation?.status;d.receiveMode=false}});
    }catch(e){if(!data||expected!==generation)break;if(e.status===401){msg('Autorisation expirée. Verrouillez puis renouvelez la connexion ; les documents restent conservés.',true);break}if(!e.status||e.status>=500||e.status===429){msg('Transmission interrompue. La même pièce sera renvoyée sans doublon.',true);break}await mutate(s=>{const d=s.documents.find(d=>d.id===id);d.status='CONFLICT';d.error=e.message});msg(e.message,true)}
   }
   if(data&&expected===generation)await refresh();
  }catch(e){if(data)msg(e.status===401?'Autorisation expirée : verrouillez puis renouvelez la connexion.':navigator.onLine?e.message:'Hors connexion : vos documents restent conservés.',true)}finally{syncing=false}
 }
 $('sync').onclick=()=>void sync();addEventListener('online',()=>{network();void sync()});addEventListener('offline',network);function network(){$('network').textContent=navigator.onLine?'En ligne':'Hors connexion';$('network').classList.toggle('offline',!navigator.onLine)}network();
 const HEAD=[['bl','N° BL'],['fac','N° facture FAC'],['date_bl','Date BL','date'],['date_fac','Date facture','date'],['programme','Programme'],['val','Référence VAL'],['commande','Commande'],['brut','Total brut','number'],['remise','Remise %','number'],['net','Total net','number']];
 for(const [key,title,type] of HEAD){const l=document.createElement('label');l.textContent=title;const input=document.createElement('input');input.dataset.head=key;input.type=type||'text';if(type==='number'){input.step='.01';input.min='0'}l.append(input);$('supplier-head').append(l)}
 const head=k=>$('supplier-head').querySelector('[data-head="'+k+'"]');
 const SUP=[['product_id','DCI du catalogue (ou nouvel article)'],['code','Code NPSP'],['designation','Désignation'],['lot','Lot'],['peremption','Péremption'],['quantite','Quantité facturée'],['unite','Unité facturée'],['unite_stock','Unité catalogue (nouvel article)'],['facteur','Unités catalogue / unité facturée'],['prix_achat','Prix achat brut / unité facturée'],['prix_vente','Prix vente / unité catalogue'],['barcode','Code-barres'],['barcode_type','Code pour']];
 const CLI=[['product_id','Article'],['lot','Lot'],['quantity','Quantité'],['unit_price','Prix vente']];
 const emptyRow=tr=>[...tr.querySelectorAll('[data-k]')].filter(i=>!['facteur','barcode_type'].includes(i.dataset.k)).every(i=>!i.value);
 const freeRow=()=>[...$('lines').rows].find(emptyRow)||addLine();
 const rowValues=tr=>Object.fromEntries([...tr.querySelectorAll('[data-k]')].map(i=>[i.dataset.k,i.dataset.k==='product_id'?(productFor(i.value)?.id||''):i.value]));
 function addLine(value={}){
  const supplier=current.kind==='SUPPLIER_INVOICE',tr=document.createElement('tr');
  const primary=supplier?SUP.filter(([k])=>['product_id','lot','peremption','quantite','prix_achat','prix_vente'].includes(k)):CLI,extra=supplier?SUP.filter(([k])=>!primary.some(([p])=>p===k)):[];let details;
  for(const [key,title] of primary.concat(extra)){let target;if(extra.some(([k])=>k===key)){if(!details){details=document.createElement('details');details.className='line-details';const summary=document.createElement('summary');summary.textContent='Détails de l’article';details.append(summary);tr.insertCell().append(details)}target=document.createElement('label');target.textContent=title;details.append(target)}else target=tr.insertCell();const input=document.createElement(key==='barcode_type'?'select':'input');input.dataset.k=key;input.setAttribute('aria-label',title);
   if(key==='barcode_type')input.innerHTML='<option value="PRODUCT">DCI</option><option value="LOT">Lot</option>';
   else if(key==='product_id'){input.setAttribute('list','catalog-options');input.placeholder='Rechercher la DCI'}else if(key==='peremption')input.type='date';else if(/^(quantite|quantity|facteur|prix_achat|prix_vente|unit_price)$/.test(key)){input.type='number';input.step=/quant|facteur/.test(key)?'.001':'.01';input.min='0'}
   input.value=key==='product_id'?(productFor(value[key])?label(productFor(value[key])):''):value[key]??(key==='facteur'?1:key==='barcode_type'?'PRODUCT':'');target.append(input);
   input.addEventListener('change',run(()=>{if(key==='product_id'){const p=productFor(input.value);if(!p){if(current.kind==='CLIENT_INVOICE'){input.value='';put(tr,'lot','');put(tr,'unit_price','');checkLines()}throw Error('Choisissez un article proposé dans la liste.');}fillProduct(tr,p)}if(key==='barcode')scanCode(input.value,tr);checkLines()}));
  }
  const remove=document.createElement('button');remove.textContent='Retirer';remove.onclick=()=>{tr.remove();checkLines()};tr.insertCell().append(remove);$('lines').append(tr);checkLines();return tr;
 }
 function put(tr,key,value){const i=tr.querySelector('[data-k="'+key+'"]');if(i)i.value=value??''}
 function fillProduct(tr,p){put(tr,'product_id',label(p));if(current.kind==='SUPPLIER_INVOICE'){for(const [key,value] of [['code',p.cip],['designation',p.name],['unite',p.unit],['prix_vente',p.unit_price_fcfa]])if(!tr.querySelector('[data-k="'+key+'"]').value)put(tr,key,value)}else{put(tr,'unit_price',p.unit_price_fcfa);const lots=data.context.stock.filter(l=>l.product_id===p.id&&Number(l.quantity)>0&&l.expiry>=today());if(lots.length===1)put(tr,'lot',lots[0].lot)}}
 function scanCode(raw,tr){
  const parsed=BillingBarcode.parse(raw);if(parsed.error)throw Error(parsed.error);if(parsed.legacyDay&&!confirm('Péremption mensuelle : utiliser le dernier jour du mois '+parsed.exp+' ?'))return;
  const keys=[parsed.code,parsed.lotCode,parsed.payload,raw].filter(Boolean),same=(a,b)=>a===b||/^\d+$/.test(a||'')&&/^\d+$/.test(b||'')&&a.replace(/^0+(?=\d)/,'')===b.replace(/^0+(?=\d)/,''),has=code=>keys.some(k=>same(k,code)),matches=data.context.products.filter(p=>has(p.cip)||(p.barcodes||[]).some(b=>has(b.code)));
  const eligible=matches.filter(allowedProduct);
  if(current.kind==='CLIENT_INVOICE'&&!eligible.length)throw Error(matches.length?'Ce médicament ne relève pas du programme sélectionné.':'Code inconnu. Choisissez un article du catalogue.');
  if(eligible.length>1)throw Error('Plusieurs DCI correspondent au code. Choisissez la DCI manuellement.');
  tr||=freeRow();if(eligible.length===1){fillProduct(tr,eligible[0]);const quantityKey=current.kind==='SUPPLIER_INVOICE'?'quantite':'quantity';if(!tr.querySelector('[data-k="'+quantityKey+'"]').value)put(tr,quantityKey,1)}
  put(tr,'barcode',parsed.gs1?parsed.lotCode||parsed.code:raw);if(parsed.lot)put(tr,'lot',parsed.lot);if(parsed.exp)put(tr,'peremption',parsed.exp);put(tr,'barcode_type',parsed.lot?'LOT':'PRODUCT');
  if(eligible.length===1){const b=(eligible[0].barcodes||[]).find(b=>has(b.code));if(b?.lot){if(parsed.lot&&parsed.lot!==b.lot)throw Error('Le lot du code diffère du lot enregistré.');put(tr,'lot',b.lot);if(b.expiry)put(tr,'peremption',b.expiry)}}
  checkLines();if(!eligible.length)msg('Nouveau code : associez la DCI, vérifiez le lot et le prix avant validation.');
 }
 function checkLines(){if(!current)return;const supplier=current.kind==='SUPPLIER_INVOICE',total=[...$('lines').rows].reduce((n,tr)=>{const l=rowValues(tr);return n+(Number(l[supplier?'quantite':'quantity'])||0)*(Number(l[supplier?'prix_achat':'unit_price'])||0)},0);$('line-total').textContent='Total des lignes : '+fmt(Math.round(total*100)/100)+(supplier&&Number(head('remise').value)!==8?' — ALERTE : remise NPSP de 8 % absente ou différente':'');renderPreview();}
 $('supplier-head').oninput=checkLines;$('lines').oninput=checkLines;
 function edit(existing){
  if(!data)return;if(current&&!confirm('Abandonner les changements non enregistrés du document ouvert ?'))return;
  const kind=existing.kind,b=existing.body||{};current={id:existing.id||crypto.randomUUID(),kind,revision:b.revision,receiveMode:existing.receiveMode===true};const supplier=kind==='SUPPLIER_INVOICE',invoice=kind==='CLIENT_INVOICE',receipt=kind==='CLIENT_RECEIPT',payment=kind==='SUPPLIER_PAYMENT';
  navigation.view=kind.startsWith('CLIENT')?'clients':'npsp';navigation.kind=kind;history.replaceState(null,'','#'+navigation.view+'/'+kind);$('statement').hidden=true;
  $('editor').hidden=false;$('editor-title').textContent=titles[kind]+(current.receiveMode?' · réception des lots':'');$('editor-note').textContent=current.receiveMode?'La facture est déjà comptabilisée. Cette étape ajoute seulement les lots au stock.':'La validation conserve d’abord le document sur cet appareil, puis le transmet avec une référence unique.';
  for(const [id,show] of [['entity-field',!supplier&&!payment],['fund-field',invoice||receipt],['amount-field',receipt||payment],['payer-field',receipt],['collector-field',receipt||payment],['reference-field',receipt||payment],['invoice-reference-field',receipt||payment],['payment-independence',receipt||payment],['remittance-field',payment],['supplier-fields',supplier],['line-editor',supplier||invoice],['delivery-field',invoice],['day-field',!supplier]])$(id).hidden=!show;
  $('collector-label').textContent=payment?'Bénéficiaire':'Collecteur';$('reference-label').textContent=payment?'Référence bancaire / reçu fournisseur':'Référence de transaction (facultatif)';$('memo-label').textContent=receipt||payment?'Objet du versement (facultatif)':supplier?'Observation / motif de l’écart':'Observations';$('invoice-reference').value=b.invoice_reference||'';$('entity').innerHTML='<option value="">Choisir une structure</option>'+data.context.entities.map(e=>`<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('');
  $('remittance').innerHTML='<option value="">Nouveau versement</option>'+(data.context.remittances||[]).map(r=>`<option value="${esc(r.id)}">${esc(r.day+' · '+r.reference+' · '+fmt(r.amount))}</option>`).join('');
  for(const k of ['entity','fund','payer','collector','amount'])$(k).value=b[k]??(k==='fund'?'MI':k==='collector'?(payment?'NPSP':data.context.user.name):'');$('reference').value=b.external_reference||'';$('remittance').value=b.remittance||'';$('day').value=b.day||today();$('memo').value=b.exception_reason||b.memo||'';$('received').checked=current.receiveMode||b.received!==false;$('delivery').checked=b.delivery===true;
  current.fund=$('fund').value;$('search').value='';updateCatalog();
  for(const [k] of HEAD)head(k).value=b[k]??(k==='remise'?8:k==='programme'?'Recouvrables':k==='date_bl'?today():'');
  $('line-table').dataset.kind=kind;$('line-head').innerHTML='<tr>'+(supplier?SUP.filter(([k])=>['product_id','lot','peremption','quantite','prix_achat','prix_vente'].includes(k)):CLI).map(([,t])=>'<th>'+esc(t)+'</th>').join('')+(supplier?'<th>Détails</th>':'')+'<th></th></tr>';$('lines').replaceChildren();if(supplier||invoice)(supplier?b.lignes:b.lines)?.forEach(addLine);if((supplier||invoice)&&!$('lines').rows.length)addLine();
  $('draft').hidden=current.receiveMode;$('validate').textContent=current.receiveMode?'Confirmer la réception des lots':'Valider le document';renderNavigation();$('editor').scrollIntoView({behavior:'smooth'});
 }
 document.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>edit({kind:b.dataset.kind}));$('add-line').onclick=()=>addLine();$('cancel-edit').onclick=()=>{if(!confirm('Fermer ce document ? Les changements non enregistrés seront perdus.'))return;current=null;$('editor').hidden=true;render()};
 $('search').onkeydown=run(e=>{if(e.key!=='Enter')return;e.preventDefault();const p=productFor($('search').value);if(p){const tr=freeRow();fillProduct(tr,p);put(tr,current.kind==='SUPPLIER_INVOICE'?'quantite':'quantity',1)}else scanCode($('search').value);$('search').value='';checkLines()});
 $('barcode-photo').onchange=run(async()=>{try{if(!window.BarcodeDetector)throw Error('Lecture photo indisponible sur ce navigateur. Utilisez une douchette USB ou saisissez le code.');const file=$('barcode-photo').files[0];if(!file)return;const bitmap=await createImageBitmap(file);let found;try{found=await new BarcodeDetector({formats:['data_matrix','ean_13','ean_8','code_128','code_39','qr_code']}).detect(bitmap)}finally{bitmap.close()}if(found.length!==1)throw Error('Un seul code lisible est attendu. Reprenez la photo.');scanCode(found[0].rawValue)}finally{$('barcode-photo').value=''}});
 $('remittance').onchange=()=>{const r=data.context.remittances?.find(r=>r.id===$('remittance').value);if(r){$('amount').value=r.amount;$('day').value=r.day;$('reference').value=r.reference}renderPreview()};
 function collect(validate){
  const supplier=current.kind==='SUPPLIER_INVOICE',b={id:current.id,kind:current.kind,day:$('day').value,entity:$('entity').value,fund:$('fund').value,payer:$('payer').value.trim(),collector:$('collector').value.trim(),amount:Number($('amount').value),memo:$('memo').value.trim(),external_reference:$('reference').value.trim(),remittance:$('remittance').value||null,delivery:$('delivery').checked};
  if(['CLIENT_RECEIPT','SUPPLIER_PAYMENT'].includes(current.kind)&&$('invoice-reference').value.trim())b.invoice_reference=$('invoice-reference').value.trim();
  const lines=[...$('lines').rows].filter(tr=>!emptyRow(tr)).map(rowValues);
  if(supplier){for(const [k] of HEAD)b[k]=head(k).value;b.lignes=lines;b.received=$('received').checked;b.exception_reason=b.memo;b.validate=validate;b.revision=current.revision; b.day=b.date_fac||b.date_bl;if(validate&&(!b.bl||!b.date_bl||!b.net||!lines.length))throw Error('Complétez le BL, ses dates, son montant net et les articles.');if(validate&&b.received&&lines.some(l=>!l.lot||!l.peremption))throw Error('Lot et péremption requis pour chaque ligne reçue.');if(validate&&Number(b.remise)!==8&&!b.exception_reason)throw Error('La remise de 8 % manque. Indiquez une observation avant de valider.');}
  else if(current.kind==='CLIENT_INVOICE'){b.lines=lines;if(validate&&(!b.entity||!lines.length||lines.some(l=>!l.product_id||!(+l.quantity>0)||!(+l.unit_price>=0))))throw Error('Choisissez la structure et complétez les articles, quantités et prix.');b.amount=Math.round(lines.reduce((s,l)=>s+Number(l.quantity)*Number(l.unit_price),0));if(validate&&(!Number.isSafeInteger(b.amount)||b.amount<=0||b.amount>999999999999))throw Error('Montant total positif en FCFA requis.');}
  else if(validate&&(!Number.isSafeInteger(b.amount)||b.amount<=0||!b.collector||(current.kind==='CLIENT_RECEIPT'?(!b.entity||!b.payer):!b.external_reference)))throw Error('Complétez le montant entier, la structure ou référence, et les noms.');
  if(validate&&(!b.day||b.day>today()))throw Error('Date incorrecte ou future.');return b;
 }
 async function save(validate){
  if(!current)return;if(current.kind==='CLIENT_INVOICE'&&[...$('lines').querySelectorAll('[data-k="product_id"]')].some(i=>i.value&&!productFor(i.value)))throw Error('Vérifiez les médicaments du programme sélectionné avant l’enregistrement.');
  const c={...current},body=collect(validate);if(validate&&!confirm('Confirmer ce document ? Il sera conservé et transmis sans modification automatique.'))return;
  await mutate(s=>{const old=s.documents.find(d=>d.id===c.id);if(old&&old.status!=='DRAFT'&&!c.receiveMode)throw Error('Cette pièce est déjà en attente ou validée.');const row={id:c.id,kind:c.kind,body,status:validate?'QUEUED':'DRAFT',receiveMode:c.receiveMode};if(old)Object.assign(old,row);else s.documents.push(row)});
  current=null;$('editor').hidden=true;render();msg(validate?'Document enregistré sur cet appareil. Envoi automatique dès que possible.':'Brouillon enregistré sur cet appareil.');if(validate)void sync();if(titles[requestedKind]){edit({kind:requestedKind});requestedKind=null}
 }
 $('draft').onclick=run(()=>save(false));$('validate').onclick=run(()=>save(true));
 const money=n=>fmt(Number.isFinite(Number(n))?Number(n):0);
 const prettyDay=day=>/^\d{4}-\d{2}-\d{2}$/.test(day||'')?day.slice(8)+'/'+day.slice(5,7)+'/'+day.slice(0,4):'À renseigner';
 function documentMarkup(d,preview=false){
  const b=d.result?.body||d.body,invoice=d.kind==='CLIENT_INVOICE',supplier=d.kind==='SUPPLIER_INVOICE',isInvoice=invoice||supplier,official=d.result?.number;
  const party=b.structure||data.context.entities.find(e=>e.id===b.entity)?.name||(d.kind.startsWith('CLIENT')?'Structure à renseigner':'NPSP');
  const amount=d.result?.amount??(supplier?b.net:b.amount),reference=official||(!preview?'PROV-'+d.id:'Après validation'),pending=preview||!official;
  const title=supplier?'Fiche de facture / BL NPSP':d.kind==='SUPPLIER_PAYMENT'?'Bordereau de versement NPSP':titles[d.kind];
  const row=(label,value)=>value?`<div class="doc-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`:'';
  const values=supplier?b.lignes:b.lines;
  const lines=values?.map(l=>{const p=data.context.products.find(p=>p.id===l.product_id),qty=l[supplier?'quantite':'quantity'],price=l[supplier?'prix_achat':'unit_price'];return `<tr><td>${esc(l.name||l.designation||p?.name||'Article à renseigner')}${l.lot?'<small>Lot : '+esc(l.lot)+'</small>':''}${l.peremption?'<small>DLC : '+esc(prettyDay(l.peremption))+'</small>':''}</td><td>${esc(qty||'—')}</td><td>${esc(money(price))}</td><td>${esc(money(Number(qty)*Number(price)))}</td></tr>`}).join('');
  const state=supplier?'Fiche interne · document fournisseur':preview?'APERÇU · NON VALIDÉ':pending?'PROVISOIRE · En attente de réception par le serveur':'Document enregistré';
  const total=`<div class="doc-total"><span>${isInvoice?'Total net':'Montant du versement'}</span><strong>${esc(money(amount))}</strong></div>`;
  return `<article class="document-sheet ${isInvoice?'invoice-sheet':'receipt-sheet'}"><div class="doc-brand"><span class="doc-mark">DS</span><div><strong>District sanitaire de Toumodi</strong><small>Pharmacie du district</small></div></div><div class="doc-heading"><span class="doc-state ${pending?'provisional':''}">${esc(state)}</span><h2>${esc(title)}</h2><p>${esc(supplier?b.fac||b.bl||'Référence fournisseur à renseigner':reference)}</p></div>${!isInvoice?total:''}<div class="doc-info">${row('Date',prettyDay(b.day||b.date_fac||b.date_bl))}${row(invoice?'Facturé à':supplier?'Fournisseur':'Compte',party)}${supplier?row('Bon de livraison',b.bl)+row('Facture',b.fac):''}${!supplier?row('Compte',b.fund==='CMU'?'CMU':d.kind.startsWith('CLIENT')?'Recouvrables':''):''}${!isInvoice?row('Versant',b.payer)+row(d.kind==='SUPPLIER_PAYMENT'?'Bénéficiaire':'Collecteur',b.collector):''}${row('Référence transaction',b.external_reference)}${row('Repère facture',b.invoice_reference)}</div>${lines?'<div class="doc-lines"><table><thead><tr><th>Article / lot</th><th>Qté</th><th>Prix unitaire</th><th>Total</th></tr></thead><tbody>'+lines+'</tbody></table></div>':''}${supplier?'<div class="doc-info">'+row('Total brut',money(b.brut))+row('Remise',String(b.remise??'—')+' %')+'</div>':''}${isInvoice?total:''}${b.memo||b.exception_reason?'<div class="doc-note"><span>'+esc(isInvoice?'Observations':'Objet du versement')+'</span><p>'+esc(b.memo||b.exception_reason)+'</p></div>':''}${!isInvoice?'<p class="doc-allocation">'+(b.invoice_reference?'Référence de facture indicative.':'Versement libre · aucune facture requise.')+'</p>':''}<div class="doc-signatures"><span>${isInvoice?'Établi par':'Signature du versant'}<br><br>________________</span><span>${isInvoice?'Visa / réception':d.kind==='SUPPLIER_PAYMENT'?'Visa du bénéficiaire':'Signature du collecteur'}<br><br>________________</span></div><p class="doc-footnote">${supplier?'Fiche interne de suivi, à conserver avec la facture originale.':d.kind==='SUPPLIER_PAYMENT'?'Établi par le district. À conserver avec le justificatif du fournisseur.':invoice?'Ce document ne constitue pas une preuve de paiement.':'Reçu établi par la pharmacie du district.'}${!preview?'<br>Identifiant : '+esc(d.id):''}</p></article>`;
 }
 function renderPreview(){if(!current||!data)return;$('document-preview').innerHTML=documentMarkup({id:current.id,kind:current.kind,body:collect(false)},true)}
 $('editor').addEventListener('input',renderPreview);$('editor').addEventListener('change',renderPreview);
 function printDocument(d){
  if(!d||!data)return;const a4=d.kind==='CLIENT_INVOICE'||$('paper').value==='A4';
  $('print-area').className=a4?'print-a4':'print-ticket';$('print-area').innerHTML=documentMarkup(d);$('print-area').style.setProperty('--paper',a4?'180mm':$('paper').value==='58'?'50mm':'72mm');window.print();
 }
 const readFile=file=>new Promise((resolve,reject)=>{if(!file||file.size>8*1024*1024)return reject(Error('Choisissez un PDF ou une image de moins de 8 Mo.'));const r=new FileReader();r.onload=()=>resolve({type:file.type||'application/pdf',data:r.result.split(',')[1]});r.onerror=()=>reject(Error('Fichier illisible.'));r.readAsDataURL(file)});
 async function readAI(file,document_type){if(!navigator.onLine)throw Error('La lecture IA nécessite Internet. La saisie manuelle fonctionne hors connexion.');msg('Lecture IA en cours…');return api('accounts/npsp/ia',{...await readFile(file),document_type})}
 function fillAI(f){for(const [k] of HEAD)head(k).value=f[k]??(k==='programme'?'Recouvrables':'');$('lines').replaceChildren();(f.lignes||[]).forEach(l=>{const candidates=data.context.products.filter(p=>p.cip===l.code&&p.program_name===(f.programme||'Recouvrables'));addLine({...l,product_id:candidates.length===1?candidates[0].id:'',prix_vente:l.prix_vente??(candidates.length===1?candidates[0].unit_price_fcfa:'')})});checkLines();msg('Lecture proposée : vérifiez les dates, lots, conditionnements et montants avec le document.'+(f.incertitudes?.length?' Incertitudes : '+f.incertitudes.join(' ; '):''));}
 $('ai-read').onclick=run(async()=>{$('ai-read').disabled=true;try{const r=await readAI($('ai-file').files[0],'invoice');aiInvoices=r.factures;$('ai-choice').innerHTML=aiInvoices.map((f,i)=>`<option value="${i}">${esc(f.bl||'BL à vérifier')} · ${esc(fmt(f.net))}</option>`).join('');fillAI(aiInvoices[0])}finally{$('ai-read').disabled=false}});
 $('ai-choice').onchange=()=>{if(confirm('Remplacer les lignes affichées par ce BL ? Pensez à enregistrer le BL en cours.'))fillAI(aiInvoices[Number($('ai-choice').value)])};
 $('statement-open').onclick=()=>{$('statement').hidden=false;$('statement-day').value=today();renderNavigation();$('statement').scrollIntoView()};$('statement-close').onclick=()=>{$('statement').hidden=true;renderNavigation()};
 $('statement-read').onclick=run(async()=>{$('statement-read').disabled=true;try{const r=await readAI($('statement-file').files[0],'statement');$('statement-json').value=JSON.stringify(r.releve,null,2);$('statement-day').value=r.releve.date||today();statementId=crypto.randomUUID();$('statement-confirm').checked=false;msg('Vérifiez toutes les lignes et les totaux avant import.')}finally{$('statement-read').disabled=false}});
 $('statement-save').onclick=run(async()=>{if(!$('statement-confirm').checked)throw Error('Vérifiez puis confirmez le relevé.');const r=JSON.parse($('statement-json').value);const result=await api('accounts/npsp/statements',{...r,id:statementId,day:$('statement-day').value,confirmed:true});msg(result.added+' écriture(s) ajoutée(s), pièces déjà présentes conservées.');await sync()});
 $('export').onclick=()=>{if(!data)return;const file=new Blob([JSON.stringify({format:'Toumodi-facturation-export-v1',date:new Date().toISOString(),documents:data.documents},null,2)],{type:'application/json'}),url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download='Facturation-Toumodi-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);msg('Sauvegarde exportée sans mot de passe ni clé API. Conservez ce fichier dans un emplacement privé.');};
 addEventListener('beforeunload',e=>{if(current){e.preventDefault();e.returnValue=''}});addEventListener('beforeinstallprompt',e=>{e.preventDefault();installer=e;$('install').hidden=false});$('install').onclick=async()=>{await installer?.prompt();installer=null;$('install').hidden=true};
 if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>msg('Installation hors connexion indisponible. Vérifiez la connexion et rechargez la page.',true));accounts().catch(()=>{});
 run(()=>start('session'))();
 addEventListener('pageshow',e=>{if(e.persisted&&data){let a;try{a=JSON.parse(sessionStorage.getItem(sessionKey))}catch{}if(a?.token!==data.auth.token)location.reload()}});
})();
