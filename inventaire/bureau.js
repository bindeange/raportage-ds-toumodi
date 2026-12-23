(function(){
'use strict';
const AUTH_KEY='toumodi_inventory_auth', $=id=>document.getElementById(id);
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let auth=null,programs=[],products=[],inventories=[],editing=null,structures=[];
try{auth=JSON.parse(sessionStorage.getItem(AUTH_KEY)||'null')}catch(e){}
let timeout;const msg=(t,err)=>{clearTimeout(timeout);if(t)timeout=setTimeout(()=>msg(''),err?11000:4200);const m=$('msg');m.hidden=!t;m.textContent=t||'';m.className=err?'err':''};
async function api(path,method,body){
 const identity=auth;const r=await fetch('/api/inventory'+path,{method:method||'GET',headers:{'Content-Type':'application/json',...(auth?.token?{Authorization:'Bearer '+auth.token}:{})},body:body?JSON.stringify(body):undefined});
 const d=await r.json().catch(()=>({}));
 if(!auth||auth!==identity)throw Error('Session fermée.');if(r.status===401||r.status===403){logout(true);throw Error('Session expirée : reconnectez-vous.')}
 if(!r.ok||d.ok===false)throw Error(d.error||'Opération impossible.');return d}
const run=f=>async(...a)=>{try{msg('');return await f(...a)}catch(e){msg(e.message==='Failed to fetch'?'Serveur injoignable.':e.message,true)}};

const url=location.href;
window.copyLink=async()=>{try{await navigator.clipboard.writeText(url);msg('Lien copié.')}catch(e){msg(url)}};
/* Connexion */
async function loadAccounts(){try{const d=await (await fetch('/api/clinical/bootstrap')).json();structures=d.structures||[];
 $('account').innerHTML='<option value="">Choisir un compte</option>'+structures.filter(x=>x.role==='ADMIN').map(x=>`<option value="${esc(x.id)}">${esc(x.nom_entite)}${x.role==='ADMIN'?' (admin)':''}</option>`).join('')}catch(e){msg('Impossible de charger les comptes (hors ligne ?).',true)}}
window.login=run(async()=>{const id=Number($('account').value),password=$('password').value;if(!id||!password)throw Error('Choisissez le compte et saisissez le mot de passe.');
 const r=await fetch('/api/clinical/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,password})});const d=await r.json().catch(()=>({}));
 if(!r.ok||!d.token)throw Error(d.error||'Connexion refusée.');
 if(d.user?.role!=='ADMIN')throw Error('Cette page est réservée au District admin.');
 auth={token:d.token,user:d.user};sessionStorage.setItem(AUTH_KEY,JSON.stringify(auth));$('password').value='';await show()});
window.logout=(silent)=>{cancelImport();resetArticleEditor();tick++;auth=null;all=[];inventories=[];products=[];programs=[];for(const id of ['metrics','chart','recent','alerts','team','inv-body','detail-body','art-body','prog-body','who','syncstate'])$(id).textContent='';$('art-form').hidden=true;clearInv();sessionStorage.removeItem(AUTH_KEY);$('admin').hidden=true;$('login-card').hidden=false;if(silent!==true)msg('Déconnecté.')};
async function show(){if(auth?.user?.role!=='ADMIN'){$('admin').hidden=true;$('login-card').hidden=false;return}
 $('login-card').hidden=true;$('admin').hidden=false;$('who').textContent=auth.user.nom_entite||'';await refresh()}
window.refresh=run(async()=>{$('syncstate').textContent='Synchronisation Neon en cours…';
 const seq=++tick;await loadAccounts();if(seq!==tick)return;const [s,p,c,h]=await Promise.all([api('/settings'),api('/programs'),api('/catalog'),api('/inventories')]);if(seq!==tick)return;all=h.inventories;
 programs=p.programs;products=c.products;renderSettings(s.settings||{});renderPrograms();renderProducts();renderArticlePrograms();overview();await loadInventories();
 $('syncstate').textContent=`${programs.length} programme(s) · ${products.length} article(s) · synchronisé sur Neon à ${new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}`});

/* 3 · Paramètres */
function renderSettings(s){const m=s.expiry_alert_months||'3',r=s.require_lot_expiry==='true';
 $('opt-body').innerHTML=`<tr><td>Alerte avant péremption</td><td>${esc(m)} mois</td></tr><tr><td>Lot et DLC obligatoires au comptage</td><td>${r?'Oui':'Non'}</td></tr>`;
 $('opt-months').value=m;$('opt-req').checked=r}
window.saveSettings=run(async()=>{await api('/settings','POST',{settings:{expiry_alert_months:Number($('opt-months').value),require_lot_expiry:$('opt-req').checked}});msg('Règles enregistrées pour le district.');await refresh()});

/* 4 · Programmes */
function renderPrograms(){$('prog-body').innerHTML=programs.map(p=>`<tr><td>${esc(p.name)}</td><td>${p.product_count}</td><td>${['CMU','Recouvrables'].includes(p.name)?'<span class="mu">Programme de référence</span>':`<button onclick="renameProgram(${p.id})">Renommer</button> <button class="d" onclick="deleteProgram(${p.id})">Supprimer</button>`}</td></tr>`).join('')||'<tr><td colspan="3" class="mu">Aucun programme.</td></tr>';
 const opts=programs.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
 const keep=$('art-prog').value;$('art-prog').innerHTML='<option value="">Tous les programmes</option>'+opts;$('art-prog').value=keep;
 $('f-prog').innerHTML='<option value="">— Programme —</option>'+opts}
window.saveProgram=run(async()=>{const name=$('prog-name').value.trim();if(!name)return;await api('/programs','POST',{name});$('prog-name').value='';await refresh()});
window.renameProgram=run(async id=>{const p=programs.find(x=>Number(x.id)===id),name=$('prog-name').value.trim();if(!name){$('prog-name').focus();throw Error('Saisissez le nouveau nom dans le champ « Nouveau programme », puis cliquez sur Renommer.')}await api('/programs','POST',{id,name});$('prog-name').value='';await refresh()});
window.deleteProgram=run(async id=>{const p=programs.find(x=>Number(x.id)===id);if(!p.product_count&&!confirm('Supprimer le programme '+p.name+' ?'))return;if(p.product_count&&!window.__armed?.[id]){(window.__armed=window.__armed||{})[id]=true;throw Error('« '+p.name+' » contient '+p.product_count+' article(s) : ils seront conservés sans programme. Cliquez de nouveau sur Supprimer pour confirmer.')}await api('/programs/'+id,'DELETE');await refresh()});

/* Liste des articles : modification groupée par programme */
let articleDraft=null;
const articleCollator=new Intl.Collator('fr',{sensitivity:'base',numeric:true});
function selectedArticles(){const id=$('articles-program').value;return id?products.filter(p=>String(p.program_id)===id).sort((a,b)=>articleCollator.compare(a.name,b.name)||articleCollator.compare(a.cip||'',b.cip||'')):[]}
function renderArticlePrograms(){
 if(articleDraft)return;
 const select=$('articles-program'),keep=select.value;
 select.innerHTML='<option value="">Choisir un programme</option>'+[...programs].sort((a,b)=>articleCollator.compare(a.name,b.name)).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
 select.value=keep;renderArticleList();
}
function renderArticleList(){
 const editing=!!articleDraft,rows=editing?articleDraft:selectedArticles(),selection=$('articles-program').value;
 $('articles-program').disabled=editing;$('articles-edit').hidden=editing;$('articles-edit').disabled=!selection||!rows.length;
 $('articles-cancel').hidden=!editing;$('articles-save').disabled=true;
 $('articles-count').textContent=selection?rows.length+' article(s) · classement alphabétique par DCI':'Choisissez un programme pour afficher ses articles.';
 $('articles-body').innerHTML=rows.map(p=>editing?
  `<tr data-id="${esc(p.id)}"><td><input data-field="name" aria-label="DCI ${esc(p.name)}" value="${esc(p.name)}" maxlength="300" required></td><td><input data-field="unit" aria-label="Unité ${esc(p.name)}" value="${esc(p.unit||'')}" maxlength="80"></td><td><input data-field="price" aria-label="Prix ${esc(p.name)}" type="number" inputmode="decimal" min="0" max="999999999999" step="0.01" required value="${Number(p.unit_price_fcfa||0)}"></td></tr>`:
  `<tr><td>${esc(p.name)}${p.cip?`<small class="article-cip">CIP ${esc(p.cip)}</small>`:''}</td><td>${esc(p.unit||'—')}</td><td>${Number(p.unit_price_fcfa||0).toLocaleString('fr-FR',{maximumFractionDigits:2})}</td></tr>`
 ).join('')||'<tr><td colspan="3" class="empty">'+(selection?'Aucun article pour ce programme.':'Choisissez un programme.')+'</td></tr>';
 $('articles-changes').textContent=editing?'Modifiez les cellules nécessaires, puis enregistrez.':'';
}
window.renderArticleList=renderArticleList;
function articleChanges(){
 if(!articleDraft)return [];
 const originals=new Map(articleDraft.map(p=>[String(p.id),p]));
 return [...$('articles-body').querySelectorAll('tr[data-id]')].map(tr=>{
  const old=originals.get(tr.dataset.id),name=tr.querySelector('[data-field=name]').value.trim(),unit=tr.querySelector('[data-field=unit]').value.trim(),unit_price_fcfa=Number(tr.querySelector('[data-field=price]').value);
  const expected={name:old.name,unit:old.unit||'',unit_price_fcfa:Number(old.unit_price_fcfa||0)};
  return {id:old.id,name,unit,unit_price_fcfa,expected};
 }).filter(p=>p.name!==p.expected.name||p.unit!==p.expected.unit||p.unit_price_fcfa!==p.expected.unit_price_fcfa);
}
function updateArticleChanges(){if(!articleDraft)return;const n=articleChanges().length;$('articles-save').disabled=!n;$('articles-changes').textContent=n?n+' article(s) modifié(s), non enregistré(s).':'Aucune modification.'}
$('articles-form').addEventListener('input',updateArticleChanges);
window.startArticleEdit=()=>{articleDraft=selectedArticles().map(p=>({...p}));if(!articleDraft.length){articleDraft=null;return}renderArticleList();$('articles-body').querySelector('input')?.focus()};
function resetArticleEditor(){articleDraft=null;$('articles-program').disabled=false;$('articles-edit').hidden=false;$('articles-save').disabled=true;$('articles-body').innerHTML='';$('articles-changes').textContent='';$('articles-cancel').hidden=true}
window.cancelArticleEdit=()=>{if(articleChanges().length&&!confirm('Annuler les modifications non enregistrées ?'))return;articleDraft=null;renderArticlePrograms()};
window.saveArticleBatch=e=>{e.preventDefault();run(async()=>{
 if(!articleDraft)return;
 const items=articleChanges();if(!items.length)return;
 $('articles-save').disabled=true;$('articles-cancel').disabled=true;
 // Conserver les valeurs à envoyer ; éviter les modifications pendant la requête.
 for(const x of $('articles-body').querySelectorAll('input'))x.disabled=true;
 try{
  const result=await api('/catalog/articles/bulk','POST',{items});
  articleDraft=null;await refresh();msg(result.updated+' article(s) enregistré(s).');
 }finally{
  $('articles-cancel').disabled=false;for(const x of $('articles-body').querySelectorAll('input'))x.disabled=false;
  if(articleDraft)updateArticleChanges();
 }
 

})();return false};

/* 5 · Articles et fiches techniques */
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
 const l=products.filter(p=>(!pid||String(p.program_id)===pid)&&(!$('risk').value||stockStatus(p).labels.some(x=>x.tone===$('risk').value))&&(p.name+' '+(p.cip||'')+' '+(p.barcodes||[]).join(' ')).toLowerCase().includes(q));
 $('art-body').innerHTML=l.slice(0,300).map(p=>{const s=stockStatus(p);return `<tr><td>${esc(p.program_name)}</td><td>${esc(cipOf(p)||'—')}</td><td>${esc(p.name)}</td><td>${Number(p.mois_conditionnement||1).toLocaleString('fr-FR')} mois</td><td>${Number(p.cmm_theorique||0).toLocaleString('fr-FR',{maximumFractionDigits:2})}</td><td>${s.stock===null?'—':Number(s.stock).toLocaleString('fr-FR',{maximumFractionDigits:2})}</td><td>${s.cover===null?'—':s.cover.toLocaleString('fr-FR',{maximumFractionDigits:1})}</td><td>${s.labels.map(badge).join(' ')}</td><td>${esc(p.unit)}</td><td>${Number(p.unit_price_fcfa||0).toLocaleString('fr-FR')}</td><td>${(p.barcode_details||[]).map(codeLabel).join('<br>')}</td><td><button onclick="editProduct('${p.id}')">Fiche technique</button></td></tr>`}).join('')||'<tr><td colspan="12" class="mu">Aucun article.</td></tr>';
 renderStockAlerts();$('art-count').textContent=l.length+' article(s)'+(l.length>300?' · 300 premiers affichés, utilisez la recherche':'');
 const counts=new Map();for(const p of l){const cip=cipOf(p);if(cip){if(!counts.has(cip))counts.set(cip,[]);counts.get(cip).push(p)}}
 const repeated=[...counts.values()].filter(x=>x.length>1);
 $('cip-audit').textContent=l.filter(p=>programName(p)==='CMU').length+' article(s) CMU · '+l.filter(p=>!cipOf(p)).length+' CIP manquant(s) · '+repeated.length+' CIP partagé(s) ou répété(s). Détails dans l’onglet Contrôle CIP de l’export.'};
function openForm(p){editing=p?p.id:crypto.randomUUID();$('art-title').textContent=p?'Modifier l’article':'Nouvel article';$('f-name').value=p?.name||'';$('f-cip').value=p?cipOf(p):'';$('f-prog').value=p?.program_id||'';$('f-unit').value=p?.unit||'';$('f-price').value=p?Number(p.unit_price_fcfa||0):'';$('f-condition-months').value=p?Number(p.mois_conditionnement||1):1;$('f-codes').value=p?(p.barcode_details||[]).map(codeLine).join('\n'):'';$('art-form').hidden=false;$('f-name').focus()}
window.newProduct=()=>openForm(null);window.editProduct=id=>openForm(products.find(p=>p.id===id));
window.saveProduct=e=>{e.preventDefault();run(async()=>{const details=parseCodes($('f-codes').value),months=Number($('f-condition-months').value);const cip=$('f-cip').value.trim();if(!cip&&!details.length)throw Error('Saisissez un CIP ou au moins un code-barres.');if(!Number.isFinite(months)||months<=0||months>120)throw Error('Le conditionnement doit être compris entre 0,01 et 120 mois.');
 const r=await api('/barcodes/sync','POST',{replace_barcodes:true,items:[{id:editing,cip,name:$('f-name').value.trim(),unit:$('f-unit').value.trim(),program_id:$('f-prog').value||null,unit_price_fcfa:Number($('f-price').value||0),mois_conditionnement:months,barcodes:[...new Set(details.map(x=>x.code))],barcode_details:details}]});
 if((r.conflicts||[]).length)throw Error('Code déjà lié à un autre article : '+r.conflicts.map(c=>c.barcode+' → '+c.linked_product_name).join(' ; '));
 $('art-form').hidden=true;msg('Article enregistré : le conditionnement et les alertes seront disponibles après actualisation.');await refresh()})();return false};

/* Excel : le CIP et le programme sont indépendants des codes-barres. */
const nk=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const pk=s=>nk(s).replace(/_/g,'');
const canonicalProgram=s=>{const name=String(s||'').trim(),k=pk(name);
 if(/^(recouvrables?|medicaments?essentiels?|medicaments?essentiels?(et)?recouvrables?|recouvrables?(et)?medicaments?essentiels?)$/.test(k))return 'Recouvrables';
 if(/^(cmu|medicaments?cmu|cmumedicaments?|couverturemaladieuniverselle|cmucouverturemaladieuniverselle|couverturemaladieuniversellecmu)$/.test(k))return 'CMU';
 return k==='nonrenseigne'?'':name};
const programName=p=>canonicalProgram(p.program_id?p.program_name:'');
const primary=p=>(p.barcode_details||[]).find(d=>typeOf(d)==='PRODUCT'&&d.code);
// Compatibilité des anciens serveurs seulement : une valeur CIP vide explicite n'est jamais inventée.
const cipOf=p=>typeof p.cip==='string'?p.cip.trim():String(primary(p)?.code||'').trim();
const articleRef=p=>({identifiant_article:p.id,cip:cipOf(p),programme:programName(p)});
function catalogueWorkbook(){
 const wb=XLSX.utils.book_new(),A=[],C=[],L=[];
 for(const p of products){
  const ref=articleRef(p);
  A.push({...ref,designation:p.name,unite:p.unit,prix_fcfa:Number(p.unit_price_fcfa||0),mois_conditionnement:Number(p.mois_conditionnement||1),codes_barres:(p.barcode_details||[]).filter(d=>typeOf(d)==='PRODUCT').map(d=>d.code).join(';')});
  for(const d of p.barcode_details||[]){
   if(typeOf(d)==='LOT')L.push({...ref,code_article:ref.cip,code_lot:d.code,lot:d.lot_number||'',peremption:d.expiry_date||''});
   if(typeOf(d)==='PACK')C.push({...ref,code_article:ref.cip,code_colis:d.code,libelle:d.label||'',facteur:Number(d.factor||1)});
  }
 }
 const add=(n,a)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(a),n);
 add('Articles',A);add('Colis',C);add('Lots',L);add('Programmes',programs.map(p=>({programme:canonicalProgram(p.name),articles:products.filter(x=>String(x.program_id)===String(p.id)).length,sans_cip:products.filter(x=>String(x.program_id)===String(p.id)&&!cipOf(x)).length})));
 const index=new Map();for(const a of A){if(!a.cip)continue;if(!index.has(a.cip))index.set(a.cip,[]);index.get(a.cip).push(a)}
 const report=A.filter(a=>!a.cip).map(a=>({...a,anomalie:'CIP manquant'}));
 for(const rows of index.values())if(rows.length>1){const programSet=new Set(rows.map(a=>a.programme.toLowerCase()));for(const a of rows)report.push({...a,anomalie:programSet.size===rows.length?'CIP partagé entre programmes':'CIP répété à contrôler'})}
 if(report.length)add('Controle_CIP',report);
 return wb;
}
window.exportXlsx=()=>{XLSX.writeFile(catalogueWorkbook(),'catalogue-inventaire-'+new Date().toISOString().slice(0,10)+'.xlsx')};
const dt=v=>{if(typeof v==='number')return new Date(Math.round((v-25569)*864e5)).toISOString().slice(0,10);const t=String(v||'').trim(),m=t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):t};
const value=(row,...keys)=>{for(const k of keys)if(row[k]!==undefined&&row[k]!=='')return row[k];return ''};
const txt=(row,...keys)=>String(value(row,...keys)).trim();
const money=v=>v===''?'':typeof v==='number'?v:Number(String(v).replace(/\s/g,'').replace(',','.'));
function readRows(wb,name){
 const sheet=wb.Sheets[name],raw=XLSX.utils.sheet_to_json(sheet,{defval:''}),formatted=XLSX.utils.sheet_to_json(sheet,{defval:'',raw:false});
 return raw.map((r,i)=>Object.fromEntries(Object.entries(r).map(([k,v])=>{
  const key=nk(k),isCode=/(^cip$|^code(_|$)|^codes_|^identifiant_article$|^article_id$)/.test(key);
  return [key,isCode?String(formatted[i]?.[k]??v).trim():typeof v==='string'?v.trim():v];
 })));
}
function parseCatalogue(wb){
 const reserved=new Set(['colis','lots','programmes','controle','anomalies','sans_cip','cip_partages','controle_cip']);
 const grouped=new Map(),list=[];
 for(const sheetName of wb.SheetNames){
  if(reserved.has(nk(sheetName)))continue;
  const rows=readRows(wb,sheetName);
  if(!rows.length)continue;
  const first=rows[0];
  if(!['cip','code_cip','code','code_article','identifiant_article','article_id'].some(k=>k in first)||!['dci','designation','denomination','nom','nom_article'].some(k=>k in first))continue;
  const sheetProgram=programs.find(p=>canonicalProgram(p.name).toLowerCase()===canonicalProgram(sheetName).toLowerCase())?.name;
  const inferred=sheetProgram||(['CMU','Recouvrables'].includes(canonicalProgram(sheetName))?canonicalProgram(sheetName):'');
  for(const row of rows){
   if(!Object.values(row).some(v=>String(v||'').trim()))continue;
   const id=txt(row,'identifiant_article','article_id'),cip=txt(row,'cip','code_cip','code','code_article'),name=txt(row,'designation','dci','denomination','nom','nom_article');
   if(!cip&&!id)throw Error('CIP manquant dans « '+sheetName+' » : '+(name||'ligne sans désignation'));
   const program_name=canonicalProgram(txt(row,'programme','prog','famille','nom_famille')||inferred);
   const key=id?'id:'+id:program_name.toLowerCase()+'\0'+cip;
   const unit=txt(row,'unite','unite_de_comptage','unite_comptage'),price=money(value(row,'prix_fcfa','prix_de_vente','prix_vente','prix','pv')),months=money(value(row,'mois_conditionnement','mois_de_conditionnement'));
   let item=grouped.get(key);
   if(!item){item={id,cip,name,program_name,unit,unit_price_fcfa:price,mois_conditionnement:months,barcode_details:[]};grouped.set(key,item);list.push(item)}
   else{
    for(const [k,v] of Object.entries({cip,name,program_name,unit,unit_price_fcfa:price,mois_conditionnement:months})){
     if(v!==''&&item[k]!==''&&String(v)!==String(item[k]))throw Error('Informations différentes pour le CIP '+cip+' ('+program_name+').');
     if(item[k]==='')item[k]=v;
    }
   }
   const codeList=txt(row,'codes_barres','code_barres','code_barre','codesbarres','codebarre','codebarres');
   // Ancien export du bureau : « code » était un code-barres. Un vrai CIP ne devient pas automatiquement un code-barres.
   const oldCode=(!('cip' in row)&&!('code_cip' in row)&&('code' in row))?txt(row,'code'):'';
   for(const code of (codeList+';'+oldCode).split(/[;,\s]+/).filter(Boolean))if(!item.barcode_details.some(d=>d.code===code))item.barcode_details.push({code});
  }
 }
 if(!list.length)throw Error('Aucune feuille d’articles reconnue. Colonnes attendues : CIP, DCI (ou désignation), Programme.');
 for(const sheetName of wb.SheetNames){
  const type=nk(sheetName);if(!['colis','lots'].includes(type))continue;
  for(const row of readRows(wb,sheetName)){
   const barcode=txt(row,type==='colis'?'code_colis':'code_lot');if(!barcode)continue;
   const id=txt(row,'identifiant_article','article_id'),cip=txt(row,'cip','code_article'),pr=canonicalProgram(txt(row,'programme','prog'));
   const matches=id?list.filter(x=>x.id===id):list.filter(x=>x.cip===cip&&(!pr||x.program_name.toLowerCase()===pr.toLowerCase()));
   if(matches.length!==1)throw Error('Code '+barcode+' : article absent ou CIP ambigu ; renseignez le programme ou l’identifiant article.');
   const a=matches[0],d=type==='colis'?{code:barcode,type:'PACK',factor:money(value(row,'facteur'))||1,label:txt(row,'libelle')}:{code:barcode,type:'LOT',factor:1,label:txt(row,'lot'),lot_number:txt(row,'lot'),expiry_date:dt(value(row,'peremption','date_peremption'))||null};
   const i=a.barcode_details.findIndex(x=>x.code===barcode);if(i>=0)a.barcode_details[i]=d;else a.barcode_details.push(d);
  }
 }
 for(const a of list){
  if(!a.name&&!a.id)throw Error('DCI manquante pour le CIP '+a.cip);
  if(!a.program_name&&!a.id)throw Error('Programme manquant pour le CIP '+a.cip+'. Renseignez le programme, notamment CMU ou Recouvrables.');
  if([a.unit_price_fcfa,a.mois_conditionnement].some(v=>typeof v==='number'&&!Number.isFinite(v)))throw Error('Prix ou mois de conditionnement invalide pour '+a.cip);
 }
 return list;
}
let importMode='add',pendingImport=null,backupDone=false;
window.chooseImport=mode=>{cancelImport();importMode=mode;$('xfile').click()};
function cancelImport(){pendingImport=null;backupDone=false;$('import-preview').hidden=true;$('import-confirm').disabled=false;$('xfile').value=''}
window.cancelImport=cancelImport;
window.importXlsx=inp=>{const f=inp.files[0];if(!f)return;const mode=importMode,r=new FileReader();r.onload=run(async e=>{
 cancelImport();
 const items=parseCatalogue(XLSX.read(e.target.result,{type:'array'}));
 const preview=await api('/catalog/import','POST',{mode,items});
 pendingImport={mode,items,token:preview.token,removed:preview.removed};
 $('import-totals').textContent=preview.added+' nouveaux · '+preview.updated+' actualisés · '+preview.unchanged+' identiques · '+preview.removed+' à supprimer'+ (preview.without_cip?' · '+preview.without_cip+' sans CIP':'');
 const names=[...new Set([...Object.keys(preview.before||{}),...Object.keys(preview.after||{})])].sort();
 $('import-programs').innerHTML=names.map(n=>'<tr><td>'+esc(n)+'</td><td>'+Number(preview.before?.[n]||0)+'</td><td>'+Number(preview.after?.[n]||0)+'</td></tr>').join('');
 $('import-backup').hidden=mode!=='replace';$('import-confirm').disabled=mode==='replace';
 jump('catalogue');$('import-preview').hidden=false;$('import-preview').scrollIntoView({behavior:'smooth'});
 });r.readAsArrayBuffer(f)};
window.backupImport=()=>{XLSX.writeFile(catalogueWorkbook(),'sauvegarde-catalogue-'+new Date().toISOString().slice(0,10)+'.xlsx');backupDone=true;$('import-confirm').disabled=false};
window.applyImport=run(async()=>{
 const p=pendingImport;if(!p)return;
 if(p.mode==='replace'&&(!backupDone||!confirm('Remplacer définitivement le catalogue ? '+p.removed+' article(s) absent(s) seront supprimés. Les inventaires historiques seront conservés.')) )return;
 $('import-confirm').disabled=true;
 try{
  const result=await api('/catalog/import','POST',{mode:p.mode,items:p.items,token:p.token,apply:true,confirm_replace:p.mode==='replace'});
  cancelImport();await refresh();msg(result.added+' ajouté(s), '+result.updated+' actualisé(s), '+result.unchanged+' identique(s), '+result.removed+' supprimé(s).');
 }finally{if(pendingImport)$('import-confirm').disabled=p.mode==='replace'&&!backupDone}
});

/* 6 · Inventaires */
window.loadInventories=run(async()=>{const q=new URLSearchParams();for(const [k,id] of [['structure','inv-struct'],['agent','inv-agent'],['from','inv-from'],['to','inv-to'],['validated','inv-valid']])if($(id).value)q.set(k,$(id).value);
 $('detail').hidden=true;inventories=q.toString()?(await api('/inventories?'+q)).inventories:all;$('resultCount').textContent=inventories.length+' inventaire(s)'+(inventories.length>=500?' · Limite de 500 résultats atteinte. Affinez les filtres.':'');
 const names=[...new Set(structures.map(x=>x.nom_entite).concat(all.map(i=>i.structure),inventories.map(i=>i.structure)))].sort(),cur=$('inv-struct').value;
 $('inv-struct').innerHTML='<option value="">Toutes les structures</option>'+names.map(n=>`<option>${esc(n)}</option>`).join('');$('inv-struct').value=cur;
 $('inv-body').innerHTML=inventories.map(i=>`<tr><td>${esc(i.structure)}</td><td>${esc(i.agent||'—')}</td><td>${esc(i.inventory_date)}</td><td><span class="tag ${i.validated?'ok':''}">${i.validated?'Validé':'Non validé'}</span></td><td>${i.line_count}</td><td>${Number(i.total_value_fcfa||0).toLocaleString('fr-FR')}</td><td><button onclick="showInventory('${i.id}')">Détail</button> <button onclick="downloadInventory('${i.id}')">Excel</button></td></tr>`).join('')||'<tr><td colspan="7" class="mu">Aucun inventaire pour ces filtres.</td></tr>'});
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

let all=[], rangeStart='', rangeEnd='', activeUser='', tick=0;
const fmt=n=>Number(n||0).toLocaleString('fr-FR');
const day=d=>d?String(d).slice(0,10).split('-').reverse().join('/'):'—';
const stamp=d=>d?new Date(d).toLocaleString('fr-FR',{timeZone:'Africa/Abidjan',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
const pages=[...document.querySelectorAll('.page')];
function route(){
 const page=pages.find(x=>'#'+x.id===location.hash)||pages[0];
 for(const p of pages)p.hidden=p!==page;
 for(const a of document.querySelectorAll('nav a')){
  const active=a.hash==='#'+page.id;
  a.classList.toggle('active',active);
  if(active)$('title').textContent=a.textContent;
 }
 window.scrollTo(0,0);
}
window.addEventListener('hashchange',route);route();
function jump(id){location.hash=id;route()}
function clearInv(){
 for(const k of ['inv-agent','inv-struct','inv-valid','inv-from','inv-to'])$(k).value='';
 $('detail').hidden=true;
}
window.resetFilters=()=>{clearInv();loadInventories()};
window.periodList=async(valid='')=>{
 clearInv();$('inv-from').value=rangeStart;$('inv-to').value=rangeEnd;$('inv-valid').value=valid;
 jump('receptions');await loadInventories();
};
window.riskList=t=>{$('risk').value=t;$('art-prog').value='';$('art-q').value='';renderProducts();jump('catalogue')};
const tones={red:['Rupture','#ac3932','#ffe9e6'],orange:['Commande urgente','#975109','#fff0da'],yellow:['Sous-stock','#83610a','#fff6cc'],purple:['Risque de péremption','#7041a6','#f2eaff']};
function overview(){
 const n=Number($('period').value),today=new Date().toISOString().slice(0,10),iso=d=>new Date(d).toISOString().slice(0,10);
 const end=Date.parse(today),start=n?end-(n-1)*86400000:Math.min(end,...all.map(i=>Date.parse(i.inventory_date)));
 rangeStart=n?iso(start):'';rangeEnd=n?today:'';
 const rows=all.filter(i=>!n||(i.inventory_date>=rangeStart&&i.inventory_date<=rangeEnd));
 const done=rows.filter(i=>i.validated).length,total=rows.length,teams=new Set(rows.map(i=>i.structure)).size;
 const metrics=[['Inventaires reçus',total,'Comptages transmis','#3575c6','periodList()'],['Validés',done,total?Math.round(100*done/total)+' % des inventaires':'Aucun comptage','#0ba27d',"periodList('true')"],['Non validés',total-done,'À suivre avec les agents','#df8d29',"periodList('false')"],['Structures actives',teams,'Avec au moins un envoi','#8265d4','periodList()']];
 $('metrics').innerHTML=metrics.map(([t,v,h,c,f])=>'<button class="metric" style="--tone:'+c+'" onclick="'+f+'"><span>'+t+'</span><strong>'+fmt(v)+'</strong><em>'+h+'</em></button>').join('');
 const span=Math.max(1,1+Math.round((end-start)/86400000)),step=Math.ceil(span/8);
 let chart=[];
 for(let b=start;b<=end;b+=step*86400000){
  const lo=iso(b),hi=iso(Math.min(end,b+(step-1)*86400000));
  chart.push({lo,hi,count:rows.filter(i=>i.inventory_date>=lo&&i.inventory_date<=hi).length});
 }
 const max=Math.max(1,...chart.map(x=>x.count));
 $('chart').innerHTML=total?chart.map(x=>'<div class="col" title="'+day(x.lo)+' – '+day(x.hi)+'"><b>'+x.count+'</b><i style="height:'+Math.round(70*x.count/max)+'%"></i><span>'+day(x.lo).slice(0,5)+'</span></div>').join(''):'<p class="empty">Aucun comptage pour cette période.</p>';
 const labels=products.map(p=>stockStatus(p).labels);
 $('alerts').innerHTML=Object.entries(tones).map(([k,[name,c,b]])=>'<button class="alert" data-tone="'+k+'">'+name+'<b style="color:'+c+';background:'+b+'">'+fmt(labels.filter(a=>a.some(t=>t.tone===k)).length)+' ›</b></button>').join('');
 $('alerts').querySelectorAll('button').forEach(b=>b.onclick=()=>riskList(b.dataset.tone));
 const recent=rows.slice().sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at)).slice(0,6);
 $('recent').innerHTML=recent.map(i=>'<tr><td>'+esc(i.structure)+'</td><td>'+esc(i.agent||'—')+'</td><td>'+day(i.inventory_date)+'</td><td>'+stamp(i.updated_at)+'</td><td>'+fmt(i.line_count)+'</td><td><span class="tag '+(i.validated?'ok':'')+'">'+(i.validated?'Validé':'Non validé')+'</span></td><td><button>Consulter →</button></td></tr>').join('')||'<tr><td colspan="7" class="empty">Aucun inventaire reçu sur cette période.</td></tr>';
 $('recent').querySelectorAll('button').forEach((b,k)=>b.onclick=async()=>{await periodList();await showInventory(recent[k].id)});
 $('scope').textContent=(all.length>=500?'Indicateurs limités aux 500 derniers inventaires. ':'')+'Période selon la date d’inventaire. Horaires de réception en heure de Côte d’Ivoire.';
 $('mobileCount').textContent=products.length+' articles exportables, dont '+products.filter(p=>programName(p)==='CMU').length+' CMU. '+products.filter(p=>!cipOf(p)).length+' sans CIP à compléter avant l’import Android.';
 renderTeam();
}
function renderTeam(){
 const map=new Map();const ensure=name=>{if(!map.has(name))map.set(name,{name,agents:new Set(),total:0,done:0,last:0});return map.get(name)};
 for(const x of structures)if(x.role==='USER')ensure(x.nom_entite);
 for(const i of all){const o=ensure(i.structure);if(i.agent)o.agents.add(i.agent);o.total++;if(i.validated)o.done++;o.last=Math.max(o.last,Date.parse(i.updated_at)||0)}
 const q=$('findTeam').value.toLowerCase(),list=[...map.values()].filter(x=>[x.name,...x.agents].join(' ').toLowerCase().includes(q)).sort((a,b)=>b.last-a.last||a.name.localeCompare(b.name));
 $('team').innerHTML=list.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc([...x.agents].join(', ')||'—')+'</td><td>'+x.total+'</td><td>'+x.done+'</td><td>'+stamp(x.last)+'</td><td><button>Inventaires →</button></td></tr>').join('')||'<tr><td class="empty" colspan="6">Aucune structure trouvée.</td></tr>';
 $('team').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{clearInv();$('inv-struct').value=list[i].name;jump('receptions');loadInventories()});
}
$('findTeam').oninput=renderTeam;$('period').onchange=overview;
window.mobileExport=run(async()=>{
 const rows=[['CIP','Programme','DCI','Unité','Lot','Péremption','Prix de vente','Codes-barres','Identifiant article','Mois de conditionnement']];
 const byCip=new Map(),missing=[];
 for(const p of products){
  const cip=cipOf(p);if(!cip)missing.push([programName(p),p.name,p.id]);
  else{if(!byCip.has(cip))byCip.set(cip,new Set());byCip.get(cip).add(programName(p))}
  const items=p.barcode_details||[],lots=items.filter(d=>typeOf(d)==='LOT');
  for(const lot of lots.length?lots:[{}])rows.push([cip,programName(p),p.name,p.unit||'',lot.lot_number||'',lot.expiry_date||'',Number(p.unit_price_fcfa||0),items.filter(d=>typeOf(d)==='PRODUCT'||d===lot).map(d=>d.code).join(';'),p.id,Number(p.mois_conditionnement||1)]);
 }
 if(rows.length===1)throw Error('Le catalogue est vide.');
 const shared=[...byCip].filter(([,ps])=>ps.size>1).map(([cip,ps])=>[cip,[...ps].join(' / ')]);
 const wb=XLSX.utils.book_new(),add=(n,a)=>XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(a),n);
 add('Articles',rows);if(missing.length)add('Sans_CIP',[['Programme','DCI','Identifiant article'],...missing]);if(shared.length)add('CIP_partages',[['CIP','Programmes'],...shared]);
 add('Programmes',[['Programme','Articles'],...programs.map(p=>[p.name,products.filter(x=>String(x.program_id)===String(p.id)).length])]);
 XLSX.writeFile(wb,'Catalogue-Inventaire-DS.xlsx');
 if(missing.length||shared.length)msg('Tous les articles exportés. À vérifier avant import Android 2.0 : '+missing.length+' sans CIP et '+shared.length+' CIP partagés entre programmes (voir les onglets).',true);
});
for(const el of document.querySelectorAll('.legacy'))if(localStorage.getItem('inv2'))el.innerHTML='<a href="archives-v1.html">Retrouver mes anciens comptages</a>';
$('msg').onclick=()=>msg('');

loadAccounts().then(run(show));
if('serviceWorker' in navigator)navigator.serviceWorker.register('/inventaire/sw.js',{scope:'/inventaire/'}).catch(()=>{});
window.downloadApk=async()=>{
 try{
  if(auth?.user?.role!=='ADMIN')throw Error('Connexion administrateur requise.');
  const response=await fetch('/api/inventory/apk',{headers:{Authorization:'Bearer '+auth.token},cache:'no-store'});
  if(!response.ok)throw Error('Téléchargement non autorisé ou indisponible.');
  const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download='Inventaire-DS.apk';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){msg(e.message)}
};
window.showAudit=run(async()=>{
 const data=await api('/audit');
 $('audit-events').innerHTML='<table><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Élément</th></tr></thead><tbody>'+data.events.map(e=>'<tr><td>'+esc(e.event_at||e.recorded_at)+'</td><td>'+esc(e.claimed_operator||e.operator_name)+'<small> · transmis par '+esc(e.operator_name)+'</small></td><td>'+esc(e.action)+'</td><td>'+esc(e.section)+' · '+esc(e.object_key)+'</td></tr>').join('')+'</tbody></table>';
});
})();


