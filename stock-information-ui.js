(() => {
 const el=id=>document.getElementById('stock-info-'+id);
 const date=v=>v?v.slice(0,10).split('-').reverse().join('/'):'—';
 const num=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:3}), qty=v=>v==null?'—':num.format(v);
 async function request(path,data){
  const headers={Authorization:'Bearer '+window.clinicalToken},options={headers};
  if(data){headers['Content-Type']='application/json';options.method='POST';options.body=JSON.stringify(data)}
  const r=await fetch('/api/stock-information'+path,options);
  const d=await r.json();
  if(r.status===401&&/^(Connexion requise|Session invalide|Session expirée)\./.test(d.error||''))window.sessionExpired?.();
  if(!r.ok||!d.ok)throw Error(d.error||'Chargement des informations mSupply impossible.');return d;
 }
 const toneCss={red:'background:#fde2e2;color:#9b1c1c',orange:'background:#ffedd5;color:#9a3412',yellow:'background:#fef3c7;color:#854d0e',green:'background:#dcfce7;color:#166534',blue:'background:#dbeafe;color:#1e40af',gray:'background:#e5e7eb;color:#374151',purple:'background:#f3e8ff;color:#6b21a8'};
 function stockStatus(x){
  const stock=Number(x.usable||0),cmm=x.cmm==null?null:Number(x.cmm),condition=Number(x.conditioningMonths||1),cover=x.coverageMonths==null?null:Number(x.coverageMonths);
  let label,color;
  if(stock<=0){label='Rupture';color='red'}
  else if(cmm==null){label='CMM manquante';color='gray'}
  else if(cmm<=0){label='Stock dormant · CMM nulle';color='gray'}
  else if(cover<=2){label='Commande urgente · risque de rupture';color='orange'}
  else if(cover<4){label='Sous-stock';color='yellow'}
  else if(cover>4){label='Surstock';color='blue'}
  else{label='Stock équilibré';color='green'}
  const result=[{label,color}];
  if(stock>0&&x.nearestExpiry){
   const months=(Date.parse(String(x.nearestExpiry).slice(0,10)+'T00:00:00Z')-Date.now())/(86400000*30.4375);
   if(months<=Math.max(condition,cover||0))result.push({label:'Risque de péremption · '+date(x.nearestExpiry),color:'purple'});
  }
  return result;
 }
 function render(headers,rows,table){
  table.replaceChildren();const head=table.createTHead().insertRow();
  headers.forEach(label=>{const th=document.createElement('th');th.scope='col';th.textContent=label;head.append(th)});
  const body=table.createTBody();rows.forEach(values=>{const tr=body.insertRow();values.forEach(v=>{const td=tr.insertCell();
   if(Array.isArray(v)){v.forEach(item=>{const badge=document.createElement('span');badge.textContent=item.label;badge.style.cssText='display:inline-block;margin:2px;padding:4px 7px;border-radius:999px;font-size:12px;font-weight:700;'+(toneCss[item.color]||toneCss.gray);td.append(badge)})}
   else td.textContent=v??'—';
  })});
 }
 function block(container,title,headers,rows,empty){
  const section=document.createElement('section'),h=document.createElement('h4'),wrap=document.createElement('div'),table=document.createElement('table');
  section.className='stock-info-block';h.textContent=title;wrap.className='table-scroll';wrap.append(table);section.append(h,wrap);container.append(section);
  if(rows.length)render(headers,rows,table);else{const p=document.createElement('p');p.textContent=empty;section.append(p)}
 }
 const inventoryStatus=x=>stockStatus({...x,usable:x.counted,coverageMonths:x.inventoryCoverageMonths,nearestExpiry:null});
 function downloadStockTable(data){
  const wb=XLSX.utils.book_new(),stock=(data.stock||[]).map(x=>({
   'Programme':x.program,'Code':x.code,'Médicament':x.name,'Unité':x.unit,
   'Conditionnement (mois)':x.conditioningMonths,'CMM':x.cmm==null?'':x.cmm,'Source CMM':x.cmmSource||'',
   'Stock disponible':x.available??'', 'SDU utilisable':x.usable,'MSD (mois)':x.coverageMonths==null?'':x.coverageMonths,
   'Interprétation':stockStatus(x).map(s=>s.label).join(' / '),'DLC la plus proche':x.nearestExpiry||'','Inventaire compté':x.counted??'','Date inventaire':x.inventoryDate||''
  }));
  const inventory=(data.inventoryLines||[]).map(x=>({'Programme':x.program,'Code':x.code,'Médicament':x.name,'Unité':x.unit,'Quantité comptée':x.counted??'','CMM':x.cmm??'','Source CMM':x.cmmSource||'','MSD du comptage':x.inventoryCoverageMonths??'','Interprétation':inventoryStatus(x).map(s=>s.label).join(' / '),'Présentation':x.presentation||'','Conditionnement':x.conditionnement||'','Groupe interchangeable':x.equivalence||'','Numéro inventaire':x.inventoryNumber||'','Date inventaire':x.inventoryDate||''}));
  const inbound=(data.inbound||[]).map(x=>({'Date réception':x.receivedAt||x.date,'Origine':x.structure,'Référence':x.reference,'Programme':x.program,'Code':x.code,'Médicament':x.name,'Quantité':x.quantity,'Unité':x.unit,'Statut':x.status}));
  const deliveries=(data.deliveries||[]).map(x=>({'Structure':x.structure,'Code structure':x.structureCode,'Programme':x.program,'Code médicament':x.code,'Médicament':x.name,'Quantité reçue':x.quantity,'Livré le':x.date,'Reçu le':x.receivedAt,'Référence':x.reference,'Statut':x.status}));
  const add=(name,rows)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(rows.length?rows:[{'Information':'Aucune donnée'}]),name);
  add('Dates par programme',(data.programDates||[]).map(x=>({'Programme':x.program,'Date inventaire':x.date||'Non trouvé'})));add('Stocks interprétés',stock);add('Inventaires par programme',inventory);add('Réceptions district',inbound);add('Livraisons structures',deliveries);
  XLSX.writeFile(wb,'mSupply-stocks-'+String(data.period||new Date().toISOString().slice(0,7))+'.xlsx');
 }
 function renderDistrict(d){
  const area=el('results');area.replaceChildren();const inv=d.inventory,dg=d.diagnostics||{};
  let summary='Synchronisé le '+new Date(d.refreshedAt).toLocaleString('fr-FR')+' · '+
   (inv?'Dernier inventaire finalisé n° '+inv.stocktakeNumber+' du '+date(inv.stocktakeDate||inv.finalisedDatetime)+'.':'Aucun inventaire finalisé.');
  if(inv&&dg.inventoryLineCount>0&&dg.inventoryMatchedLines===0)summary+=' Aucune ligne de cet inventaire ne correspond aux codes médicament enregistrés dans le logiciel.';
  else if(inv&&dg.inventoryMatchedLines>0&&dg.inventoryCountedLines===0)summary+=' Les médicaments correspondent, mais mSupply ne fournit aucune quantité comptée pour cet inventaire.';
  el('status').textContent='Données enregistrées le '+new Date(d.refreshedAt).toLocaleString('fr-FR')+' · '+(d.commonDate?'Date commune des cinq programmes '+date(d.commonDate):'Aucune date commune aux cinq programmes pour ce mois.');
  if(inv&&dg.inventoryLineCount>0&&dg.inventoryCountedLines===0){
   const note=document.createElement('p');note.textContent=summary;area.append(note);
  }
  block(area,'Dates des inventaires par programme',['Programme','Date du comptage'],(d.programDates||[]).map(x=>[x.program,x.date?date(x.date):'Inventaire non trouvé']),'Aucune date enregistrée.');
  const stocks=d.stock||[];
  const alertCounts={Rupture:0,Urgent:0,Sous:0,Sur:0,Dormant:0,Peremption:0,CMMManquante:0};
  for(const x of stocks)for(const s of stockStatus(x)){if(s.label==='Rupture')alertCounts.Rupture++;if(s.label==='CMM manquante')alertCounts.CMMManquante++;if(s.label.startsWith('Commande urgente'))alertCounts.Urgent++;if(s.label==='Sous-stock')alertCounts.Sous++;if(s.label==='Surstock')alertCounts.Sur++;if(s.label.startsWith('Stock dormant'))alertCounts.Dormant++;if(s.label.startsWith('Risque de péremption'))alertCounts.Peremption++;}
  const alertsSummary=document.createElement('p');alertsSummary.setAttribute('role','status');alertsSummary.style.cssText='padding:10px;border-radius:8px;background:#f3f4f6';
  const summaryText=[];
  for(const [key,label] of [['Rupture','Ruptures'],['Urgent','Commandes urgentes'],['Sous','Sous-stocks'],['Sur','Surstocks'],['Dormant','Stocks dormants'],['Peremption','Risques de péremption'],['CMMManquante','CMM manquantes']])if(alertCounts[key])summaryText.push(label+': '+alertCounts[key]);
  alertsSummary.textContent=(summaryText.length?'Alertes du stock mSupply : '+summaryText.join(' · '):'Aucune alerte de stock calculée.')+' MSD = stock utilisable ÷ CMM ; urgence à 2 mois ou moins, sous-stock sous 4 mois, surstock au-dessus de 4 mois. Le risque de péremption tient compte de la DLC proche et de la durée de conditionnement indivisible.';
  area.append(alertsSummary);
  const exportButton=document.createElement('button');exportButton.type='button';exportButton.className='primary-action';exportButton.textContent='Télécharger les tableaux mSupply (.xlsx)';exportButton.addEventListener('click',()=>downloadStockTable(d));area.append(exportButton);
  block(area,'État des stocks utilisables à la synchronisation',['Programme','Code','Médicament','Unité','Conditionnement (mois)','CMM','Source CMM','Stock disponible','Stock utilisable (SDU)','MSD (mois)','Interprétation','Dernier inventaire'],
   stocks.map(x=>[x.program,x.code,x.name,x.unit,qty(x.conditioningMonths),x.cmm==null?'Manquante':qty(x.cmm),x.cmmSource||'—',qty(x.available),qty(x.usable),x.coverageMonths==null?(x.cmm==null?'CMM manquante':'CMM nulle'):qty(x.coverageMonths),stockStatus(x),x.counted==null?'—':qty(x.counted)]),
   'Aucun médicament géré par le logiciel trouvé dans le stock mSupply.');
  block(area,'Inventaires finalisés par programme',['Programme','Code','Médicament','Unité','Quantité comptée','CMM','Source CMM','MSD du comptage','Interprétation','Date','Numéro'],
   (d.inventoryLines||[]).map(x=>[x.program,x.code,x.name,x.unit,qty(x.counted),qty(x.cmm),x.cmmSource||'—',qty(x.inventoryCoverageMonths),inventoryStatus(x),date(x.inventoryDate),x.inventoryNumber]),
   'Aucune ligne comptée dans le dernier inventaire validé.');
  block(area,'Approvisionnements reçus et validés au district',['Réception','Statut','Fournisseur / origine','Référence','Programme','Code','Médicament','Quantité','Unité'],
   (d.inbound||[]).map(x=>[new Date(x.receivedAt||x.date).toLocaleString('fr-FR'),x.status,x.structure,x.reference,x.program,x.code,x.name,qty(x.quantity),x.unit]),
   dg.inboundInvoiceCount>0&&dg.inboundMatchedLines===0?'mSupply a trouvé '+dg.inboundInvoiceCount+' réception(s), mais aucune ligne ne correspond aux codes médicament gérés par le logiciel. Vérifiez code1 à code5.':'Aucune réception validée parmi les médicaments gérés pour cette période.');
  block(area,'Livraisons reçues par les structures',['Structure','Code','Médicament','Programme','Quantité reçue','Livré le','Reçu le','Statut','Référence'],
   (d.deliveries||[]).map(x=>[x.structure,x.code,x.name,x.program,qty(x.quantity),x.date?new Date(x.date).toLocaleString('fr-FR'):'—',x.receivedAt?new Date(x.receivedAt).toLocaleString('fr-FR'):'—',x.status,x.reference]),
   dg.outboundInvoiceCount>0&&dg.outboundMatchedLines===0?'mSupply a trouvé '+dg.outboundInvoiceCount+' livraison(s), mais aucune ne correspond aux codes structures ou médicaments gérés par le logiciel. Vérifiez code_structure et code1 à code5.':'Aucune livraison reçue par les structures référencées pour cette période.');
 }
 window.mountStockInformation=(host,structures,month)=>{
  host.innerHTML=`<h3>Inventaires mSupply du district</h3><form id="stock-info-form" class="district-filters" autocomplete="off">
   <label>Périmètre <select id="stock-info-structure"><option value="district">District · magasin mSupply</option></select></label>
   <label>Mois d’activité <input id="stock-info-period" type="month" required></label>
   <label>Identifiant mSupply <input id="stock-info-user" maxlength="200" autocomplete="username" required></label>
   <label>Mot de passe mSupply <input id="stock-info-password" type="password" maxlength="512" autocomplete="current-password" required></label>
   <button id="stock-info-refresh" class="primary-action" type="submit">Actualiser depuis mSupply</button></form>
   <details id="stock-info-products"><summary>Fiches produits et équivalences</summary>
    <form id="stock-info-product-form" class="district-filters">
     <fieldset><legend>Produit à modifier</legend>
      <label>Programme <select id="stock-info-main-program"></select></label>
      <label>DCI <select id="stock-info-main-dci"></select></label>
      <label>Produit <select id="stock-info-main-product" required></select></label>
     </fieldset>
     <fieldset><legend>Informations du produit</legend>
      <label>Programme <select id="stock-info-program"></select></label>
      <label>DCI <input id="stock-info-dci" list="stock-info-dci-values" maxlength="160"><datalist id="stock-info-dci-values"></datalist></label>
      <label>Unité de comptage <input id="stock-info-unit" list="stock-info-unit-values" maxlength="160"><datalist id="stock-info-unit-values"></datalist></label>
      <label>Présentation <input id="stock-info-presentation" list="stock-info-presentation-values" maxlength="160"><datalist id="stock-info-presentation-values"></datalist></label>
      <label>Conditionnement <input id="stock-info-packing" list="stock-info-packing-values" maxlength="160"><datalist id="stock-info-packing-values"></datalist></label>
     </fieldset>
     <fieldset><legend>Produit lié pour la CMM</legend>
      <label>Type de lien <select id="stock-info-link-type">
       <option value="equivalent">Produit interchangeable</option>
       <option value="kit">Composant d’un kit</option>
      </select></label>
      <label id="stock-info-kit-quantity-label" hidden>Unités du composant par kit
       <input id="stock-info-kit-quantity" type="number" min="1" max="2147483647" step="1">
      </label>
      <label>Programme <select id="stock-info-donor-program"></select></label>
      <label>DCI <select id="stock-info-donor-dci"></select></label>
      <label>Produit <select id="stock-info-donor-product"></select></label>
      <p id="stock-info-donor-status"></p>
     </fieldset>
     <label>Groupe interchangeable <input id="stock-info-equivalence" maxlength="160" list="stock-info-groups"></label>
     <datalist id="stock-info-groups"></datalist>
     <button type="submit">Enregistrer la fiche</button>
    </form>
    <p>Utilisez le même nom de groupe pour les produits interchangeables du même programme et comptés dans la même unité.</p>
    <p id="stock-info-product-status" role="status"></p>
   </details>
   <p id="stock-info-status" role="status"></p><div id="stock-info-results"></div>`;
  const period=el('period'),status=el('status'),username=el('user'),password=el('password'),button=el('refresh');
  period.value=month;
  let products=[];
  const product=el('main-product'),donor=el('donor-product'),productNotice=el('product-status');
  const distinct=values=>[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr'));
  function options(select,label,choices,selected=select.value){
   select.replaceChildren(new Option(label,''),...choices);
   select.value=[...select.options].some(option=>option.value===selected)?selected:'';
  }
  function filterPicker(prefix,rows,selected){
   const program=el(prefix+'-program'),dci=el(prefix+'-dci'),select=el(prefix+'-product');
   options(program,'Tous les programmes',distinct(rows.map(row=>row.program)).map(value=>new Option(value,value)));
   const inProgram=rows.filter(row=>!program.value||row.program===program.value);
   options(dci,'Toutes les DCI',distinct(inProgram.map(row=>row.name)).map(value=>new Option(value,value)));
   const matching=inProgram.filter(row=>!dci.value||row.name===dci.value);
   options(select,prefix==='main'?'Choisir un produit':'Aucun produit lié',matching.map(row=>
    new Option([row.name,row.program,row.unit,...(row.codes||[])].filter(Boolean).join(' · '),row.id)),selected);
  }
  const linkType=el('link-type'),kitQuantity=el('kit-quantity');
  function fillDonor(){
   const row=products.find(item=>item.id===donor.value);
   const isKit=linkType.value==='kit';
   el('kit-quantity-label').hidden=!isKit;
   kitQuantity.disabled=!isKit;
   kitQuantity.required=isKit;
   donor.required=isKit;
   el('donor-status').textContent=row?[row.presentation,row.conditionnement,row.unit,'CMM propre '+qty(row.ownCmm)].filter(Boolean).join(' · '):'';
   if(row&&isKit&&kitQuantity.valueAsNumber>0){
    el('donor-status').textContent+=' · CMM calculée '+qty(row.ownCmm*kitQuantity.valueAsNumber)+' '+el('unit').value+'/mois';
   }
  }
  function filterDonors(selected=donor.value){
   const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
   const unit=normalize(el('unit').value);
   const program=el('program').value;
   const isKit=linkType.value==='kit';
   const rows=products.filter(row=>product.value&&row.id!==product.value&&row.ownCmm!=null
    &&program&&normalize(row.program)===normalize(program)&&unit&&normalize(row.unit)&&(isKit||normalize(row.unit)===unit));
   filterPicker('donor',rows,selected);
   fillDonor();
   if(product.value&&program&&!rows.length)el('donor-status').textContent='Aucun autre produit de '+program+(isKit?' avec une CMM propre et une unité renseignée.':' avec une CMM propre et la même unité de comptage.');
  }
  const fields={program:'program',dci:'name',unit:'unit',presentation:'presentation',packing:'conditionnement'};
  function fillProduct(){
   const row=products.find(item=>item.id===product.value);
   for(const [field,key] of Object.entries(fields))el(field).value=row?.[key]||'';
   el('equivalence').value=row?.equivalence||'';
   el('donor-program').value='';
   el('donor-dci').value='';
   linkType.value=row?.unitsPerKit!=null?'kit':'equivalent';
   kitQuantity.value=row?.unitsPerKit??'';
   filterDonors(row?.donorId||'');
   productNotice.textContent=row?[
    (row.codes||[]).join(' / '),'Conditionnement de gestion '+row.conditioningMonths+' mois','CMM '+qty(row.cmm),row.cmmSource
   ].filter(Boolean).join(' · '):'';
  }
  function filterProducts(){
   filterPicker('main',products);
   const programChoices=distinct(['PNLP','PNLS ARV-IO','PNLS-TRC','PNN','PNSME',...products.map(row=>row.program)]);
   options(el('program'),'Choisir un programme',programChoices.map(value=>new Option(value,value)));
   for(const [field,key] of Object.entries(fields)){
    if(field==='program')continue;
    el(field+'-values').replaceChildren(...distinct(products.map(row=>row[key])).map(value=>new Option(value,value)));
   }
   el('groups').replaceChildren(...distinct(products.map(row=>row.equivalence)).map(value=>new Option(value,value)));
   fillProduct();
  }
  for(const prefix of ['main','donor']){
   for(const level of ['program','dci'])el(prefix+'-'+level).onchange=()=>{
    if(level==='program')el(prefix+'-dci').value='';
    if(prefix==='donor')filterDonors();
    else{filterPicker('main',products);fillProduct();}
   };
  }
  donor.onchange=fillDonor;
  kitQuantity.oninput=fillDonor;
  linkType.onchange=()=>{el('donor-dci').value='';filterDonors('');};
  el('unit').onchange=()=>filterDonors();
  el('program').onchange=()=>{el('donor-dci').value='';filterDonors();};
  el('products').addEventListener('toggle',async()=>{
   if(!el('products').open||products.length)return;
   try{products=(await request('/products')).products;filterProducts();}
   catch(error){productNotice.textContent=error.message;}
  });
  product.onchange=fillProduct;

  el('product-form').onsubmit=async event=>{
   event.preventDefault();
   const button=event.submitter;
   button.disabled=true;
   try{
    products=(await request('/products',{id:product.value,presentation:el('presentation').value,
     conditionnement:el('packing').value,equivalence:el('equivalence').value,
     program:el('program').value,dci:el('dci').value,unit:el('unit').value,donorId:donor.value,unitsPerKit:linkType.value==='kit'?kitQuantity.valueAsNumber:null})).products;
    el('main-program').value='';
    el('main-dci').value='';
    filterProducts();
    productNotice.textContent+=' · Fiche enregistrée.';
    await loadSaved();
   }catch(error){productNotice.textContent=error.message;}
   finally{button.disabled=false;}
  };
  let generation=0;
  async function loadSaved(){
   const n=++generation;
   button.disabled=true;
   el('results').replaceChildren();
   status.textContent='Chargement des données enregistrées…';
   try{
    const {snapshot}=await request('/district-full?'+new URLSearchParams({month:period.value}));
    if(n!==generation||!host.isConnected)return;
    if(snapshot)renderDistrict(snapshot);
    else status.textContent='Aucune donnée enregistrée pour ce mois.';
   }catch(error){if(n===generation)status.textContent=error.message;}
   finally{if(n===generation)button.disabled=false;}
  }
  period.onchange=()=>{password.value='';loadSaved();};
  loadSaved();
  el('form').onsubmit=async e=>{
   e.preventDefault();const n=++generation;
   if(!period.value){status.textContent='Sélectionnez un mois.';return}
   button.disabled=true;status.textContent='Actualisation mSupply…';
   try{
    const data=await request('/district-full',{username:username.value,password:password.value,month:period.value});
    if(n!==generation||!host.isConnected)return;
    renderDistrict(data);
   }catch(err){if(n===generation)status.textContent=err.message}
   finally{if(n===generation){password.value='';button.disabled=false}}
  };
 };
})();

