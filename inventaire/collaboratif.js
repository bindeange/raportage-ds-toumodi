/* Inventaire DS — salon local distinct du mode individuel. */
'use strict';
const InvCollab = (() => {
 const storage='invds-collab-1', pendingStorage=storage+'-pending', protocol=3;
 const fresh=()=>crypto.randomUUID();
 const normalize=v=>String(v??'').normalize('NFKC').trim().toUpperCase();
 const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const lotKey=(product,lot)=>JSON.stringify([product,normalize(lot)]);
 const rowPrice=(row,c)=>Number(row?.price??c?.price??0);
 const validPrice=p=>typeof p==='number'&&Number.isFinite(p)&&p>=0&&p<=999999999999.99&&Math.abs(p*100-Math.round(p*100))<0.02;
 const lotPriceKey=lot=>JSON.stringify(normalize(lot));
 function suggestedPrice(c,r,lot,row){
  const own=(r?.lots??c.lotPrices)?.[lotPriceKey(lot)];
  return own??row?.price??r?.general??c.price??r?.last??c.lastPrice??null;
 }
 // Compare-and-set: a stale absolute quantity is never silently added or overwritten.
 function apply(h,op,commit){
  const {catalog,state}=h;
  if(!op||!(/^[a-f0-9-]{36}$/i).test(op.id||''))return {error:'Opération non valide.'};
  if(has(state.acks,op.id))return state.acks[op.id];
  if(state.closed)return {error:'Inventaire clôturé.'};
  if(typeof op.product!=='string'||!has(catalog,op.product)||typeof op.lot!=='string'||op.lot.trim().length>120||
     !Number.isSafeInteger(op.base)||op.base<0||typeof op.exp!=='string'||(op.exp&&!validDate(op.exp))||
     typeof op.qty!=='number'||!Number.isFinite(op.qty)||op.qty<0||op.qty>99999999999.999)
    return {error:'Produit, lot, date ou quantité non valide.'};
  const key=lotKey(op.product,op.lot),prior=state.rows[key],rev=prior?.rev??0;
  const price=op.price===undefined?rowPrice(prior,catalog[op.product]):op.price;
  if(!validPrice(price))return {error:'Prix unitaire non valide.'};
  if(rev!==op.base)return {conflict:true,row:prior, message:'Ce lot a été modifié par un autre appareil. Vérifiez la quantité enregistrée avant de ressaisir.'};
  const rules=state.prices?.[op.product]||{},mode=op.priceMode||'lot';
  if(!['dci','lot','inherit'].includes(mode))return {error:'Application du prix non valide.'};
  if(op.priceBase!==undefined&&op.priceBase!==(rules.rev||0))return {conflict:true,message:'Le prix de cette DCI a changé. Rouvrez le lot pour vérifier le prix avant de ressaisir.'};
  if(Object.keys(state.acks).length>=20000||(!prior&&Object.keys(state.rows).length>=3500))return {error:'Capacité de session atteinte ; clôturez cet inventaire.'};
  const row={id:prior?.id??op.id,product:op.product,lot:prior?.lot??op.lot.trim(),exp:op.exp,qty:op.qty,price,priceSource:mode==='lot'?'lot':'dci',rev:state.seq+1,by:String(op.by||'Agent').slice(0,60)};
  const lots={...(rules.lots??catalog[op.product].lotPrices??{})};
  if(mode==='lot')lots[lotPriceKey(row.lot)]=price;
  else if(mode==='dci')delete lots[lotPriceKey(row.lot)];
  const updatedRules={...rules,lots,last:price,rev:row.rev,...(mode==='dci'?{general:price}:{})};
  const rows={...state.rows,[key]:row};
  if(mode==='dci')for(const [id,r] of Object.entries(rows))if(r.product===op.product&&r.priceSource==='dci'&&!has(lots,lotPriceKey(r.lot)))rows[id]={...r,price,rev:row.rev};
  const receipt={ok:true,rev:row.rev};
  const next={...state,seq:row.rev,rows,prices:{...state.prices,[op.product]:updatedRules},acks:{...state.acks,[op.id]:receipt}};
  commit(next); // Persist first. A failed write cannot be acknowledged.
  h.state=next;return receipt;
 }
 function validDate(raw){if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return false;const d=new Date(raw+'T00:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===raw;}
 function read(key){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}}
 function storeHost(h){localStorage.setItem(storage,JSON.stringify(h))}
 function snapshot(h,prev){
  const full=prev==null||prev<0||prev>h.state.seq;
  return {version:protocol,id:h.id,seq:h.state.seq,closed:h.state.closed,prices:h.state.prices||{},rows:Object.values(h.state.rows).filter(row=>full||row.rev>prev),...(full?{full:true,meta:h.meta,catalog:h.catalog}:{} )};
 }
 const native=()=>window.InventaireAndroid;
 const enabled=()=>typeof native()?.lanStart==='function';
 let host=null,room=null,role=null,invite=null,pending=null,busy=false,poll=null,generation=0, online=false;
 let productQuery='',pickerScan=null;
 const calls=new Map();
 window.invLanResult=(id,raw,error)=>{const c=calls.get(id);if(!c)return;calls.delete(id);clearTimeout(c.timer);if(error)c.reject(Error(error));else try{c.resolve(JSON.parse(raw))}catch(e){c.reject(e)}};
 function call(method,...args){return new Promise((resolve,reject)=>{
  const id=fresh(),timer=setTimeout(()=>{calls.delete(id);reject(Error('Le réseau local ne répond pas.'))},8000);
  calls.set(id,{resolve,reject,timer});try{native()[method](id,...args);}catch(e){clearTimeout(timer);calls.delete(id);reject(e)}
 })}
 function deliver(req){
  if(!host)return {error:'Session inactive.'};
  if(req.version!==protocol)return {error:'Installez la même version 4.5 ou ultérieure sur tous les téléphones de la session.'};
  if(req.id&&req.id!==host.id)return {error:'Ce QR code ne correspond pas à la session.'};
  if(req.kind==='state')return snapshot(host,Number.isSafeInteger(req.seq)?req.seq:null);
  if(req.kind==='write'&&req.id===host.id){
   const result=apply(host,req.op,state=>storeHost({...host,state}));
   return {...result,update:snapshot(host,req.seq)};
  }
  return {error:'Requête non valide.'};
 }
 window.invLanHostRequest=(id,hostId,raw)=>{
  let result;
  try{result=host?.id===hostId?deliver(JSON.parse(raw)):{error:"Session inactive."};if(role==='host'&&result.ok){refresh(snapshot(host,room.seq));}}
  catch{result={retry:true,error:'Enregistrement impossible sur le téléphone hôte. La saisie sera retentée.'}}
  native().lanReply(id,JSON.stringify(result));
 };
 async function exchange(req){return call('lanSend',invite,JSON.stringify({...req,version:protocol}))}
 function refresh(packet, redraw=true){
  if(!packet||(!packet.full&&(!room||packet.id!==room.id))||(!packet.full&&packet.seq<room.seq))return;
  if(packet.full)room={id:packet.id,meta:packet.meta,catalog:packet.catalog,seq:packet.seq,rows:new Map()};
  room.seq=packet.seq;room.closed=packet.closed;room.prices=packet.prices||{};
  for(const row of packet.rows)room.rows.set(lotKey(row.product,row.lot),row);
  if(redraw&&view==='collab'&&!document.querySelector('.md'))render();
 }
 function menu(){
  const h=read(storage);
  stockSheet(sheetHeader('Type d’inventaire','Les autres appareils se connectent au même Wi-Fi local.')+
   (native()?.isPilot?.()?'<p class=notice>Version pilote isolée. Utilisez exclusivement des produits et comptages fictifs.</p><button class="b alt" onclick="InvCollab.seed()">Charger les données fictives</button>':'')+
   '<button class=b onclick="closeM();newSess(true)">Inventaire individuel</button>'+
   '<button class=b onclick="InvCollab.collaborationMenu()">Inventaire collaboratif</button>');
 }
 function collaborationMenu(){
  const h=read(storage);
  stockSheet(sheetHeader('Inventaire collaboratif','Même réseau Wi-Fi, sans Internet.')+
   '<button class=b onclick="closeM();newSess(true,true)">Héberger une session</button>'+
   '<button class="b alt" onclick="InvCollab.joinDialog()">Rejoindre avec un QR code</button>'+
   (h&&!h.state.closed?'<button class="b alt" onclick="InvCollab.resume()">Reprendre mon salon hôte</button>':
    h?.state.closed?'<button class="b alt" onclick="InvCollab.recoverClosed()">Retrouver le dernier inventaire clôturé</button>':''));
 }
 function seed(){
  if(!native()?.isPilot?.())return;
  if(!S.str.some(x=>x.id==='pilot-espc'))S.str.push({id:'pilot-espc',nom:'ESPC FICTIF'});
  if(!S.cat['pilot-0001'])S.cat['pilot-0001']={cip:'0001',dci:'Produit fictif',prog:'CMU (essai)',unit:'Boîte',prix:100,lots:{'PILOTE-A':{exp:'2030-05-31'},'PILOTE-B':{exp:'2030-08-31'}}};
  save();closeM();menu();
 }
 function clear(){
  generation++;clearTimeout(poll);poll=null;
  if(role==='host')native().lanClose();
  host=null;room=null;role=null;invite=null;pending=null;busy=false;online=false;
 }
 function leave(){if(busy)return alert('Attendez la fin de l’enregistrement.');clear();closeM();go('h');}
 async function start(s){
  const saved=read(storage);
  if(saved&&!saved.state.closed)return alert('Un salon hôte existe déjà. Reprenez-le avant de créer un autre.');
  if(saved?.state.closed&&!S.sess.some(x=>x.id===saved.id)){
   try{archive(saved)}catch{return alert('L’inventaire précédent n’a pas pu être archivé. Récupérez-le avant de créer un salon.')}
  }
  const catalog=Object.create(null);
  for(const [key,c] of productsFor(s))catalog[key]={cip:c.cip||'',name:c.dci||key,unit:c.unit||'',price:storedPrice(c.localPrice)??storedPrice(c.prix),lastPrice:defaultCountPrice(key),lotPrices:Object.fromEntries(Object.entries(c.lotPrices||{}).map(([lot,p])=>[lotPriceKey(JSON.parse(lot)),p])),districtId:c.districtId||null,lots:Object.entries(c.lots||{}).map(([lot,x])=>[lot,x.exp||'']),codes:[]};
  for(const [code,key] of Object.entries(S.bc))if(has(catalog,key)){
   const d=S.codeDetails[code];catalog[key].codes.push([code,d?.lot_number||'',d?.expiry_date||'']);
  }
  if(!Object.keys(catalog).length)return alert('Aucun article dans ce programme.');
  await openHost({id:fresh(),accountQuote:s.accountQuote,meta:{name:s.name,date:s.date,str:s.str,structureName:s.structureName,prog:s.prog,user:U.n},catalog,state:{seq:0,rows:{},acks:{},closed:false}});
 }
 async function openHost(h){
  if(busy)return;clear();busy=true;
  try{
   host=h;role='host';
   if(new TextEncoder().encode(JSON.stringify(snapshot(host,null))).length>3900000)throw Error('Le catalogue est trop volumineux pour une session locale.');
   const result=await call('lanStart',h.id);
   storeHost(h);invite=result;online=true;refresh(snapshot(host,null),false);
   closeM();go('collab');showInvite();
  }catch(e){clear();alert(e.message)}finally{busy=false}
 }
 function resume(){const h=read(storage);if(h&&!h.state.closed)openHost(h)}
 function recoverClosed(){const h=read(storage);if(!h?.state.closed)return;try{archive(h);closeM();go('s',h.id)}catch(e){alert(e.message)}}
 function showInvite(){
  if(role!=='host'||!invite)return;
  stockSheet(sheetHeader('QR de la session',room.meta.structureName+' · '+room.meta.prog)+
   '<p>Connectez les téléphones au même Wi-Fi, ou au point d’accès de l’hôte. Gardez l’application ouverte sur l’hôte.</p>'+
   '<img width="250" height="250" alt="QR code de connexion" src="data:image/png;base64,'+esc(invite.qr)+'">'+
   '<details><summary>Code à saisir manuellement</summary><input readonly value="'+esc(invite.invite)+'"></details><button class=b onclick="closeM()">Compter</button>');
 }
 function joinDialog(){
  stockSheet(sheetHeader('Rejoindre un inventaire','Connectez-vous d’abord au Wi-Fi de l’hôte.')+
   '<button class=b onclick="InvCollab.scanInvite()">Scanner le QR de l’hôte</button>'+
   '<label>Ou saisir le code de connexion</label><input id=collab-invite autocomplete=off placeholder="INVDS1:…"><button class="b alt" onclick="InvCollab.join(document.querySelector(\'#collab-invite\').value)">Rejoindre</button>');
 }
 function scanInvite(){closeM();scan(raw=>{if(raw)join(raw.trim());else joinDialog()});}
 async function join(raw){
  if(busy)return;
  if(!/^INVDS1:[0-9.]+:[0-9]+:[A-Za-z0-9_-]{43}$/.test(raw.trim()))return alert('Ce QR code ne correspond pas à une invitation Inventaire DS.');
  clear();busy=true;invite=raw.trim();role='guest';
  try{
   const p=await exchange({kind:'state'});
   if(p.error)throw Error(p.error);
   if(p.version!==protocol)throw Error('Mettez à jour le téléphone hôte vers la version 4.5 ou ultérieure.');
   refresh(p,false);online=true;pending=read(pendingStorage)?.[room.id]??null;
   closeM();go('collab');schedule();
  }catch(e){clear();alert(e.message)}finally{busy=false}
 }
 function schedule(){
  clearTimeout(poll);const gen=generation;
  if(role!=='guest'||!room||room.closed)return;
  poll=setTimeout(async()=>{
   if(gen!==generation||role!=='guest')return;
   if(!busy){busy=true;try{
    if(pending)await sendPending(gen);
    else{const data=await exchange({kind:'state',id:room.id,seq:room.seq});
     if(gen!==generation)return;if(data.error)throw Error(data.error);
     const changed=data.seq!==room.seq||!!data.closed!==!!room.closed||!online;
     online=true;refresh(data,changed);
    }
   }catch{if(gen===generation&&online){online=false;if(!document.querySelector('.md'))render()}}
    finally{if(gen===generation)busy=false}
   }
   if(gen===generation)schedule();
  },850);
 }
 function forgetPending(){
  const all=read(pendingStorage)||{};delete all[room.id];localStorage.setItem(pendingStorage,JSON.stringify(all));pending=null;
 }
 async function sendPending(gen=generation){
  const data=await exchange({kind:'write',id:room.id,seq:room.seq,op:pending});
  if(gen!==generation)return;
  online=true;refresh(data.update,false);
  const op=pending;
  if(data.retry)throw Error(data.error);
  if(data.ok||data.conflict||data.error)forgetPending();
  if(data.conflict){
   if(!data.row){alert(data.message+'\nVotre saisie : '+op.qty+' · '+fmt(op.price)+'.');if(!document.querySelector('.md'))render();return;}
   const q=data.row?.qty,exp=data.row?.exp;
   alert(data.message+'\nQuantité enregistrée : '+q+(exp?' · DLC '+exp:'')+'\nPrix enregistré : '+fmt(rowPrice(data.row,room.catalog[op.product]))+'\nVotre saisie : '+op.qty+' · '+fmt(op.price??room.catalog[op.product]?.price)+'.');
  }else if(data.error)alert(data.error);
  if(!document.querySelector('.md'))render();
 }
 function render(){
  if(!room)return home();
  const rows=[...room.rows.values()].sort((a,b)=>room.catalog[a.product].name.localeCompare(room.catalog[b.product].name,'fr')||a.lot.localeCompare(b.lot));
  const meta=room.meta;
  app.innerHTML='<header class=stock-header><button type=button aria-label="Retour" onclick="InvCollab.leave()">←</button><div><b>Inventaire collaboratif</b><small>'+esc(meta.structureName)+' · '+esc(meta.prog)+'</small></div><span class=tag>'+(room.closed?'Clôturé':online?'Réseau local':'Hôte indisponible')+'</span></header>'+
   '<main class=stock-screen><section class=stock-overview><h2>'+esc(meta.name)+'</h2><p>'+rows.length+' lot(s) · '+new Set(rows.map(l=>l.product)).size+' article(s)</p><div class=count-value><span>Valeur totale comptée</span><b>'+fmt(rows.reduce((a,l)=>a+l.qty*rowPrice(l,room.catalog[l.product]),0))+'</b></div>'+ (role==='host'?accountPanel({...meta,strict:true,accountQuote:host.accountQuote},rows.reduce((a,l)=>a+l.qty*rowPrice(l,room.catalog[l.product]),0),true):'')+(role==='host'?'<button class="b alt" onclick="InvCollab.showInvite()">Afficher le QR code</button>':'')+
   (pending?'<p role=status>Une saisie attend la confirmation de l’hôte.</p>':'')+'</section><h3>Lots comptés</h3>'+
   (rows.map(l=>'<button type=button class=counted-card '+(room.closed?'disabled':'onclick="InvCollab.edit('+arg(l.product)+','+arg(l.lot)+')"')+'><div class=head><b>'+esc(room.catalog[l.product].name)+'</b><b>'+esc(l.qty)+' '+esc(room.catalog[l.product].unit)+'</b></div><div class=sub>'+esc(l.lot||'Sans lot')+' · DLC '+esc(l.exp||'—')+' · '+esc(l.by)+' · '+fmt(rowPrice(l,room.catalog[l.product]))+'/unité</div></button>').join('')||'<p>Aucun comptage enregistré.</p>')+'</main>'+
   (room.closed?'':smartDock(dockButton('add','Ajouter article','InvCollab.picker()','primary')+dockButton('scan','Scanner','InvCollab.scanProduct()')+
     (role==='host'?dockButton('check','Clôturer','InvCollab.finish()','last'):'')));
 }
 function picker(scanData=null){
  if(room.closed||pending)return alert('Attendez la confirmation de la saisie en cours.');
  productQuery='';pickerScan=scanData;stockSheet(sheetHeader('Ajouter un article',room.meta.prog)+(scanData?.gs1?'<p class=notice>GTIN '+esc(scanData.code)+' · Lot '+esc(scanData.lot||'non encodé')+' · DLC '+esc(scanData.exp||'non encodée')+'. Choisissez la DCI correspondante.</p>':'')+'<input id=collab-query class=picker-search placeholder="Rechercher par DCI ou CIP" oninput="InvCollab.drawPicker()"><div class=picker-list id=collab-picker></div>');drawPicker();
 }
 function drawPicker(){
  productQuery=searchKey($('#collab-query').value);const el=$('#collab-picker');
  const entries=Object.entries(room.catalog).filter(([k,c])=>searchKey(c.name+' '+c.cip).includes(productQuery)).sort((a,b)=>a[1].name.localeCompare(b[1].name,'fr'));
  el.innerHTML=entries.slice(0,100).map(([k,c])=>'<button class=picker-row type=button onclick="InvCollab.chooseScanned('+arg(k)+')"><b>'+esc(c.name)+'</b><small>'+esc(c.cip)+' · '+esc(c.unit||'Unité non renseignée')+' · '+fmt(c.price)+'</small></button>').join('')+(entries.length>100?'<small>Affinez la recherche pour afficher les autres articles.</small>':'');
 }
 function chooseScanned(key){const p=pickerScan;pickerScan=null;if(p?.lot)return edit(key,p.lot,p.exp);chooseLot(key)}
 function scanProduct(){
  if(room.closed||pending)return;
  scan(raw=>{if(!raw)return;const p=parseScan(raw);if(!scanAccepted(p))return;const matches=[],codes=scanKeys(p,raw);
   for(const [k,c] of Object.entries(room.catalog)){
    const found=c.codes.filter(x=>codes.some(code=>sameScanCode(x[0],code)));
    if(found.length||sameScanCode(c.cip,p.code)){
     const lotCodes=found.filter(x=>x[1]),lotNames=new Set(lotCodes.map(x=>x[1]));
     if(lotNames.size>1||(p.lot&&lotCodes.some(x=>x[1]!==p.lot))||(p.exp&&lotCodes.some(x=>x[2]&&x[2]!==p.exp)))return alert('Le lot ou la DLC du DataMatrix diffère de son association dans le catalogue.');
     matches.push([k,p.lot||lotCodes[0]?.[1],p.exp||lotCodes[0]?.[2]]);
    }
   }
   if(matches.length===1){const [k,lot,expiry]=matches[0];if(lot)return edit(k,lot,expiry);chooseLot(k);}else{alert(matches.length?'Plusieurs articles correspondent. Choisissez la DCI.':'Code inconnu dans le catalogue du salon.');picker(p)}
  });
 }
 function articleLots(key){
  const c=room.catalog[key],result=new Map();
  for(const [lot,exp] of c.lots||[])if(lot)result.set(normalize(lot),{lot,exp});
  for(const row of room.rows.values())if(row.product===key)result.set(normalize(row.lot),{lot:row.lot,exp:row.exp,row});
  return [...result.values()].sort((a,b)=>a.lot.localeCompare(b.lot,'fr'));
 }
 function chooseLot(key){
  if(room.closed||pending)return;
  const c=room.catalog[key],items=articleLots(key);
  stockSheet(sheetHeader(c.name,[c.cip?'CIP '+c.cip:'Sans CIP',room.meta.prog].join(' · '))+
   '<div class=article-summary><div class=unit-label><span>Unité de comptage</span><b>'+esc(c.unit||'Non renseignée')+'</b></div><small>Prix indicatif du catalogue : '+fmt(c.price)+'</small></div>'+
   '<button class=b onclick="InvCollab.edit('+arg(key)+',undefined,undefined,true)">+ Nouveau lot</button><div class=lot-heading>Lots existants</div>'+
   (items.length?items.map(({lot,exp,row})=>'<div class=lot-entry><button type=button class=row-main onclick="InvCollab.edit('+arg(key)+','+arg(lot)+','+arg(exp)+')"><b>'+esc(lot||'Sans lot')+'</b><small>DLC '+esc(exp||'—')+(row?' · '+esc(row.qty)+' '+esc(c.unit)+' · '+fmt(rowPrice(row,c))+'/unité':' · À compter')+'</small></button></div>').join(''):'<p class=lot-empty>Aucun lot enregistré. Ajoutez un nouveau lot.</p>')+
   '<button class="b alt" onclick="InvCollab.edit('+arg(key)+',&quot;&quot;)">Compter sans lot</button><button class="b secondary" onclick="InvCollab.picker()">Retour au catalogue</button>');
 }
 function pricePreview(){
  const value=$('#collab-value'),price=parseCountPrice($('#collab-price').value),qty=Number($('#collab-qty').value);
  if(value)value.textContent=price===null?'Prix invalide':fmt(price*Math.max(0,Number.isFinite(qty)?qty:0));
 }
 function edit(key,lot,expiry,newLot=false){
  if(room.closed||pending)return;
  const c=room.catalog[key],existing=typeof lot==='string'?room.rows.get(lotKey(key,lot)):null;
  const found=new Map(articleLots(key).map(x=>[normalize(x.lot),x]));
  if(expiry&&[existing?.exp,found.get(normalize(lot))?.exp].some(e=>e&&e!==expiry))return alert('La péremption scannée diffère de la date enregistrée. Vérifiez l’emballage et ouvrez le lot manuellement si nécessaire.');
  const revisions=new Map([...room.rows].filter(([,row])=>row.product===key).map(([k,row])=>[k,row.rev]));
  const rules=room.prices?.[key],initial=suggestedPrice(c,rules,lot,existing),price=initial,priceBase=rules?.rev||0,known=typeof lot==='string'&&!newLot,unit=c.unit||'unité non renseignée';
  stockSheet(sheetHeader(c.name,existing?'Modifier le comptage':newLot?'Nouveau lot':'Compter un lot')+
   '<div class=article-summary><small>Prix indicatif du catalogue : '+fmt(c.price)+'</small><div class=unit-label><span>Unité de comptage</span><b>'+esc(unit)+'</b></div>'+
   '<label for=collab-price>Prix unitaire du comptage (FCFA)</label><div class=price-editor><input id=collab-price inputmode=decimal value="'+(price===null?'':esc(price.toLocaleString('fr-FR',{maximumFractionDigits:2})))+'" oninput="InvCollab.pricePreview()" onblur="formatCountPrice(this)"><span>FCFA</span></div><label for=collab-price-scope>Appliquer le prix</label><select id=collab-price-scope><option value=dci>À tous les lots de la DCI</option><option value=lot '+(existing?.priceSource==='lot'||has(rules?.lots||c.lotPrices||{},lotPriceKey(lot))?'selected':'')+'>À ce lot uniquement</option></select><small>Partagé sur le réseau local, sans Internet. Les prix spécifiques sont conservés.</small></div>'+
   '<label for=collab-lot>Numéro du lot '+(newLot?'*':'')+'</label><input id=collab-lot maxlength=120 value="'+esc(lot)+'" '+(known?'readonly':'')+' placeholder="N° du lot">'+
   '<label for=collab-exp>Date de péremption</label><input id=collab-exp type=date value="'+esc(existing?.exp||expiry||found.get(normalize(lot))?.exp||'')+'">'+
   '<label for=collab-qty>Quantité physique ('+esc(unit)+')</label><input id=collab-qty type=number min=0 step=0.001 inputmode=decimal value="'+esc(existing?.qty)+'" oninput="InvCollab.pricePreview()"><div class=count-value><span>Valeur du comptage</span><b id=collab-value>'+fmt(price*(existing?.qty||0))+'</b></div><button class=b id=collab-save>Enregistrer</button><button class="b alt" onclick="InvCollab.chooseLot('+arg(key)+')">Voir les lots de l’article</button>');
  $('#collab-save').onclick=()=>{
   if(busy||pending)return;
   const val=$('#collab-lot').value.trim(),raw=$('#collab-qty').value,qty=Number(raw),exp=$('#collab-exp').value,price=parseCountPrice($('#collab-price').value);
   if(price===null)return alert('Renseignez un prix unitaire valide, positif ou nul (2 décimales maximum).');
   if(newLot&&!val)return alert('Renseignez le numéro du nouveau lot.');
   if(newLot&&found.has(normalize(val)))return alert('Ce lot existe déjà. Choisissez-le dans la liste des lots.');
   if(!raw||!Number.isFinite(qty)||qty<0||qty>99999999999.999)return alert('Quantité valide requise.');
   if(!existing&&revisions.has(lotKey(key,val)))return alert('Ce lot est déjà compté. Ouvrez la ligne existante pour la modifier.');
   const scope=$('#collab-price-scope').value,reset=existing?.priceSource==='lot'||has(rules?.lots||c.lotPrices||{},lotPriceKey(val));
   const priceMode=scope==='lot'?'lot':price!==initial||reset?'dci':'inherit';
   const op={id:fresh(),product:key,lot:val,qty,exp,price,priceMode,priceBase,base:revisions.get(lotKey(key,val))??0,by:U.n};
   if(role==='host'){
    try{const reply=deliver({version:protocol,kind:'write',id:room.id,seq:room.seq,op});if(!reply.ok){if(reply.conflict){refresh(reply.update,false);closeM();render();}return alert(reply.error||reply.message);}
     closeM();refresh(reply.update);
    }catch(e){alert('Impossible d’enregistrer le comptage local.')}return;
   }
   try{const all=read(pendingStorage)||{};all[room.id]=op;localStorage.setItem(pendingStorage,JSON.stringify(all));pending=op;}catch{return alert('Impossible de conserver la saisie en attente.');}
   closeM();render();schedule();
  };
 }
 function archive(h){
  if(S.sess.some(x=>x.id===h.id))return;
  const {meta,catalog,state}=h;
  const lines=Object.values(state.rows).map(r=>{const c=catalog[r.product];return {id:r.id,ic:r.product,productId:c.districtId,name:c.name,p:meta.prog,u:c.unit,lot:r.lot,exp:r.exp,q:r.qty,pv:rowPrice(r,c),priceSource:r.priceSource||'lot',by:r.by};});
  const entry={...meta,id:h.id,lines,strict:true,syncRevision:null,sy:0,val:1};
  if(isRec(entry)){entry.accountQuote=h.accountQuote;entry.accountPending=true;}freeze(entry);S.sess.unshift(entry);
  const previous=new Map();
  for(const [key,rules] of Object.entries(state.prices||{})){
   const c=S.cat[key];if(!c)continue;previous.set(key,c);
   const own={};
   for(const lot of [...Object.keys(c.lots||{}),...Object.keys(c.lotPrices||{}).map(x=>JSON.parse(x)),...lines.filter(l=>l.ic===key).map(l=>l.lot)]){
    const p=rules.lots?.[lotPriceKey(lot)];if(p!==undefined)own[JSON.stringify(lot)]=p;
   }
   S.cat[key]={...c,lotPrices:own,lastCountPrice:rules.last,...(rules.general!==undefined?{localPrice:rules.general}:{})};
  }
  try{save();}catch(e){S.sess.shift();for(const [key,c] of previous)S.cat[key]=c;throw e}
 }
 function finish(){
  if(role!=='host'||!room.rows.size||!confirm('Clôturer l’inventaire collaboratif ? Vérifiez que tous les participants ont reçu confirmation de leurs saisies. Le résultat restera sur cet appareil.'))return;
  try{const state={...host.state,closed:true,seq:host.state.seq+1};storeHost({...host,state});host.state=state;
   archive(host);closeM();refresh(snapshot(host,room.seq));
   if(isRec(host.meta)){const id=host.id;clear();go('s',id);accountFinalizeDialog(SS());}else{void automaticSync();alert('Inventaire validé. Synchronisation automatique dès que le réseau est disponible.');}
  }catch{if(host?.state.closed){refresh(snapshot(host,room.seq));alert('Session clôturée, mais l’archive n’a pas pu être créée. Utilisez « Retrouver le dernier inventaire clôturé ».');}else alert('Clôture non enregistrée.');}
 }
 return {enabled,menu,chooseLot,pricePreview,chooseScanned,collaborationMenu,seed,start,resume,recoverClosed,joinDialog,scanInvite,join,showInvite,leave,render,picker,drawPicker,edit,scanProduct,finish,apply,snapshot,lotKey,clear};
})();
window.InvCollab=InvCollab;


