(() => {
 const el=id=>document.getElementById('stock-info-'+id);
 const date=v=>v?v.slice(0,10).split('-').reverse().join('/'):'—';
 const num=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:3}), qty=v=>v==null?'—':num.format(v);
 async function request(path,data){
  const headers={Authorization:'Bearer '+window.clinicalToken},options={headers};
  if(data){headers['Content-Type']='application/json';options.method='POST';options.body=JSON.stringify(data)}
  const r=await fetch('/api/stock-information'+path,options);if(r.status===401)window.sessionExpired?.();
  const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Chargement des informations mSupply impossible.');return d;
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
  const area=el('results');area.replaceChildren();const inv=d.inventory;
  el('status').textContent='Synchronisé le '+new Date(d.refreshedAt).toLocaleString('fr-FR')+' · '+
   (inv?'Dernier inventaire finalisé n° '+inv.stocktakeNumber+' du '+date(inv.stocktakeDate||inv.finalisedDatetime)+'.':'Aucun inventaire finalisé.');
  block(area,'Stock utilisable à la synchronisation',['Programme','Code','Médicament','Unité','Stock utilisable','Dernier inventaire'],
   (d.stock||[]).map(x=>[x.program,x.code,x.name,x.unit,qty(x.usable),x.counted==null?'—':qty(x.counted)]),
   'Aucun médicament géré par le logiciel trouvé dans le stock mSupply.');
  block(area,'Approvisionnements reçus et validés au district',['Réception','Fournisseur / origine','Référence','Programme','Code','Médicament','Quantité','Unité'],
   (d.inbound||[]).map(x=>[new Date(x.receivedAt||x.date).toLocaleString('fr-FR'),x.structure,x.reference,x.program,x.code,x.name,qty(x.quantity),x.unit]),
   'Aucune réception validée parmi les médicaments gérés pour cette période.');
  block(area,'Livraisons reçues par les structures',['Structure','Code','Médicament','Programme','Quantité reçue','Livré le','Reçu le','Référence'],
   (d.deliveries||[]).map(x=>[x.structure,x.code,x.name,x.program,qty(x.quantity),x.date?new Date(x.date).toLocaleString('fr-FR'):'—',x.receivedAt?new Date(x.receivedAt).toLocaleString('fr-FR'):'—',x.reference]),
   'Aucune livraison reçue par les structures référencées pour cette période.');
 }
 window.mountStockInformation=(host,structures,month)=>{
  host.innerHTML=`<h3>Informations sur les stocks</h3><form id="stock-info-form" class="district-filters" autocomplete="off">
   <label>Structure <select id="stock-info-structure"></select></label>
   <label>Mois d’activité <input id="stock-info-period" type="month" required></label>
   <label id="stock-info-user-label" hidden>Identifiant mSupply <input id="stock-info-user" maxlength="200" autocomplete="username"></label>
   <label id="stock-info-password-label" hidden>Mot de passe mSupply <input id="stock-info-password" type="password" maxlength="512" autocomplete="current-password"></label>
   <button id="stock-info-refresh" class="primary-action" type="submit">Synchroniser</button></form>
   <p id="stock-info-status" role="status"></p><div id="stock-info-results"></div><div class="table-scroll"><table id="stock-info-table"></table></div>`;
  const structure=el('structure'),period=el('period'),status=el('status'),username=el('user'),password=el('password'),button=el('refresh');
  structure.replaceChildren(...structures.map(s=>new Option(s.nom_entite,s.id)),new Option('District · magasin mSupply','district'));period.value=month;
  let generation=0;
  const reset=()=>{generation++;const district=structure.value==='district';el('user-label').hidden=el('password-label').hidden=!district;
   username.disabled=password.disabled=!district;username.required=password.required=district;password.value='';button.disabled=false;
   el('table').replaceChildren();el('results').replaceChildren();status.textContent=''};
  structure.onchange=period.onchange=reset;reset();
  el('form').onsubmit=async e=>{e.preventDefault();const n=++generation,district=structure.value==='district';if(!period.value){status.textContent='Sélectionnez un mois.';return}
   button.disabled=true;status.textContent='Synchronisation mSupply…';el('table').replaceChildren();el('results').replaceChildren();
   try{
    const params=new URLSearchParams({structure:structure.value,month:period.value});
    const data=district?await request('/district-full',{username:username.value,password:password.value,month:period.value}):await request('?'+params);
    if(n!==generation||!host.isConnected)return;
    if(district)renderDistrict(data);else{
     render(['Code','Produit','Programme','Disponible selon le rapport validé','Disponible selon la réquisition mSupply'],
      data.rows.map(x=>[x.code,x.product,x.programme,x.report?qty(x.report.quantity)+' · '+date(x.report.date):'—',
       x.requisition?qty(x.requisition.quantity)+' · n° '+x.requisition.number+' · '+date(x.requisition.date)+' · '+(x.requisition.status||''):'—']),el('table'));
     status.textContent=data.rows.length?'Rapport validé et réquisition mSupply affichés séparément.':'Aucun rapport validé ni réquisition mSupply associée pour ce mois.';
    }
   }catch(err){if(n===generation)status.textContent=err.message}
   finally{if(n===generation){password.value='';button.disabled=false}}
  };
 };
})();