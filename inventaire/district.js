const $=id=>document.getElementById(id),api='/api/inventory/accounts/district';
let token='';try{token=JSON.parse(localStorage.getItem('toumodi_inventory_auth')||sessionStorage.getItem('toumodi_inventory_auth')||'{}').token||''}catch{}
const fmt=v=>Number(v).toLocaleString('fr-FR'),fr=d=>d.split('-').reverse().join('/');
const names={REPORT:'Report',BL:'Facture / BL',AVOIR:'Avoir',VERSEMENT:'Versement',CHARGE:'Charge justifiée',CAISSE_OPEN:'Solde initial de caisse'};
async function call(body){
 const r=await fetch(body?api:api+'?day='+$('asof').value,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body&&JSON.stringify(body),cache:'no-store'});
 const d=await r.json().catch(()=>({error:'Connectez-vous d’abord dans la comptabilité.'}));
 if(!r.ok)throw Error(d.error||'Connectez-vous d’abord dans la comptabilité.');return d;
}
function table(id,head,rows){
 $(id).replaceChildren(...[head,...rows].map((row,i)=>{const tr=document.createElement('tr');for(const v of row){const c=document.createElement(i?'td':'th');if(v instanceof Node)c.append(v);else{c.textContent=typeof v==='number'?fmt(v):v;if(typeof v==='number')c.className='n'}tr.append(c)}return tr}));
}
async function load(){
 try{
  const {summary:s,ops,cash}=await call();$('msg').textContent='';
  const cards=[['Taux de recouvrement',s.rate==null?'—':fmt(s.rate)+' %'],['Reste dû au fournisseur',fmt(s.balance)],['Report + factures échues',fmt(s.report+s.due)],['Versé au fournisseur',fmt(s.paid)],['Encaissé en caisse',fmt(s.received)],['Charges justifiées',fmt(s.charges)],[s.toJustify<0?'Versé au-delà de la caisse':'Charge à justifier',fmt(Math.abs(s.toJustify))]];
  $('cards').replaceChildren(...cards.map(([a,v])=>{const p=document.createElement('p'),b=document.createElement('b');p.textContent=a;b.textContent=v;p.append(b);return p}));
  table('cash',['Date','Structure','Reçu','Montant'],cash.map(c=>[fr(c.day),c.name,c.reference||'',Number(c.amount)]));
  table('ops',['Date','Opération','Pièce','Libellé','Montant',''],ops.map(o=>{const b=document.createElement('button');b.textContent=String(o.id).startsWith('remittance:')?'Remise liée à la caisse':'Annuler';b.disabled=String(o.id).startsWith('remittance:');b.onclick=()=>{if(confirm('Annuler cette ligne ?'))save({cancel:o.id})};return [fr(o.day),names[o.kind],o.piece||'',o.label||'',Number(o.amount),b]}));
 }catch(e){$('msg').textContent=e.message}
}
async function save(body){try{const d=await call(body);await load();if(d.added!=null)$('msg').textContent=d.added+' ligne(s) ajoutée(s).'}catch(e){$('msg').textContent=e.message}}
$('add').onclick=()=>save({rows:[{kind:$('kind').value,day:$('d').value,piece:$('piece').value,label:$('label').value,amount:$('amount').value}]});
$('file').onchange=async()=>{const lines=(await $('file').files[0].text()).trim().split(/\r?\n/).slice(1);save({rows:lines.map(l=>{const [day,kind,piece,label,amount]=l.split(';');return {day,kind,piece,label,amount}})});$('file').value=''};
$('asof').value=new Date().toISOString().slice(0,10);$('d').value=$('asof').value;$('asof').onchange=load;load();
