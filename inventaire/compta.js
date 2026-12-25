'use strict';
(()=>{
if('serviceWorker' in navigator)navigator.serviceWorker.register('/inventaire/sw.js',{scope:'/inventaire/'}).catch(()=>{});
const $=id=>document.getElementById(id),base='/api/inventory/accounts',key='toumodi_inventory_auth';
const bindingKey='toumodi_espc_compta_structure',espcLaunch=new URLSearchParams(location.search).get('espc')==='1';
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const today=new Date().toISOString().slice(0,10),year=Number(today.slice(0,4));
const funds={MI:'Médicaments et intrants',CMU:'CMU',ALL:'Ensemble'};
const kinds={ORDER:'Commande / achat',PAYMENT:'Versement',SALE:'Vente',OPEN_D:'Solde initial débiteur',OPEN_C:'Solde initial créditeur',ADJUST_D:'Régularisation · débit',ADJUST_C:'Régularisation · crédit',RETURN:'Déstockage (retour de produits)'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>v==null?'Non calculée':Number(v).toLocaleString('fr-FR',{maximumFractionDigits:2}),date=d=>d.slice(0,10).split('-').reverse().join('/');
const options=list=>list.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name)+'</option>').join('');
let auth,data,recon,entities=[],seq=0,page='rapprochement',exports=[],selected=null,saving=false,drafts=null;
let bound=null,accounts=[],installPrompt=null,epoch=0,unlocking=false,quote=null;
try{const b=JSON.parse(localStorage.getItem(bindingKey));if(b&&/^[1-9][0-9]*$/.test(String(b.id))&&typeof b.name==='string')bound={id:String(b.id),name:b.name}}catch{}
try{const a=JSON.parse(sessionStorage.getItem(key));if(a?.user?.role==='ADMIN'&&!bound&&!espcLaunch&&!standalone)auth=a;else if(a?.user?.role==='USER')sessionStorage.removeItem(key)}catch{}
$('year').innerHTML=Array.from({length:year-1999},(_,i)=>'<option>'+(year-i)+'</option>').join('');
const tell=(s='',bad=false)=>{$('notice').textContent=s;$('notice').hidden=!s;$('notice').className=bad?'bad':''};
async function request(path,payload){
 const identity=auth,version=epoch;
 const res=await fetch(path,{method:payload?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth.token}:{})},body:payload?JSON.stringify(payload):undefined,cache:'no-store'});
 const d=await res.json().catch(()=>({}));
 if(version!==epoch||identity!==auth)throw Error('Session fermée. Saisissez votre mot de passe.');
 if(res.status===401&&auth)exit();
 if(!res.ok||!d.ok)throw Error(d.error||'Réponse du serveur indisponible.');
 return d;
}
function exit(){
 if(auth?.user?.role==='ADMIN')sessionStorage.removeItem(key);
 epoch++;seq++;auth=null;data=null;recon=null;quote=null;entities=[];exports=[];drafts=null;selected=null;unlocking=false;
 for(const id of ['tables','metrics','who','title','hint','preview','countName','espc-stock-updated'])$(id).replaceChildren();
 for(const id of ['entity','target','manual-entity'])$(id).replaceChildren();
 for(const dialog of document.querySelectorAll('dialog')){dialog.close();dialog.querySelector('form')?.reset()}
 $('espc-stock-value').textContent='—';$('espc-stock').hidden=true;$('results').hidden=true;$('export').disabled=true;
 $('pass').value='';$('app').hidden=true;$('loginError').textContent='';tell();signIn();
}
$('logout').onclick=exit;
function remember(account){
 bound={id:String(account.id),name:account.name};localStorage.setItem(bindingKey,JSON.stringify(bound));showBinding();
}
function showBinding(){
 $('bound-structure').hidden=!bound;$('bound-structure').textContent=bound?.name||'';
 $('account-label').hidden=!!bound;$('change-structure').hidden=!bound;
 if(bound)$('account').innerHTML=options([bound]);
 installControls();
}
function installControls(){
 const account=bound||accounts.find(a=>String(a.id)===$('account').value&&a.role==='USER');
 $('espc-install').hidden=!account||standalone;
 $('install-compta-open').hidden=!account||standalone||!auth||auth.user.role!=='USER';
 $('install-compta').textContent=account?'Installer · '+account.name:'Installer la comptabilité';
}
async function installCompta(){
 try{
  const account=bound||accounts.find(a=>String(a.id)===$('account').value&&a.role==='USER');
  if(!account)throw Error('Choisissez d’abord votre structure.');
  remember(account);
  if(installPrompt){const prompt=installPrompt;installPrompt=null;await prompt.prompt();await prompt.userChoice}
  else{const help='Sur Android : menu du navigateur → Installer l’application ou Ajouter à l’écran d’accueil. Sur iPhone : Partager → Sur l’écran d’accueil.';$('install-help').textContent=help;if(auth)tell(help)}
 }catch(e){$('loginError').textContent=e.message;if(auth)tell(e.message,true)}
}
$('install-compta').onclick=$('install-compta-open').onclick=installCompta;
$('account').onchange=installControls;
$('change-structure').onclick=()=>{localStorage.removeItem(bindingKey);bound=null;epoch++;$('pass').value='';signIn()};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;installControls()});
window.addEventListener('appinstalled',()=>{installPrompt=null;$('espc-install').hidden=true;$('install-compta-open').hidden=true});
async function signIn(){
 $('login-card').hidden=false;
 showBinding();if(bound)return;
 try{const b=await request('/api/clinical/bootstrap');accounts=b.structures.filter(x=>['USER','ADMIN'].includes(x.role)&&(!espcLaunch||x.role==='USER')&&!/(^|[^a-z0-9])iccm([^a-z0-9]|$)/i.test(x.nom_entite||'')).map(x=>({id:String(x.id),name:x.nom_entite,role:x.role}));$('account').innerHTML='<option value="">Choisir une structure ou le district</option>'+options(accounts);installControls()}catch(e){$('loginError').textContent=e.message}
}
$('sign').onsubmit=async e=>{
 e.preventDefault();
 if(unlocking)return;unlocking=true;$('loginError').textContent='';
 try{
 const chosen=bound?.id||$('account').value;
 const d=await request('/api/clinical/login',{id:Number(chosen),password:$('pass').value});$('pass').value='';
 if(!d.token||String(d.user?.id)!==String(chosen)||!['USER','ADMIN'].includes(d.user.role)||(bound||espcLaunch)&&d.user.role!=='USER')throw Error('Ce compte ne correspond pas à la structure choisie.');
 if(d.user.role==='USER')remember({id:d.user.id,name:d.user.nom_entite});
 auth={token:d.token,user:d.user};if(d.user.role==='ADMIN')sessionStorage.setItem(key,JSON.stringify(auth));await start();
 }catch(err){$('pass').value='';$('loginError').textContent=err.message}finally{unlocking=false}
};
function controls(){
 $('heading').textContent=data.admin?'Comptabilité des structures':'Comptabilité · '+current().name;
 document.querySelectorAll('[data-admin]').forEach(el=>el.hidden=!data.admin);
 $('espc-nav').hidden=data.admin;$('espc-stock').hidden=data.admin;installControls();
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
 page=(data?.admin?['rapprochement','classement','balance','journal','ventes','valeurs']:['compte','rapprochement']).includes(key)?key:data?.admin?'rapprochement':'compte';
 document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.hash==='#'+page));
}
async function load(initial=false,success=''){
 if(drafts&&!confirm('Abandonner les modifications non enregistrées ?'))return;drafts=null;
 const serial=++seq;
 const user=auth?.user?.role==='USER';
 if(user){$('espc-stock-value').textContent='Actualisation…';$('espc-stock-updated').textContent=''}
 $('results').hidden=true;$('export').disabled=true;$('add').disabled=true;$('manual-count').disabled=true;
 tell('Chargement des écritures…');
 try{
 const year=$('year').value,id=user||initial?'':$('entity').value;
 const query='?year='+year+(id?'&entity='+encodeURIComponent(id):'');
 const [d,rr,q]=await Promise.all([request(base+query),request(base+'/reconciliation'+query),user?request(base+'/reconciliation/quote?day='+new Date().toISOString().slice(0,10)):null]);
 if(serial!==seq)return;
 data=d;recon=rr;
 if(user){
  if(d.admin||d.entities.length!==1||String(d.entities[0].id)!==String(auth.user.id)||q.quotes.length!==1||String(q.quotes[0].id)!==String(auth.user.id))throw Error('Réponse comptable incompatible avec votre compte.');
  quote=q.quotes[0];$('espc-stock-value').textContent=quote.stock==null?'Non renseigné':fmt(quote.stock)+' FCFA';
  $('espc-stock-updated').textContent=(quote.debt>0?'Dette : '+fmt(quote.debt)+' FCFA · ':quote.debt<0?'Avoir : '+fmt(-quote.debt)+' FCFA · ':'')+'Au '+date(quote.day)+' · actualisé à '+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+' · actualisation automatique toutes les 45 secondes.';
 }
 if(!id){
  entities=d.entities;
  $('entity').innerHTML='<option value="">Toutes les structures</option>'+options(entities);
  $('target').innerHTML='<option value="">Choisir une structure</option>'+options(entities);
 }
 controls();if(initial&&d.admin){const params=new URLSearchParams(location.search),selectedId=params.get('entity'),selectedYear=params.get('year');
  if(selectedId&&entities.some(e=>String(e.id)===selectedId)){if(selectedYear&&[...$('year').options].some(o=>o.value===selectedYear))$('year').value=selectedYear;$('entity').value=selectedId;return load(false,success)}
 }choosePage();$('search').value='';render();$('results').hidden=false;$('add').disabled=false;$('manual-count').disabled=false;tell(success);
 }catch(e){if(serial===seq){data=null;recon=null;quote=null;exports=[];$('tables').replaceChildren();$('metrics').replaceChildren();if(user){$('espc-stock-value').textContent='—';$('espc-stock-updated').textContent='Actualisation impossible. Vérifiez votre connexion.'}tell(e.message,true)}}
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
 [['Commandes',a.orders,'Débits de l’exercice'],['Versements',a.payments,'Crédits de l’exercice'],['Solde dû',a.balance,'Solde à la fin de la période'],['Solde d’ouverture',a.opening,'Report antérieur inclus']];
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
async function subAccounts(change={}){
 const entity=$('entity').value;$('sub-error').textContent='';
 try{
  const {subs}=await request(base+'/sub-accounts',{entity,...change});
  $('sub-list').replaceChildren(...subs.map(s=>{
   const p=document.createElement('p'),input=document.createElement('input'),save=document.createElement('button');
   input.value=s.name;input.maxLength=60;input.setAttribute('aria-label','Nom du sous-compte');
   save.type='button';save.textContent='Renommer';save.onclick=()=>subAccounts({sub:s.id,name:input.value});
   p.append(input,' ',save);return p;
  }));
  if(change.name&&!change.sub)$('sub-new').value='';
  await subSplit();
 }catch(e){$('sub-error').textContent=e.message}
}
async function subSplit(change){
 const d=await request(base+'/sub-split',{entity:$('entity').value,...change}),box=$('sub-split');
 box.replaceChildren();
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n};
 const field=(label,value,type='number')=>{const l=el('label',label+' '),i=el('input');i.type=type;if(type==='number')i.min='0';i.value=value;l.append(i);const p=el('p');p.append(l);box.append(p);return i};
 if(!d.day)return box.append(el('p','Aucun inventaire : la répartition se fera après le premier.'));
 if(!d.subs.length)return;
 box.append(el('h3','Inventaire du '+date(d.day)));
 const extra=field('Majoration (stock des autres gestionnaires)',d.extra),memo=field('Observation',d.memo,'text');
 box.append(el('p','Dette à répartir : '+fmt(Math.max(0,d.inventoryDebt||0))+' FCFA'));
 const parts=d.subs.map(s=>[s.id,field(s.name+' — part (reste dû : '+fmt(s.current)+')',s.part)]);
 const payers=d.payments.map(p=>{
  const l=el('label','Versement du '+date(p.day)+' : '+fmt(p.amount)+' — payé par '),sel=el('select');
  sel.append(new Option('Non précisé',''),...d.subs.map(s=>new Option(s.name,s.id)));sel.value=p.sub;l.append(sel);const q=el('p');q.append(l);box.append(q);return [p.id,sel];
 });
 box.append(el('p','Stock commun : '+fmt(d.stock)+' · Dette totale : '+fmt(d.debt)+' FCFA'));
 const save=el('button','Enregistrer la répartition');save.type='button';
 save.onclick=async()=>{$('sub-error').textContent='';
  try{await subSplit({extra:extra.value,memo:memo.value,shares:Object.fromEntries(parts.map(([k,i])=>[k,i.value])),payers:Object.fromEntries(payers.map(([k,s])=>[k,s.value]))});load()}
  catch(e){$('sub-error').textContent=e.message}};
 box.append(save);
}
$('sub-accounts').onclick=()=>{
 if(!$('entity').value)return alert('Choisissez d’abord une structure.');
 $('sub-title').textContent='Sous-comptes — '+$('entity').selectedOptions[0].textContent;
 $('sub-list').replaceChildren();$('sub-split').replaceChildren();$('sub-dialog').showModal();subAccounts();
};
$('sub-add').onclick=()=>subAccounts({name:$('sub-new').value});
$('sub-close').onclick=()=>$('sub-dialog').close();
function summaryTable(){
 const sales=page==='ventes',all=adminAll();
 const fields=sales?['#Achats','#Ventes / CA','#Coût des ventes','#Marge brute']:['#Ouverture','#Commandes','#Versements','#Solde dû'];
 const amounts=a=>sales?[a.orders,a.sales,a.missing?null:a.costs,a.margin]:[a.opening,a.orders,a.payments,a.balance];
 const rows=all?data.entities.map(e=>[e.name,...amounts(totals(e)),button('Ouvrir',()=>openEntity(e.id))]):choices().map(f=>[funds[f],...amounts(current().funds[f])]);
 const a=total(data.entities.map(totals));
 table(all?'Par structure':'Par programme',[all?'Structure':'Programme',...fields,...(all?['']:[])],rows,['Total',...amounts(a),...(all?['']:[])]);
}
function printPiece(r){
 const receipt=r.kind==='PAYMENT';
 const w=window.open('','_blank');
 if(!w)return alert('Autorisez les fenêtres pour imprimer.');
 const title=receipt?'REÇU DE VERSEMENT':r.counterpart?'FACTURE PAYÉE':'FACTURE ESPC';
 w.document.write(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(r.reference)}</title>
 <style>@page{margin:0}body{margin:0 auto;padding:3mm 0;width:48mm;font:12px/1.45 Arial;color:black;text-align:center;overflow-wrap:anywhere}h2{font-size:15px}p{text-align:left;border-top:1px dashed;padding-top:2mm}strong{font-size:15px}button{padding:8px}@media print{nav{display:none}}</style>
 <nav><button onclick="document.body.style.width='48mm'">58 mm</button><button onclick="document.body.style.width='70mm'">80 mm</button><button onclick="print()">Imprimer</button></nav>
 District sanitaire de Toumodi<h2>${title}</h2><b>${esc(r.reference)}</b><br>${date(r.day)}
 <p>ESPC · ${esc(current().name)}<br>${esc(funds[r.fund])}<br>${esc(r.memo)}</p>
 <p>${receipt?'Montant reçu':'Total facturé'}<br><strong>${fmt(r.amount)} FCFA</strong></p>
 ${r.counterpart?'Pièce liée · '+esc(r.counterpart):''}${r.payer?'<p>Versant · '+esc(r.payer)+'<br>Collecteur · '+esc(r.collector)+'</p>':''}<p>Signature et cachet</p><br><br></html>`);
 w.document.close();
}
function journal(sales){
 const entries=data.entries.filter(r=>choices().includes(r.fund)&&((r.kind==='SALE')===sales));
 const rows=entries.map(r=>{
  const sign=r.reversal?-1:1,v=Number(r.amount)*sign,d=['OPEN_D','ORDER','ADJUST_D'].includes(r.kind),cost=r.cost==null?null:Number(r.cost)*sign;
  const desc=(r.reversal?'Annulation · ':'')+kinds[r.kind]+(r.cancelled?' · annulée':'');
  return [date(r.day),funds[r.fund],r.reference,desc,r.memo,...(sales?[v,cost,cost==null?null:v-cost]:[d?v:0,d?0:v]),...(sales?[]:[r.document_key&&!r.cancelled?button(r.kind==='ORDER'?'Facture':'Reçu',()=>printPiece(r)):'']),...(data.admin?[r.reversal||r.cancelled?'':button('Annuler',()=>reverse(r))]:[])];
 });
 table(sales?'Journal des ventes':'Journal des mouvements',['Date','Programme','Pièce','Opération','Libellé',...(sales?['#Ventes','#Coût','#Marge']:['#Débit','#Crédit','']),...(data.admin?['']:[])],rows.reverse());
}
const stock=(c,s)=>s==='MI'?Number(c.mi):s==='CMU'?Number(c.cmu):Number(c.mi)+Number(c.cmu);
function values(){
 const f=$('fund').value,history=data.history.filter(h=>f==='ALL'||h.scope===f);
 table('Inventaires transmis',['Date','Agent','Programmes saisis','#Stock physique','#Solde MI','#Solde CMU','Contrôle',''],data.counts.map(i=>{
 const linked=recon.detail?.rows.find(r=>r.type==='count'&&r.inventory_id===i.id);
 const reconciled=linked?.source==='count';
 const prev=data.history.find(h=>h.inventory_id===i.id);
 const note=reconciled?'Rapprochement validé':!i.validated?'Non validé':!i.lines?'Vide':i.no_price?i.no_price+' sans prix':linked?.source==='transmitted'?'Transmis · visible au rapprochement':!prev?'À valoriser':prev.source_modified!==i.modified||+prev.balance_mi!==+i.mi||+prev.balance_cmu!==+i.cmu?'À revoir':'Enregistré';
 return [date(i.day),i.agent,i.programs||'Non renseigné',Number(i.physical),Number(i.mi),Number(i.cmu),note,!reconciled&&i.validated&&i.lines&&!i.no_price?button(prev?'Réexaminer':'Valoriser',()=>value(i,prev)):''];
 }));
 table('Historique des valorisations',['Inventaire','Agent','Périmètre','#Stock physique','#Stock théorique','#Écart','Enregistré le','Observation'],history.map(h=>[date(h.day),h.agent,funds[h.scope],+h.physical,+h.theoretical,Math.round((h.physical-h.theoretical)*100)/100,new Date(h.recorded).toLocaleString('fr-FR',{timeZone:'Africa/Abidjan'}),h.note]));
}
function parseMoney(v){
 const s=String(v??'').replace(/[\s\u202f\u00a0]/g,'').replace(',','.');
 return /^\d+(?:\.\d{1,2})?$/.test(s)?Number(s):NaN;
}
function formatMoneyInput(el){const n=parseMoney(el.value);if(Number.isFinite(n))el.value=fmt(n)}
for(const el of [$('amount'),$('cost')])el.addEventListener('blur',()=>formatMoneyInput(el));
const signed=v=>v==null?'—':(v>0?'+':'')+fmt(v);
const tone=v=>v==null?'unknown':v<0?'deficit':v>0?'surplus':'good';
const status=v=>v==null?'Non évalué':v<0?'Manquant':v>0?'Excédent à vérifier':'Conforme';
function chart(rows){
 const a=rows.filter(r=>r.type==='count'&&r.hasBalance!==false&&r.gap!=null);
 if(!a.length)return '<p class="mu">Aucun rapprochement valorisé sur cet exercice.</p>';
 const W=760,H=235,x0=105,x1=735,y0=22,y1=177;
 const values=a.flatMap(r=>[r.theoretical,r.physical]),lo=Math.min(0,...values),hi=Math.max(1,...values);
 const x=i=>a.length===1?(x0+x1)/2:x0+(x1-x0)*i/(a.length-1),y=v=>y1-(v-lo)/(hi-lo)*(y1-y0);
 const path=k=>a.map((r,i)=>x(i)+','+y(r[k])).join(' ');
 const ticks=Array.from({length:5},(_,i)=>lo+(hi-lo)*i/4);
 const selected=a.map((r,i)=>({r,i})).filter(({i})=>a.length<=6||i===0||i===a.length-1||i%Math.ceil(a.length/5)===0);
 const dots=(k,c)=>a.map((r,i)=>'<circle cx="'+x(i)+'" cy="'+y(r[k])+'" r="4" fill="'+c+'"><title>'+esc(date(r.day)+' · '+fmt(r[k])+' FCFA')+'</title></circle>').join('');
 return '<div class="recon-chart"><h3>Évolution du stock aux inventaires</h3><div class="legend"><span class="theory">Total dû</span><span class="actual">Physique</span></div><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Courbes du stock théorique et physique aux dates des inventaires" xmlns="http://www.w3.org/2000/svg">'+ticks.map(v=>'<line x1="'+x0+'" x2="'+x1+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#dce5ec"/><text x="'+(x0-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+esc(fmt(Math.round(v)))+'</text>').join('')+'<polyline points="'+path('theoretical')+'" stroke="#255ab8" fill="none" stroke-width="3"/><polyline points="'+path('physical')+'" stroke="#07946a" fill="none" stroke-width="3"/>'+dots('theoretical','#255ab8')+dots('physical','#07946a')+selected.map(({r,i})=>'<text x="'+x(i)+'" y="201" text-anchor="middle">'+date(r.day)+'</text>').join('')+'</svg><div class="gap-series">'+a.slice(-8).map(r=>'<span class="'+tone(r.gap)+'">'+esc(date(r.day))+' : '+esc(signed(r.gap))+' F</span>').join('')+'</div></div>';
}
function reconMetrics(detail){
 const last=detail?.last;
 const list=[['Stock théorique',detail?.stock,'Repart du physique à chaque inventaire'],['Dernier stock physique',last?.physical,last?date(last.day):'Aucun inventaire'],['Dette cumulée',detail?.debt,detail?.debt<0?'Négatif = avoir de la structure':'Après imputation des versements'],['Total dû',detail?.hasBalance===false?null:detail?.balance,'Stock théorique + dette']];
 $('metrics').innerHTML=list.map(([name,v,sub],i)=>'<div class="metric" style="--tone:'+['#4484c7','#02a682','#9461be','#64748b'][i]+'"><span>'+name+'</span><strong class="'+(i===2&&v>0?'deficit':'')+'">'+(v==null?'—':fmt(v))+'</strong><em>'+esc(sub)+'</em></div>').join('');
}
function ranking(){
 $('metrics').innerHTML='';$('title').textContent='Classement des structures · Recouvrables';
 $('hint').textContent='Manquants les plus élevés en premier, d’après le dernier inventaire comparé. Les structures sans comparaison sont séparées. Les excédents nécessitent aussi un contrôle.';
 const rows=recon.ranking.map((r,i)=>[r.gap==null?'—':String(i+1),r.name,r.day?date(r.day):'Non inventorié',r.theoretical,r.physical,r.gap,r.variation,status(r.gap),(r.hasBalance===false?null:r.current),button('Ouvrir',()=>{$('entity').value=r.id;location.hash='rapprochement';load()})]);
 table('Classement',['Rang','Structure','Dernier inventaire','#Solde dû au comptage','#Physique','#Écart cumulé','#Variation','Situation','#Total dû actuel',''],rows);
 // Marquer les cellules d’écart sans modifier l’export numérique.
 $('tables').querySelectorAll('tbody tr').forEach(tr=>{const cells=tr.querySelectorAll('td');if(cells.length===10){const raw=cells[5].textContent.replace(/[\s\u202f]/g,'').replace(',','.');cells[5].classList.add(tone(raw==='—'?null:Number(raw)));cells[7].classList.add(tone(raw==='—'?null:Number(raw)))}});
}
function sourceOf(r){return r.type==='ledger'?'ledger':r.source}
function counted(r){return r.extra?{...r,physical:r.physical-r.extra}:{...r}}
function editable(r){return r.type==='count'||(!r.reversal&&!r.cancelled)}
function renderRecon(){
 const all=adminAll();
 $('tables').replaceChildren();exports=[];$('search').disabled=!!drafts;$('entity').disabled=!!drafts;$('year').disabled=!!drafts;
 if(page==='classement'||all){ranking();$('export').disabled=!exports.length;return}
 const d=recon.detail;if(!d){$('title').textContent='Suivi stock et écarts';$('hint').textContent='Aucune donnée.';return}
 $('title').textContent='Suivi stock et écarts · Recouvrables';
 $('hint').textContent='À chaque inventaire, le stock théorique reprend le physique et l’écart cumulé devient la dette. Les versements diminuent d’abord la dette, puis le stock. Les commandes consomment d’abord l’avoir. Les inventaires Recouvrables validés et tarifés sont affichés dès leur transmission. Les versements du jour déjà enregistrés précèdent la valorisation. Montants en FCFA.';
 reconMetrics(d);
 const rows=drafts||d.rows,query=$('search').value.toLowerCase().trim(),display=rows.filter(r=>drafts||!query||[r.day,r.kind,r.reference,r.note].some(v=>String(v||'').toLowerCase().includes(query)));
 const section=document.createElement('section');
 const actions=data.admin?'<div class="bar recon-actions">'+(drafts?'<button id="recon-new">+ Inventaire manuel</button><button id="recon-save" class="p">Enregistrer et valider toutes les lignes</button><button id="recon-cancel">Annuler</button>':'<button class="p" id="recon-edit">Modifier toutes les lignes</button>')+'</div>':'';
 const val=(r,k)=>r[k]??'';
 const input=(r,k,kind='text')=>'<input data-i="'+rows.indexOf(r)+'" data-field="'+k+'" type="'+kind+'" '+(k==='amount'||k==='physical'?'inputmode="decimal" class="num-edit"':'')+' value="'+esc(k==='amount'||k==='physical'?val(r,k)===''?'':fmt(val(r,k)):val(r,k))+'" aria-label="'+esc(({day:'Date',amount:'Montant FCFA',physical:'Stock physique',reference:'Référence',note:'Observation',memo:'Libellé'})[k]||k)+'">';
 const op=r=> r.type==='count'?(r.source==='transmitted'?'Inventaire physique transmis':'Inventaire physique'):(r.reversal?'Annulation · ':'')+(kinds[r.kind]||r.kind)+(r.cancelled?' · annulée':'');
 const tr=r=>{
  const edit=!!drafts&&editable(r),isCount=r.type==='count',e=r.gap;
  const opts=Object.keys(kinds).filter(k=>k!=='SALE'&&(r.kind?.startsWith('OPEN_')?k.startsWith('OPEN_'):!k.startsWith('OPEN_')));
  return '<tr class="'+(isCount?'recon-count':'')+'"><td>'+(edit?input(r,'day','date'):date(r.day))+'</td><td>'+(edit&&!isCount?'<select data-i="'+rows.indexOf(r)+'" data-field="kind">'+opts.map(k=>'<option value="'+k+'" '+(k===r.kind?'selected':'')+'>'+esc(kinds[k])+'</option>').join('')+'</select>':esc(op(r)))+(data.admin&&!isCount?(edit?input(r,'reference'):'<small>'+esc(r.reference||'')+'</small>'):'')+'</td><td class="n">'+(isCount?'—':edit?input(r,'amount'):fmt((r.reversal?-1:1)*r.amount))+'</td><td class="n">'+(r.stock==null?'—':fmt(r.stock))+'</td><td class="n">'+(r.debt==null?'—':fmt(r.debt))+'</td><td class="n">'+(isCount?(edit?input(r,'physical'):fmt(r.physical)):'—')+'</td><td class="n '+tone(e)+'">'+(r.hasBalance===false?'Non évalué':signed(e))+(r.gapDay&&!isCount?'<small>Au '+date(r.gapDay)+'</small>':'')+'</td><td class="n">'+(isCount?signed(r.variation):'—')+'</td>'+(data.admin?'<td>'+(edit?input(r,isCount?'note':'memo'):esc(r.note||r.memo||''))+'</td>':'')+'</tr>';
 };
 section.innerHTML=actions+(drafts?'<p class="mu">Les montants théoriques et écarts seront recalculés par le serveur après validation. Une correction ne modifie pas les quantités d’origine de l’inventaire.</p>':chart(d.rows))+'<div class="tw recon-table"><table><thead><tr><th>Date</th><th>Opération</th><th class="n">Montant opération</th><th class="n">Stock théorique</th><th class="n">Dette cumulée</th><th class="n">Stock physique</th><th class="n">Écart cumulé</th><th class="n">Variation</th>'+(data.admin?'<th>Observation</th>':'')+'</tr></thead><tbody>'+display.map(tr).join('')+(display.length?'':'<tr><td colspan="9">Aucune opération sur cet exercice.</td></tr>')+'</tbody></table></div>';
 $('tables').append(section);
 const ebutton=$('recon-edit');if(ebutton)ebutton.onclick=()=>{drafts=d.rows.map(counted);renderRecon()};
 const cb=$('recon-cancel');if(cb)cb.onclick=()=>{drafts=null;renderRecon()};
 const add=$('recon-new');if(add)add.onclick=()=>{drafts.push({id:'new-'+drafts.length,source:'new',type:'count',day:$('year').value===String(year)?today:$('year').value+'-12-31',physical:'',note:''});renderRecon()};
 section.querySelectorAll('[data-field]').forEach(el=>{el.addEventListener('input',()=>{const r=drafts[+el.dataset.i],k=el.dataset.field;r[k]=['amount','physical'].includes(k)?parseMoney(el.value):el.value});if(el.classList.contains('num-edit'))el.addEventListener('blur',()=>formatMoneyInput(el))});
 const saveBtn=$('recon-save');if(saveBtn)saveBtn.onclick=async()=>{
  if(saving)return;const edited=drafts.filter((r,i)=>r.source==='new'||JSON.stringify(r)!==JSON.stringify(counted(d.rows[i])));
  if(!edited.length){drafts=null;renderRecon();return}
  if(edited.some(r=>!r.day||r.type==='count'&&(!Number.isFinite(r.physical)||r.physical<0)||r.type==='ledger'&&(!Number.isSafeInteger(r.amount)||r.amount<=0)))return tell('Corrigez les dates ou montants avant validation.',true);
  const reason=prompt('Motif des modifications groupées (journal d’audit) :');if(!reason?.trim())return;
  saving=true;saveBtn.disabled=true;
  try{await request(base+'/reconciliation/bulk',{entity:d.id,reason,rows:edited.map(r=>({...r,source:sourceOf(r)}))});drafts=null;await load(false,'Toutes les corrections ont été validées. Solde et écarts recalculés.')}
  catch(e){alert('Enregistrement refusé : '+e.message);tell(e.message,true)}finally{saving=false;saveBtn.disabled=false}
 };
 exports.push({name:'Suivi Recouvrables',rows:[['Date','Opération','Montant','Stock théorique','Dette cumulée','Total dû','Physique','Écart','Variation'],...d.rows.map(r=>[r.day,op(r),r.amount??null,r.stock,r.debt,r.theoretical,r.physical,r.gap,r.variation])]});
 $('export').disabled=!!drafts;
}
function render(){
 if(!data)return;
 if(!data.admin&&page==='compte'){renderOwnAccount();return}
 $('tables').classList.remove('espc-account');
 $('fundLabel').hidden=!data.admin||['rapprochement','classement'].includes(page);
 if(['rapprochement','classement'].includes(page)){renderRecon();return}
 $('search').disabled=false;$('entity').disabled=false;$('year').disabled=false;
 const all=adminAll();
 const content={balance:['Balance annuelle','Solde dû = solde d’ouverture + commandes − versements. Un solde négatif indique un crédit.'],journal:['Commandes et versements','Les annulations restent visibles avec le signe inverse.'],ventes:['Ventes et marge brute','Le chiffre d’affaires cumule les ventes saisies. La marge exige le coût de chaque vente.'],valeurs:['Valorisation des inventaires','Les comptages complets sont présentés avec les deux soldes à la date du comptage. Le filtre programme porte sur l’historique. Écart = physique − théorique.']};
 $('title').textContent=content[page][0];$('hint').textContent=content[page][1]+' Montants en FCFA.';
 $('tables').replaceChildren();exports=[];
 cards(total(data.entities.map(totals)));
 if(all&&['journal','valeurs'].includes(page)){
  $('hint').textContent='Choisissez une structure pour consulter ses données détaillées.';summaryTable();
 }else if(page==='valeurs')values();
 else{if(page!=='journal')summaryTable();if(!all&&page!=='balance')journal(page==='ventes')}
 $('export').disabled=!exports.length;
}
function renderOwnAccount(){
 $('tables').classList.add('espc-account');
 $('fundLabel').hidden=true;$('search').disabled=false;$('year').disabled=false;
 $('title').textContent='Mes commandes et versements · '+data.year;
 $('hint').textContent='Références et montants de votre structure uniquement. Les annulations sont conservées avec le signe inverse. Montants en FCFA.';
 $('tables').replaceChildren();exports=[];cards(totals(current()));
 const rows=kind=>data.entries.filter(r=>r.kind===kind).slice().reverse().map(r=>[date(r.day),funds[r.fund],r.reference,(r.reversal?-1:1)*Number(r.amount),r.reversal?'Annulation':r.cancelled?'Annulée':'Enregistré']);
 const cols=['Date','Programme','Référence','#Montant FCFA','État'];
 table('Mes commandes',cols,rows('ORDER'));table('Mes versements',cols,rows('PAYMENT'));
 $('export').disabled=!exports.length;
}

let pieceKey;
function typeChange(){
 const k=$('kind').value,opening=k.startsWith('OPEN_'),y=$('year').value;
 const auto=['PAID','INVOICE','RECEIPT'].includes(k);
 for(const name of ['payer','collector']){
  const show=['PAID','RECEIPT'].includes(k);
  $(name).required=show;$(name).closest('label').hidden=!show;
 }
 $('ref').disabled=auto;
 $('ref').closest('label').hidden=auto;
 $('costLabel').hidden=k!=='SALE';$('cost').disabled=k!=='SALE';
 $('date').readOnly=opening;
 if(opening)$('date').value=y+'-01-01';
 $('effect').textContent=auto?'Numéro automatique. '+({PAID:'Débit et versement simultanés, solde inchangé.',INVOICE:'Débit du compte ESPC.',RECEIPT:'Crédit du compte ESPC.'})[k]:opening?'Report unique au démarrage du compte. Les soldes suivants sont repris automatiquement.':k==='SALE'?'Saisissez les ventes nettes. Laissez le coût vide si vous ne le connaissez pas. La vente ne modifie pas la balance.':k==='ORDER'?'Saisissez le montant de la commande comptabilisée une seule fois. Il augmente le stock théorique.':'Le versement réduit le stock théorique.';
}
$('kind').onchange=typeChange;
$('add').onclick=()=>{
 pieceKey=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
 $('write').reset();$('target').value=$('entity').value;
 $('book').value=$('fund').value==='CMU'?'CMU':'MI';
 $('kind').value=page==='ventes'?'SALE':'INVOICE';
 const y=$('year').value;$('date').min=y+'-01-01';$('date').max=y===String(year)?today:y+'-12-31';$('date').value=$('date').max;
 typeChange();$('editor').showModal();
};
async function save(path,payload,dlg,after){
 if(saving)return;saving=true;
 const b=dlg?.querySelector('button.p');if(b)b.disabled=true;
 try{
  const result=await request(base+path,payload);dlg?.close();if(after)after();await load(false,result.numbers?'Pièces enregistrées · '+result.numbers.join(' / ')+' · Impression dans le journal.':'Enregistrement confirmé.');
 }catch(e){if(dlg)alert(e.message);else tell(e.message,true)}
 finally{saving=false;if(b)b.disabled=false}
}
$('write').onsubmit=e=>{
 e.preventDefault();const kind=$('kind').value;
 const p={entity:$('target').value,fund:$('book').value,kind,day:$('date').value,reference:$('ref').value,amount:parseMoney($('amount').value),cost:kind==='SALE'&&$('cost').value!==''?parseMoney($('cost').value):null,memo:$('memo').value};
 if(!Number.isSafeInteger(p.amount)||p.amount<=0||p.cost!=null&&(!Number.isSafeInteger(p.cost)||p.cost<0))return alert('Montant entier FCFA valide requis.');
 p.key=pieceKey;
 if(['PAID','RECEIPT'].includes(kind)){p.payer=$('payer').value;p.collector=$('collector').value}
 save('/entry',p,$('editor'),()=>{$('entity').value=p.entity;$('fund').value=p.fund;location.hash=kind==='SALE'?'ventes':['PAID','INVOICE','RECEIPT'].includes(kind)?'journal':'rapprochement'});
};
let manualRequest=null;
$('manual-count').onclick=()=>{
 $('manual-form').reset();$('manual-entity').innerHTML='<option value="">Choisir une structure</option>'+options(entities);$('manual-entity').value=$('entity').value;
 const y=$('year').value;$('manual-day').min=y+'-01-01';$('manual-day').max=y===String(year)?today:y+'-12-31';$('manual-day').value=$('manual-day').max;
 manualRequest=crypto.randomUUID();$('manual-dialog').showModal();
};
$('manual-amount').onblur=()=>formatMoneyInput($('manual-amount'));
$('manual-form').onsubmit=e=>{
 e.preventDefault();const raw=$('manual-amount').value,p={entity:$('manual-entity').value,day:$('manual-day').value,physical:parseMoney(raw),reference:$('manual-reference').value,note:$('manual-note').value,complete:$('manual-confirm').checked,request:manualRequest};
 if(!raw.trim()||!Number.isFinite(p.physical)||p.physical<0)return alert('Valeur physique valide requise.');
 if(drafts)return alert('Validez ou annulez les corrections en cours.');
 save('/reconciliation/manual',p,$('manual-dialog'),()=>{$('entity').value=p.entity;location.hash='rapprochement'});
};
function reverse(r){
 const reason=prompt('Annuler la pièce '+r.reference+(r.counterpart?' et la pièce liée '+r.counterpart:'')+' de '+fmt(r.amount)+' FCFA par une contre-écriture au '+date(r.day)+' ? Saisissez le motif.');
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
 const head=[adminAll()?'Toutes les structures':current().name,'Exercice '+data.year,['rapprochement','classement'].includes(page)?'Recouvrables':funds[$('fund').value],'FCFA'];
 const sh=XLSX.utils.aoa_to_sheet([head,[],...rows]);sh['!cols']=rows[0].map(()=>({wch:23}));
 XLSX.utils.book_append_sheet(wb,sh,name.slice(0,31));
 }
 XLSX.writeFile(wb,'Comptabilite-'+data.year+'-'+(adminAll()?'district':current().id)+'-'+page+'.xlsx');
};
$('fund').onchange=render;$('search').oninput=render;
$('entity').onchange=$('year').onchange=$('reload').onclick=()=>load();
window.addEventListener('hashchange',()=>{if(drafts){drafts=null;tell('Modifications non enregistrées abandonnées.')}choosePage();$('search').value='';if(page==='classement'&&$('entity').value){$('entity').value='';load()}else render()});
window.addEventListener('pageshow',e=>{if(e.persisted&&auth&&(auth.user.role==='USER'||sessionStorage.getItem(key)!==JSON.stringify(auth)))exit()});
// Les comptes ESPC ne conservent aucun jeton après fermeture ou passage en arrière-plan.
const lockIfNeeded=()=>{if(auth?.user?.role==='USER'||unlocking)exit()};
window.addEventListener('pagehide',lockIfNeeded);
document.addEventListener('visibilitychange',()=>{if(document.hidden)lockIfNeeded()});
window.addEventListener('online',()=>{if(auth?.user?.role==='USER'&&!document.hidden&&!saving)load()});
window.addEventListener('offline',()=>{if(auth?.user?.role==='USER')$('espc-stock-updated').textContent='Hors ligne · montant de la dernière actualisation, à vérifier au retour de la connexion.'});
setInterval(()=>{if(auth?.user?.role==='USER'&&!document.hidden&&!saving&&!unlocking)load()},45000);
if(auth?.token)start();else signIn();
})();
