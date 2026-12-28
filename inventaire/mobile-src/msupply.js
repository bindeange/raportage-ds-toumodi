/* Open mSupply (via le proxy du serveur local : /omsupply/graphql) */
const guid=()=>crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c=='x'?r:r&3|8).toString(16)});
async function gql(q,v){const r=await fetch(S.server+'/omsupply/graphql',{method:'POST',headers:{'Content-Type':'application/json',...(S.oms.token?{Authorization:'Bearer '+S.oms.token}:{})},body:JSON.stringify({query:q,variables:v})});
if(r.status==401)throw new Error('AUTH');const j=await r.json().catch(()=>({}));
if(j.errors&&j.errors.length){const m=j.errors[0].message||'';if(/auth|unauthor|token/i.test(m))throw new Error('AUTH');throw new Error(m)}
if(!r.ok)throw new Error('HTTP '+r.status);return j.data}
const omsAsk=()=>new Promise((ok,ko)=>{modal(`<h3>Connexion Open mSupply</h3><input id=ou value="${esc(S.oms.user)}" placeholder="Utilisateur" autocapitalize=off><input id=op type=password placeholder="Mot de passe (non enregistré)"><button class=b id=oy>Connexion</button><button class=b style="background:#64748b" id=on>Annuler</button>`);$('#oy').onclick=()=>{const r=[$('#ou').value.trim(),$('#op').value];closeM();ok(r)};$('#on').onclick=()=>{closeM();ko(new Error('annulé'))}});
async function omsLogin(){const[u,p]=await omsAsk();S.oms.token='';const d=await gql('query($u:String!,$p:String!){authToken(username:$u,password:$p){__typename ... on AuthToken{token}}}',{u,p});const t=d&&d.authToken&&d.authToken.token;if(!t)throw new Error('Identifiants Open mSupply refusés');S.oms.user=u;S.oms.token=t;save()}
async function omsQ(q,v){if(!S.oms.token)await omsLogin();try{return await gql(q,v)}catch(e){if(e.message=='AUTH'){S.oms.token='';await omsLogin();return gql(q,v)}throw e}}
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
 return {id:uid(),ol:n.id,ic:key,ii:n.item.id,code:n.item.code,name:c.dci,p:prog,pv:c.prix,u:c.unit,lot:n.batch||'',exp:n.expiryDate||'',q:n.countedNumberOfPacks==null?'':Number(n.countedNumberOfPacks)*pack,sn:snapshot,packSize:pack,by:''};});
 invalidateCatalogCache();return {id:uid(),name:'mSupply #'+header.stocktakeNumber+(header.description?' · '+header.description:''),strict:true,prog,user:U.n,date:localDate(),lines,sy:0,oms:{id:header.id,n:header.stocktakeNumber,store:S.oms.store,masterListId:master.id,catalogKeys,stockUnits,extraKeys:[]}};
}
async function pullOms(){if(!S.server)return alert('Serveur local inconnu : scannez son QR (▦).');
 try{
 const ns=(await omsPages('stocktakes','query($s:String!,$page:PaginationInput){stocktakes(storeId:$s,page:$page){... on StocktakeConnector{totalCount nodes{id stocktakeNumber status description}}}}',{s:S.oms.store})).filter(x=>x.status==='NEW').sort((a,b)=>b.stocktakeNumber-a.stocktakeNumber).slice(0,10);
 if(!ns.length)return alert('Aucun inventaire non validé sur Open mSupply.');
 const lists=await omsPages('masterLists','query($s:String!,$page:PaginationInput){masterLists(storeId:$s,page:$page){... on MasterListConnector{totalCount nodes{id name}}}}',{s:S.oms.store});if(!lists.length)throw Error('Aucune liste de programme disponible dans ce magasin.');
 const ok=[],dj=[];
 for(const h of ns.slice().reverse()){
 if(S.sess.some(x=>x.oms?.id===h.id)){dj.push('#'+h.stocktakeNumber);continue}
 const master=await omsProgramChoice(h,lists),items=await omsPages('masterListLines','query($s:String!,$i:String!,$page:PaginationInput){masterListLines(storeId:$s,masterListId:$i,page:$page){... on MasterListLineConnector{totalCount nodes{id item{id code name unitName}}}}}',{s:S.oms.store,i:master.id});
 const nodes=await omsPages('stocktakeLines','query($s:String!,$i:String!,$page:PaginationInput){stocktakeLines(storeId:$s,stocktakeId:$i,page:$page){... on StocktakeLineConnector{totalCount nodes{id batch expiryDate packSize snapshotNumberOfPacks countedNumberOfPacks item{id code name unitName}}}}}',{s:S.oms.store,i:h.id});
 const check=await omsQ('query($s:String!,$i:String!){stocktake(storeId:$s,id:$i){... on StocktakeNode{id status}}}',{s:S.oms.store,i:h.id});if(check.stocktake?.status!=='NEW')throw Error('Cet inventaire vient d’être validé sur mSupply.');
 const session=importOmsStocktake(h,nodes,master,items);S.sess.unshift(session);save();ok.push('#'+h.stocktakeNumber+' · '+session.prog+' · '+productsFor(session).length+' articles à compter');
 }R();alert((ok.length?'Téléchargés : '+ok.join(', '):'Rien de nouveau.')+(dj.length?' · Déjà présents : '+dj.join(', '):''));
 }catch(e){alert('Open mSupply : '+e.message)}
}
async function pushOms(s){let n=0,sk=[];
for(const l of s.lines){if(l.q===''||l.done)continue;
if(l.ol){chk((await omsQ('mutation($s:String!,$i:UpdateStocktakeLineInput!){updateStocktakeLine(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:l.ol,countedNumberOfPacks:+l.q/(l.packSize||1)}})).updateStocktakeLine,l)}
else if(l.ii||S.cat[l.ic]?.omsId||(S.items[l.ic]||{}).id){chk((await omsQ('mutation($s:String!,$i:InsertStocktakeLineInput!){insertStocktakeLine(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:guid(),stocktakeId:s.oms.id,itemId:l.ii||S.cat[l.ic]?.omsId||S.items[l.ic].id,batch:l.lot||null,expiryDate:l.exp||null,packSize:1,costPricePerPack:0,sellPricePerPack:0,countedNumberOfPacks:+l.q}})).insertStocktakeLine,l)}
else{sk.push(l.name);continue}
l.done=1;n++;save()}
if(sk.length)throw Error('Articles non transmis : '+sk.join(', ')+'. Inventaire non finalisé.');
chk((await omsQ('mutation($s:String!,$i:UpdateStocktakeInput!){updateStocktake(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:s.oms.id,status:'FINALISED'}})).updateStocktake);
s.fin=1;save();return{n,sk}}
async function finish(s){if(!S.server)return alert('Validé localement. Envoi à Open mSupply dès que le serveur local est joignable.');
try{const r=await pushOms(s);alert('Validé sur Open mSupply : '+r.n+' ligne(s) envoyée(s).'+(r.sk.length?'\nNon envoyées (article inconnu d\'Open mSupply) : '+r.sk.join(', '):''))}catch(e){alert('Envoi à Open mSupply en attente : '+e.message)}R()}
async function validate(){const s=SS();if(isRec(s)&&!s.oms)return accountFinalizeDialog(s);if(s.strict&&!s.oms&&(!s.lines.length||s.lines.some(l=>l.q===''||l.q==null)))return alert('Enregistrez au moins un comptage valide avant de valider.');
if(!s.oms){const recorded=new Set(s.lines.filter(countedLine).map(l=>l.ic)),remaining=s.strict?productsFor(s).filter(([k])=>!recorded.has(k)).length:0;
if(!confirm('Valider cet inventaire ? Il ne sera plus modifiable.'+(remaining?'\n'+remaining+' article(s) non inventorié(s) dans ce programme. Ils ne seront pas considérés comme des stocks nuls.':'')))return;s.val=1;freeze(s);s.sy=0;save();R();void automaticSync();return}
const un=s.lines.filter(l=>l.q==='').length;
if(!confirm('Valider l\'inventaire sur Open mSupply ?\n'+(s.lines.length-un)+' ligne(s) comptée(s), '+un+' non comptée(s).\nLa validation est définitive.'))return;
s.val=1;s.sy=0;freeze(s);save();R();await finish(s);if(s.lines.length&&s.lines.every(l=>l.q!==''&&l.q!=null))return automaticSync()}
