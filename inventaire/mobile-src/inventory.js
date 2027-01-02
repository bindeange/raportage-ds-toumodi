function availableStructures(){const ids=S.districtStructureKeys;return S.str.filter(x=>!Array.isArray(ids)||ids.includes(x.id)).sort((a,b)=>a.nom.localeCompare(b.nom,'fr'))}
function activeProducts(){return indexedProducts()}
function availablePrograms(){const names=new Map((S.districtPrograms||[]).filter(p=>progKey(p)).map(p=>[progKey(p),p]));for(const [k,c] of activeProducts()){if(c.prog&&progKey(c.prog))names.set(progKey(c.prog),c.prog)}return [...names.values()].sort((a,b)=>a.localeCompare(b,'fr'))}
function catalogueFor(s){return Array.isArray(s?.oms?.catalogKeys)?s.oms.catalogKeys.filter(k=>S.cat[k]).map(k=>[k,S.cat[k]]):indexedProgramProducts(s)}
function productsFor(s){const all=catalogueFor(s);return s?.oms?.stockUnits?all.filter(([key])=>s.oms.stockUnits[key]>1||(s.oms.extraKeys||[]).includes(key)):all}
function newSess(selection=false,collab=false){if(!selection&&window.InvCollab?.enabled())return InvCollab.menu();const structures=availableStructures(),programmes=availablePrograms();if(!structures.length||!programmes.length){if(confirm('La liste des structures ou des articles est vide. Synchroniser avec le District maintenant ?'))return districtCatalogueSync();return}
 modal(`<h3>Nouvel inventaire</h3><label>Structure *</label><select id=ss onchange="previewAccount()"><option value="">Choisir la structure…</option>${structures.map(x=>`<option value="${esc(x.id)}">${esc(x.nom)}</option>`).join('')}</select><label>Programme *</label><select id=sp onchange="previewAccount()"><option value="">Choisir le programme…</option>${programmes.map(p=>`<option value="${esc(p)}">${esc(p)} (${productsFor({strict:true,prog:p}).length} articles)</option>`).join('')}</select><label>Date de l’inventaire</label><input id=sd onchange="previewAccount()" type=date value="${localDate()}" required><div id=account-start></div><label>Nom</label><input id=sn placeholder="Nom facultatif de l’inventaire"><button class=b onclick="mkSess(${collab})">Commencer l’inventaire</button><button class="b secondary" onclick=closeM()>Annuler</button>`)}
function localDate(){const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
function mkSess(collab=false){const str=availableStructures().find(x=>x.id===$('#ss').value),prog=$('#sp').value;if(!str||!availablePrograms().includes(prog)||!$('#sd').value)return alert('Choisissez une structure, un programme et une date.');const s={id:uid(),name:$('#sn').value.trim()||'Inventaire '+prog+' — '+new Date().toLocaleDateString('fr-FR'),prog,str:str.id,structureName:str.nom,strict:true,syncRevision:null,user:U.n,date:$('#sd').value,lines:[],sy:0};if(isRec(s))s.accountQuote=cachedQuote(s.str,s.date);if(collab)return InvCollab.start(s);S.sess.unshift(s);save();closeM();go('s',s.id)}

/* Rapprochement financier Recouvrables — le serveur reste la source du solde. */
function isRec(s){return s?.strict!==false&&['recouvrables','mi','medicamentsetintrants'].includes(progKey(s?.prog))}
function accountId(str){return S.str.find(x=>x.id===str)?.districtId}
function accountOwner(){return S.districtLocalUser===U?.n&&!!S.districtAccountId}
function cachedQuote(str,day){if(!accountOwner()||!availableStructures().some(x=>x.id===str))return null;return S.accountQuotes?.[accountId(str)+':'+day]||null}
function signedFcfa(n){return (n>0?'+':n<0?'−':'')+fmt(Math.abs(n))}
function accountClass(n){return n>0?'deficit':n<0?'surplus':'balanced'}
function quoteText(q){return q?.balance!=null?fmt(q.balance):'Non synchronisé / compte non initialisé'}
async function accountQuotes(token,day,id){
 const owner=U,account=S.districtAccountId;
 const r=await districtAPI('inventory/accounts/reconciliation/quote?day='+encodeURIComponent(day)+(id?'&entity='+encodeURIComponent(id):''),null,token);
 if(owner!==U||account!==S.districtAccountId||!accountOwner()||!Array.isArray(r.quotes))return;
 S.accountQuotes||={};
 for(const q of r.quotes)if(q.day===day&&(q.balance===null||Number.isSafeInteger(q.balance)))S.accountQuotes[q.id+':'+day]={...q,at:new Date().toISOString()};
 save();
}
async function refreshAccountQuotes(token){try{await accountQuotes(token,localDate())}catch{}}
async function previewAccount(){
 const el=$('#account-start'),str=$('#ss')?.value,prog=$('#sp')?.value,day=$('#sd')?.value;
 if(!el)return;
 if(!isRec({prog})||!str||!day){el.innerHTML='';return}
 const show=()=>{if($('#account-start')!==el||$('#ss')?.value!==str||$('#sp')?.value!==prog||$('#sd')?.value!==day)return;
 const q=cachedQuote(str,day);el.innerHTML='<div class=account-live><small>Solde théorique Recouvrables avant inventaire</small><b>'+quoteText(q)+'</b><small>'+(q?.at?'Synchronisé le '+esc(new Date(q.at).toLocaleString('fr-FR')):'Synchronisez le compte District pour obtenir le montant.')+'</small></div>'};
 show();
 if(navigator.onLine&&neonSession?.owner===U&&accountId(str))try{await accountQuotes(neonSession.token,day,accountId(str));show()}catch{}
}
function accountPanel(s,value,hostView=false){
 if(!isRec(s))return '';
 const permitted=accountOwner()&&availableStructures().some(x=>x.id===s.str);
 const q=permitted?(s.accountResult?{balance:s.accountResult.theoretical}:cachedQuote(s.str,s.date)||s.accountQuote):null;
 const n=q?.balance;
 const pending=s.accountPending||s.accountFinalization&&!s.accountResult;
 const remaining=n==null?null:Math.round((n-value)*100)/100;
 return '<div class=account-live><div class=rw><span>Solde théorique '+(s.accountResult?'après versement':'avant versement')+'</span><b>'+quoteText(q)+'</b></div><div class=rw><span>Stock '+(s.val?'physique':'compté à présent')+'</span><b>'+fmt(value)+'</b></div><div class=rw><span>'+ (s.val?'Théorique − physique':'Reste théorique − compté')+'</span><b class="'+accountClass(remaining)+'">'+(remaining==null?'—':signedFcfa(remaining))+'</b></div><small>'+(s.accountResult?'Rapprochement validé.':q?.at?'Solde du '+esc(s.date)+' • synchronisé le '+esc(new Date(q.at).toLocaleString('fr-FR')):'Solde indisponible : aucune estimation à zéro.')+(!s.val?' · Écart provisoire.':'')+'</small>'+(!hostView&&!s.accountResult?(s.val?'<button class="b alt" onclick="accountFinalizeDialog(SS())">'+(pending?'Revoir la finalisation':'Finaliser le rapprochement')+'</button>':'<button class="b alt" onclick="refreshSessionAccount()">Actualiser le solde</button>'):'')+'</div>'
}
async function refreshSessionAccount(){
 const s=SS();if(!s||!accountId(s.str)||neonSession?.owner!==U||!navigator.onLine)return alert('Connectez le compte District pour actualiser le solde.');
 try{await accountQuotes(neonSession.token,s.date,accountId(s.str));s.accountQuote=cachedQuote(s.str,s.date);save();R()}catch(e){alert(e.message)}
}
function accountPayment(){const raw=$('#rec-payment')?.value.trim().replace(/\s/g,'')||'0';return /^\d+$/.test(raw)&&Number.isSafeInteger(+raw)&&+raw<=999999999999?+raw:null}
function accountAdjust(){
 const p=accountPayment(),s=SS(),q=accountOwner()&&availableStructures().some(x=>x.id===s.str)?cachedQuote(s.str,s.date)||s.accountQuote:null,n=q?.balance,v=Math.round(invVal(s)*100)/100;
 $('#rec-adjusted').innerHTML=p===null?'Montant du versement invalide.':n==null?'Solde à actualiser avant validation financière.':'<div class=rw><span>Solde après versement</span><b>'+fmt(n-p)+'</b></div><div class=rw><span>Écart cumulé (physique − théorique)</span><b class="'+accountClass(n-p-v)+'">'+signedFcfa(Math.round((v-n+p)*100)/100)+'</b></div>';
}
async function accountFinalizeDialog(s){
 if(!s||s.accountResult)return;
 if(!s.lines.length||s.lines.some(l=>l.q===''||l.q==null))return alert('Enregistrez un comptage valide.');
 if(s.lines.some(l=>num(l.q)>0&&num(l.pv)<=0))return alert('Renseignez le prix des articles positifs avant le rapprochement.');
 if(neonSession?.owner===U&&navigator.onLine&&accountId(s.str))try{await accountQuotes(neonSession.token,s.date,accountId(s.str))}catch{}
 if(SS()!==s)return;
 const q=accountOwner()&&availableStructures().some(x=>x.id===s.str)?(cachedQuote(s.str,s.date)||s.accountQuote):null,f=s.accountFinalization;
 modal('<h3>Finaliser inventaire Recouvrables</h3><p>Le versement est inscrit avant la valorisation. S’il est déjà enregistré dans le journal, saisissez 0.</p><div class=account-live><div class=rw><span>Théorique avant versement</span><b>'+quoteText(q)+'</b></div><div class=rw><span>Stock physique</span><b>'+fmt(invVal(s))+'</b></div></div><label>Versement effectué (FCFA)</label><input id=rec-payment inputmode=numeric value="'+esc((f?.payment||0).toLocaleString('fr-FR'))+'" oninput="accountAdjust()" onblur="if(accountPayment()!==null)this.value=accountPayment().toLocaleString(&quot;fr-FR&quot;)"><label>Référence du reçu (si versement)</label><input id=rec-receipt maxlength=80 value="'+esc(f?.receipt||'')+'"><div id=rec-adjusted class=account-live></div><label><input id=rec-complete type=checkbox style="width:auto"> J’atteste avoir vérifié tout le stock Recouvrables, y compris les articles absents et les prix.</label><p>'+ (S.districtRole==='ADMIN'&&accountOwner()?'Le District confirme l’écriture après synchronisation.':'Le comptage est conservé. Un compte District doit confirmer le rapprochement et le versement.')+'</p><button class=b id=rec-confirm>Valider et enregistrer</button><button class="b secondary" onclick=closeM()>Annuler</button>');
 accountAdjust();
 $('#rec-confirm').onclick=async()=>{
  const p=accountPayment(),receipt=$('#rec-receipt').value.trim();
  if(p===null||p>0&&!receipt||p===0&&receipt)return alert('Saisissez un montant valide et le reçu si nécessaire.');
  if(!$('#rec-complete').checked)return alert('Confirmez la vérification complète du stock.');
  s.accountFinalization={payment:p,receipt,expected:q?.balance??null,complete:true};s.accountQuote=q;s.accountPending=true;s.val=1;s.sy=0;freeze(s);save();closeM();R();
  void automaticSync();
 };
}
/* Inventaire */
const SS=()=>S.sess.find(s=>s.id==cur);
function expCls(d){if(!d)return'';const m=(new Date(d)-Date.now())/864e5;return m<0?'ex':m<180?'nr':''}
function inventoryLine(l,locked){const theoretical=Number(l.sn||0)*Number(l.packSize||1),e=l.sn!=null&&l.q!==''?+(l.q-theoretical).toFixed(6):0;return `<div class="lotline" ${locked?'':`onclick="lineForm(${arg(l.id)})" role=button tabindex=0`}><div class=ln><b>${esc(l.lot||'Sans lot')}</b><b>${l.q===''?'—':esc(l.q)} ${esc(l.u)}</b></div><small> Péremption <span class="${expCls(l.exp)}">${esc(l.exp||'—')}</span>${l.sn!=null?' · Théorique '+esc(theoretical):''}${e?' · Écart '+esc(e):''}</small>${l.omsJustification?'<small>'+esc(l.omsJustification)+'</small>':''}</div>`}
const countedLine=l=>l.q!==''&&l.q!=null&&Number.isFinite(Number(l.q))&&Number(l.q)>=0;
const searchKey=v=>String(v??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim();
// Les anciennes lignes sans unité renseignée héritent de l’unité du catalogue.
const sameCountUnit=(a,b)=>!searchKey(a)||!searchKey(b)||searchKey(a)===searchKey(b);
function countUnitTotals(lines){
 const totals=new Map();
 for(const l of lines){const unit=String(l.u||'').trim(),key=searchKey(unit);const t=totals.get(key)||{unit,quantity:0};t.quantity+=Number(l.q);totals.set(key,t)}
 return [...totals.values()].map(t=>t.quantity.toLocaleString('fr-FR',{maximumFractionDigits:3})+' '+(t.unit||'unité non renseignée')).join(' + ');
}
function countedGroups(s){
 const grouped=new Map();
 for(const l of s.lines.filter(countedLine)){const key=l.ic||l.productId||l.name;const a=grouped.get(key)||[];a.push(l);grouped.set(key,a)}
 return [...grouped].map(([key,lines])=>({key,lines,name:lines[0].name||S.cat[key]?.dci||key,unit:[...new Set(lines.map(l=>l.u||''))].join(' / '),quantityText:countUnitTotals(lines),value:lines.reduce((a,l)=>a+Number(l.q)*num(l.pv),0)})).sort((a,b)=>a.name.localeCompare(b.name,'fr'));
}
function inventoryProducts(){
 const s=SS(),el=$('#inventory-products');if(!s||!el)return;
 const q=searchKey($('#inventory-search')?.value),groups=countedGroups(s),selected=groups.filter(g=>!q||searchKey([g.name,S.cat[g.key]?.cip,...g.lines.map(l=>l.lot)].join(' ')).includes(q));
 el.innerHTML=selected.map(g=>`<button class=counted-card type=button onclick="openCountedArticle(${arg(g.key)})"><div class=head><b>${esc(g.name)}</b><span class=arrow>›</span></div><div class=sub>${g.lines.length} ${g.lines.length===1?'lot / ligne':'lots / lignes'} · ${esc(g.unit||'Unité non renseignée')}${g.lines.some(l=>expCls(l.exp)==='ex')?' · <span class=ex>Périmé</span>':''}</div><div class=total><strong>Total : ${esc(g.quantityText)}</strong><span>${fmt(g.value)}</span></div></button>`).join('')||(groups.length?'<div class=stock-empty>Aucun article compté ne correspond à la recherche.</div>':`<div class=stock-empty><b>Aucun article inventorié</b>${s.val?'Aucun comptage enregistré.':'Choisissez ou scannez un article pour enregistrer votre premier comptage.<button class="b alt" onclick=openArticlePicker()>Ajouter un article</button>'}</div>`);
 const n=$('#counted-results');if(n)n.textContent=selected.length+' article(s)';
}
function dockButton(icon,label,action,cls='',aria=label){return `<button type=button class="dock-action ${cls}" aria-label="${esc(aria)}" title="${esc(aria)}" onclick="smartClose();${action}"><span class="ico ico-${icon}" aria-hidden=true></span><span class=dock-text>${esc(label)}</span></button>`}
function smartDock(actions,navOffset=false){return `<div class="stock-dock ${navOffset?'nav-offset':''}" role=group aria-label="Actions flottantes de l’inventaire"><div class=smart-panel id=smart-panel hidden>${actions}</div><button type=button class=smart-toggle aria-expanded=false aria-controls=smart-panel aria-label="Actions" onclick="smartToggle()"><span class=smart-glyph aria-hidden=true>+</span><span>Actions</span></button></div>`}
function smartClose(){const panel=$('#smart-panel'),button=$('.smart-toggle');if(panel&&button&&button.getAttribute){panel.hidden=true;button.setAttribute('aria-expanded','false')}}
function smartToggle(){const panel=$('#smart-panel'),button=$('.smart-toggle');if(!panel||!button)return;const opening=panel.hidden;panel.hidden=!opening;button.setAttribute('aria-expanded',String(opening))}
if(typeof document.addEventListener==='function'){
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('.stock-dock'))smartClose()});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')smartClose()});
}
if(typeof window.addEventListener==='function')window.addEventListener('scroll',smartClose,{passive:true});
function sessView(){const s=SS(),lk=s.val;if(s.strict){
 const groups=countedGroups(s),program=productsFor(s),keys=new Set(program.map(([k])=>k)),covered=groups.filter(g=>keys.has(g.key)).length,pct=program.length?Math.round(100*covered/program.length):0,lines=s.lines.filter(countedLine);
 app.innerHTML=`<header class=stock-header><button type=button aria-label="←" onclick="go('h')">←</button><div><b>Inventaire</b><small>${esc(s.date)} · ${s.oms?esc(omsStatus(s)):lk?'Validé':s.sy?'Synchronisé':'Brouillon local'}</small></div><span class=tag>${navigator.onLine?'En ligne':'Hors ligne'}</span></header><main class=stock-screen><section class=stock-overview><div class=context><div><h2>${esc(s.structureName||strName(s.str))}</h2><small>${esc(s.prog)}</small></div><span class=tag>${s.oms?esc(omsStatus(s)):lk?'Validé':s.sy?'Neon':'En cours'}</span></div><div class=stock-kpis><div class=stock-kpi><small>Articles comptés</small><b>${groups.length}</b></div><div class=stock-kpi><small>Lots / lignes</small><b>${lines.length}</b></div><div class="stock-kpi value"><small>Valeur totale</small><b>${fmt(invVal(s))}</b></div></div>${omsPanel(s)}${accountPanel(s,invVal(s))}<small>${covered} / ${program.length} articles du programme · ${pct}%</small><div class=stock-progress role=progressbar aria-label="Progression de l’inventaire" aria-valuemin=0 aria-valuemax=100 aria-valuenow=${pct}><div style="width:${pct}%"></div></div>${s.syncError?'<p class=ex>'+esc(s.syncError)+'</p>':''}</section><div class=stock-section><h3>Articles inventoriés</h3><small id=counted-results></small></div>${groups.length&&!lk?'<button class="b alt" onclick="openArticlePicker(null,true,\'counted\')">Retrouver un produit compté / ajouter ses codes</button>':''}${groups.length?'<input class=stock-search id=inventory-search placeholder="Rechercher parmi les articles comptés" aria-label="Rechercher parmi les articles comptés" oninput=inventoryProducts()>':''}<div id=inventory-products></div>${s.str&&!isRec(s)?'<details class=account-fold><summary>Compte de la structure</summary>'+banner(s)+'</details>':''}</main>${smartDock(lk?dockButton('sync','État de synchronisation',s.oms?'syncOmsCurrent()':'syncAll([SS()])','primary'):dockButton('add','Ajouter article','openArticlePicker()','primary')+dockButton('scan','Scanner','scanMenu()')+dockButton('sync','État de synchronisation',s.oms?'syncOmsCurrent()':'syncAll([SS()])')+dockButton('check',s.oms?'Clôturer et envoyer':isRec(s)?'Finaliser':'Valider','validate()','last'))}`;
 inventoryProducts();return;
 }
 app.innerHTML=hdr(s.name,1)+`<div class=ct><small>${esc(s.prog)} · ${s.lines.length} lignes ${lk?' · VALIDÉ':''}</small>${banner(s)}${omsPanel(s)}${s.lines.map(l=>`<div class=cd><b>${esc(l.name)}</b>${inventoryLine(l,lk)}</div>`).join('')||'<p class=em>Scannez ou ajoutez un produit.</p>'}</div>`+smartDock(lk?dockButton('sync','État de synchronisation',s.oms?'syncOmsCurrent()':'syncAll([SS()])','primary'):dockButton('add','Ajouter article','lineForm()','primary')+dockButton('scan','Scanner','scanLine()')+dockButton('check','Valider','validate()','last')+dockButton('sync','État de synchronisation',s.oms?'syncOmsCurrent()':'syncAll([SS()])'))
}
let articlePicker={query:'',filter:'all',limit:60,scan:null};
function canCreateArticle(){return U?.r==='admin'&&S.districtRole==='ADMIN'&&S.districtLocalUser===U.n}
function openArticlePicker(scanData=null,fullCatalogue=false,filter='all'){
 const s=SS();if(!s?.strict||s.val)return;
 articlePicker={query:'',filter,limit:60,scan:scanData,fullCatalogue};
 stockSheet(sheetHeader(fullCatalogue?'Catalogue complet du programme':s.oms?'Produits à inventorier':'Ajouter un article',s.prog+(s.oms&&!fullCatalogue?' · stock théorique > 1':''))+`${scanData?.unknown?'<div class=notice>Code inconnu : '+esc(scanData.code)+'. Choisissez la DCI correspondante.</div>':''}<input id=picker-query class=picker-search placeholder="Rechercher par DCI ou CIP" aria-label="Rechercher par DCI ou CIP" oninput="pickerSearch()"><div class=picker-filter><button id=picker-all class=active onclick="pickerFilter('all')">Tous les articles</button><button id=picker-todo onclick="pickerFilter('todo')">À compter</button><button id=picker-counted onclick="pickerFilter('counted')">Déjà inventoriés</button></div><small id=picker-count></small><div class=picker-list id=picker-list></div>${(s.oms||canCreateArticle())&&!fullCatalogue?'<div class=picker-footer><button class="b alt" onclick="createInventoryArticle()">+ Créer un article</button></div>':''}`);
 $('.md .bx').classList.add('article-picker');
 renderArticlePicker();
}
function pickerSearch(){articlePicker.query=$('#picker-query').value;articlePicker.limit=60;renderArticlePicker()}
function pickerFilter(filter){articlePicker.filter=filter;articlePicker.limit=60;renderArticlePicker()}
function renderArticlePicker(){
 const s=SS(),el=$('#picker-list');if(!s||!el)return;
 const q=searchKey(articlePicker.query),counted=new Set(countedGroups(s).map(g=>g.key));
 const rows=(articlePicker.filter==='counted'||articlePicker.fullCatalogue?catalogueFor(s):productsFor(s)).filter(([k,c])=>(articlePicker.filter!=='todo'||!counted.has(k))&&(articlePicker.filter!=='counted'||counted.has(k))&&(!q||catalogueSearchText(k,c).includes(q)));
 $('#picker-all').classList.toggle('active',articlePicker.filter==='all');$('#picker-todo').classList.toggle('active',articlePicker.filter==='todo');$('#picker-counted').classList.toggle('active',articlePicker.filter==='counted');$('#picker-count').textContent=rows.length+' article(s) · '+s.prog;
 el.innerHTML=rows.slice(0,articlePicker.limit).map(([k,c])=>`<button type=button class=picker-row onclick="selectPickerArticle(${arg(k)})"><span><b>${esc(c.dci)}</b><small>CIP ${esc(c.cip||'—')} · ${esc(c.unit||'—')}</small></span><span class=price>${fmt(defaultCountPrice(k)??0)}${counted.has(k)?'<small>✓ Déjà compté</small>':''}</span></button>`).join('')||'<p class=stock-empty>Aucun article trouvé.</p>';
 if(rows.length>articlePicker.limit)el.innerHTML+='<button class="b alt" onclick="articlePicker.limit+=60;renderArticlePicker()">Afficher plus d’articles</button>';
}
function selectPickerArticle(key){const s=SS();if(s?.oms?.catalogKeys){if(!s.oms.catalogKeys.includes(key))return alert('Article hors programme.');s.oms.extraKeys||=[];if(!s.oms.extraKeys.includes(key))s.oms.extraKeys.push(key);save()}const p=articlePicker.scan;closeM();if(p?.lot&&!(articlePicker.filter==='counted'&&countedGroups(s).some(g=>g.key===key)))return openLot(key,p.code,p.lot,p.exp,false,p);chooseLot(key,p?.code||'',p)}
function openCountedArticle(key){const s=SS(),g=countedGroups(s).find(x=>x.key===key);if(!g)return;if(!s.val&&allowedProduct(key,s))return chooseLot(key,'');
 stockSheet(sheetHeader(g.name,'Comptage enregistré')+`<div class=article-summary><small>Valeur enregistrée</small><div class=price-row><b>${fmt(g.value)}</b><span>${esc(g.quantityText)}</span></div></div>${g.lines.map(l=>`<div class=lot-entry><div class=row-main><b>${esc(l.lot||'Sans lot')}</b><small>DLC ${esc(l.exp||'—')} · ${fmt(l.pv||0)}</small></div><span class=qty>${esc(l.q)} ${esc(l.u)}</span>${S.cat[key]&&l.lot?`<button class=lot-code onclick="barcodeForm(${arg(key)},${arg(l.lot)},true,${arg(l.exp)})">+ Code lot</button>`: ''}</div>`).join('')}${S.cat[key]?`<button class="b alt" onclick="barcodeForm(${arg(key)},'',true,'')">+ Code-barres DCI</button>`:''}${!s.val?'<p class=notice>Article retiré du catalogue : comptage historique conservé.</p>':''}<button class="b alt" onclick=closeM()>Fermer</button>`);
}
function scanMenu(){stockSheet(sheetHeader('Scanner un article','Code-barres ou DataMatrix : produit, lot et péremption')+`<button class=b onclick="closeM();scanLine()">Ouvrir le scanner</button><label>Code-barres</label><div class=form-inline><input id=manual-code placeholder="Code-barres, DataMatrix ou QR" inputmode=text><button type=button onclick="manualCodeSearch()">Rechercher</button></div>`)}
function manualCodeSearch(){const v=$('#manual-code').value.trim();if(v){closeM();handleScan(v)}}
