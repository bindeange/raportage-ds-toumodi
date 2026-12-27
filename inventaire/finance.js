(function(){
'use strict';
const $=id=>document.getElementById(id),key='toumodi_inventory_auth';
const base='/accounts/dashboard',today=new Date().toISOString().slice(0,10);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>v==null?'Non renseigné':Number(v).toLocaleString('fr-FR',{maximumFractionDigits:2});
const date=v=>v?v.slice(0,10).split('-').reverse().join('/'):'Non daté';
const destination=v=>({SUPPLIER:'Fournisseur',BANK:'Banque'}[v]||'À qualifier');
let serial=0,data=null,selected=null,saving=false;
$('finance-from').value=today.slice(0,8)+'01';$('finance-to').value=today;
for(const id of ['finance-from','finance-to','finance-remit-day'])$(id).max=today;
async function request(path,body){
 const session=sessionStorage.getItem(key),auth=JSON.parse(session||'null');
 if(auth?.user?.role!=='ADMIN')throw Error('Connexion au district requise.');
 const res=await fetch('/api/inventory'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.token},body:body?JSON.stringify(body):undefined});
 const result=await res.json().catch(()=>({}));
 if(sessionStorage.getItem(key)!==session)throw Error('Session modifiée.');
 if(!res.ok||result.ok===false)throw Error(result.error||'Situation financière indisponible.');
 return result;
}
function clear(){
 serial++;data=null;selected=null;$('finance-results').hidden=true;$('finance-export').disabled=true;
 for(const id of ['npsp-dashboard-rate','npsp-dashboard-debt','npsp-dashboard-date'])if($(id))$(id).textContent='—';
 $('finance-metrics').replaceChildren();$('finance-structures').replaceChildren();$('finance-transfers').replaceChildren();
 $('finance-status').textContent='';$('finance-remit-dialog').close();$('finance-remit-form').reset();
}
function render(){
 const {totals:t,coverage:c}=data,n=c.expected;
 const cards=[['Somme des stocks théoriques',t.theoretical,c.theoretical+'/'+n+' comptes renseignés · à fin de période','theory'],
  ['Total dû au district',t.due,c.due+'/'+n+' comptes · stock théorique + dette − avoir','updated-stock'],
  ['Valeur des derniers stocks physiques',t.physical,c.physical+'/'+n+' ESPC · derniers inventaires connus','stock'],
  ['Versements des structures',t.payments,'Encaissements de la période','paid'],
  ['Versements au fournisseur',t.supplier,c.unqualified?c.unqualified+' remise(s) à qualifier, hors total':'Remises fournisseur de la période','supplier'],
  ['Somme des dettes',t.debt,c.reconciled+'/'+n+' ESPC rapprochés · après versements','debt'],
  ['Somme des avoirs',t.credit,c.reconciled+'/'+n+' ESPC rapprochés · après versements','credit']];
 $('finance-metrics').innerHTML=cards.map(([name,value,hint,tone])=>'<article class="finance-metric '+tone+'"><span>'+name+'</span><strong>'+fmt(value)+' <small>FCFA</small></strong><p>'+hint+'</p></article>').join('');
 $('finance-structures').innerHTML=data.structures.map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+date(r.day)+(r.older?'<small class="finance-older">Antérieur à la période</small>':'')+'</td>'+[r.physical,r.theoretical,r.due,r.payments,r.debt,r.credit].map(v=>'<td class="finance-number">'+fmt(v)+'</td>').join('')+'<td><a href="comptabilite.html?entity='+encodeURIComponent(r.id)+'&year='+data.to.slice(0,4)+'#rapprochement">Détail →</a></td></tr>').join('')||'<tr><td colspan="9">Aucune structure.</td></tr>';
 $('finance-transfers').innerHTML=data.transfers.map((r,i)=>'<tr><td>'+date(r.day)+'</td><td>'+esc(r.structure)+'</td><td>'+esc(r.recipient)+'</td><td>'+esc(r.reference)+'</td><td>'+destination(r.destination)+'</td><td class="finance-number">'+fmt(r.amount)+'</td><td><button type="button" data-transfer="'+i+'">'+(!r.day||r.destination==='UNSPECIFIED'?'Qualifier':'Modifier')+'</button></td></tr>').join('')||'<tr><td colspan="7">Aucune remise sur la période ni remise à qualifier.</td></tr>';
 $('finance-transfers').querySelectorAll('button').forEach(b=>b.onclick=()=>openTransfer(data.transfers[Number(b.dataset.transfer)]));
 const partial=c.physical<n||c.due<n||c.theoretical<n||c.reconciled<n||c.unqualified;
 $('finance-status').textContent=(partial?'Synthèse partielle · ':'')+data.district.name+' · du '+date(data.from)+' au '+date(data.to)+' · '+c.physical+'/'+n+' ESPC avec stock valorisé'+(c.older?' · '+c.older+' inventaire(s) antérieur(s) à la période':'')+(c.unqualified?' · '+c.unqualified+' remise(s) sans date ou destination, toutes périodes':'')+'.';
 $('finance-results').hidden=false;$('finance-export').disabled=false;
}
async function load(){
 const turn=++serial;data=null;$('finance-results').hidden=true;$('finance-export').disabled=true;$('finance-metrics').replaceChildren();
 $('finance-status').textContent='Chargement de la situation financière…';
 try{
  const params=new URLSearchParams({district:$('finance-district').value,from:$('finance-from').value,to:$('finance-to').value});
  const result=await request(base+'?'+params);
  if(turn!==serial)return;
  if(!result.totals||!result.coverage||!Array.isArray(result.structures))throw Error('Situation financière indisponible.');
  data=result;render();
  if($('npsp-dashboard-rate'))try{const supplier=await request('/accounts/district?day='+encodeURIComponent(data.to));if(turn!==serial)return;const s=supplier.summary;$('npsp-dashboard-rate').textContent=s.rate==null?'Non calculable':fmt(s.rate)+' %';$('npsp-dashboard-debt').textContent=fmt(s.balance)+' FCFA';$('npsp-dashboard-date').textContent='au '+date(s.asOf);}catch{if(turn===serial){$('npsp-dashboard-rate').textContent='Indisponible';$('npsp-dashboard-debt').textContent='Indisponible'}}
 }catch(e){if(turn===serial)$('finance-status').textContent=e.message==='Failed to fetch'?'Situation financière indisponible hors ligne.':e.message}
}
function openTransfer(row){
 selected=row;$('finance-remit-form').reset();$('finance-remit-label').textContent=row.structure+' · '+row.reference+' · '+fmt(row.amount)+' FCFA → '+row.recipient;
 $('finance-remit-destination').value=['BANK','SUPPLIER'].includes(row.destination)?row.destination:'';
 $('finance-remit-day').value=row.day||'';$('finance-remit-day').min=[row.receipt_day,row.district_day].filter(Boolean).sort().pop()||'';
 $('finance-remit-reason').value='Qualification de la remise';$('finance-remit-error').textContent='';$('finance-remit-dialog').showModal();
}
$('finance-remit-form').onsubmit=async e=>{
 e.preventDefault();if(!selected||saving)return;saving=true;$('finance-remit-save').disabled=true;
 try{
  await request(base+'/remittance',{entity:selected.entity_id,payment:selected.payment,revision:selected.revision,day:$('finance-remit-day').value,destination:$('finance-remit-destination').value,reason:$('finance-remit-reason').value.trim()});
  $('finance-remit-dialog').close();selected=null;await load();
 }catch(err){$('finance-remit-error').textContent=err.message}
 finally{saving=false;$('finance-remit-save').disabled=false}
};
$('finance-remit-cancel').onclick=()=>{if(!saving){$('finance-remit-dialog').close();selected=null}};
$('finance-filters').onsubmit=e=>{e.preventDefault();load()};
for(const id of ['finance-district','finance-from','finance-to'])$(id).onchange=load;
$('finance-export').onclick=()=>{
 if(!data)return;
 const book=XLSX.utils.book_new(),add=(name,rows)=>XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
 add('Synthese',[['District',data.district.name],['Début',data.from],['Fin',data.to],['Programme','Recouvrables (MI)'],['Indicateur','FCFA'],['Stock physique connu',data.totals.physical],['Total dû au district',data.totals.due],['Versements structures',data.totals.payments],['Versements fournisseur confirmés',data.totals.supplier],['Stock théorique à la clôture',data.totals.theoretical],['Dettes actuelles',data.totals.debt],['Avoirs actuels',data.totals.credit],['ESPC attendus',data.coverage.expected],['Stocks renseignés',data.coverage.physical],['Stocks physiques actualisés renseignés',data.coverage.physical_updated],['Comptes renseignés',data.coverage.theoretical],['ESPC rapprochés',data.coverage.reconciled],['Remises à qualifier',data.coverage.unqualified]]);
 add('ESPC',[['Structure','Date inventaire','Stock physique connu FCFA','Théorique à fin de période FCFA','Total dû FCFA','Versements période FCFA','Dette actuelle FCFA','Avoir actuel FCFA','Inventaire antérieur à la période'],...data.structures.map(r=>[r.name,r.day,r.physical,r.theoretical,r.due,r.payments,r.debt,r.credit,r.older?'Oui':'Non'])]);
 add('Remises',[['Date effective','ESPC origine','Bénéficiaire','Bordereau','Destination','Montant FCFA'],...data.transfers.map(r=>[r.day,r.structure,r.recipient,r.reference,destination(r.destination),r.amount])]);
 XLSX.writeFile(book,'Situation-financiere-Toumodi-'+data.from+'-'+data.to+'.xlsx');
};
window.loadInventoryFinance=load;window.clearInventoryFinance=clear;
if(sessionStorage.getItem(key))load();
})();

