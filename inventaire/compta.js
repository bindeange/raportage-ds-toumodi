'use strict';
(()=>{
const $=id=>document.getElementById(id),base='/api/inventory/accounts',key='toumodi_inventory_auth';
const today=new Date().toISOString().slice(0,10),year=Number(today.slice(0,4));
const funds={MI:'Médicaments et intrants',CMU:'CMU',ALL:'Ensemble'};
const kinds={ORDER:'Commande / achat',PAYMENT:'Versement',SALE:'Vente',OPEN_D:'Solde initial débiteur',OPEN_C:'Solde initial créditeur'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>v==null?'Non calculée':Number(v).toLocaleString('fr-FR',{maximumFractionDigits:2}),date=d=>d.slice(0,10).split('-').reverse().join('/');
const options=list=>list.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name)+'</option>').join('');
let auth,data,entities=[],seq=0,page='balance',exports=[],selected=null,saving=false;
try{auth=JSON.parse(sessionStorage.getItem(key))}catch{}
$('year').innerHTML=Array.from({length:year-1999},(_,i)=>'<option>'+(year-i)+'</option>').join('');
const tell=(s='',bad=false)=>{$('notice').textContent=s;$('notice').hidden=!s;$('notice').className=bad?'bad':''};
async function request(path,payload){
 const res=await fetch(path,{method:payload?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth.token}:{})},body:payload?JSON.stringify(payload):undefined,cache:'no-store'});
 const d=await res.json().catch(()=>({}));
 if(res.status===401&&auth)exit();
 if(!res.ok||!d.ok)throw Error(d.error||'Réponse du serveur indisponible.');
 return d;
}
function exit(){sessionStorage.removeItem(key);location.replace(location.pathname)}
$('logout').onclick=exit;
async function signIn(){
 $('login-card').hidden=false;
 try{const b=await request('/api/clinical/bootstrap');$('account').innerHTML='<option value="">Choisir un compte</option>'+options(b.structures.map(x=>({id:x.id,name:x.nom_entite})))}catch(e){$('loginError').textContent=e.message}
}
$('sign').onsubmit=async e=>{
 e.preventDefault();
 try{
 const d=await request('/api/clinical/login',{id:Number($('account').value),password:$('pass').value});$('pass').value='';
 auth={token:d.token,user:{role:d.user.role,nom_entite:d.user.nom_entite}};sessionStorage.setItem(key,JSON.stringify(auth));await start();
 }catch(err){$('loginError').textContent=err.message}
};
function controls(){
 $('heading').textContent=data.admin?'Comptabilité des structures':'Ma balance';
 document.querySelectorAll('[data-admin]').forEach(el=>el.hidden=!data.admin);
 $('who').textContent=auth.user.nom_entite||'';
 $('app').hidden=false;$('login-card').hidden=true;
}
async function start(){
 $('login-card').hidden=true;
 $('app').hidden=false;
 document.querySelectorAll('[data-admin]').forEach(el=>el.hidden=true);
 await load(true);
}
function choosePage(){
 const key=location.hash.slice(1);
 page=(data?.admin?['journal','ventes','valeurs']:['journal']).includes(key)?key:'balance';
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+page));
}
async function load(initial=false,success=''){
 const serial=++seq;
 $('results').hidden=true;$('export').disabled=true;$('add').disabled=true;
 tell('Chargement des écritures…');
 try{
 const year=$('year').value,id=initial?'':$('entity').value;
 const d=await request(base+'?year='+year+(id?'&entity='+encodeURIComponent(id):''));
 if(serial!==seq)return;
 data=d;
 if(!id){
  entities=d.entities;
  $('entity').innerHTML='<option value="">Toutes les structures</option>'+options(entities);
  $('target').innerHTML='<option value="">Choisir une structure</option>'+options(entities);
 }
 controls();choosePage();$('search').value='';render();$('results').hidden=false;$('add').disabled=false;tell(success);
 }catch(e){if(serial===seq){data=null;tell(e.message,true)}}
}
const current=()=>data.entities[0];
const adminAll=()=>data.admin&&!$('entity').value;
const choices=()=>$('fund').value==='ALL'?['MI','CMU']:[$('fund').value];
const total=items=>{
 const a={opening:0,orders:0,payments:0,balance:0,sales:0,costs:0,missing:0};
 for(const f of items)for(const k in a)a[k]+=Number(f[k]||0);
 a.margin=a.missing?null:a.sales-a.costs;return a
};
const totals=e=>total(choices().map(f=>e.funds[f]));
function cards(a){
 const list=page==='ventes'?[['Chiffre d’affaires',a.sales,'Ventes enregistrées'],['Achats',a.orders,'Commandes débitées'],['Marge brute',a.margin,a.missing?a.missing+' vente(s) sans coût':'Ventes moins coût des sorties'],['Coût des ventes',a.missing?null:a.costs,'Produits vendus']]:
 [['Commandes',a.orders,'Débits de l’exercice'],['Versements',a.payments,'Crédits de l’exercice'],['Stock théorique',a.balance,'Solde à la fin de la période'],['Solde d’ouverture',a.opening,'Report antérieur inclus']];
 $('metrics').innerHTML=list.map(([name,v,sub],i)=>'<div class="metric" style="--tone:'+['#4484c7','#02a682','#82e7cf','#9461be'][i]+'"><span>'+name+'</span><strong>'+fmt(v)+'</strong><em>'+(v==null?'':'FCFA · ')+esc(sub)+'</em></div>').join('');
}
function button(text,fn){return {text,fn}}
function table(name,cols,rows,summary){
 const q=$('search').value.toLocaleLowerCase('fr').trim();
 const filtered=rows.filter(row=>!q||row.some(c=>typeof c==='string'&&c.toLocaleLowerCase('fr').includes(q)));
 const section=document.createElement('div');const numeric=cols.map(x=>x.startsWith('#'));
 const labels=cols.map(x=>x.replace(/^#/,''));
 const actions=[];
 const tr=(row,cls='')=>'<tr class="'+cls+'">'+row.map((c,i)=>{
 let v;
 if(c&&typeof c==='object'){actions.push(c.fn);v='<button>'+esc(c.text)+'</button>'}
 else v=esc(c==null?'—':numeric[i]?fmt(c):c);
 return '<td class="'+(numeric[i]?'n':'')+'">'+v+'</td>';
 }).join('')+'</tr>';
 const lines=filtered.map(r=>tr(r)).join('');
 section.innerHTML='<h3>'+esc(name)+' · '+filtered.length+'</h3><div class="tw"><table><thead><tr>'+labels.map((c,i)=>'<th class="'+(numeric[i]?'n':'')+'">'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+(lines||'<tr><td colspan="'+cols.length+'" class="empty">Aucune ligne pour cette sélection.</td></tr>')+(summary&&!q?tr(summary,'sum'):'')+'</tbody></table></div>';
 section.querySelectorAll('button').forEach((b,i)=>b.onclick=actions[i]);$('tables').append(section);
 const keep=labels.map((l,i)=>l?i:-1).filter(i=>i>=0);
 exports.push({name,rows:[labels,...filtered,...(summary&&!q?[summary]:[])].map(r=>keep.map(i=>typeof r[i]==='object'?'':r[i]))});
}
function openEntity(id){$('entity').value=id;load()}
function summaryTable(){
 const sales=page==='ventes',all=adminAll();
 const fields=sales?['#Achats','#Ventes / CA','#Coût des ventes','#Marge brute']:['#Ouverture','#Commandes','#Versements','#Stock théorique'];
 const amounts=a=>sales?[a.orders,a.sales,a.missing?null:a.costs,a.margin]:[a.opening,a.orders,a.payments,a.balance];
 const rows=all?data.entities.map(e=>[e.name,...amounts(totals(e)),button('Ouvrir',()=>openEntity(e.id))]):choices().map(f=>[funds[f],...amounts(current().funds[f])]);
 const a=total(data.entities.map(totals));
 table(all?'Par structure':'Par programme',[all?'Structure':'Programme',...fields,...(all?['']:[])],rows,['Total',...amounts(a),...(all?['']:[])]);
}
function journal(sales){
 const entries=data.entries.filter(r=>choices().includes(r.fund)&&((r.kind==='SALE')===sales));
 const rows=entries.map(r=>{
  const sign=r.reversal?-1:1,v=Number(r.amount)*sign,d=['OPEN_D','ORDER'].includes(r.kind),cost=r.cost==null?null:Number(r.cost)*sign;
  const desc=(r.reversal?'Annulation · ':'')+kinds[r.kind]+(r.cancelled?' · annulée':'');
  return [date(r.day),funds[r.fund],r.reference,desc,r.memo,...(sales?[v,cost,cost==null?null:v-cost]:[d?v:0,d?0:v]),...(data.admin?[r.reversal||r.cancelled?'':button('Annuler',()=>reverse(r))]:[])];
 });
 table(sales?'Journal des ventes':'Journal des mouvements',['Date','Programme','Pièce','Opération','Libellé',...(sales?['#Ventes','#Coût','#Marge']:['#Débit','#Crédit']),...(data.admin?['']:[])],rows.reverse());
}
const stock=(c,s)=>s==='MI'?Number(c.mi):s==='CMU'?Number(c.cmu):Number(c.mi)+Number(c.cmu);
function values(){
 const f=$('fund').value,history=data.history.filter(h=>f==='ALL'||h.scope===f);
 table('Inventaires transmis',['Date','Agent','Programmes saisis','#Stock physique','#Solde MI','#Solde CMU','Contrôle',''],data.counts.map(i=>{
 const prev=data.history.find(h=>h.inventory_id===i.id);
 const note=!i.validated?'Non validé':!i.lines?'Vide':i.no_price?i.no_price+' sans prix':!prev?'À valoriser':prev.source_modified!==i.modified||+prev.balance_mi!==+i.mi||+prev.balance_cmu!==+i.cmu?'À revoir':'Enregistré';
 return [date(i.day),i.agent,i.programs||'Non renseigné',Number(i.physical),Number(i.mi),Number(i.cmu),note,i.validated&&i.lines&&!i.no_price?button(prev?'Réexaminer':'Valoriser',()=>value(i,prev)):''];
 }));
 table('Historique des valorisations',['Inventaire','Agent','Périmètre','#Stock physique','#Stock théorique','#Écart','Enregistré le','Observation'],history.map(h=>[date(h.day),h.agent,funds[h.scope],+h.physical,+h.theoretical,Math.round((h.physical-h.theoretical)*100)/100,new Date(h.recorded).toLocaleString('fr-FR',{timeZone:'Africa/Abidjan'}),h.note]));
}
function render(){
 if(!data)return;
 const all=adminAll();
 const content={balance:['Balance annuelle','Stock théorique = solde d’ouverture + commandes − versements. Un solde négatif indique un crédit.'],journal:['Commandes et versements','Les annulations restent visibles avec le signe inverse.'],ventes:['Ventes et marge brute','Le chiffre d’affaires cumule les ventes saisies. La marge exige le coût de chaque vente.'],valeurs:['Valorisation des inventaires','Les comptages complets sont présentés avec les deux soldes à la date du comptage. Le filtre programme porte sur l’historique. Écart = physique − théorique.']};
 $('title').textContent=content[page][0];$('hint').textContent=content[page][1]+' Montants en FCFA.';
 $('tables').replaceChildren();exports=[];
 cards(total(data.entities.map(totals)));
 if(all&&['journal','valeurs'].includes(page)){
  $('hint').textContent='Choisissez une structure pour consulter ses données détaillées.';summaryTable();
 }else if(page==='valeurs')values();
 else{if(page!=='journal')summaryTable();if(!all&&page!=='balance')journal(page==='ventes')}
 $('export').disabled=!exports.length;
}

function typeChange(){
 const k=$('kind').value,opening=k.startsWith('OPEN_'),y=$('year').value;
 $('costLabel').hidden=k!=='SALE';$('cost').disabled=k!=='SALE';
 $('date').readOnly=opening;
 if(opening)$('date').value=y+'-01-01';
 $('effect').textContent=opening?'Report unique au démarrage du compte. Les soldes suivants sont repris automatiquement.':k==='SALE'?'Saisissez les ventes nettes. Laissez le coût vide si vous ne le connaissez pas. La vente ne modifie pas la balance.':k==='ORDER'?'Saisissez le montant de la commande comptabilisée une seule fois. Il augmente le stock théorique.':'Le versement réduit le stock théorique.';
}
$('kind').onchange=typeChange;
$('add').onclick=()=>{
 $('write').reset();$('target').value=$('entity').value;
 $('book').value=$('fund').value==='CMU'?'CMU':'MI';
 $('kind').value=page==='ventes'?'SALE':'ORDER';
 const y=$('year').value;$('date').min=y+'-01-01';$('date').max=y===String(year)?today:y+'-12-31';$('date').value=$('date').max;
 typeChange();$('editor').showModal();
};
async function save(path,payload,dlg,after){
 if(saving)return;saving=true;
 const b=dlg?.querySelector('button.p');if(b)b.disabled=true;
 try{
  await request(base+path,payload);dlg?.close();if(after)after();await load(false,'Enregistrement confirmé.');
 }catch(e){if(dlg)alert(e.message);else tell(e.message,true)}
 finally{saving=false;if(b)b.disabled=false}
}
$('write').onsubmit=e=>{
 e.preventDefault();const kind=$('kind').value;
 const p={entity:$('target').value,fund:$('book').value,kind,day:$('date').value,reference:$('ref').value,amount:Number($('amount').value),cost:kind==='SALE'&&$('cost').value!==''?Number($('cost').value):null,memo:$('memo').value};
 save('/entry',p,$('editor'),()=>{$('entity').value=p.entity;$('fund').value=p.fund;location.hash=kind==='SALE'?'ventes':'journal'});
};
function reverse(r){
 const reason=prompt('Annuler la pièce '+r.reference+' de '+fmt(r.amount)+' FCFA par une contre-écriture au '+date(r.day)+' ? Saisissez le motif.');
 if(reason?.trim())save('/reverse',{entity:current().id,entry:r.id,reason});
}
function value(i,prev){
 selected=i;$('valueForm').reset();$('note').required=!!prev;$('note').placeholder=prev?'Motif de révision obligatoire':'Facultatif';
 $('countName').textContent=current().name+' · '+date(i.day)+' · '+(i.agent||'Agent non indiqué')+' · '+(i.programs||'Programme non renseigné');
 $('scope').value=prev?.scope||'';$('scope').onchange();$('valueDialog').showModal();
}
$('scope').onchange=()=>{
 const f=$('scope').value;const v=stock(selected,f);
 $('preview').innerHTML=f?'Stock physique <b>'+fmt(selected.physical)+' FCFA</b><br>Stock théorique <b>'+fmt(v)+' FCFA</b><br>Écart <b>'+fmt(Math.round((Number(selected.physical)-v)*100)/100)+' FCFA</b>':'';
};
$('valueForm').onsubmit=e=>{
 e.preventDefault();const {id,modified,mi,cmu}=selected;
 save('/value',{entity:current().id,inventory:id,modified,mi,cmu,scope:$('scope').value,note:$('note').value},$('valueDialog'),()=>{$('fund').value=$('scope').value});
};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(!saving)b.closest('dialog').close()});
for(const dlg of document.querySelectorAll('dialog'))dlg.oncancel=e=>{if(saving)e.preventDefault()};
$('export').onclick=()=>{
 const wb=XLSX.utils.book_new();
 for(const {name,rows} of exports){
 const head=[adminAll()?'Toutes les structures':current().name,'Exercice '+data.year,funds[$('fund').value],'FCFA'];
 const sh=XLSX.utils.aoa_to_sheet([head,[],...rows]);sh['!cols']=rows[0].map(()=>({wch:23}));
 XLSX.utils.book_append_sheet(wb,sh,name.slice(0,31));
 }
 XLSX.writeFile(wb,'Comptabilite-'+data.year+'-'+(adminAll()?'district':current().id)+'-'+page+'.xlsx');
};
$('fund').onchange=render;$('search').oninput=render;
$('entity').onchange=$('year').onchange=$('reload').onclick=()=>load();
window.addEventListener('hashchange',()=>{choosePage();$('search').value='';render()});
window.addEventListener('pageshow',e=>{if(e.persisted&&sessionStorage.getItem(key)!==JSON.stringify(auth))location.reload()});
if(auth?.token)start();else signIn();
})();