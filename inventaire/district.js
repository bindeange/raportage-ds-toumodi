const $=id=>document.getElementById(id),api='/api/inventory/accounts/district';
let token='';try{token=JSON.parse(localStorage.getItem('toumodi_inventory_auth')||sessionStorage.getItem('toumodi_inventory_auth')||'{}').token||''}catch{}
const fmt=v=>Number(v).toLocaleString('fr-FR'),fr=d=>d.split('-').reverse().join('/');
const names={REPORT:'Report',BL:'Facture / BL',AVOIR:'Avoir',VERSEMENT:'Versement',CHARGE:'Charge justifiée',CAISSE_OPEN:'Solde initial de caisse'};
async function call(body){
 const r=await fetch(body?api:api+'?day='+$('asof').value,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body&&JSON.stringify(body),cache:'no-store'});
 const d=await r.json().catch(()=>({error:'Connectez-vous d’abord dans la comptabilité.'}));
 if(!r.ok)throw Error(d.error||'Connectez-vous d’abord dans la comptabilité.');return d;
}
const DUE=30;let data;
const V={tableau:{title:'Tableau de bord'},caisse:{title:'Caisse du district',kinds:['CAISSE_OPEN']},factures:{title:'Factures NPSP',kinds:['BL','REPORT']},versements:{title:'Versements et avoirs',kinds:['VERSEMENT','AVOIR']},charges:{title:'Charges à justifier',kinds:['CHARGE']},releve:{title:'Relevé fournisseur',kinds:['REPORT','BL','AVOIR','VERSEMENT'],file:true}};
const view=()=>V[location.hash.slice(1)]?location.hash.slice(1):'tableau';
const plus=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const sum=a=>a.reduce((t,x)=>t+Number(x),0);
const del=o=>{const b=document.createElement('button');b.textContent='Annuler';b.onclick=()=>{if(confirm('Annuler cette ligne ?'))save({cancel:o.id})};return b};
function table(head,rows,total){
 const q=$('q').value.toLowerCase(),shown=rows.filter(r=>r.filter(v=>!(v instanceof Node)).join(' ').toLowerCase().includes(q));
 const line=(row,tag)=>{const tr=document.createElement('tr');for(const v of row){const c=document.createElement(tag);if(v instanceof Node)c.append(v);else{c.textContent=typeof v==='number'?fmt(v):v;if(typeof v==='number')c.className='n'}tr.append(c)}return tr};
 const part=(tag,items)=>{const e=document.createElement(tag);e.append(...items);return e};
 $('t').replaceChildren(part('thead',[line(head,'th')]),part('tbody',shown.length?shown.map(r=>line(r,'td')):[line(['Aucune ligne'],'td')]),part('tfoot',total&&!q?[line(total,'td')]:[]));
}
function bar(v,max,cls){const s=document.createElement('span');s.append(Object.assign(document.createElement('span'),{className:'bar '+cls}),' '+fmt(v));s.firstChild.style.width=Math.round(120*v/max)+'px';return s}
function render(){
 if(!data)return;
 const {summary:s,ops,cash}=data,id=view(),v=V[id];
 $('h').textContent=v.title;for(const a of document.querySelectorAll('nav a'))a.classList.toggle('on',a.hash==='#'+id);
 const rate=['Taux de recouvrement',s.rate==null?'—':fmt(s.rate)+' %'],owed=['Reste dû au fournisseur',fmt(s.balance)],box=fmt(Math.abs(s.toJustify));
 const justify=[s.toJustify<0?'Versé au-delà de la caisse':'Reste à justifier',box,true];
 const cards={tableau:[rate,owed,['Factures échues + report',fmt(s.report+s.due)],['Versements + avoirs',fmt(s.paid+s.credits)],justify],caisse:[['Entrées',fmt(s.received)],['Versé au fournisseur',fmt(s.paid)],['Charges justifiées',fmt(s.charges)],justify],factures:[['Factures de l’année',fmt(s.invoices)],['Dont échues',fmt(s.due)],['Non échues',fmt(s.invoices-s.due)],owed],versements:[['Versements',fmt(s.paid)],['Avoirs',fmt(s.credits)],rate],charges:[['Charges justifiées',fmt(s.charges)],justify],releve:[owed,rate]}[id];
 $('cards').replaceChildren(...cards.map(([a,b,alert])=>{const d=document.createElement('div'),x=document.createElement('b');d.className='card'+(alert?' alert':'');d.textContent=a;x.textContent=b;d.append(x);return d}));
 $('entry').hidden=!v.kinds;$('import').hidden=!v.file;
 if(v.kinds&&$('kind').dataset.view!==id){$('kind').replaceChildren(...v.kinds.map(k=>new Option(names[k],k)));$('kind').dataset.view=id}
 const list=ops.filter(o=>v.kinds?.includes(o.kind)&&o.day<=s.asOf);
 if(id==='tableau'){
  const months=[...new Set(ops.filter(o=>o.day<=s.asOf&&['BL','VERSEMENT','AVOIR'].includes(o.kind)).map(o=>o.day.slice(0,7)))].sort();
  const of=(m,k)=>sum(ops.filter(o=>o.day.startsWith(m)&&o.day<=s.asOf&&k.includes(o.kind)).map(o=>o.amount));
  const rows=months.map(m=>[m,of(m,['BL']),of(m,['VERSEMENT','AVOIR'])]),max=Math.max(1,...rows.flatMap(r=>r.slice(1)));
  table(['Mois','Factures','Versements + avoirs'],rows.map(([m,f,p])=>[m.split('-').reverse().join('/'),bar(f,max,'f'),bar(p,max,'')]));
 }else if(id==='caisse'){
  const moves=[...cash.map(c=>[c.day,'Versement ESPC — '+c.name,c.reference||'',Number(c.amount),0]),...ops.filter(o=>o.day<=s.asOf&&['CAISSE_OPEN','VERSEMENT','CHARGE'].includes(o.kind)).map(o=>[o.day,names[o.kind],o.piece||o.label||'',o.kind==='CAISSE_OPEN'?Number(o.amount):0,o.kind==='CAISSE_OPEN'?0:Number(o.amount)])].sort((a,b)=>a[0].localeCompare(b[0])||b[3]-a[3]);
  let n=0;table(['Date','Opération','Pièce','Entrée','Sortie','Solde'],moves.map(m=>[fr(m[0]),m[1],m[2],m[3],m[4],n+=m[3]-m[4]]),['Total','','',sum(moves.map(m=>m[3])),sum(moves.map(m=>m[4])),n]);
 }else if(id==='factures')table(['Date','Facture','N° BL / libellé','Échéance','État','Montant',''],list.map(o=>{const e=plus(o.day,DUE);return [fr(o.day),o.piece||names[o.kind],o.label||'',o.kind==='REPORT'?'—':fr(e),o.kind==='REPORT'||e<=s.asOf?'Échue':'À échoir',Number(o.amount),del(o)]}),['Total','','','','',sum(list.map(o=>o.amount)),'']);
 else if(id==='releve'){let n=0;table(['Date','Pièce','Libellé','Débit','Crédit','Solde',''],list.map(o=>{const debit=['REPORT','BL'].includes(o.kind),a=Number(o.amount);n+=debit?a:-a;return [fr(o.day),o.piece||'',o.label||'',debit?a:'',debit?'':a,n,del(o)]}),['Total','','',s.report+s.invoices,s.paid+s.credits,s.balance,''])}
 else table(['Date','Type','Pièce','Libellé','Montant',''],list.map(o=>[fr(o.day),names[o.kind],o.piece||'',o.label||'',Number(o.amount),del(o)]),['Total','','','',sum(list.map(o=>o.amount)),'']);
}
async function load(){try{data=await call();$('msg').textContent='';render()}catch(e){$('msg').textContent=e.message}}
async function save(body){try{const d=await call(body);await load();if(d.added!=null)$('msg').textContent=d.added+' ligne(s) ajoutée(s).'}catch(e){$('msg').textContent=e.message}}
$('add').onclick=()=>save({rows:[{kind:$('kind').value,day:$('d').value,piece:$('piece').value,label:$('label').value,amount:$('amount').value}]});
$('file').onchange=async()=>{const lines=(await $('file').files[0].text()).trim().split(/\r?\n/).slice(1);save({rows:lines.map(l=>{const [day,kind,piece,label,amount]=l.split(';');return {day,kind,piece,label,amount}})});$('file').value=''};
$('asof').value=new Date().toISOString().slice(0,10);$('d').value=$('asof').value;$('asof').onchange=load;$('q').oninput=render;onhashchange=()=>{$('q').value='';render()};load();
