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
async function pullOms(){if(!S.server)return alert('Serveur local inconnu : scannez son QR (▦).');
try{const L=await omsQ('query($s:String!){stocktakes(storeId:$s,page:{first:50}){... on StocktakeConnector{nodes{id stocktakeNumber status description}}}}',{s:S.oms.store});
const ns=((L.stocktakes||{}).nodes||[]).filter(x=>x.status=='NEW').sort((a,b)=>b.stocktakeNumber-a.stocktakeNumber).slice(0,10);
if(!ns.length)return alert('Aucun inventaire non validé sur Open mSupply.');
const ok=[],dj=[];
for(const h of ns.slice().reverse()){if(S.sess.find(x=>x.oms&&x.oms.id==h.id)){dj.push('#'+h.stocktakeNumber);continue}
const D=await omsQ('query($s:String!,$i:String!){stocktake(storeId:$s,id:$i){... on StocktakeNode{id lines{nodes{id batch expiryDate packSize snapshotNumberOfPacks countedNumberOfPacks item{id code name unitName}}}}}}',{s:S.oms.store,i:h.id});
const nd=(((D.stocktake||{}).lines)||{}).nodes;if(!nd)continue;
const lines=nd.map(n=>{const it=n.item,u=it.unitName||'Boîte';S.items[it.code]={id:it.id,n:it.name};const candidates=Object.keys(S.cat).filter(k=>S.cat[k].cip===it.code),sameName=candidates.filter(k=>xn(S.cat[k].dci)===xn(it.name)),key=sameName.length===1?sameName[0]:candidates.length===1?candidates[0]:!S.cat[it.code]?it.code:'msupply:'+it.id;const c=S.cat[key]=S.cat[key]||{cip:it.code,dci:it.name,prog:'',unit:u,prix:0,lots:{},upd:0};if(n.batch&&!c.lots[n.batch])c.lots[n.batch]={exp:n.expiryDate||''};if(!S.units.includes(u))S.units.push(u);
return{id:uid(),ol:n.id,ic:key,ii:it.id,code:it.code,name:it.name,p:c.prog||'Tous programmes',pv:c.prix,u,lot:n.batch||'',exp:n.expiryDate||'',q:n.countedNumberOfPacks==null?'':n.countedNumberOfPacks,sn:n.snapshotNumberOfPacks,by:''}});
S.sess.unshift({id:uid(),name:'mSupply #'+h.stocktakeNumber+(h.description?' · '+h.description:''),prog:'Tous programmes',user:U.n,date:new Date().toISOString().slice(0,10),lines,sy:0,oms:{id:h.id,n:h.stocktakeNumber,store:S.oms.store}});ok.push('#'+h.stocktakeNumber+' ('+lines.length+' lignes)')}
save();R();alert((ok.length?'Téléchargés : '+ok.join(', ')+'.':'Rien de nouveau.')+(dj.length?'\nDéjà présents : '+dj.join(', ')+'.':''))}
catch(e){alert('Open mSupply : '+e.message)}}
async function pushOms(s){let n=0,sk=[];
for(const l of s.lines){if(l.q===''||l.done)continue;
if(l.ol){chk((await omsQ('mutation($s:String!,$i:UpdateStocktakeLineInput!){updateStocktakeLine(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:l.ol,countedNumberOfPacks:+l.q}})).updateStocktakeLine,l)}
else if(l.ii||(S.items[l.ic]||{}).id){chk((await omsQ('mutation($s:String!,$i:InsertStocktakeLineInput!){insertStocktakeLine(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:guid(),stocktakeId:s.oms.id,itemId:l.ii||S.items[l.ic].id,batch:l.lot||null,expiryDate:l.exp||null,packSize:1,costPricePerPack:0,sellPricePerPack:0,countedNumberOfPacks:+l.q}})).insertStocktakeLine,l)}
else{sk.push(l.name);continue}
l.done=1;n++;save()}
chk((await omsQ('mutation($s:String!,$i:UpdateStocktakeInput!){updateStocktake(storeId:$s,input:$i){__typename}}',{s:s.oms.store,i:{id:s.oms.id,status:'FINALISED'}})).updateStocktake);
s.fin=1;save();return{n,sk}}
async function finish(s){if(!S.server)return alert('Validé localement. Envoi à Open mSupply dès que le serveur local est joignable.');
try{const r=await pushOms(s);alert('Validé sur Open mSupply : '+r.n+' ligne(s) envoyée(s).'+(r.sk.length?'\nNon envoyées (article inconnu d\'Open mSupply) : '+r.sk.join(', '):''))}catch(e){alert('Envoi à Open mSupply en attente : '+e.message)}R()}
async function validate(){const s=SS();if(isRec(s)&&!s.oms)return accountFinalizeDialog(s);if(s.strict&&(!s.lines.length||s.lines.some(l=>l.q===''||l.q==null)))return alert('Enregistrez au moins un comptage valide avant de valider.');
if(!s.oms){const recorded=new Set(s.lines.filter(countedLine).map(l=>l.ic)),remaining=s.strict?productsFor(s).filter(([k])=>!recorded.has(k)).length:0;
if(!confirm('Valider cet inventaire ? Il ne sera plus modifiable.'+(remaining?'\n'+remaining+' article(s) non inventorié(s) dans ce programme. Ils ne seront pas considérés comme des stocks nuls.':'')))return;s.val=1;freeze(s);s.sy=0;save();R();void automaticSync();return}
const un=s.lines.filter(l=>l.q==='').length;
if(!confirm('Valider l\'inventaire sur Open mSupply ?\n'+(s.lines.length-un)+' ligne(s) comptée(s), '+un+' non comptée(s).\nLa validation est définitive.'))return;
s.val=1;s.sy=0;freeze(s);save();R();await finish(s);if(s.lines.length&&s.lines.every(l=>l.q!==''&&l.q!=null))return automaticSync()}
