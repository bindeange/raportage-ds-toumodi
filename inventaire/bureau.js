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
 if(!auth||auth!==identity)throw Error('Session fermée.');if(r.status===401){logout(true);throw Error('Session expirée : reconnectez-vous.')}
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
window.logout=(silent)=>{window.clearInventoryFinance?.();closePhone(true);countDraft=null;countLoadedOwner='';resetCountReferences();resetCountPaste();clearCountLine();$('count-rows').textContent='';$('count-title').textContent='';$('count-value').textContent='';$('count-work').hidden=true;$('count-start').hidden=false;cancelImport();resetArticleEditor();tick++;auth=null;all=[];inventories=[];products=[];programs=[];for(const id of ['metrics','chart','recent','alerts','team','inv-body','detail-body','art-body','prog-body','who','syncstate'])$(id).textContent='';$('art-form').hidden=true;clearInv();sessionStorage.removeItem(AUTH_KEY);$('admin').hidden=true;$('login-card').hidden=false;if(silent!==true)msg('Déconnecté.')};
async function show(){if(auth?.user?.role==='ADMIN'&&auth.user.id==null){sessionStorage.removeItem(AUTH_KEY);auth=null}
 if(auth?.user?.role!=='ADMIN'){$('admin').hidden=true;$('login-card').hidden=false;return}
 $('login-card').hidden=true;$('admin').hidden=false;$('who').textContent=auth.user.nom_entite||'';refreshApkRelease();await refresh()}
window.refresh=run(async()=>{$('syncstate').textContent='Synchronisation Neon en cours…';
 const seq=++tick;await loadAccounts();if(seq!==tick)return;const [s,p,c,h]=await Promise.all([api('/settings'),api('/programs'),api('/catalog'),api('/inventories')]);if(seq!==tick)return;all=h.inventories;
 programs=p.programs;products=c.products;prepareCount();renderSettings(s.settings||{});renderPrograms();renderProducts();renderArticlePrograms();overview();window.loadInventoryFinance?.();await loadInventories();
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
 $('detail').hidden=true;detailInventory=null;inventories=q.toString()?(await api('/inventories?'+q)).inventories:all;$('resultCount').textContent=inventories.length+' inventaire(s)'+(inventories.length>=500?' · Limite de 500 résultats atteinte. Affinez les filtres.':'');
 const names=[...new Set(structures.map(x=>x.nom_entite).concat(all.map(i=>i.structure),inventories.map(i=>i.structure)))].sort(),cur=$('inv-struct').value;
 $('inv-struct').innerHTML='<option value="">Toutes les structures</option>'+names.map(n=>`<option>${esc(n)}</option>`).join('');$('inv-struct').value=cur;
 $('inv-body').innerHTML=inventories.map(i=>`<tr><td>${esc(i.structure)}</td><td>${esc(i.agent||'—')}</td><td>${esc(i.inventory_date)}</td><td><span class="tag ${i.validated?'ok':''}">${i.validated?'Validé':'Non validé'}</span></td><td>${i.line_count}</td><td>${Number(i.total_value_fcfa||0).toLocaleString('fr-FR')}</td><td><button onclick="showInventory('${i.id}')">Détail</button> <button onclick="downloadInventory('${i.id}')">Excel</button></td></tr>`).join('')||'<tr><td colspan="7" class="mu">Aucun inventaire pour ces filtres.</td></tr>'});
const lineRows=(h,lines)=>lines.map(x=>[h.structure,h.agent||'',h.inventory_date,h.validated?'Validé':'Non validé',x.program_name,x.product_name,x.barcode,x.lot,x.expiry_date||'',Number(x.quantity),x.unit,Number(x.unit_price_fcfa),Number(x.quantity)*Number(x.unit_price_fcfa)]);
const HEAD=['Structure','Agent','Date','Statut','Programme','Article','Code-barres','Lot','DLC','Quantité','Unité','Prix unitaire (FCFA)','Valeur (FCFA)'];
let detailInventory=null;
window.showInventory=run(async id=>{const d=(await api('/inventories/'+id)).inventory;detailInventory=d;renderDetailActions(d);$('detail-title').textContent=`${d.structure}${d.agent?' · '+d.agent:''} · ${d.inventory_date} · ${d.validated?'validé':'non validé'}`;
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
 detailInventory=null;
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

// GS1 DataMatrix : identifiants (AI) et séparateur FNC1 transmis comme ASCII 29.
 // Les champs variables ne sont jamais découpés en devinant les chiffres suivants.
 const GS='\x1d';
 const gs1Fields={
  '00':[18,18,true],'01':[14,14,true],'02':[14,14,true],
  '10':[0,20,false],'11':[6,6,true],'12':[6,6,true],'13':[6,6,true],'15':[6,6,true],
  '16':[6,6,true],'17':[6,6,true],'20':[2,2,true],'21':[0,20,false],'22':[0,20,false],
  '30':[0,8,true],'37':[0,8,true],'240':[0,30,false],'241':[0,30,false],
  '242':[0,6,true],'250':[0,30,false],'251':[0,30,false],
  '710':[0,20,false],'711':[0,20,false],'712':[0,20,false],'713':[0,20,false],
  '714':[0,20,false],'715':[0,20,false],'716':[0,20,false]
 };
 for(let i=90;i<=99;i++)gs1Fields[String(i)]=[0,i===90?30:90,false];
 function gtinValid(v){
  if(!/^\d{14}$/.test(v))return false;
  return [...v].reduce((sum,d,i)=>sum+Number(d)*(i%2===0?3:1),0)%10===0;
 }
 function gs1Date(v){
  if(!/^\d{6}$/.test(v))throw Error('Date de péremption GS1 invalide.');
  const year=2000+Number(v.slice(0,2)),month=Number(v.slice(2,4)),day=Number(v.slice(4));
  if(month<1||month>12)throw Error('Mois de péremption GS1 invalide.');
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  if(day>last)throw Error('Jour de péremption GS1 invalide.');
  return {value:year+'-'+v.slice(2,4)+'-'+String(day||last).padStart(2,'0'),legacyDay:day===0};
 }
 function parseScan(raw){
  const original=String(raw??'').trim(),plain={code:original,lot:'',exp:''};
  const explicit=/^\]d2/i.test(original)||original.startsWith(GS)||/^\(\d{2,4}\)/.test(original);
  const payload=original.replace(/^\]d2/i,'').replace(/^\x1d/,'');
  // Certains lecteurs suppriment le préfixe FNC1. Un GTIN valide au début permet
  // alors de reconnaître les chaînes GS1 usuelles sans confondre un EAN-13.
  if(!explicit&&!(payload.startsWith('01')&&payload.length>=16&&gtinValid(payload.slice(2,16))))return plain;
  const fields=Object.create(null);
  try{
   const add=(ai,value)=>{
    const rule=gs1Fields[ai];if(!rule)throw Error('Identifiant GS1 non pris en charge : '+ai+'.');
    const [fixed,max,numeric]=rule;
    if(!value||value.length>max||(fixed&&value.length!==fixed)||(numeric&&!/^\d+$/.test(value))||/[\x00-\x1f\x7f]/.test(value))throw Error('Champ GS1 ('+ai+') invalide.');
    if(Object.prototype.hasOwnProperty.call(fields,ai))throw Error('Identifiant GS1 répété : '+ai+'.');
    fields[ai]=value;
   };
   if(payload.startsWith('(')){
    let rest=payload;
    while(rest){const m=/^\((\d{2,4})\)(.*?)(?=\(\d{2,4}\)|$)/s.exec(rest);if(!m||!m[0].length)throw Error('Structure GS1 invalide.');add(m[1],m[2]);rest=rest.slice(m[0].length)}
   }else{
    let i=0;
    while(i<payload.length){
     if(payload[i]===GS)throw Error('Séparateur GS1 inattendu.');
     const ai=[4,3,2].map(n=>payload.slice(i,i+n)).find(a=>Object.prototype.hasOwnProperty.call(gs1Fields,a));
     if(!ai)throw Error('Identifiant GS1 non pris en charge.');
     i+=ai.length;const [fixed]=gs1Fields[ai];
     if(fixed){add(ai,payload.slice(i,i+fixed));i+=fixed;if(payload[i]===GS)i++}
     else{let end=payload.indexOf(GS,i);if(end<0)end=payload.length;add(ai,payload.slice(i,end));i=end+1}
    }
   }
   if(!gtinValid(fields['01']||''))throw Error('GTIN absent ou clé de contrôle invalide.');
   const date=fields['17']?gs1Date(fields['17']):{value:'',legacyDay:false};
   return {gs1:true,code:fields['01'],lot:fields['10']||'',exp:date.value,legacyDay:date.legacyDay,serial:fields['21']||'',
    // Une association LOT peut être stable même si chaque boîte a son propre numéro de série.
    lotCode:fields['10']?'01'+fields['01']+'10'+fields['10']:'',payload};
  }catch(e){return {...plain,gs1:true,error:e.message}}
 }
/* Poste de comptage : brouillon local par compte, transmission et validation distinctes. */
let countDraft=null,countLoadedOwner='',countEditing=null,countPendingScan=null,countBusy=false,phone=null,phoneQueue=[],installPrompt=null;
const fcfa=n=>Number(n||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' FCFA';
const localDay=()=>new Date().toISOString().slice(0,10);
const countKey=()=>auth?.user?.id!=null?'invds:desktop-draft:'+auth.user.id:null;
const accountStructure=name=>structures.find(s=>s.role==='USER'&&s.nom_entite===name&&!/(^|[^a-z0-9])iccm([^a-z0-9]|$)/i.test(name));
const recProgram=name=>/^(mi|recouvrables?|medicaments?essentiels?(et)?recouvrables?|medicaments?essentiels?|medicamentsetintrants|recouvrables?(et)?medicaments?essentiels?)$/.test(pk(name));
const accountLink=(name,d)=>{const e=accountStructure(name);if(!e)return false;location.href='comptabilite.html?entity='+encodeURIComponent(e.id)+'&year='+encodeURIComponent(d.slice(0,4))+'#rapprochement';return true};
function renderDetailActions(d){
 $('detail-validate').hidden=!!d.validated||!d.sync_revision||!d.lines?.length;
 $('detail-account').hidden=!d.validated||!accountStructure(d.structure)||!d.lines?.some(x=>recProgram(x.program_name));
 const total=(d.lines||[]).reduce((a,l)=>a+Number(l.quantity||0)*Number(l.unit_price_fcfa||0),0);
 $('detail-state').textContent=(d.lines||[]).length+' ligne(s) · '+fcfa(total)+(d.validated?' · Inventaire validé':' · En attente de validation');
}
$('detail-account').onclick=()=>{if(detailInventory)accountLink(detailInventory.structure,detailInventory.inventory_date)};
$('detail-validate').onclick=run(async()=>{
 const d=detailInventory;if(!d||d.validated||!d.sync_revision)return;
 if(!confirm('Valider le comptage complet de '+d.structure+' du '+d.inventory_date+' ? Vérifiez les lots, quantités et prix.'))return;
 $('detail-validate').disabled=true;
 try{await api('/inventories/'+d.id+'/validate','POST',{expected_revision:Number(d.sync_revision),complete:true});await refresh();await showInventory(d.id);msg('Inventaire validé. Les Recouvrables éligibles apparaissent en comptabilité.')}
 finally{$('detail-validate').disabled=false}
});
function saveCountLocal(){
 const key=countKey();if(!key||!countDraft)return;
 localStorage.setItem(key,JSON.stringify(countDraft));
}
function prepareCount(){
 const keepS=$('count-structure').value,keepP=$('count-program').value;
 $('count-structure').innerHTML='<option value="">Choisir…</option>'+structures.filter(x=>x.role==='USER'||x.role==='ADMIN').map(x=>'<option value="'+esc(x.nom_entite)+'">'+esc(x.nom_entite)+'</option>').join('');
 $('count-program').innerHTML='<option value="">Choisir…</option>'+programs.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('');
 $('count-structure').value=keepS;$('count-program').value=keepP;
 $('count-date').max=localDay();if(!$('count-date').value)$('count-date').value=localDay();if(!$('count-agent').value)$('count-agent').value=auth?.user?.nom_entite||'';
 const owner=countKey();if(owner&&countLoadedOwner!==owner){
  countLoadedOwner=owner;countDraft=null;resetCountReferences();resetCountPaste();
  try{const d=JSON.parse(localStorage.getItem(owner)||'null');if(d?.id&&Array.isArray(d.lines)&&!d.finalized)countDraft=d}catch{}
  clearCountLine();
 }
 renderCount();if(countDraft)void loadCountReferences(countDraft);
}
/* Saisie unifiée : données de référence et suggestions DCI/lot/code. */
let countReferences=[],referenceOwner=null,referenceLoading=false,countSuggestions=[],countChoice=-1,countPasteRows=[];
const countProducts=()=>countDraft?products.filter(p=>String(p.program_id)===String(countDraft.programId)):[];
const normDCI=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const hasValue=v=>v!==null&&v!==undefined&&String(v).trim()!=='';
function resetCountReferences(){
 countReferences=[];referenceOwner=null;referenceLoading=false;$('count-reference-state').textContent='';
}
async function loadCountReferences(d){
 if(!d||referenceOwner===d.id)return;
 referenceOwner=d.id;countReferences=[];referenceLoading=true;
 $('count-reference-state').textContent='Recherche des derniers lots et prix validés…';renderCount();
 try{
  const result=await api('/count-reference?'+new URLSearchParams({structure:d.structure,program_id:d.programId,date:d.date}));
  if(countDraft!==d)return;
  if(!Array.isArray(result.references))throw Error('Historique non retourné');
  countReferences=result.references;
  $('count-reference-state').textContent='Références actualisées : derniers comptages de la structure, puis du district.';
 }catch(e){
  if(countDraft===d)$('count-reference-state').textContent='Historique indisponible : références du catalogue utilisées. Vérifiez les lots et les prix.';
 }finally{if(countDraft===d){referenceLoading=false;renderCount()}}
}
function countLots(p){
 const lots=new Map();
 const entries=[...(p?.lots||[]),...(p?.barcode_details||[]).filter(b=>typeOf(b)==='LOT'),...countReferences.filter(r=>r.product_id===p?.id),...(countDraft?.lines||[]).filter(l=>l.productId===p?.id).map(l=>({lot_number:l.lot,expiry_date:l.expiry}))];
 for(const l of entries){const lot=l.lot_number;if(lot&&(!lots.has(lot)||!lots.get(lot)))lots.set(lot,l.expiry_date||'')}
 return lots;
}
function latestCountLot(p){
 const past=countReferences.find(r=>r.product_id===p.id&&r.lot_number);
 if(past)return past.lot_number;
 const known=[...(p.lots||[]),...(p.barcode_details||[]).filter(b=>typeOf(b)==='LOT')].filter(l=>l.lot_number&&l.updated_at).sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)));
 if(known.length)return known[0].lot_number;
 const lots=[...countLots(p).keys()];
 // Sans date de référence, ne pas choisir arbitrairement parmi plusieurs lots.
 return lots.length===1?lots[0]:'';
}
function countDefaults(p,lot){
 const refs=countReferences.filter(r=>r.product_id===p.id),exact=refs.find(r=>r.lot_number===lot);
 const sameLine=countDraft?.lines.find(l=>l.productId===p.id&&l.lot===lot);
 const lastPrice=refs.find(r=>Number(r.unit_price_fcfa)>0);
 const catalogPrice=Number(p.unit_price_fcfa||0);
 const price=sameLine?.unitPriceFcfa??(Number(exact?.unit_price_fcfa)>0?Number(exact.unit_price_fcfa):catalogPrice>0?catalogPrice:lastPrice?Number(lastPrice.unit_price_fcfa):hasValue(p.unit_price_fcfa)?catalogPrice:null);
 const source=exact?(exact.same_structure?'Dernier comptage de la structure':'Dernier comptage du district'):'Catalogue';
 return {lot,expiry:exact?.expiry_date||countLots(p).get(lot)||'',unit:sameLine?.unit||exact?.unit||p.unit||'',unitPriceFcfa:price,source};
}
function fillCountOptions(selected=''){
 $('count-product').innerHTML='<option value="">Choisir un article…</option>'+countProducts().map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+(p.cip?' · '+esc(p.cip):'')+'</option>').join('');
 $('count-product').value=selected;
}
function selectCountProduct(id){
 const p=countProducts().find(p=>p.id===id);
 $('count-unit').value=p?.unit||'';
 const lots=countLots(p);
 $('count-known-lot').innerHTML='<option value="">Nouveau lot / saisir</option>'+[...lots].map(([lot,expiry])=>'<option value="'+esc(lot)+'">'+esc(lot)+(expiry?' · '+esc(expiry):'')+'</option>').join('');
 $('count-known-lot').value='';$('count-lot').value='';$('count-expiry').value='';
 $('count-price').value=p?String(countDefaults(p,'').unitPriceFcfa??''):'';
}
function hideCountSuggestions(){
 countSuggestions=[];countChoice=-1;$('count-suggestions').hidden=true;$('count-code').setAttribute('aria-expanded','false');$('count-code').removeAttribute('aria-activedescendant');
}
function searchCount(q){
 const term=pk(q),raw=normDCI(q);if(!term)return [];
 const includes=s=>pk(s).includes(term),exact=s=>normDCI(s)===raw;
 const matches=[];
 for(const p of countProducts()){
  const details=p.barcode_details||[],productCodes=[...new Set([p.cip,...(p.barcodes||[]),...details.map(b=>b.code)].filter(Boolean))].filter(c=>!details.some(b=>b.code===c&&typeOf(b)==='LOT'));
  const code=productCodes.find(exact)||productCodes.find(includes);
  if(includes(p.name)||code)matches.push({p,code:code||'',info:code?'Code / CIP : '+code:'DCI'+(p.cip?' · CIP '+p.cip:''),rank:exact(p.name)||exact(code)?0:2});
  for(const [lot,expiry] of countLots(p)){
   const b=details.find(b=>typeOf(b)==='LOT'&&b.lot_number===lot&&exact(b.code))||details.find(b=>typeOf(b)==='LOT'&&b.lot_number===lot&&includes(b.code));
   if(includes(lot)||b)matches.push({p,lot,expiry,code:b?.code||'',info:'Lot '+lot+(expiry?' · DLC '+expiry:'')+(b?' · Code '+b.code:''),rank:exact(lot)||exact(b?.code)?0:1});
  }
 }
 return matches.sort((a,b)=>a.rank-b.rank||articleCollator.compare(a.p.name,b.p.name)||articleCollator.compare(a.lot||'',b.lot||''));
}
function renderCountSuggestions(){
 const q=$('count-code').value.trim();if(!countDraft||!q||countBusy||referenceLoading){hideCountSuggestions();return}
 const all=searchCount(q);countSuggestions=all.slice(0,60);countChoice=-1;
 $('count-suggestions').innerHTML=countSuggestions.map((r,i)=>'<button type="button" role="option" id="count-suggestion-'+i+'" aria-selected="false" data-result="'+i+'"><span>'+esc(r.p.name)+'</span><small>'+esc(r.info)+'</small></button>').join('')+(all.length>60?'<p class="mu">60 premiers résultats — précisez votre recherche.</p>':!all.length?'<p class="mu">Aucune correspondance. Un code scanné inconnu peut être associé manuellement.</p>':'');
 $('count-suggestions').hidden=false;$('count-code').setAttribute('aria-expanded','true');$('count-code').removeAttribute('aria-activedescendant');
}
function focusCountRow(i){
 const row=$('count-rows').querySelector('tr[data-index="'+i+'"]');if(!row)return;
 $('count-rows').querySelectorAll('.count-active').forEach(x=>x.classList.remove('count-active'));
 row.classList.add('count-active');row.scrollIntoView({block:'nearest',inline:'nearest'});
 row.querySelector('[data-field=quantity]')?.focus({preventScroll:true});
}
function addCountProduct(p,details={},otherLot=false){
 if(!countDraft||countBusy)return -1;
 const lines=countDraft.lines,existing=lines.findIndex(l=>l.productId===p.id);
 // Une DCI déjà présente est sélectionnée ; un lot précis peut créer une autre ligne.
 if(!otherLot&&details.lot===undefined&&existing>=0)return existing;
 const lot=otherLot?'':(details.lot??latestCountLot(p)),duplicate=lines.findIndex(l=>l.productId===p.id&&l.lot===lot);
 if(duplicate>=0)return duplicate;
 if(lines.length>=10000)throw Error('Limite de 10 000 lignes par inventaire.');
 const defaults=countDefaults(p,lot),line={id:crypto.randomUUID(),productId:p.id,productName:p.name,cip:p.cip||'',programName:countDraft.program,barcode:details.code||p.cip||'',...defaults,expiry:details.expiry||defaults.expiry,quantity:null,association:null};
 lines.push(line);countDraft.dirty=true;return lines.length-1;
}
function chooseCountSuggestion(r){
 if(!r||countBusy)return;
 if(!$('count-barcode').hidden){msg('Terminez d’abord l’association du code.',true);return}
 if(!$('count-line').hidden){$('count-scan-state').textContent='Terminez ou annulez d’abord l’association du code.';return}
 const i=addCountProduct(r.p,{...r,expiry:undefined});hideCountSuggestions();$('count-code').value='';saveCountLocal();renderCount();focusCountRow(i);
}
$('count-code').oninput=renderCountSuggestions;
$('count-code').onkeydown=e=>{
 if(e.key==='Escape'){hideCountSuggestions();return}
 if($('count-suggestions').hidden||!countSuggestions.length)return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
  e.preventDefault();countChoice=(countChoice+(e.key==='ArrowDown'?1:countChoice<0?countSuggestions.length:-1)+countSuggestions.length)%countSuggestions.length;
  $('count-suggestions').querySelectorAll('[data-result]').forEach((el,i)=>el.setAttribute('aria-selected',String(i===countChoice)));
  const item=$('count-suggestion-'+countChoice);$('count-code').setAttribute('aria-activedescendant',item.id);item.scrollIntoView({block:'nearest'});
 }else if(e.key==='Enter'&&countChoice>=0){e.preventDefault();chooseCountSuggestion(countSuggestions[countChoice])}
};
$('count-suggestions').onclick=e=>{const b=e.target.closest('[data-result]');if(b)chooseCountSuggestion(countSuggestions[Number(b.dataset.result)])};
document.addEventListener('click',e=>{if(!e.target.closest('.count-lookup'))hideCountSuggestions()});
let countPasteEpoch=0,countPasteSnapshot=null,countPasteSummary=null,countPasteApplying=false,countMsupplyLoading=false,countPasteLabels=new Map();
const isCurrentRecouvrables=()=>pk(countDraft?.program||'')==='recouvrables';
function resetCountPaste(){
 $('count-msupply-browser').hidden=true;countPasteEpoch++;countPasteRows=[];countPasteSnapshot=null;countPasteSummary=null;countPasteApplying=false;countMsupplyLoading=false;countPasteLabels=new Map();
 $('count-paste').hidden=true;$('count-paste-text').value='';$('count-paste-text').disabled=false;$('count-paste-preview').disabled=false;$('count-paste-close').disabled=false;
 $('count-paste-rows').textContent='';$('count-paste-state').textContent='';$('count-paste-review').hidden=true;
 $('count-msupply-state').textContent='';$('count-msupply-user').value='';$('count-msupply-password').value='';$('count-msupply-login').hidden=true;
 $('count-msupply-list-label').hidden=true;$('count-msupply-list').innerHTML='<option value="">Choisir la liste</option>';
}
$('count-paste-open').onclick=()=>{if(countBusy||referenceLoading||countPasteApplying)return;hideCountSuggestions();if(!$('count-line').hidden||!$('count-barcode').hidden||!$('count-recall-panel').hidden){msg('Terminez l’association du code avant le collage.',true);return}$('count-paste').hidden=false;$('count-paste-text').focus()};
$('count-paste-close').onclick=()=>{
 if(countPasteApplying)return;
 if(countPasteRows.length&&!confirm(countPasteRows.length+' DCI restent à rapprocher. Fermer sans les ajouter ? Les lignes reconnues sont déjà conservées dans le brouillon.'))return;
 resetCountPaste();
};
$('count-paste-text').oninput=()=>{
 $('count-msupply-browser').hidden=true;countPasteEpoch++;countPasteRows=[];countPasteSnapshot=null;countPasteSummary=null;countMsupplyLoading=false;
 $('count-paste-review').hidden=true;$('count-paste-state').textContent='';$('count-msupply-password').value='';$('count-msupply-login').hidden=true;
};
function pasteSummary(){
 const s=countPasteSummary;if(!s)return '';
 return s.recognized+' DCI reconnue(s) automatiquement · '+s.added+' ligne(s) ajoutée(s) · '+s.present+' déjà présente(s) ou répétée(s) · '+countPasteRows.length+' à rapprocher'+(s.ignored?' · '+s.ignored+' ignorée(s)':'');
}
function finishCountPaste(){
 const state=pasteSummary();resetCountPaste();renderCount();$('count-scan-state').textContent=state+'. Renseignez les quantités physiques.';
}
function renderPasteLabels(){
 const ps=countProducts(),labels=new Map();
 for(const p of ps){let label=CountRecognition.label(p);if(labels.has(label))label+=' · '+p.id;labels.set(label,p)}
 countPasteLabels=labels;
 $('count-paste-local-options').innerHTML=[...labels.keys()].map(label=>'<option value="'+esc(label)+'"></option>').join('');
}
function candidateLabel(r,localByCode){
 const p=r.item,local=localByCode?.get(p.code)||[];
 let target='';
 if(localByCode)target=local.length>1?' · CIP local ambigu':local.length===1?' · Catalogue : '+local[0].name+(local[0].unit?' ('+local[0].unit+')':''):' · À créer dans le catalogue';
 return (r.exact?'Concordance exacte':'Suggestion — vérifier '+(r.sameNumbers?'la présentation':'le dosage et la présentation'))+' : '+p.name+' · CIP '+p.code+(p.unit?' · '+p.unit:' · unité non renseignée')+target;
}
function renderCountPaste(){
 renderPasteLabels();
 const localByCode=new Map();
 if(isCurrentRecouvrables())for(const p of countProducts())if(p.cip){const code=String(p.cip);if(!localByCode.has(code))localByCode.set(code,[]);localByCode.get(code).push(p)}
 $('count-paste-rows').innerHTML=countPasteRows.map((r,i)=>{
  const matches=countPasteSnapshot?CountRecognition.compare(r.name,countPasteSnapshot.items):[];
  if(r.msId&&!countPasteSnapshot?.items.some(x=>x.id===r.msId))r.msId='';
  const picked=countPasteSnapshot?.items.find(x=>x.id===r.msId);
  if(picked&&!matches.some(x=>x.item.id===picked.id))matches.unshift({item:picked,exact:false,sameNumbers:false});
  const exact=matches.filter(m=>m.exact).length, status=!countPasteSnapshot?(countMsupplyLoading?'Recherche de la liste…':'Liste mSupply à synchroniser'):exact>1?'Plusieurs correspondances exactes':exact===1?'1 correspondance exacte à confirmer':matches.length?'Suggestions à vérifier':'Aucune correspondance dans cette liste';
  let remote='<small>'+esc(status)+'</small>';
  if(matches.length&&isCurrentRecouvrables()){
   const top=matches.find(m=>m.item.id===r.msId)||matches[0];
   remote+='<small class="count-msupply-best">'+esc(candidateLabel(top,localByCode))+'</small>';
   remote+='<select data-msupply="'+i+'" aria-label="Correspondance mSupply '+esc(r.name)+'"><option value="">Choisir une correspondance…</option>'+matches.map(m=>'<option value="'+esc(m.item.id)+'"'+(r.msId===m.item.id?' selected':'')+'>'+esc(candidateLabel(m,localByCode))+'</option>').join('')+'</select>';
  }else if(matches.length)remote+='<ul>'+matches.map(m=>'<li>'+esc(candidateLabel(m))+'</li>').join('')+'</ul><small>À traiter dans un inventaire Recouvrables.</small>';
  if(countPasteSnapshot)remote+='<button type="button" data-ms-all="'+i+'">Parcourir tous les produits mSupply</button>';
  return '<tr><td>'+esc(r.name)+(r.ambiguous?'<small>Plusieurs DCI locales identiques</small>':'')+(r.error?'<small class="err">'+esc(r.error)+'</small>':'')+'</td><td><input data-paste="'+i+'" list="count-paste-local-options" autocomplete="off" aria-label="Correspondance locale '+esc(r.name)+'" placeholder="Chercher dans ce programme" value="'+esc(r.localValue||'')+'"></td><td>'+remote+'</td><td><button type="button" data-paste-ignore="'+i+'">Ignorer</button></td></tr>';
 }).join('');
 $('count-msupply-program-note').textContent=isCurrentRecouvrables()?'Confirmez la DCI et le CIP proposés. Un article absent du catalogue pourra être créé dans Recouvrables ; quantité et prix inconnu restent à saisir.':'Le catalogue complet est proposé à titre de comparaison ; elles ne sont pas ajoutées à un programme différent.';
 $('count-paste-review').hidden=!countPasteRows.length;
 updateCountPaste();
}
let msBrowserRow=null,msBrowserOffset=0;
function renderMsBrowser(){
 if(!countPasteRows.includes(msBrowserRow)||!countPasteSnapshot){$('count-msupply-browser').hidden=true;return}
 const term=CountRecognition.normalize($('count-msupply-search').value);
 const rows=countPasteSnapshot.items.filter(p=>!term||CountRecognition.normalize(p.name+' '+p.code+' '+p.unit).includes(term));
 const size=100;msBrowserOffset=Math.min(msBrowserOffset,Math.max(0,Math.floor((rows.length-1)/size)*size));
 $('count-msupply-browser-state').textContent=rows.length+' produit(s) · '+(rows.length?msBrowserOffset+1:0)+'–'+Math.min(rows.length,msBrowserOffset+size)+' affichés';
 $('count-msupply-browser-results').innerHTML=rows.slice(msBrowserOffset,msBrowserOffset+size).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name+' · CIP '+p.code+' · '+(p.unit||'Unité non renseignée'))+'</option>').join('');
 $('count-msupply-prev').disabled=msBrowserOffset===0;$('count-msupply-next').disabled=msBrowserOffset+size>=rows.length;$('count-msupply-choose').disabled=!isCurrentRecouvrables()||!rows.length;
}
$('count-msupply-browser-close').onclick=()=>{$('count-msupply-browser').hidden=true;msBrowserRow=null};
$('count-msupply-search').oninput=()=>{msBrowserOffset=0;renderMsBrowser()};
$('count-msupply-prev').onclick=()=>{msBrowserOffset=Math.max(0,msBrowserOffset-100);renderMsBrowser()};
$('count-msupply-next').onclick=()=>{msBrowserOffset+=100;renderMsBrowser()};
$('count-msupply-choose').onclick=()=>{const id=$('count-msupply-browser-results').value;if(!id||!isCurrentRecouvrables()||!countPasteRows.includes(msBrowserRow)||!countPasteSnapshot?.items.some(p=>p.id===id))return;msBrowserRow.msId=id;msBrowserRow.localId='';msBrowserRow.localValue='';$('count-msupply-browser').hidden=true;msBrowserRow=null;renderCountPaste()};
$('count-paste-rows').addEventListener('click',e=>{const b=e.target.closest('[data-ms-all]');if(!b||countPasteApplying||!countPasteSnapshot)return;msBrowserRow=countPasteRows[Number(b.dataset.msAll)];msBrowserOffset=0;$('count-msupply-browser-title').textContent='Tous les produits mSupply — '+msBrowserRow.name;$('count-msupply-search').value='';$('count-msupply-browser').hidden=false;renderMsBrowser();$('count-msupply-search').focus()});
function updateCountPaste(){
 $('count-paste-state').textContent=pasteSummary();
 const selected=countPasteRows.filter(r=>r.localId||r.msId).length;
 $('count-paste-apply').disabled=!selected||countBusy||countPasteApplying;
 $('count-paste-apply').textContent='Ajouter les rapprochements sélectionnés'+(selected?' ('+selected+')':'');
}
function showCountMsupplySnapshot(snapshot){
 countPasteSnapshot=snapshot&&Array.isArray(snapshot.items)&&snapshot.scope==='all-items'&&snapshot.list&&snapshot.refreshedAt?snapshot:null;
 if(countPasteSnapshot){
  const s=countPasteSnapshot;
  $('count-msupply-state').textContent=s.list.name+' · '+s.items.length+' produit(s) · synchronisée le '+new Date(s.refreshedAt).toLocaleString('fr-FR')+'. Comparaison avec ce catalogue sauvegardé.';
  $('count-msupply-login').hidden=true;
 }else{
  $('count-msupply-state').textContent='Aucun catalogue complet mSupply synchronisé. Connectez-vous pour réaliser la comparaison.';
  $('count-msupply-login').hidden=false;
 }
 renderCountPaste();
}
async function loadCountMsupply(epoch,draft){
 countMsupplyLoading=true;$('count-msupply-state').textContent='Lecture du catalogue complet mSupply sauvegardé…';renderCountPaste();
 try{
  const res=await api('/msupply-recouvrables');
  if(epoch!==countPasteEpoch||countDraft!==draft)return;
  countMsupplyLoading=false;showCountMsupplySnapshot(res.snapshot);
 }catch(e){
  if(epoch!==countPasteEpoch||countDraft!==draft)return;
  countMsupplyLoading=false;showCountMsupplySnapshot(null);$('count-msupply-state').textContent='Liste mSupply indisponible : '+e.message+'. Les DCI reconnues restent dans le tableau.';
 }
}
$('count-msupply-refresh').onclick=()=>{
 $('count-msupply-login').hidden=!$('count-msupply-login').hidden;
 if(!$('count-msupply-login').hidden)$('count-msupply-user').focus();else $('count-msupply-password').value='';
};
$('count-msupply-login').onsubmit=run(async e=>{
 e.preventDefault();if(countMsupplyLoading||countPasteApplying||!countPasteRows.length)return;
 const epoch=countPasteEpoch,draft=countDraft,username=$('count-msupply-user').value,password=$('count-msupply-password').value,listId='';
 if(!$('count-msupply-list-label').hidden&&!listId)throw Error('Choisissez la liste Recouvrables.');
 if(!$('count-msupply-list-label').hidden&&!confirm('Confirmez que la liste sélectionnée est celle des produits Recouvrables.'))return;
 countMsupplyLoading=true;$('count-msupply-sync').disabled=true;$('count-msupply-state').textContent='Connexion mSupply et téléchargement de la liste complète…';
 try{
  const res=await api('/msupply-recouvrables','POST',{username,password});
  if(epoch!==countPasteEpoch||countDraft!==draft)return;
  if(Array.isArray(res.choices)){
   $('count-msupply-list-label').hidden=false;
   $('count-msupply-list').innerHTML='<option value="">Choisir la liste Recouvrables</option>'+res.choices.map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join('');
   $('count-msupply-state').textContent=res.explicit?'Le nom Recouvrables n’a pas été identifié automatiquement. Sélectionnez précisément sa liste et ressaisissez le mot de passe.':'Plusieurs listes Recouvrables : choisissez la bonne liste et ressaisissez le mot de passe.';
  }else{
   $('count-msupply-list-label').hidden=true;$('count-msupply-list').value='';countMsupplyLoading=false;showCountMsupplySnapshot(res.snapshot);
  }
 }catch(e){if(epoch===countPasteEpoch&&countDraft===draft)$('count-msupply-state').textContent='Synchronisation mSupply non effectuée : '+e.message+(countPasteSnapshot?' La liste sauvegardée reste affichée.':'')}
 finally{if(epoch===countPasteEpoch&&countDraft===draft){$('count-msupply-password').value='';$('count-msupply-sync').disabled=false;countMsupplyLoading=false}}
});
$('count-paste-preview').onclick=run(async()=>{
 if(!countDraft||countBusy||referenceLoading||countPasteApplying)return;
 const rows=$('count-paste-text').value.split(/\r?\n|\r/).map(row=>row.split('\t'));
 if(rows.some(r=>r.slice(1).some(c=>c.trim())))throw Error('Collez une seule colonne Excel, sans les autres cellules.');
 const names=rows.map(r=>r[0].trim()).filter(Boolean);
 if(['dci','designation','article','designation article','nom article'].includes(normDCI(names[0])))names.shift();
 if(!names.length||names.length>1500)throw Error('Collez entre 1 et 1 500 DCI à la fois.');
 const draft=countDraft,ps=countProducts(),epoch=++countPasteEpoch;
 const recognized=names.map(name=>({name,...CountRecognition.recognizeLocal(name,ps)}));
 const ids=new Set(recognized.filter(r=>r.product).map(r=>r.product.id));
 if(draft.lines.length+[...ids].filter(id=>!draft.lines.some(l=>l.productId===id)).length>10000)throw Error('Limite de 10 000 lignes par inventaire.');
 const before=draft.lines.length;
 for(const id of ids)addCountProduct(ps.find(p=>p.id===id));
 const added=draft.lines.length-before,known=recognized.filter(r=>r.product).length;
 countPasteSummary={recognized:known,added,present:known-added,ignored:0};
 countPasteRows=recognized.filter(r=>!r.product).map(r=>({name:r.name,ambiguous:r.ambiguous,localValue:'',localId:'',msId:'',error:''}));
 countPasteSnapshot=null;countMsupplyLoading=false;$('count-msupply-password').value='';$('count-msupply-user').value='';$('count-msupply-list-label').hidden=true;$('count-msupply-list').value='';$('count-msupply-login').hidden=true;$('count-msupply-sync').disabled=false;
 // Sauvegarder la partie reconnue avant toute connexion à mSupply.
 saveCountLocal();renderCount();
 if(!countPasteRows.length){finishCountPaste();return}
 renderCountPaste();await loadCountMsupply(epoch,draft);
});
$('count-paste-rows').oninput=e=>{
 const el=e.target.closest('[data-paste]');if(!el)return;
 const r=countPasteRows[Number(el.dataset.paste)];if(!r)return;
 r.localValue=el.value;
 const product=countPasteLabels.get(el.value)||CountRecognition.recognizeLocal(el.value,countProducts()).product;
 r.localId=product?.id||'';if(r.localId){r.msId='';const remote=$('count-paste-rows').querySelector('[data-msupply="'+el.dataset.paste+'"]');if(remote)remote.value=''}
 updateCountPaste();
};
$('count-paste-rows').onchange=e=>{
 const el=e.target.closest('[data-msupply]');if(!el||!isCurrentRecouvrables())return;
 const r=countPasteRows[Number(el.dataset.msupply)];if(!r)return;
 r.msId=el.value;if(r.msId){r.localId='';r.localValue='';const local=$('count-paste-rows').querySelector('[data-paste="'+el.dataset.msupply+'"]');if(local)local.value=''}
 renderCountPaste();
};
$('count-paste-rows').onclick=e=>{
 const el=e.target.closest('[data-paste-ignore]');if(!el||countPasteApplying)return;
 countPasteRows.splice(Number(el.dataset.pasteIgnore),1);countPasteSummary.ignored++;
 if(!countPasteRows.length)finishCountPaste();else renderCountPaste();
};
$('count-paste-apply').onclick=run(async()=>{
 if(!countDraft||countBusy||referenceLoading||countPasteApplying)return;
 const draft=countDraft,epoch=countPasteEpoch,selected=countPasteRows.filter(r=>r.localId||r.msId);
 if(!selected.length)return;
 const remote=selected.filter(r=>r.msId);
 if(remote.length){
  if(!isCurrentRecouvrables())throw Error('Les articles Recouvrables doivent être ajoutés dans le programme Recouvrables.');
  if(!countPasteSnapshot)throw Error('Actualisez la liste mSupply.');
  if(!confirm('Confirmez les '+remote.length+' rapprochement(s) Recouvrables sélectionné(s), y compris les dosages, formes et CIP. Les articles absents seront créés dans le catalogue ; le prix et la quantité non connus resteront à renseigner.'))return;
 }
 if(draft.lines.length+selected.length>10000)throw Error('Limite de 10 000 lignes par inventaire.');
 countPasteApplying=true;$('count-paste-text').disabled=true;$('count-paste-preview').disabled=true;$('count-paste-close').disabled=true;$('count-paste-rows').inert=true;renderCount();updateCountPaste();
 try{
  for(const r of selected){
   if(epoch!==countPasteEpoch||countDraft!==draft)return;
   r.error='';
   try{
    let p=r.localId?countProducts().find(p=>p.id===r.localId):null,created=false;
    if(r.localId&&!p)throw Error('Article local indisponible. Actualisez le catalogue.');
    if(r.msId){
     const item=countPasteSnapshot.items.find(x=>x.id===r.msId);
     if(!item)throw Error('Produit mSupply indisponible. Actualisez la liste.');
     const candidates=countProducts().filter(p=>String(p.cip||'')===item.code);
     if(candidates.length>1)throw Error('CIP ambigu dans le catalogue local.');
     p=candidates[0];
     if(!p){
      if(!item.unit)throw Error('Unité absente dans mSupply : complétez d’abord la fiche du catalogue.');
      const result=await api('/articles/create','POST',{article:{id:crypto.randomUUID(),name:item.name,cip:item.code,unit:item.unit,program_name:draft.program,unit_price_fcfa:0}});
      if(epoch!==countPasteEpoch||countDraft!==draft)return;
      if(!result.article||String(result.article.program_id)!==String(draft.programId)||result.article.cip!==item.code)throw Error('Création du produit non confirmée.');
      p={...result.article,lots:[],barcodes:[],barcode_details:[]};
      const existing=products.find(x=>x.id===p.id);if(existing)p=existing;else products.push(p);
      created=result.created===true;
     }
    }
    const before=draft.lines.length,i=addCountProduct(p);
    if(i<0)throw Error('Ajout au brouillon impossible.');
    if(draft.lines.length>before){
     countPasteSummary.added++;
     if(created){draft.lines[i].source='Catalogue mSupply';draft.lines[i].unitPriceFcfa=null}
    }else countPasteSummary.present++;
    countPasteRows.splice(countPasteRows.indexOf(r),1);saveCountLocal();renderCount();
   }catch(e){if(epoch!==countPasteEpoch||countDraft!==draft)return;r.error=e.message}
  }
 }finally{
  if(epoch===countPasteEpoch&&countDraft===draft){
   countPasteApplying=false;$('count-paste-text').disabled=false;$('count-paste-preview').disabled=false;$('count-paste-close').disabled=false;$('count-paste-rows').inert=false;
   if(!countPasteRows.length)finishCountPaste();else {renderCountPaste();renderCount()}
  }
 }
});
let countBarcodeLine=null,recallRows=[];
function renderCountRecall(){
 const q=pk($('count-recall-search').value),ps=countProducts(),rows=new Map();
 for(const r of countReferences){
  const p=ps.find(x=>x.id===r.product_id);if(!p)continue;
  const entry={productId:p.id,productName:p.name,cip:p.cip,lot:r.lot_number||'',expiry:r.expiry_date||'',historical:true};
  rows.set(JSON.stringify([p.id,entry.lot]),entry);
 }
 for(const l of countDraft?.lines||[])if(hasValue(l.quantity))rows.set(JSON.stringify([l.productId,l.lot]),l);
 recallRows=[...rows.values()].filter(l=>!q||pk(l.productName+' '+(l.cip||'')+' '+(l.lot||'')).includes(q)).sort((a,b)=>a.productName.localeCompare(b.productName,'fr')||String(a.lot).localeCompare(String(b.lot),'fr'));
 $('count-recall-results').innerHTML=recallRows.slice(0,200).map((l,i)=>'<option value="'+i+'">'+esc(l.productName+' · '+(l.lot||'Sans lot')+' · '+(l.historical?'Historique':'Comptage actuel'))+'</option>').join('');
 $('count-recall-state').textContent=recallRows.length+' résultat(s)'+(recallRows.length>200?' · Affinez la recherche (200 affichés).':'');
 $('count-recall-choose').disabled=!recallRows.length;
}
$('count-recall').onclick=()=>{if(!countDraft||countBusy||referenceLoading||!$('count-line').hidden||!$('count-barcode').hidden||!$('count-paste').hidden)return;$('count-recall-panel').hidden=false;$('count-recall-search').value='';renderCountRecall();$('count-recall-search').focus()};
$('count-recall-close').onclick=()=>{$('count-recall-panel').hidden=true;recallRows=[];advancePhone()};
$('count-recall-search').oninput=renderCountRecall;
$('count-recall-choose').onclick=()=>{const v=$('count-recall-results').value;if(v==='')return;const l=recallRows[Number(v)];if(l){$('count-recall-panel').hidden=true;openCountBarcode(l)}};

function openCountBarcode(line,raw=''){
 if(!line||countBusy||countPasteApplying||!countDraft||(!line.historical&&!hasValue(line.quantity)))return;
 if(!raw&&!$('count-line').hidden){msg('Terminez d’abord la saisie du code.',true);return}
 if(!raw&&!$('count-barcode').hidden){msg('Terminez d’abord l’association ouverte.',true);return}
 $('count-line').hidden=true;countPendingScan=null;countEditing=null;countBarcodeLine=line;
 $('count-barcode').reset();$('count-barcode').hidden=false;$('count-barcode-title').textContent=line.productName+' · '+(line.lot||'Sans lot');
 $('count-barcode-type').options[1].disabled=!line.lot;
 $('count-barcode-value').value=raw;
 const p=countProducts().find(p=>p.id===line.productId);
 $('count-barcode-known').textContent='Codes déjà associés : '+([...(p?.barcodes||[])].join(', ')||'aucun');
 $('count-barcode-value').focus();
}
$('count-associate-existing').onclick=()=>{
 const scan=countPendingScan,pid=$('count-product').value,lot=$('count-lot').value.trim();
 const rows=countDraft?.lines.filter(l=>l.productId===pid&&hasValue(l.quantity))||[];
 const line=rows.find(l=>l.lot===lot)||(rows.length===1&&!scan?.lot?rows[0]:null);
 if(!line){msg('Choisissez le lot déjà compté, puis associez le code.',true);return}
 openCountBarcode(line,scan?.raw||'');
};
$('count-barcode-close').onclick=()=>{if(countBusy)return;clearCountLine();advancePhone();$('count-code').focus()};
$('count-barcode').onsubmit=run(async e=>{
 e.preventDefault();const l=countBarcodeLine,p=countProducts().find(p=>p.id===l?.productId),raw=$('count-barcode-value').value.trim(),type=$('count-barcode-type').value;
 if(countBusy||!p||!countDraft||(!l.historical&&!countDraft.lines.includes(l)))return;
 const scan=parseScan(raw);if(scan.error)throw Error(scan.error);
 if(scan.legacyDay&&!confirm('Utiliser la date de fin de mois '+scan.exp+' ?'))return;
 if(type==='LOT'&&(!l.lot||(scan.lot&&scan.lot!==l.lot)))throw Error('Le lot scanné ne correspond pas au lot sélectionné.');
 const ref=countLots(p).get(l.lot);if(type==='LOT'&&scan.exp&&(ref||l.expiry)&&scan.exp!==(ref||l.expiry))throw Error('DLC scannée différente de la référence.');
 const code=type==='LOT'?(scan.lotCode||scan.code):scan.code;
 if(!code||code.length>120)throw Error('Code invalide.');
 const norm=c=>/^\d{8,14}$/.test(c)?c.replace(/^0+/,''):c;
 for(const product of products){
  const details=(product.barcode_details||[]).filter(b=>norm(b.code)===norm(code));
  if(details.some(b=>product.id!==p.id||typeOf(b)!==type||(type==='LOT'&&b.lot_number!==l.lot))||(product.id!==p.id&&(product.barcodes||[]).some(b=>norm(b)===norm(code))))throw Error('Code déjà associé à un autre article ou lot.');
 }
 const assoc={code,product_id:p.id,type,...(type==='LOT'?{lot_number:l.lot,expiry_date:ref||l.expiry||scan.exp||null}:{})};
 countBusy=true;renderCount();$('count-barcode').inert=true;
 try{
  const result=await api('/mobile/catalog/sync','POST',{barcodes:[assoc],lots:[]});
  if(result.conflicts?.length||result.lot_conflicts?.length)throw Error('Conflit de code-barres ou de lot.');
  p.barcodes=[...new Set([...(p.barcodes||[]),code])];p.barcode_details=[...(p.barcode_details||[]).filter(b=>b.code!==code),assoc];
  clearCountLine();msg('Code associé au catalogue sans modifier le comptage.');
 }finally{countBusy=false;$('count-barcode').inert=false;renderCount();advancePhone()}
});
function clearCountLine(){
 countBarcodeLine=null;recallRows=[];$('count-recall-panel').hidden=true;$('count-barcode').hidden=true;$('count-barcode').reset();$('count-associate-existing').hidden=true;countEditing=null;countPendingScan=null;$('count-line').reset();$('count-line').hidden=true;$('count-code').value='';$('count-scan-state').textContent='';
 $('count-association').hidden=true;$('count-add').textContent='Enregistrer la ligne';
 hideCountSuggestions();fillCountOptions();selectCountProduct('');
}
const validCountNumber=(v,max)=>hasValue(v)&&Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=max;
function updateCountTotals(){
 const d=countDraft;if(!d)return;
 const missing=d.lines.filter(l=>!hasValue(l.quantity)).length;
 $('count-value').textContent=fcfa(d.lines.reduce((a,l)=>a+(hasValue(l.quantity)&&hasValue(l.unitPriceFcfa)?Number(l.quantity)*Number(l.unitPriceFcfa):0),0));
 $('count-size').textContent=d.lines.length+' ligne(s) · '+missing+' non comptée(s)';
 $('count-sync').textContent=d.validated?'Validé sur Neon':d.revision?(d.dirty?'Modifié localement depuis la transmission':'Brouillon transmis · version '+d.revision):'Brouillon local';
}
function renderCount(){
 $('count-start').hidden=!!countDraft;$('count-work').hidden=!countDraft;$('count-new').hidden=!countDraft;
 if(!countDraft)return;
 const d=countDraft;
 $('count-title').textContent=d.structure+' · '+d.program+' · '+d.date;updateCountTotals();
 $('count-code').disabled=referenceLoading||countBusy;$('count-recall').disabled=referenceLoading||countBusy;$('count-paste-open').disabled=referenceLoading||countBusy;$('count-paste').inert=countBusy;
 const field=(l,key,attrs='')=>'<input data-field="'+key+'" aria-label="'+esc(({lot:'N° de lot',expiry:'DLC',quantity:'Quantité physique',unit:'Unité',unitPriceFcfa:'Prix unitaire'})[key]+' — '+l.productName)+'" value="'+esc(l[key]??'')+'" '+attrs+(countBusy?' disabled':'')+'>';
 const ps=countProducts();
 $('count-rows').innerHTML=d.lines.map((l,i)=>{
  const p=ps.find(p=>p.id===l.productId),lots=[...countLots(p).entries()];
  return '<tr data-index="'+i+'" class="'+(!hasValue(l.quantity)?'count-unfilled':'')+'"><td>'+esc(l.productName)+'<small class="count-source">'+esc([l.cip?'CIP '+l.cip:'',l.source||''].filter(Boolean).join(' · '))+'</small></td><td>'+field(l,'lot','maxlength="120" list="count-lots-'+i+'" autocomplete="off"')+'<datalist id="count-lots-'+i+'">'+lots.map(([lot,expiry])=>'<option value="'+esc(lot)+'">'+esc(expiry)+'</option>').join('')+'</datalist></td><td>'+field(l,'expiry','type="date"')+'</td><td>'+field(l,'quantity','type="number" min="0" max="99999999999" step="0.001" placeholder="À compter"')+'</td><td>'+field(l,'unit','maxlength="80"')+'</td><td>'+field(l,'unitPriceFcfa','type="number" min="0" max="999999999999" step="0.01"')+'</td><td data-amount>'+((hasValue(l.quantity)&&hasValue(l.unitPriceFcfa))?fcfa(Number(l.quantity)*Number(l.unitPriceFcfa)):'—')+'</td><td><button type="button" data-other="'+i+'" '+(countBusy?'disabled':'')+'>Autre lot</button><button type="button" data-barcode="'+i+'" '+(countBusy||!hasValue(l.quantity)?'disabled':'')+'>+ Code-barres</button><button type="button" data-remove="'+i+'" '+(countBusy?'disabled':'')+'>Retirer</button></td></tr>';
 }).join('')||'<tr><td colspan="8" class="mu">Aucun article. Recherchez, scannez ou collez les DCI depuis Excel.</td></tr>';
 $('count-save').disabled=$('count-final').disabled=countBusy||countPasteApplying||referenceLoading||!d.lines.length;
}
$('count-rows').onclick=run(async e=>{
 if(!countDraft||countBusy)return;
 if(!$('count-barcode').hidden){msg('Terminez l’association du code.',true);return}
 const other=e.target.closest('[data-other]'),remove=e.target.closest('[data-remove]'),barcode=e.target.closest('[data-barcode]');
 if(barcode){openCountBarcode(countDraft.lines[Number(barcode.dataset.barcode)]);return}
 if(other){const p=countProducts().find(p=>p.id===countDraft.lines[Number(other.dataset.other)]?.productId);if(!p)throw Error('Article indisponible dans le catalogue.');
 const index=addCountProduct(p,{},true);saveCountLocal();renderCount();$('count-rows').querySelector('tr[data-index="'+index+'"] [data-field=lot]')?.focus()}
 if(remove&&confirm('Retirer cette ligne du brouillon ?')){countDraft.lines.splice(Number(remove.dataset.remove),1);countDraft.dirty=true;saveCountLocal();renderCount()}
});
$('count-rows').oninput=e=>{
 const el=e.target.closest('[data-field]'),row=el?.closest('tr[data-index]');if(!el||!row||!countDraft||countBusy)return;
 const l=countDraft.lines[Number(row.dataset.index)],key=el.dataset.field;
 if(key==='lot')return; // Le lot est traité sur change afin de conserver sa référence pendant la frappe.
 l[key]=['quantity','unitPriceFcfa'].includes(key)?(hasValue(el.value)?Number(el.value):null):el.value;
 if(key==='expiry'&&l.association?.type==='LOT')l.association.expiry_date=l.expiry||null;
 el.removeAttribute('aria-invalid');row.classList.toggle('count-unfilled',!hasValue(l.quantity));const codeButton=row.querySelector('[data-barcode]');if(codeButton)codeButton.disabled=!hasValue(l.quantity);
 row.querySelector('[data-amount]').textContent=hasValue(l.quantity)&&hasValue(l.unitPriceFcfa)?fcfa(Number(l.quantity)*Number(l.unitPriceFcfa)):'—';
 countDraft.dirty=true;saveCountLocal();updateCountTotals();
};
$('count-rows').onchange=e=>{
 const el=e.target.closest('[data-field=lot]'),row=el?.closest('tr[data-index]');if(!el||!row||!countDraft||countBusy)return;
 const l=countDraft.lines[Number(row.dataset.index)],lot=el.value.trim(),p=countProducts().find(p=>p.id===l.productId);
 if(lot===l.lot)return;
 if(countDraft.lines.some(x=>x!==l&&x.productId===l.productId&&x.lot===lot)){el.value=l.lot;msg('Ce lot figure déjà dans le tableau. Modifiez sa ligne existante.',true);return}
 const previous=l.lot;l.lot=lot;el.value=lot;
 // Ne pas transmettre le code d'un ancien lot pour le nouveau.
 if(l.association?.type==='LOT'&&l.association.lot_number!==lot)l.association=null;
 if((p?.barcode_details||[]).some(b=>b.code===l.barcode&&typeOf(b)==='LOT'&&b.lot_number!==lot)||previous!==lot)l.barcode=p?.cip||'';
 if(p){const defaults=countDefaults(p,lot);l.expiry=defaults.expiry;l.source=defaults.source;
  // Une ligne existante ne doit pas être utilisée comme son propre prix de référence.
  const exact=countReferences.find(r=>r.product_id===p.id&&r.lot_number===lot&&Number(r.unit_price_fcfa)>0);
  if(exact)l.unitPriceFcfa=Number(exact.unit_price_fcfa);
  else if(!hasValue(l.unitPriceFcfa))l.unitPriceFcfa=defaults.unitPriceFcfa;
 }
 countDraft.dirty=true;saveCountLocal();renderCount();$('count-rows').querySelector('tr[data-index="'+row.dataset.index+'"] [data-field=expiry]')?.focus();
};
$('count-start').onsubmit=run(async e=>{
 e.preventDefault();if(countDraft)return;
 const st=$('count-structure').value,pr=programs.find(x=>String(x.id)===$('count-program').value),date=$('count-date').value,agent=$('count-agent').value.trim();
 if(!st||!pr||!date||date>localDay()||!agent)throw Error('Choisissez la structure, le programme, la date et l’agent.');
 countDraft={id:crypto.randomUUID(),structure:st,programId:String(pr.id),program:pr.name,date,agent,lines:[],dirty:true,revision:null};
 saveCountLocal();resetCountReferences();resetCountPaste();clearCountLine();renderCount();await loadCountReferences(countDraft);$('count-code').focus();
});
$('count-new').onclick=run(async()=>{
 if(countBusy||countPasteApplying)return;
 if(!confirm('Abandonner ce brouillon local et commencer un nouveau comptage ? '+(countDraft.revision?'Le brouillon déjà transmis restera sur Neon.':'')))return;
 await closePhone();localStorage.removeItem(countKey());countDraft=null;resetCountReferences();resetCountPaste();clearCountLine();renderCount();
});
$('count-product').onchange=()=>{const p=countPendingScan,prev=countEditing;selectCountProduct($('count-product').value);if(p){$('count-lot').value=p.lot||'';$('count-expiry').value=p.exp||''}$('count-associate-existing').hidden=!p||!countDraft?.lines.some(l=>l.productId===$('count-product').value&&hasValue(l.quantity)&&(!p.lot||l.lot===p.lot));if(prev!=null)$('count-scan-state').textContent='Vérifiez les nouvelles données avant enregistrement.'};
$('count-known-lot').onchange=()=>{
 const p=countProducts().find(p=>p.id===$('count-product').value),lot=$('count-known-lot').value;
 $('count-lot').value=lot;$('count-expiry').value=countLots(p).get(lot)||'';
 if(p){const defaults=countDefaults(p,lot);$('count-price').value=String(defaults.unitPriceFcfa??'');$('count-unit').value=defaults.unit;}
 $('count-associate-existing').hidden=!countPendingScan||!countDraft?.lines.some(l=>l.productId===p?.id&&hasValue(l.quantity)&&l.lot===lot);
};
$('count-clear').onclick=()=>{if(countBusy)return;clearCountLine();advancePhone();$('count-code').focus()};
function matchingCode(raw){
 const p=parseScan(raw);
 if(p.error)throw Error('DataMatrix GS1 : '+p.error);
 if(p.legacyDay&&!confirm('Péremption mensuelle : utiliser le dernier jour du mois '+p.exp+' ?'))return;
 // GTIN 14 et EAN-13/8 complétés de zéros ne sont équivalents que si numériques.
 const forms=new Set([p.code,raw.trim(),p.lotCode].filter(Boolean));
 if(/^\d{14}$/.test(p.code))forms.add(p.code.replace(/^0+(?=\d{8,13}$)/,''));
 const allowed=countProducts();
 const byBarcode=allowed.filter(x=>(x.barcodes||[]).some(c=>forms.has(c))||(x.barcode_details||[]).some(b=>forms.has(b.code)));
 const matches=byBarcode.length?byBarcode:allowed.filter(x=>forms.has(x.cip));
 if(matches.length===1){
  const product=matches[0],details=(product.barcode_details||[]).filter(b=>forms.has(b.code)),lot=details.find(b=>typeOf(b)==='LOT'&&(!p.lot||p.lot===b.lot_number)),pack=details.find(b=>typeOf(b)==='PACK');
  if(lot&&p.exp&&lot.expiry_date&&p.exp!==lot.expiry_date)throw Error('DLC du DataMatrix différente du lot référencé. Contrôlez avant la saisie.');
  return {...p,raw,product,lot:p.lot||lot?.lot_number||'',exp:p.exp||lot?.expiry_date||'',factor:pack?Number(pack.factor||1):1,known:true,associationCode:p.code};
 }
 if(matches.length>1)throw Error('Plusieurs articles correspondent dans ce programme : sélectionnez la DCI manuellement.');
 if(products.some(x=>!allowed.includes(x)&&(x.barcodes||[]).some(c=>forms.has(c))))throw Error('Ce code est référencé dans un autre programme. Vérifiez la sélection.');
 return {...p,raw,known:false,associationCode:p.code,factor:1};
}
function useCountScan(raw){
 if(!countDraft||countBusy||referenceLoading||countEditing!==null||!$('count-recall-panel').hidden)return false;
 if(!$('count-barcode').hidden){if(!$('count-barcode-value').value){$('count-barcode-value').value=raw;return true}return false}
 if(!$('count-line').hidden){$('count-scan-state').textContent='Terminez ou annulez d’abord l’association du code.';return false}
 try{
 const r=matchingCode(raw);if(!r)return true;
 if(r.known){
  const known=countLots(r.product).get(r.lot);if(known&&r.exp&&known!==r.exp)throw Error('DLC scannée différente de la référence du lot. Vérifiez le produit.');
  const details={code:r.lotCode||r.associationCode,...(r.lot?{lot:r.lot,expiry:r.exp}:{} )};
  const index=addCountProduct(r.product,details);hideCountSuggestions();$('count-code').value='';saveCountLocal();renderCount();focusCountRow(index);
  $('count-scan-state').textContent='Article reconnu'+(r.factor>1?' · colis ×'+r.factor:'')+' : saisissez la quantité physique totale.';
 }else{
  countPendingScan=r;hideCountSuggestions();fillCountOptions();selectCountProduct('');$('count-line').hidden=false;
  $('count-lot').value=r.lot||'';$('count-expiry').value=r.exp||'';$('count-code').value=r.raw;$('count-association').hidden=false;
  $('count-scan-state').textContent='Code inconnu : choisissez la DCI et, si nécessaire, associez le code.';$('count-product').focus();
 }
 return true;
 }catch(e){$('count-scan-state').textContent=e.message;return true}
}
$('count-scan-form').onsubmit=e=>{
 e.preventDefault();const raw=$('count-code').value.trim();if(!raw||referenceLoading||countBusy)return;
 if(!$('count-barcode').hidden){useCountScan(raw);$('count-code').value='';return}
 const parsed=parseScan(raw);
 if(parsed.gs1||parsed.error){useCountScan(raw);return}
 const candidates=searchCount(raw),exact=candidates.filter(r=>r.rank===0);
 // Un lecteur USB/Bluetooth termine normalement par Entrée. Ne jamais choisir
 // silencieusement parmi plusieurs correspondances exactes.
 if(exact.length===1){const r=exact[0];if(r.code&&normDCI(r.code)===normDCI(raw)&&r.code===raw){useCountScan(raw);return}chooseCountSuggestion(r);return}
 if(!exact.length&&candidates.length===1){chooseCountSuggestion(candidates[0]);return}
 if(candidates.length){renderCountSuggestions();$('count-code').focus();return}
 useCountScan(raw);
};
$('count-line').onsubmit=run(async e=>{
 e.preventDefault();if(countBusy||!countDraft)return;
 const p=countProducts().find(x=>x.id===$('count-product').value),lot=$('count-lot').value.trim(),expiry=$('count-expiry').value;
 const quantity=Number($('count-quantity').value),price=Number($('count-price').value),unit=$('count-unit').value.trim();
 if(!unit||unit.length>80)throw Error('Renseignez l’unité de comptage.');
 if(!p||$('count-quantity').value===''||$('count-price').value===''||!Number.isFinite(quantity)||quantity<0||quantity>99999999999||!Number.isFinite(price)||price<0||price>999999999999)throw Error('Article, quantité et prix valides requis.');
 if($('opt-req').checked&&(!lot||!expiry))throw Error('Le lot et la DLC sont obligatoires.');
 if(recProgram(countDraft.program)&&quantity>0&&price<=0)throw Error('Renseignez le prix de ce produit Recouvrables.');
 const known=countLots(p).get(lot);if(known&&expiry&&known!==expiry)throw Error('DLC différente du lot déjà référencé. Vérifiez le lot.');
 const duplicate=countDraft.lines.findIndex((l,i)=>i!==countEditing&&l.productId===p.id&&l.lot===lot);
 if(duplicate>=0&&!confirm('Ce lot a déjà été compté. Remplacer sa quantité par '+quantity+' ? (La quantité n’est pas additionnée automatiquement.)'))return;
 const i=countEditing??(duplicate>=0?duplicate:countDraft.lines.length),old=countDraft.lines[i],assoc=$('count-association-type').value;
 if(assoc==='LOT'&&!lot)throw Error('Indiquez le numéro du lot pour associer le code.');
 let association=old?.association||null;
 if(countPendingScan&&!countPendingScan.known&&assoc){
  const code=assoc==='LOT'?(countPendingScan.lotCode||countPendingScan.associationCode):countPendingScan.associationCode;
  if(!code||code.length>120)throw Error('Code trop long pour l’association. Saisissez un code stable.');
  association={code,product_id:p.id,type:assoc,...(assoc==='LOT'?{lot_number:lot,expiry_date:expiry||null}:{})};
 }
 if(association&&(association.product_id!==p.id||(association.type==='LOT'&&association.lot_number!==lot)))association=null;
 const line={id:old?.id||crypto.randomUUID(),productId:p.id,productName:p.name,cip:p.cip||'',unit,programName:countDraft.program,barcode:countPendingScan?(countPendingScan.lotCode||countPendingScan.associationCode):(old?.barcode||p.cip||''),lot,expiry:expiry||known||'',quantity,unitPriceFcfa:price,association};
 if(duplicate>=0&&i!==duplicate){countDraft.lines[i]=line;countDraft.lines.splice(duplicate,1)}else countDraft.lines[i]=line;
 if($('count-price-all').checked)countDraft.lines.filter(l=>l.productId===p.id&&normDCI(l.unit)===normDCI(unit)).forEach(l=>l.unitPriceFcfa=price);
 countDraft.dirty=true;saveCountLocal();clearCountLine();renderCount();advancePhone();if(!$('count-product').value)$('count-code').focus();
});
async function transmitCount(){
 const d=countDraft;if(!d||!d.lines.length)throw Error('Aucune ligne comptée.');
 if(!$('count-line').hidden||!$('count-barcode').hidden||!$('count-recall-panel').hidden)throw Error('Terminez ou annulez l’association du code.');
 if(!$('count-paste').hidden)throw Error('Terminez ou fermez le collage Excel avant validation.');
 const keys=new Set(),corrected=new Map();
 for(const [i,l] of d.lines.entries()){
  const key=JSON.stringify([l.productId,l.lot]);let invalid='';
  if(keys.has(key))invalid='lot';keys.add(key);
  if(!validCountNumber(l.quantity,99999999999)||Math.abs(Number(l.quantity)*1000-Math.round(Number(l.quantity)*1000))>0.0001)invalid='quantity';
  else if(!validCountNumber(l.unitPriceFcfa,999999999999)||Math.abs(Number(l.unitPriceFcfa)*100-Math.round(Number(l.unitPriceFcfa)*100))>0.001||(recProgram(d.program)&&Number(l.quantity)>0&&Number(l.unitPriceFcfa)<=0))invalid='unitPriceFcfa';
  else if((!String(l.unit||'').trim()||String(l.unit).length>80))invalid='unit';
  else if($('opt-req').checked&&(!l.lot||!l.expiry))invalid=!l.lot?'lot':'expiry';
  else if(l.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(l.expiry))invalid='expiry';
  const product=countProducts().find(p=>p.id===l.productId);
  if(!product)throw Error('Ligne '+(i+1)+' : article absent du programme. Actualisez le catalogue.');
  const known=[...(product.lots||[]),...(product.barcode_details||[]).filter(b=>typeOf(b)==='LOT')].find(b=>b.lot_number===l.lot&&b.expiry_date)?.expiry_date;
  if(known&&l.expiry&&known!==l.expiry)corrected.set(key,known);
  if(invalid)throw Error('Ligne '+(i+1)+' — '+l.productName+' : '+({lot:'lot en double ou manquant',quantity:'quantité physique à renseigner (0 autorisé)',unitPriceFcfa:'prix unitaire valide requis',unit:'unité requise',expiry:'date de péremption obligatoire ou invalide'})[invalid]+'.');
 }
 if(d.revision&&!d.dirty)return d;
 if(corrected.size&&!confirm(corrected.size+' DLC diffère(nt) du catalogue. Enregistrer les DLC corrigées dans cet inventaire uniquement, sans écraser les références du catalogue partagé ?'))throw Error('Transmission annulée. Le brouillon est conservé.');
 // Lier les nouveaux lots et codes via l'API existante, qui détecte les conflits.
 const barcodes=d.lines.filter(l=>l.association).map(l=>{
  const known=corrected.get(JSON.stringify([l.productId,l.lot]));
  return known&&l.association.type==='LOT'?{...l.association,expiry_date:known}:l.association;
 }),lots=d.lines.filter(l=>l.lot&&!corrected.has(JSON.stringify([l.productId,l.lot]))).map(l=>({product_id:l.productId,lot_number:l.lot,expiry_date:l.expiry||null}));
 for(let i=0;i<Math.max(barcodes.length,lots.length);i+=500){
  const sent=await api('/mobile/catalog/sync','POST',{barcodes:barcodes.slice(i,i+500),lots:lots.slice(i,i+500)});
  if(sent.conflicts?.length||sent.lot_conflicts?.length)throw Error('Conflit de code ou de DLC dans le catalogue. Le comptage local est conservé : corrigez la ligne.');
 }
 const inventory={id:d.id,structure:d.structure,date:d.date,agent:d.agent,validated:false,lines:d.lines.map(({association,cip,source,...l})=>({...l,quantity:Number(l.quantity),unitPriceFcfa:Number(l.unitPriceFcfa)})),expected_revision:d.revision};
 const result=await api('/inventories/sync','POST',{inventory});
 if(result.inventory_id!==d.id||result.lines!==d.lines.length||!result.sync_revision)throw Error('Transmission non confirmée.');
 d.revision=result.sync_revision;d.dirty=false;saveCountLocal();renderCount();return d;
}
async function saveDesktopCount(finalize){
 if(countBusy||countPasteApplying||referenceLoading||!countDraft)return;
 if(finalize&&!confirm('Attestez-vous que tout le stock de ce programme a été compté et valorisé ?'))return;
 countBusy=true;renderCount();$('count-line').inert=true;$('count-scan-form').inert=true;
 try{
  const d=await transmitCount();
  if(finalize){
   if(recProgram(d.program)&&d.lines.some(l=>l.quantity>0&&l.unitPriceFcfa<=0))throw Error('Prix Recouvrables manquants.');
   const result=await api('/inventories/'+d.id+'/validate','POST',{expected_revision:Number(d.revision),complete:true});
   if(!result.validated)throw Error('Validation non confirmée.');
   d.finalized=true;saveCountLocal();await closePhone();countDraft=null;localStorage.removeItem(countKey());resetCountReferences();resetCountPaste();clearCountLine();renderCount();
   try{await refresh();jump('receptions');await showInventory(d.id)}catch{}
   msg('Inventaire validé sur Neon. Les Recouvrables éligibles sont repris en comptabilité.');
  }else msg('Brouillon transmis. Validez-le après contrôle.');
 }finally{countBusy=false;$('count-line').inert=false;$('count-scan-form').inert=false;renderCount()}
}
$('count-save').onclick=run(()=>saveDesktopCount(false));$('count-final').onclick=run(()=>saveDesktopCount(true));
/* Scanner distant : codes bruts seulement, jamais de quantité automatique. */
function advancePhone(){
 $('count-next').hidden=!phoneQueue.length;$('count-next').textContent='Code suivant ('+phoneQueue.length+')';
 if(!countBusy&&!referenceLoading&&phoneQueue.length&&$('count-line').hidden&&!countPendingScan&&!document.activeElement?.matches('#count-rows [data-field=lot]')){
  if(useCountScan(phoneQueue[0]))phoneQueue.shift();
  $('count-next').hidden=!phoneQueue.length;$('count-next').textContent='Code suivant ('+phoneQueue.length+')';
 }
}
$('count-next').onclick=()=>advancePhone();
async function pollPhone(s){
 if(phone!==s)return;
 try{const r=await api('/scanner/poll?id='+encodeURIComponent(s.id)+'&after='+s.cursor);
  if(phone!==s)return;
  $('phone-state').textContent=r.paired?'Téléphone appairé · scanner prêt':'En attente de l’appairage · 1 heure maximum';
  for(const v of r.events||[]){if(v.seq>s.cursor){phoneQueue.push(v.raw);s.cursor=v.seq}}advancePhone();
 }catch(e){if(phone===s)$('phone-state').textContent=e.message+' · reconnectez le scanner si la session a expiré.'}
 if(phone===s)s.timer=setTimeout(()=>pollPhone(s),1200);
}
async function closePhone(silent=false){
 const s=phone;phone=null;phoneQueue=[];if(s)clearTimeout(s.timer);
 $('phone-panel').hidden=true;$('count-next').hidden=true;
 if(s&&auth)try{await api('/scanner/close','POST',{id:s.id})}catch(e){if(!silent)msg(e.message,true)}
}
$('count-phone').onclick=run(async()=>{
 if(!countDraft||countBusy)return;if(phone){$('phone-panel').hidden=false;return}
 const r=await api('/scanner/create','POST',{});phone={id:r.id,code:r.code,cursor:0};$('phone-code').value=r.code;$('phone-panel').hidden=false;void pollPhone(phone);
});
$('phone-close').onclick=()=>closePhone();
$('phone-copy').onclick=run(async()=>{if(!phone)return;await navigator.clipboard.writeText(phone.code);msg('Code de liaison copié.')});
$('phone-link').onclick=run(async()=>{if(!phone)return;await navigator.clipboard.writeText(location.origin+'/inventaire/mobile.html#scanner='+phone.code);msg('Lien de liaison copié.')});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e});
window.addEventListener('appinstalled',()=>{installPrompt=null;$('install-bureau').textContent='Application installée';$('install-bureau').disabled=true});
$('install-bureau').onclick=run(async()=>{if(!installPrompt){msg('Dans Chrome ou Edge, ouvrez le menu du navigateur puis « Installer Inventaire DS » / « Installer ce site en tant qu’application ».');return}await installPrompt.prompt();installPrompt=null});

loadAccounts().then(run(show));
if('serviceWorker' in navigator)navigator.serviceWorker.register('/inventaire/sw.js',{scope:'/inventaire/'}).catch(()=>{});
async function refreshApkRelease(){
 try{
  const r=await fetch('/inventaire/android-release.json',{cache:'no-store'});if(!r.ok)throw Error();
  const release=await r.json();if(!/^\d+(?:\.\d+)+$/.test(release.version)||!Number.isInteger(release.versionCode))throw Error();
  $('apk-release-title').textContent='Inventaire DS '+release.version+' — Android';
  $('apk-release-status').textContent='Android 8 et plus · Version '+release.version+' actuellement distribuée'+(release.versionCode>=20?' · Mise à jour depuis l’APK · Connexion directe mSupply':'');
  $('apk-publish').hidden=auth?.user?.role!=='ADMIN'||release.versionCode>=21;
 }catch(e){$('apk-release-status').textContent='Impossible de vérifier la version actuellement distribuée.';$('apk-publish').hidden=true}
}
window.publishApk=async()=>{
 const status=$('apk-publish-status'),button=$('apk-publish-button'),file=$('apk-publish-file').files?.[0];
 if(auth?.user?.role!=='ADMIN'||!file||file.size!==29827191){status.textContent='Sélectionnez le fichier 5.5.3 signé (29 827 191 octets).';return}
 if(!confirm('Publier la version 5.5.3 pour les administrateurs ?'))return;
 button.disabled=true;status.textContent='Transmission sécurisée de l’APK en cours…';
 try{
  const r=await fetch('/api/inventory/apk/publish',{method:'POST',headers:{Authorization:'Bearer '+auth.token,'Content-Type':'application/vnd.android.package-archive'},body:file,cache:'no-store'});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||!d.ok||d.release?.versionCode!==21)throw Error(d.error||'Publication non confirmée.');
  status.textContent='Version 5.5.3 publiée.';await refreshApkRelease();msg('APK 5.5.3 publié avec succès.');
 }catch(e){status.textContent=e.message}
 finally{button.disabled=false;$('apk-publish-file').value=''}
};
window.downloadApk=async(caisse=false)=>{
 try{
  if(auth?.user?.role!=='ADMIN')throw Error('Connexion administrateur requise.');
  const response=await fetch(caisse?'/api/inventory/apk?caisse=1':'/api/inventory/apk',{headers:{Authorization:'Bearer '+auth.token},cache:'no-store'});
  if(!response.ok)throw Error('Téléchargement non autorisé ou indisponible.');
  const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;const name=response.headers.get('Content-Disposition')?.match(/filename="?(Inventaire-DS-[0-9]+(?:\.[0-9]+)+\.apk|Caisse-DS-[0-9]+(?:\.[0-9]+)+\.apk)"?(?:;|$)/i)?.[1];link.download=name&&name.startsWith(caisse?'Caisse-DS-':'Inventaire-DS-')?name:(caisse?'Caisse-DS.apk':'Inventaire-DS.apk');link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }catch(e){msg(e.message,true)}
};
window.showAudit=run(async()=>{
 const data=await api('/audit');
 $('audit-events').innerHTML='<table><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Élément</th></tr></thead><tbody>'+data.events.map(e=>'<tr><td>'+esc(e.event_at||e.recorded_at)+'</td><td>'+esc(e.claimed_operator||e.operator_name)+'<small> · transmis par '+esc(e.operator_name)+'</small></td><td>'+esc(e.action)+'</td><td>'+esc(e.section)+' · '+esc(e.object_key)+'</td></tr>').join('')+'</tbody></table>';
});
})();


