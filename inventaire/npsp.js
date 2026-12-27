const $=id=>document.getElementById(id),api='/api/inventory/accounts/npsp';
let token='';try{token=JSON.parse(localStorage.getItem('toumodi_inventory_auth')||sessionStorage.getItem('toumodi_inventory_auth')||'{}').token||''}catch{}
const HEAD=[['bl','N° BL'],['fac','N° facture (FAC)'],['val','Réf. pièce (VAL)'],['commande','Réf. commande'],['date_bl','Date du BL','date'],['date_fac','Date facture','date'],['programme','Programme'],['brut','Total brut','number'],['remise','Remise %','number'],['net','Total net','number']];
const LINE=['code','designation','lot','peremption','quantite','unite','prix_achat','prix_vente','barcode'],TYPES={peremption:'date',quantite:'number',prix_achat:'number',prix_vente:'number'};
const input=(name,type,label)=>{const i=document.createElement('input');i.dataset.k=name;i.type=type||'text';i.setAttribute('aria-label',label||name);return i};
for(const [k,text,type] of HEAD){const l=document.createElement('label');l.textContent=text;l.append(input(k,type,text));$('head').append(l)}
const head=k=>$('head').querySelector('[data-k="'+k+'"]');
let target;
function addLine(v={}){
 const tr=document.createElement('tr');
 for(const k of LINE){const td=document.createElement('td'),i=input(k,TYPES[k]);i.value=v[k]??'';td.append(i);
  if(k==='barcode'){const b=document.createElement('button');b.type='button';b.textContent='Ajouter code-barres';b.onclick=()=>{target=i;if('BarcodeDetector'in window)$('photo').click();else{i.focus();$('msg').textContent='Scannez avec la douchette, ou tapez le code.'}};td.append(b)}
  tr.append(td)}
 $('lines').append(tr);
}
const lines=()=>[...$('lines').rows].map(tr=>Object.fromEntries([...tr.querySelectorAll('input')].map(i=>[i.dataset.k,i.value]))).filter(l=>l.designation||l.code);
function check(){
 const brut=lines().reduce((s,l)=>s+(l.quantite||0)*(l.prix_achat||0),0),declared=+head('brut').value,net=+head('net').value,r=+head('remise').value,w=[];
 if(declared&&Math.abs(brut-declared)>1)w.push('la somme des lignes diffère du total brut');
 if(net&&r!==8)w.push('la remise de 8 % est absente ou différente');
 if(net&&declared&&Math.abs(declared*(1-r/100)-net)>1)w.push('le net ne correspond pas à la remise');
 $('total').textContent='Somme des lignes : '+brut.toLocaleString('fr-FR')+' FCFA'+(w.length?' — ⚠ Attention : '+w.join(' ; '):'');
}
document.body.oninput=check;
$('photo').onchange=async()=>{try{const codes=await new BarcodeDetector().detect(await createImageBitmap($('photo').files[0]));if(!codes.length)throw 0;target.value=codes[0].rawValue}catch{$('msg').textContent='Code non lu. Reprenez la photo ou tapez-le.'}$('photo').value=''};
async function call(url,body){
 const r=await fetch(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body&&JSON.stringify(body),cache:'no-store'});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Connectez-vous d’abord dans la comptabilité.');return d;
}
function fill(f){
 for(const [k] of HEAD)head(k).value=f[k]??'';
 $('lines').replaceChildren();(f.lignes?.length?f.lignes:[{}]).forEach(addLine);check();
}
$('ia').onclick=async()=>{
 const file=$('scan').files[0];if(!file)return $('msg').textContent='Choisissez le scan du BL.';
 $('ia').disabled=true;$('msg').textContent='Lecture en cours…';
 try{const data=await new Promise((ok,ko)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=ko;r.readAsDataURL(file)});
  fill((await call(api+'/ia',{key:$('key').value,type:file.type,data})).facture);$('msg').textContent='Vérifiez chaque ligne avec le BL avant d’enregistrer.';
 }catch(e){$('msg').textContent=e.message}$('ia').disabled=false;
};
async function load(){
 const {factures}=await call(api);
 $('list').replaceChildren(...factures.map(({data:d,releve})=>{const tr=document.createElement('tr');for(const v of [d.date_bl,d.bl,d.fac||'—',Number(d.net).toLocaleString('fr-FR'),releve?'Sur la balance':'À rapprocher']){const c=tr.insertCell();c.textContent=v}const b=document.createElement('button');b.textContent='Ouvrir';b.onclick=()=>{fill(d);scrollTo(0,0)};tr.insertCell().append(b);return tr}));
}
$('add').onclick=()=>addLine();
$('save').onclick=async()=>{try{const f=Object.fromEntries(HEAD.map(([k])=>[k,head(k).value]));await call(api,{...f,lignes:lines()});$('msg').textContent='Facture enregistrée.';await load()}catch(e){$('msg').textContent=e.message}};
fill({remise:8});load().catch(e=>$('msg').textContent=e.message);
