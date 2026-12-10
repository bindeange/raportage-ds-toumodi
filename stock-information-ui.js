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
 function render(headers,rows,table){
  table.replaceChildren();const head=table.createTHead().insertRow();
  headers.forEach(label=>{const th=document.createElement('th');th.scope='col';th.textContent=label;head.append(th)});
  const body=table.createTBody();rows.forEach(values=>{const tr=body.insertRow();values.forEach(v=>tr.insertCell().textContent=v??'—')});
 }
 function block(container,title,headers,rows,empty){
  const section=document.createElement('section'),h=document.createElement('h4'),wrap=document.createElement('div'),table=document.createElement('table');
  section.className='stock-info-block';h.textContent=title;wrap.className='table-scroll';wrap.append(table);section.append(h,wrap);container.append(section);
  if(rows.length)render(headers,rows,table);else{const p=document.createElement('p');p.textContent=empty;section.append(p)}
 }
 function renderDistrict(d){
  const area=el('results');area.replaceChildren();const inv=d.inventory,dg=d.diagnostics||{};
  let summary='Synchronisé le '+new Date(d.refreshedAt).toLocaleString('fr-FR')+' · '+
   (inv?'Dernier inventaire finalisé n° '+inv.stocktakeNumber+' du '+date(inv.stocktakeDate||inv.finalisedDatetime)+'.':'Aucun inventaire finalisé.');
  if(inv&&dg.inventoryLineCount>0&&dg.inventoryMatchedLines===0)summary+=' Aucune ligne de cet inventaire ne correspond aux codes médicament enregistrés dans le logiciel.';
  else if(inv&&dg.inventoryMatchedLines>0&&dg.inventoryCountedLines===0)summary+=' Les médicaments correspondent, mais mSupply ne fournit aucune quantité comptée pour cet inventaire.';
  el('status').textContent=summary;
  block(area,'Stock utilisable à la synchronisation',['Programme','Code','Médicament','Unité','Stock utilisable'],
   (d.stock||[]).map(x=>[x.program,x.code,x.name,x.unit,qty(x.usable)]),
   'Aucun médicament géré par le logiciel trouvé dans le stock mSupply.');
  const inventoryTitle=inv?'Dernier inventaire finalisé n° '+inv.stocktakeNumber+' · '+date(inv.stocktakeDate||inv.finalisedDatetime):'Dernier inventaire finalisé';
  const inventoryEmpty=!inv?'Aucun inventaire finalisé trouvé dans mSupply.':
   dg.inventoryLineCount===0?'L’inventaire finalisé ne contient pas de lignes.':
   dg.inventoryMatchedLines===0?'L’inventaire existe, mais ses codes médicament ne correspondent pas aux médicaments du logiciel (code1 à code5).':
   'Aucune quantité comptée exploitable n’a été trouvée dans cet inventaire.';
  block(area,inventoryTitle,['Programme','Code','Médicament','Quantité comptée','Unité'],
   (d.inventoryLines||[]).map(x=>[x.program,x.code,x.name,qty(x.counted),x.unit]),
   inventoryEmpty);
  block(area,'Approvisionnements reçus et validés au district',['Réception','Statut','Fournisseur / origine','Référence','Programme','Code','Médicament','Quantité','Unité'],
   (d.inbound||[]).map(x=>[new Date(x.receivedAt||x.date).toLocaleString('fr-FR'),x.status,x.structure,x.reference,x.program,x.code,x.name,qty(x.quantity),x.unit]),
   dg.inboundInvoiceCount>0&&dg.inboundMatchedLines===0?'mSupply a trouvé '+dg.inboundInvoiceCount+' réception(s), mais aucune ligne ne correspond aux codes médicament gérés par le logiciel. Vérifiez code1 à code5.':'Aucune réception validée parmi les médicaments gérés pour cette période.');
  block(area,'Livraisons reçues par les structures',['Structure','Code','Médicament','Programme','Quantité reçue','Livré le','Reçu le','Statut','Référence'],
   (d.deliveries||[]).map(x=>[x.structure,x.code,x.name,x.program,qty(x.quantity),x.date?new Date(x.date).toLocaleString('fr-FR'):'—',x.receivedAt?new Date(x.receivedAt).toLocaleString('fr-FR'):'—',x.status,x.reference]),
   dg.outboundInvoiceCount>0&&dg.outboundMatchedLines===0?'mSupply a trouvé '+dg.outboundInvoiceCount+' livraison(s), mais aucune ne correspond aux codes structures ou médicaments gérés par le logiciel. Vérifiez code_structure et code1 à code5.':'Aucune livraison reçue par les structures référencées pour cette période.');
 }
 window.mountStockInformation=(host,structures,month)=>{
  host.innerHTML=`<h3>Informations mSupply du district</h3><form id="stock-info-form" class="district-filters" autocomplete="off">
   <label>Périmètre <select id="stock-info-structure"><option value="district">District · magasin mSupply</option></select></label>
   <label>Mois d’activité <input id="stock-info-period" type="month" required></label>
   <label>Identifiant mSupply <input id="stock-info-user" maxlength="200" autocomplete="username" required></label>
   <label>Mot de passe mSupply <input id="stock-info-password" type="password" maxlength="512" autocomplete="current-password" required></label>
   <button id="stock-info-refresh" class="primary-action" type="submit">Synchroniser</button></form>
   <p id="stock-info-status" role="status"></p><div id="stock-info-results"></div>`;
  const period=el('period'),status=el('status'),username=el('user'),password=el('password'),button=el('refresh');
  period.value=month;
  let generation=0;
  period.onchange=()=>{generation++;password.value='';el('results').replaceChildren();status.textContent=''};
  el('form').onsubmit=async e=>{
   e.preventDefault();const n=++generation;
   if(!period.value){status.textContent='Sélectionnez un mois.';return}
   button.disabled=true;status.textContent='Synchronisation mSupply…';el('results').replaceChildren();
   try{
    const data=await request('/district-full',{username:username.value,password:password.value,month:period.value});
    if(n!==generation||!host.isConnected)return;
    renderDistrict(data);
   }catch(err){if(n===generation)status.textContent=err.message}
   finally{if(n===generation){password.value='';button.disabled=false}}
  };
 };
})();