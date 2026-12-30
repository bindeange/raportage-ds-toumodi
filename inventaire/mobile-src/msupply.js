/* Open mSupply (via le proxy du serveur local : /omsupply/graphql) */
const guid=()=>crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c=='x'?r:r&3|8).toString(16)});
const OMS_CLOUD_ORIGIN='https://ci-web.msupply.org';
function omsEndpoint(){return S.oms.mode==='CLOUD'?OMS_CLOUD_ORIGIN+'/graphql':S.server?S.server.replace(/\/+$/,'')+'/omsupply/graphql':''}
function omsCloudConfig(raw){let url;try{url=new URL(String(raw).trim())}catch{throw Error('Collez le lien complet de mSupply en ligne.');}if(url.origin!==OMS_CLOUD_ORIGIN||url.username||url.password||url.search||url.hash)throw Error('Utilisez le lien HTTPS de ci-web.msupply.org, sans paramètres de connexion.');const store=url.pathname.split('/').find(p=>/^[a-f0-9]{32}$/i.test(p));if(!store)throw Error('Le lien doit contenir l’identifiant du magasin mSupply.');return {mode:'CLOUD',store:store.toUpperCase()}}
function configureOmsCloud(raw){try{const config=omsCloudConfig(raw??$('#oms-online-url').value);if(S.oms.mode!==config.mode||S.oms.store!==config.store){S.oms.token='';S.oms.user='';}Object.assign(S.oms,config);save();R();alert('mSupply en ligne configuré. Utilisez Tester la connexion pour vous identifier.')}catch(e){alert(e.message)}}
function configureOmsProxy(raw){const value=String(raw||'').trim();if(/ci-web\.msupply\.org/i.test(value))return configureOmsCloud(value);if(value&&!/^https?:\/\//.test(value))return alert('Adresse du relais local invalide.');if(S.oms.mode==='CLOUD'||S.server!==value){S.oms.token='';S.oms.user='';}S.server=value;S.oms.mode='PROXY';save()}
const omsPending=new Map();
window.invOmsResponse=(id,status,body,error)=>{const job=omsPending.get(id);if(!job)return;clearTimeout(job.timer);omsPending.delete(id);if(error)job.reject(Error(error));else job.resolve({status,ok:status>=200&&status<300,json:async()=>JSON.parse(body)})};
function omsNativeRequest(body){return new Promise((resolve,reject)=>{const id=guid(),timer=setTimeout(()=>{omsPending.delete(id);reject(Error('Délai mSupply dépassé. Le comptage reste conservé.'));},45000);omsPending.set(id,{resolve,reject,timer});try{window.InventaireAndroid.omsGraphql(id,body,S.oms.token||'')}catch(e){clearTimeout(timer);omsPending.delete(id);reject(Error('Connexion Android mSupply indisponible.'))}})}
async function gql(q,v){
 const endpoint=omsEndpoint(),connection=endpoint+'\0'+S.oms.store;if(!endpoint)throw Error('Configurez mSupply en ligne ou son relais local dans Paramètres.');
 if(S.oms.mode==='CLOUD'&&window.InventaireAndroid&&typeof window.InventaireAndroid.omsGraphql!=='function')throw Error('Installez la version Android 5.5.1 pour la connexion mSupply en ligne.');
 const body=JSON.stringify({query:q,variables:v}),native=S.oms.mode==='CLOUD'&&typeof window.InventaireAndroid?.omsGraphql==='function';
 const r=native?await omsNativeRequest(body):await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(S.oms.token?{Authorization:'Bearer '+S.oms.token}:{})},body});
 if(connection!==omsEndpoint()+'\0'+S.oms.store)throw Error('La connexion mSupply a changé pendant la requête. Recommencez avec la connexion actuelle.');
 if(r.status===401)throw Error('AUTH');let j;try{j=await r.json()}catch{throw Error('Réponse mSupply non lisible (HTTP '+r.status+').');}
 if(j.errors?.length){const m=j.errors[0].message||'';if(/auth|unauthor|token/i.test(m))throw Error('AUTH');throw Error(m)}
 if(!r.ok)throw Error('HTTP '+r.status);if(!j.data)throw Error('Réponse mSupply incomplète.');return j.data;
}
async function testOmsConnection(){const status=$('#oms-connection-result');if(status)status.textContent='Vérification en cours…';try{if(!omsEndpoint())throw Error('Configurez la connexion mSupply.');const d=await omsQ('query($s:String!){stocktakes(storeId:$s,page:{first:1,offset:0}){... on StocktakeConnector{totalCount}}}',{s:S.oms.store});if(!Number.isInteger(d.stocktakes?.totalCount))throw Error('Ce compte n’a pas confirmé l’accès au magasin.');await omsReasons();S.oms.connectionCheckedAt=new Date().toISOString();save();R();const message='Connexion réussie : accès au magasin et aux motifs mSupply confirmé. Aucun inventaire modifié.';if($('#oms-connection-result'))$('#oms-connection-result').textContent=message;alert(message)}catch(e){if($('#oms-connection-result'))$('#oms-connection-result').textContent=e.message;alert('Connexion mSupply : '+e.message)}}
const omsAsk=()=>new Promise((ok,ko)=>{modal(`<h3>Connexion Open mSupply</h3><input id=ou value="${esc(S.oms.user)}" placeholder="Utilisateur" autocapitalize=off><input id=op type=password placeholder="Mot de passe (non enregistré)"><button class=b id=oy>Connexion</button><button class=b style="background:#64748b" id=on>Annuler</button>`);$('#oy').onclick=()=>{const r=[$('#ou').value.trim(),$('#op').value];closeM();ok(r)};$('#on').onclick=()=>{closeM();ko(new Error('annulé'))}});
async function omsLogin(){const[u,p]=await omsAsk();S.oms.token='';const d=await gql('query($u:String!,$p:String!){authToken(username:$u,password:$p){__typename ... on AuthToken{token}}}',{u,p});const t=d&&d.authToken&&d.authToken.token;if(!t)throw new Error('Identifiants Open mSupply refusés');S.oms.user=u;S.oms.token=t;save()}
async function omsQ(q,v){if(!S.oms.token){if(omsBackground)throw Error('Connexion mSupply à renouveler.');await omsLogin();}try{return await gql(q,v)}catch(e){if(e.message=='AUTH'){if(omsBackground)throw Error('Connexion mSupply à renouveler.');S.oms.token='';await omsLogin();return gql(q,v)}throw e}}
const chk=(r,l)=>{if(!r||/Error/.test(r.__typename||''))throw new Error('Refus Open mSupply'+(r?' ('+r.__typename+')':'')+(l?' : '+l.name:''))};
async function omsPages(field,query,variables){
 const nodes=[];let total=null;
 do{const data=await omsQ(query,{...variables,page:{first:200,offset:nodes.length}}),c=data[field];
 if(!Array.isArray(c?.nodes)||!Number.isInteger(c.totalCount)||c.totalCount<0||c.nodes.length===0&&nodes.length<c.totalCount)throw Error('Liste mSupply incomplète : '+field);
 if(total!==null&&total!==c.totalCount)throw Error('La liste mSupply a changé ; recommencez la récupération.');total=c.totalCount;nodes.push(...c.nodes);
 }while(nodes.length<total);
 if(nodes.length!==total||new Set(nodes.map(n=>n.id)).size!==total)throw Error('Pagination mSupply incohérente : '+field);return nodes;
}
function omsProgramChoice(header,lists){return new Promise((resolve,reject)=>{
 modal('<h3>Programme de mSupply #'+esc(header.stocktakeNumber)+'</h3><p>'+esc(header.description||'')+'</p><label>Liste des médicaments du programme</label><select id=oms-program>'+lists.map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join('')+'</select><label>Programme du catalogue District</label><select id=oms-neon-program><option value="">Choisir…</option>'+S.progs.map(p=>'<option value="'+esc(p)+'">'+esc(p)+'</option>').join('')+'</select><button class=b id=oms-program-ok>Récupérer ce programme</button><button class="b secondary" id=oms-program-cancel>Annuler</button>');
 $('#oms-program-ok').onclick=()=>{const selected=lists.find(l=>l.id===$('#oms-program').value);const program=$('#oms-neon-program').value;if(!selected||!program)return alert('Choisissez la liste mSupply et son programme District.');closeM();resolve({...selected,program})};$('#oms-program-cancel').onclick=()=>{closeM();reject(Error('Récupération annulée.'))};
})}
function importOmsStocktake(...args){const previous=structuredClone({cat:S.cat,items:S.items,units:S.units,progs:S.progs,pendingLots:S.pendingLots});try{return buildOmsStocktake(...args)}catch(e){Object.assign(S,previous);invalidateCatalogCache();throw e}}
function buildOmsStocktake(header,nodes,master,items){
 if(header.status!=='NEW')throw Error('Cet inventaire mSupply est déjà validé.');
 const ids=new Set(items.map(x=>x.item.id));if(nodes.some(n=>!ids.has(n.item.id)))throw Error('La liste choisie ne contient pas tous les articles de cet inventaire. Choisissez le bon programme.');
 const prog=S.progs.find(p=>progKey(p)===progKey(master.program||master.name))||master.program||master.name,keys={},catalogKeys=[],stockUnits={};
 if(!S.progs.includes(prog))S.progs.push(prog);
 const cipOwners=new Map();for(const {item} of items){if(cipOwners.has(item.code)&&cipOwners.get(item.code)!==item.id)throw Error('Plusieurs médicaments mSupply portent le CIP '+item.code+'. Vérifiez le catalogue.');cipOwners.set(item.code,item.id);}
 for(const {item:it} of items){const matches=catalogKey(it.code,prog);if(matches.length>1)throw Error('CIP ambigu dans ce programme : '+it.code);
 const key=matches[0]||newKey(it.code,prog),u=it.unitName||'Unité';const c=S.cat[key]||{cip:it.code,dci:it.name,prog,unit:u,prix:0,lots:{},upd:0};
 if(c.omsId&&c.omsId!==it.id)throw Error('Ce CIP est déjà lié à un autre médicament mSupply.');c.omsId=it.id;S.cat[key]=c;S.items[key]={id:it.id,n:it.name};keys[it.id]=key;catalogKeys.push(key);stockUnits[key]=0;if(!S.units.includes(u))S.units.push(u);
 }
 const lines=nodes.map(n=>{const key=keys[n.item.id],c=S.cat[key],pack=Number(n.packSize),snapshot=Number(n.snapshotNumberOfPacks);
 if(!Number.isFinite(pack)||pack<=0||!Number.isFinite(snapshot))throw Error('Stock théorique ou conditionnement mSupply invalide.');
 stockUnits[key]+=snapshot*pack;if(n.batch)rememberLot(key,n.batch,n.expiryDate||'');
 return {id:uid(),ol:n.id,ic:key,ii:n.item.id,code:n.item.code,name:c.dci,p:prog,pv:c.prix,u:c.unit,lot:n.batch||'',exp:n.expiryDate||'',q:n.countedNumberOfPacks==null?'':Number(n.countedNumberOfPacks)*pack,sn:snapshot,packSize:pack,by:'',omsComment:n.comment||'',omsNote:n.note||'',reasonOptionId:n.reasonOption?.id||'',isVaccine:!!n.item.isVaccine,omsBase:omsLineVersion(n)};});
 invalidateCatalogCache();return {id:uid(),name:'mSupply #'+header.stocktakeNumber+(header.description?' · '+header.description:''),strict:true,prog,user:U.n,date:localDate(),lines,sy:0,oms:{id:header.id,n:header.stocktakeNumber,store:S.oms.store,masterListId:master.id,catalogKeys,stockUnits,extraKeys:[]}};
}
async function pullOms(){if(!omsEndpoint())return alert('Configurez mSupply en ligne ou son relais local dans Paramètres.');
 try{
 const ns=(await omsPages('stocktakes','query($s:String!,$page:PaginationInput){stocktakes(storeId:$s,page:$page){... on StocktakeConnector{totalCount nodes{id stocktakeNumber status description isLocked}}}}',{s:S.oms.store})).filter(x=>x.status==='NEW').sort((a,b)=>b.stocktakeNumber-a.stocktakeNumber).slice(0,10);
 if(!ns.length)return alert('Aucun inventaire non validé sur Open mSupply.');
 const lists=await omsPages('masterLists','query($s:String!,$page:PaginationInput){masterLists(storeId:$s,page:$page){... on MasterListConnector{totalCount nodes{id name}}}}',{s:S.oms.store});if(!lists.length)throw Error('Aucune liste de programme disponible dans ce magasin.');
 const ok=[],dj=[];
 for(const h of ns.slice().reverse()){
 if(S.sess.some(x=>x.oms?.id===h.id)){dj.push('#'+h.stocktakeNumber);continue}
 const master=await omsProgramChoice(h,lists),items=await omsPages('masterListLines','query($s:String!,$i:String!,$page:PaginationInput){masterListLines(storeId:$s,masterListId:$i,page:$page){... on MasterListLineConnector{totalCount nodes{id item{id code name unitName}}}}}',{s:S.oms.store,i:master.id});
 const nodes=await omsReadLines(S.oms.store,h.id);
 const check=await omsQ('query($s:String!,$i:String!){stocktake(storeId:$s,id:$i){... on StocktakeNode{id status isLocked}}}',{s:S.oms.store,i:h.id});if(check.stocktake?.isLocked)throw Error('Cet inventaire est en attente de contrôle dans mSupply.');if(check.stocktake?.status!=='NEW')throw Error('Cet inventaire vient d’être validé sur mSupply.');
 const reasons=await omsReasons();const session=importOmsStocktake(h,nodes,master,items);session.oms.reasons=reasons;S.sess.unshift(session);save();ok.push('#'+h.stocktakeNumber+' · '+session.prog+' · '+productsFor(session).length+' articles à compter');
 }R();alert((ok.length?'Téléchargés : '+ok.join(', '):'Rien de nouveau.')+(dj.length?' · Déjà présents : '+dj.join(', '):''));
 }catch(e){alert('Open mSupply : '+e.message)}
}
async function validate(){const s=SS();if(isRec(s)&&!s.oms)return accountFinalizeDialog(s);if(s.strict&&!s.oms&&(!s.lines.length||s.lines.some(l=>l.q===''||l.q==null)))return alert('Enregistrez au moins un comptage valide avant de valider.');
if(!s.oms){const recorded=new Set(s.lines.filter(countedLine).map(l=>l.ic)),remaining=s.strict?productsFor(s).filter(([k])=>!recorded.has(k)).length:0;
if(!confirm('Valider cet inventaire ? Il ne sera plus modifiable.'+(remaining?'\n'+remaining+' article(s) non inventorié(s) dans ce programme. Ils ne seront pas considérés comme des stocks nuls.':'')))return;s.val=1;freeze(s);s.sy=0;save();R();void automaticSync();return}
const missing=s.lines.filter(l=>!countedLine(l));
if(!s.lines.some(countedLine))return alert('Enregistrez au moins un comptage. Les lignes non comptées ne seront pas assimilées à un stock nul.');
try{for(const l of s.lines.filter(countedLine))omsCheckExplanation(s,l)}catch(e){return alert(e.message)}
if(!confirm('Clôturer le comptage et l’envoyer à mSupply ?\nLes quantités et justifications seront transmises. La validation définitive sera faite uniquement dans mSupply.'+(missing.length?'\n'+missing.length+' ligne(s) non comptée(s) conservée(s) sans ajustement.':'')))return;
s.val=1;s.sy=0;s.oms.transmissionStatus='PENDING';freeze(s);save();R();await finish(s)}
