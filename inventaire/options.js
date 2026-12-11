'use strict';
// Page d'options du PWA Inventaire : installation, paramètres, programmes, articles, inventaires des agents.
// Elle utilise les mêmes données que le PWA (API /api/inventory/*, base Neon) et le compte District admin.
(function(){
const AUTH_KEY='toumodi_inventory_auth', $=id=>document.getElementById(id);
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let auth=null,programs=[],products=[],inventories=[],editing=null,structures=[];
try{auth=JSON.parse(localStorage.getItem(AUTH_KEY)||'null')}catch(e){}
const msg=(t,err)=>{const m=$('msg');m.hidden=!t;m.textContent=t||'';m.className=err?'err':''};
async function api(path,method,body){
 const r=await fetch('/api/inventory'+path,{method:method||'GET',headers:{'Content-Type':'application/json',...(auth?.token?{Authorization:'Bearer '+auth.token}:{})},body:body?JSON.stringify(body):undefined});
 const d=await r.json().catch(()=>({}));
 if(r.status===401){logout(true);throw Error('Session expirée : reconnectez-vous.')}
 if(!r.ok||d.ok===false)throw Error(d.error||'Opération impossible.');return d}
const run=f=>async(...a)=>{try{msg('');return await f(...a)}catch(e){msg(e.message==='Failed to fetch'?'Serveur injoignable.':e.message,true)}};

/* 1 · Installation */
const url=location.origin+'/inventaire/';
$('link').textContent=url;$('link').href=url;
try{const q=qrcode(0,'M');q.addData(url);q.make();$('qr').src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(q.createSvgTag(8,4))}catch(e){$('qr').src='https://quickchart.io/qr?size=240&margin=2&text='+encodeURIComponent(url)}
window.copyLink=async()=>{try{await navigator.clipboard.writeText(url);msg('Lien copié.')}catch(e){msg(url)}};
addEventListener('afterprint',()=>document.body.classList.remove('print-qr'));

/* Connexion */
async function loadAccounts(){try{const d=await (await fetch('/api/clinical/bootstrap')).json();structures=d.structures||[];
 $('account').innerHTML='<option value="">Choisir un compte</option>'+structures.map(x=>`<option value="${esc(x.id)}">${esc(x.nom_entite)}${x.role==='ADMIN'?' (admin)':''}</option>`).join('')}catch(e){msg('Impossible de charger les comptes (hors ligne ?).',true)}}
window.login=run(async()=>{const id=Number($('account').value),password=$('password').value;if(!id||!password)throw Error('Choisissez le compte et saisissez le mot de passe.');
 const r=await fetch('/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,password})});const d=await r.json().catch(()=>({}));
 if(!r.ok||!d.token)throw Error(d.error||'Connexion refusée.');
 if(d.user?.role!=='ADMIN')throw Error('Cette page est réservée au District admin.');
 auth={token:d.token,user:d.user};localStorage.setItem(AUTH_KEY,JSON.stringify(auth));$('password').value='';await show()});
window.logout=(silent)=>{auth=null;localStorage.removeItem(AUTH_KEY);$('admin').hidden=true;$('login-card').hidden=false;if(silent!==true)msg('Déconnecté.')};
async function show(){if(auth?.user?.role!=='ADMIN'){$('admin').hidden=true;$('login-card').hidden=false;return}
 $('login-card').hidden=true;$('admin').hidden=false;$('who').textContent=auth.user.nom_entite||'';await refresh()}
window.refresh=run(async()=>{$('syncstate').textContent='Chargement depuis Neon…';
 const [s,p,c]=await Promise.all([api('/settings'),api('/programs'),api('/catalog')]);
 programs=p.programs;products=c.products;renderSettings(s.settings||{});renderPrograms();renderProducts();await loadInventories();
 $('syncstate').textContent=`${programs.length} programme(s) · ${products.length} article(s) · actualisé à ${new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}`});

/* 3 · Paramètres */
function renderSettings(s){const m=s.expiry_alert_months||'3',r=s.require_lot_expiry==='true';
 $('opt-body').innerHTML=`<tr><td>Alerte avant péremption</td><td>${esc(m)} mois</td></tr><tr><td>Lot et DLC obligatoires au comptage</td><td>${r?'Oui':'Non'}</td></tr>`;
 $('opt-months').value=m;$('opt-req').checked=r}
window.saveSettings=run(async()=>{await api('/settings','POST',{settings:{expiry_alert_months:Number($('opt-months').value),require_lot_expiry:$('opt-req').checked}});msg('Paramètres enregistrés : les appareils les reçoivent à leur prochaine synchronisation.');await refresh()});

/* 4 · Programmes */
function renderPrograms(){$('prog-body').innerHTML=programs.map(p=>`<tr><td>${esc(p.name)}</td><td>${p.product_count}</td><td><button onclick="renameProgram(${p.id})">Renommer</button> <button class="d" onclick="deleteProgram(${p.id})">Supprimer</button></td></tr>`).join('')||'<tr><td colspan="3" class="mu">Aucun programme.</td></tr>';
 const opts=programs.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
 const keep=$('art-prog').value;$('art-prog').innerHTML='<option value="">Tous les programmes</option>'+opts;$('art-prog').value=keep;
 $('f-prog').innerHTML='<option value="">— Programme —</option>'+opts}
window.saveProgram=run(async()=>{const name=$('prog-name').value.trim();if(!name)return;await api('/programs','POST',{name});$('prog-name').value='';await refresh()});
window.renameProgram=run(async id=>{const p=programs.find(x=>Number(x.id)===id),name=$('prog-name').value.trim();if(!name){$('prog-name').focus();throw Error('Saisissez le nouveau nom dans le champ « Nouveau programme », puis cliquez sur Renommer.')}await api('/programs','POST',{id,name});$('prog-name').value='';await refresh()});
window.deleteProgram=run(async id=>{const p=programs.find(x=>Number(x.id)===id);if(p.product_count&&!window.__armed?.[id]){(window.__armed=window.__armed||{})[id]=true;throw Error('« '+p.name+' » contient '+p.product_count+' article(s) : ils seront conservés sans programme. Cliquez de nouveau sur Supprimer pour confirmer.')}await api('/programs/'+id,'DELETE');await refresh()});

/* 5 · Articles */
const typeOf=d=>String(d.type||'PRODUCT').toUpperCase();
function codeLabel(d){const t=typeOf(d);return t==='PACK'?esc(d.code)+` <small>(colis ×${Number(d.factor||1)}${d.label?' · '+esc(d.label):''})</small>`:t==='LOT'?esc(d.code)+` <small>(lot ${esc(d.lot_number||d.label||'?')}${d.expiry_date?' · DLC '+esc(d.expiry_date):''})</small>`:esc(d.code)}
function codeLine(d){const t=typeOf(d);return t==='PACK'?[d.code,'COLIS',d.label||'',Number(d.factor||1)].join(';'):t==='LOT'?[d.code,'LOT',d.lot_number||d.label||'',d.expiry_date||''].join(';'):d.code}
function parseCodes(text){const out=[];for(const raw of String(text).split(/[\n\r]+/)){const p=raw.split(';').map(x=>x.trim());if(!p[0])continue;const t=(p[1]||'').toUpperCase();
 if(t==='COLIS'||t==='PACK'){const f=Number(String(p[3]||'1').replace(',','.'));if(!(f>0))throw Error('Facteur invalide pour le code '+p[0]+'.');out.push({code:p[0],type:'PACK',label:p[2]||'',factor:f})}
 else if(t==='LOT'){if(p[3]&&!/^\d{4}-\d{2}-\d{2}$/.test(p[3]))throw Error('DLC au format AAAA-MM-JJ pour le code '+p[0]+'.');out.push({code:p[0],type:'LOT',label:p[2]||'',factor:1,lot_number:p[2]||'',expiry_date:p[3]||null})}
 else out.push({code:p[0],type:'PRODUCT',label:'',factor:1})}return out}
const toneStyle={red:'background:#fde2e2;color:#9b1c1c',orange:'background:#ffedd5;color:#9a3412',yellow:'background:#fef3c7;color:#854d0e',green:'background:#dcfce7;color:#166534',blue:'background:#dbeafe;color:#1e40af',gray:'background:#e5e7eb;color:#374151',purple:'background:#f3e8ff;color:#6b21a8'};
function stockStatus(p){
 const lines=Number(p.lignes_inventaire||0),stock=Number(p.stock_disponible||0),cmm=Number(p.cmm_theorique||0),condition=Number(p.mois_conditionnement||1);
 if(!lines)return {cover:null,labels:[{text:'Inventaire validé manquant',tone:'gray'}],main:'Inventaire manquant',stock:null};
 let main,tone;
 const cover=cmm>0?stock/cmm:null;
 if(stock<=0){main='Rupture';tone='red'}
 else if(cmm<=0){main='Stock dormant (CMM nulle)';tone='gray'}
 else if(cover<=2){main='Commande urgente · risque de rupture';tone='orange'}
 else if(cover<4){main='Sous-stock';tone='yellow'}
 else if(cover>4){main='Surstock';tone='blue'}
 else{main='Stock équilibré';tone='green'}
 const labels=[{text:main,tone}];
 const expiry=String(p.peremption_proche||'').slice(0,10);
 if(stock>0&&expiry){
  const until=(Date.parse(expiry+'T00:00:00Z')-Date.now())/(86400000*30.4375);
  if(until<=Math.max(condition,cover||0))labels.push({text:'Risque de péremption · lot '+expiry,tone:'purple'});
 }
 return {cover,labels,main,stock};
}
const badge=x=>`<span style="display:inline-block;margin:2px;padding:4px 7px;border-radius:999px;font-size:12px;font-weight:700;${toneStyle[x.tone]||toneStyle.gray}">${esc(x.text)}</span>`;
function renderStockAlerts(){
 const el=$('stock-alerts');if(!el)return;
 const counts={Rupture:0,Urgent:0,Sous:0,Sur:0,Dormant:0,Peremption:0};
 for(const p of products){const s=stockStatus(p);for(const x of s.labels){if(x.text==='Rupture')counts.Rupture++;if(x.text.startsWith('Commande urgente'))counts.Urgent++;if(x.text==='Sous-stock')counts.Sous++;if(x.text==='Surstock')counts.Sur++;if(x.text.startsWith('Stock dormant'))counts.Dormant++;if(x.text.startsWith('Risque de péremption'))counts.Peremption++;}}
 const parts=[];if(counts.Rupture)parts.push(badge({text:`Rupture : ${counts.Rupture}`,tone:'red'}));if(counts.Urgent)parts.push(badge({text:`Commandes urgentes : ${counts.Urgent}`,tone:'orange'}));if(counts.Sous)parts.push(badge({text:`Sous-stocks : ${counts.Sous}`,tone:'yellow'}));if(counts.Sur)parts.push(badge({text:`Surstocks : ${counts.Sur}`,tone:'blue'}));if(counts.Dormant)parts.push(badge({text:`Stocks dormants : ${counts.Dormant}`,tone:'gray'}));if(counts.Peremption)parts.push(badge({text:`Risques de péremption : ${counts.Peremption}`,tone:'purple'}));
 el.innerHTML=parts.length?'<strong>Alertes calculées sur le dernier inventaire validé :</strong> '+parts.join(' '):'Aucune alerte calculable. Vérifiez le dernier inventaire validé et les CMM.';
}
window.renderProducts=()=>{const pid=$('art-prog').value,q=$('art-q').value.toLowerCase();
 const l=products.filter(p=>(!pid||p.program_id===pid)&&(p.name+' '+(p.barcodes||[]).join(' ')).toLowerCase().includes(q));
 $('art-body').innerHTML=l.slice(0,300).map(p=>{const s=stockStatus(p);return `<tr><td>${esc(p.program_name)}</td><td>${esc(p.name)}</td><td>${Number(p.mois_conditionnement||1).toLocaleString('fr-FR')} mois</td><td>${Number(p.cmm_theorique||0).toLocaleString('fr-FR',{maximumFractionDigits:2})}</td><td>${s.stock===null?'—':Number(s.stock).toLocaleString('fr-FR',{maximumFractionDigits:2})}</td><td>${s.cover===null?'—':s.cover.toLocaleString('fr-FR',{maximumFractionDigits:1})}</td><td>${s.labels.map(badge).join(' ')}</td><td>${esc(p.unit)}</td><td>${Number(p.unit_price_fcfa||0).toLocaleString('fr-FR')}</td><td>${(p.barcode_details||[]).map(codeLabel).join('<br>')}</td><td><button onclick="editProduct('${p.id}')">Modifier</button></td></tr>`}).join('')||'<tr><td colspan="11" class="mu">Aucun article.</td></tr>';
 renderStockAlerts();$('art-count').textContent=l.length+' article(s)'+(l.length>300?' · 300 premiers affichés, utilisez la recherche':'')};
function openForm(p){editing=p?p.id:crypto.randomUUID();$('art-title').textContent=p?'Modifier l’article':'Nouvel article';$('f-name').value=p?.name||'';$('f-prog').value=p?.program_id||'';$('f-unit').value=p?.unit||'';$('f-price').value=p?Number(p.unit_price_fcfa||0):'';$('f-condition-months').value=p?Number(p.mois_conditionnement||1):1;$('f-codes').value=p?(p.barcode_details||[]).map(codeLine).join('\n'):'';$('art-form').hidden=false;$('f-name').focus()}
window.newProduct=()=>openForm(null);window.editProduct=id=>openForm(products.find(p=>p.id===id));
window.saveProduct=e=>{e.preventDefault();run(async()=>{const details=parseCodes($('f-codes').value),months=Number($('f-condition-months').value);if(!details.length)throw Error('Saisissez au moins un code-barres.');if(!Number.isFinite(months)||months<=0||months>120)throw Error('Le conditionnement doit être compris entre 0,01 et 120 mois.');
 const r=await api('/barcodes/sync','POST',{replace_barcodes:true,items:[{id:editing,name:$('f-name').value.trim(),unit:$('f-unit').value.trim(),program_id:$('f-prog').value||null,unit_price_fcfa:Number($('f-price').value||0),mois_conditionnement:months,barcodes:[...new Set(details.map(x=>x.code))],barcode_details:details}]});
 if((r.conflicts||[]).length)throw Error('Code déjà lié à un autre article : '+r.conflicts.map(c=>c.barcode+' → '+c.linked_product_name).join(' ; '));
 $('art-form').hidden=true;msg('Article enregistré : le conditionnement et les alertes seront disponibles après actualisation.');await refresh()})();return false};

/* Excel */
window.exportXlsx=()=>{const wb=XLSX.utils.book_new(),A=[],C=[],L=[];
 for(const p of products){const prim=(p.barcode_details||[]).find(d=>typeOf(d)==='PRODUCT')||(p.barcode_details||[])[0];if(!prim)continue;
  A.push({code:prim.code,designation:p.name,programme:p.program_id?p.program_name:'',unite:p.unit,prix_fcfa:Number(p.unit_price_fcfa||0),mois_conditionnement:Number(p.mois_conditionnement||1)});
  for(const d of p.barcode_details||[]){if(d===prim)continue;if(typeOf(d)==='LOT')L.push({code_article:prim.code,code_lot:d.code,lot:d.lot_number||'',peremption:d.expiry_date||''});else C.push({code_article:prim.code,code_colis:d.code,libelle:d.label||'',facteur:Number(d.factor||1)})}}
 const add=(n,a)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(a),n);add('Articles',A);add('Colis',C);add('Lots',L);add('Programmes',programs.map(p=>({programme:p.name})));
 XLSX.writeFile(wb,'catalogue-inventaire-'+new Date().toISOString().slice(0,10)+'.xlsx')};
const nk=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,'_');
const dt=v=>typeof v==='number'?new Date(Math.round((v-25569)*864e5)).toISOString().slice(0,10):String(v||'').trim();
window.importXlsx=inp=>{const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=run(async e=>{
 const wb=XLSX.read(e.target.result,{type:'array'});
 const sh=n=>{const k=wb.SheetNames.find(x=>nk(x)===n);return k?XLSX.utils.sheet_to_json(wb.Sheets[k],{defval:''}).map(r=>Object.fromEntries(Object.entries(r).map(([a,b])=>[nk(a),typeof b==='string'?b.trim():b]))):[]};
 const rows=sh('articles'),colis=sh('colis'),lots=sh('lots');if(!rows.length)throw Error('Feuille « Articles » vide ou absente.');
 const names=new Set([...sh('programmes').map(x=>x.programme),...rows.map(x=>x.programme)].map(x=>String(x||'').trim()).filter(Boolean));
 for(const n of names)if(!programs.some(p=>p.name.toLowerCase()===n.toLowerCase()))await api('/programs','POST',{name:n}).catch(()=>{});
 programs=(await api('/programs')).programs;
 const items=[];
 for(const row of rows){const code=String(row.code||'').trim();if(!code)continue;
  const old=products.find(p=>(p.barcodes||[]).includes(code)),det=(old?.barcode_details||[]).map(d=>({code:d.code,type:d.type,factor:Number(d.factor||1),label:d.label||'',lot_number:d.lot_number||'',expiry_date:d.expiry_date||null}));
  const put=d=>{const i=det.findIndex(x=>x.code===d.code);if(i>=0)det[i]=d;else det.push(d)};
  if(!det.some(d=>d.code===code))put({code,type:'PRODUCT',factor:1,label:''});
  colis.filter(x=>String(x.code_article).trim()===code&&String(x.code_colis||'').trim()).forEach(x=>put({code:String(x.code_colis).trim(),type:'PACK',factor:Number(x.facteur)||1,label:String(x.libelle||'')}));
  lots.filter(x=>String(x.code_article).trim()===code&&String(x.code_lot||'').trim()).forEach(x=>put({code:String(x.code_lot).trim(),type:'LOT',factor:1,label:String(x.lot||''),lot_number:String(x.lot||''),expiry_date:dt(x.peremption)||null}));
  const pr=programs.find(p=>p.name.toLowerCase()===String(row.programme||'').toLowerCase());
  items.push({id:old?.id||crypto.randomUUID(),name:String(row.designation||old?.name||code),unit:String(row.unite||old?.unit||''),program_id:pr?pr.id:(old?.program_id||null),unit_price_fcfa:Number(row.prix_fcfa??old?.unit_price_fcfa??0)||0,mois_conditionnement:Number(row.mois_conditionnement??row.mois_de_conditionnement??old?.mois_conditionnement??1)||1,barcodes:det.map(d=>d.code),barcode_details:det})}
 const conflicts=[];for(let i=0;i<items.length;i+=100){const r=await api('/barcodes/sync','POST',{items:items.slice(i,i+100)});conflicts.push(...(r.conflicts||[]))}
 inp.value='';await refresh();
 msg(items.length+' article(s) importé(s).'+(conflicts.length?' Codes déjà liés à un autre article (non modifiés) : '+conflicts.slice(0,5).map(c=>c.barcode+' → '+c.linked_product_name).join(' ; '):''),conflicts.length>0)});r.readAsArrayBuffer(f)};

/* 6 · Inventaires */
window.loadInventories=run(async()=>{const q=new URLSearchParams();for(const [k,id] of [['structure','inv-struct'],['agent','inv-agent'],['from','inv-from'],['to','inv-to'],['validated','inv-valid']])if($(id).value)q.set(k,$(id).value);
 inventories=(await api('/inventories'+(q.toString()?'?'+q:''))).inventories;
 const names=[...new Set(structures.map(x=>x.nom_entite).concat(inventories.map(i=>i.structure)))].sort(),cur=$('inv-struct').value;
 $('inv-struct').innerHTML='<option value="">Toutes les structures</option>'+names.map(n=>`<option>${esc(n)}</option>`).join('');$('inv-struct').value=cur;
 $('inv-body').innerHTML=inventories.map(i=>`<tr><td>${esc(i.structure)}</td><td>${esc(i.agent||'—')}</td><td>${esc(i.inventory_date)}</td><td><span class="tag ${i.validated?'ok':''}">${i.validated?'Validé':'Non validé'}</span></td><td>${i.line_count}</td><td>${Number(i.total_value_fcfa||0).toLocaleString('fr-FR')}</td><td><button onclick="showInventory('${i.id}')">Détail</button> <button onclick="downloadInventory('${i.id}')">⬇️ Excel</button></td></tr>`).join('')||'<tr><td colspan="7" class="mu">Aucun inventaire pour ces filtres.</td></tr>'});
const lineRows=(h,lines)=>lines.map(x=>[h.structure,h.agent||'',h.inventory_date,h.validated?'Validé':'Non validé',x.program_name,x.product_name,x.barcode,x.lot,x.expiry_date||'',Number(x.quantity),x.unit,Number(x.unit_price_fcfa),Number(x.quantity)*Number(x.unit_price_fcfa)]);
const HEAD=['Structure','Agent','Date','Statut','Programme','Article','Code-barres','Lot','DLC','Quantité','Unité','Prix unitaire (FCFA)','Valeur (FCFA)'];
window.showInventory=run(async id=>{const d=(await api('/inventories/'+id)).inventory;$('detail-title').textContent=`${d.structure}${d.agent?' · '+d.agent:''} · ${d.inventory_date} · ${d.validated?'validé':'non validé'}`;
 $('detail-body').innerHTML=d.lines.map(x=>`<tr><td>${esc(x.program_name)}</td><td>${esc(x.product_name)}</td><td>${esc(x.barcode)}</td><td>${esc(x.lot)}</td><td>${esc(x.expiry_date||'')}</td><td>${Number(x.quantity)}</td><td>${esc(x.unit)}</td><td>${Number(x.unit_price_fcfa).toLocaleString('fr-FR')}</td></tr>`).join('')||'<tr><td colspan="8" class="mu">Aucune ligne.</td></tr>';$('detail').hidden=false;$('detail').scrollIntoView({behavior:'smooth'})});
const fname=s=>String(s||'sans-nom').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
window.downloadInventory=run(async id=>{const d=(await api('/inventories/'+id)).inventory,wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([HEAD,...lineRows(d,d.lines)]),'Inventaire');XLSX.writeFile(wb,`inventaire-${fname(d.structure)}-${fname(d.agent)}-${d.inventory_date}.xlsx`)});
window.downloadAll=run(async()=>{if(!inventories.length)throw Error('Aucun inventaire à télécharger.');if(inventories.length>100)throw Error('Plus de 100 inventaires : affinez les filtres (dates, structure, agent).');
 const wb=XLSX.utils.book_new(),by={},summary=[['Structure','Agent','Date','Statut','Lignes','Valeur (FCFA)']];
 for(const i of inventories){const d=(await api('/inventories/'+i.id)).inventory,key=(i.agent?i.agent+' - ':'')+i.structure;(by[key]=by[key]||[]).push(...lineRows(d,d.lines));summary.push([i.structure,i.agent||'',i.inventory_date,i.validated?'Validé':'Non validé',i.line_count,Number(i.total_value_fcfa||0)])}
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(summary),'Récapitulatif');
 const used=new Set(['Récapitulatif']);for(const [k,rows] of Object.entries(by)){let n=k.replace(/[\\/?*[\]:]/g,' ').slice(0,28)||'Agent',m=n,c=2;while(used.has(m))m=n.slice(0,26)+' '+c++;used.add(m);XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([HEAD,...rows]),m)}
 XLSX.writeFile(wb,'inventaires-agents-'+new Date().toISOString().slice(0,10)+'.xlsx');msg(inventories.length+' inventaire(s) téléchargé(s), un onglet par agent.')});

loadAccounts().then(show);
if('serviceWorker' in navigator)navigator.serviceWorker.register('/inventaire/sw.js',{scope:'/inventaire/'}).catch(()=>{});
})();
