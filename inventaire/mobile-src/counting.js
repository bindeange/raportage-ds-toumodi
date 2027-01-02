function chooseLot(key,code='',scanData=null){
 const s=SS();if(!s||s.val||!allowedProduct(key,s))return alert('Article hors programme ou inventaire validé.');
 if(s.oms?.catalogKeys){s.oms.extraKeys||=[];if(!s.oms.extraKeys.includes(key)){s.oms.extraKeys.push(key);save()}}
 const c=S.cat[key],counted=s.lines.filter(l=>l.ic===key&&countedLine(l)),m=new Map(lots(key).map(([k,v])=>[k,v.exp||'']));
 for(const l of counted)if(l.lot)m.delete(l.lot);
 const a=[...m].sort((x,y)=>(x[1]||'9').localeCompare(y[1]||'9'));window._ch={cip:key,code,a,scan:scanData};
 stockSheet(sheetHeader(c.dci,[c.cip?'CIP '+c.cip:'Sans CIP',c.prog,c.unit].filter(Boolean).join(' · '))+`<div class=article-summary><small>Prix général de la DCI sur cet appareil</small><div class=price-row><b>${fmt(defaultCountPrice(key)??0)}</b><span>par ${esc(c.unit||'unité')}</span></div>${counted.length?'<small style="margin:8px 0 0">'+esc(countUnitTotals(counted))+' déjà comptés · '+fmt(counted.reduce((n,l)=>n+Number(l.q)*num(l.pv),0))+'</small>':''}</div>${scanData?.unknown?'<p class=notice>Code à associer : '+esc(code)+'. Sélectionnez le lot ou ajoutez-le.</p>':''}<div class=article-actions><button onclick="pickLot(-1)">+ Nouveau lot</button><button onclick="barcodeForm(${arg(key)},'',true,'')">+ Code-barres DCI</button></div>${counted.length?'<div class=lot-heading>Lots inventoriés</div>'+counted.map(l=>`<div class=lot-entry><button type=button class=row-main onclick="editCountedLot(${arg(l.id)})"><b>${esc(l.lot||'Sans lot')} · ${esc(l.q)} ${esc(l.u)}</b><small>DLC ${esc(l.exp||'—')} · ${fmt(l.pv||0)}/unité · Modifier</small></button>${l.lot?`<button type=button class=lot-code onclick="barcodeForm(${arg(key)},${arg(l.lot)},true,${arg(l.exp)})">+ Code lot</button>`:''}</div>`).join(''):''}${s.lines.filter(l=>l.ic===key&&l.ol&&!countedLine(l)).map(l=>`<button class="b alt" onclick="lineForm(${arg(l.id)})">Compter la ligne mSupply · Lot ${esc(l.lot||'sans lot')} · Stock théorique ${esc(l.sn*(l.packSize||1))}</button>`).join('')}${a.length?'<div class=lot-heading>Lots existants du catalogue</div><div class=lot-list>'+a.map(([k,e],i)=>`<div class=lot-entry><button type=button class=row-main onclick="pickLot(${i})"><b>${esc(k)}</b><small>DLC ${esc(e||'—')} · Compter</small></button><button type=button class=lot-code onclick="barcodeForm(${arg(key)},${arg(k)},true,${arg(e)})">+ Code lot</button></div>`).join('')+'</div>':'<div class=lot-empty>Aucun autre lot enregistré. Vous pouvez ajouter un nouveau lot.</div>'}<button class="b alt" onclick="pickLot(-2)">Compter sans lot</button><button class="b secondary" onclick=closeM()>Retour à l’inventaire</button>`);
}
function pickLot(i){const{cip,code,a,scan}=window._ch;closeM();i<0?openLot(cip,code,'',scan?.exp||'',i===-1,scan):openLot(cip,code,a[i][0],scan?.exp||a[i][1],false,scan)}
function editCountedLot(id){const scan=window._ch?.scan,code=window._ch?.code;closeM();lineForm(id,scan?.unknown?{...scan,code}:undefined)}
function openLot(key,code,lot,exp,newLot=false,scanData=null){if(SS()?.oms&&SS().lines.filter(l=>l.ic===key&&l.lot===lot&&l.ol).length>1)return chooseLot(key,code,scanData);if(!allowedProduct(key))return alert('Article hors programme.');const ref=S.cat[key]?.lots?.[lot]?.exp||'',m=newLot?null:findLine(SS(),key,lot);
  if(scanData?.gs1&&exp&&[ref,m?.exp].some(e=>e&&e!==exp))return alert('La péremption scannée '+exp+' diffère de la date enregistrée. Vérifiez l’emballage ; ouvrez le lot manuellement pour corriger.');
  exp=exp||ref;closeM();lineForm(m?.id||null,{code,cip:key,lot,exp,newLot,unknown:!!scanData?.unknown,gs1:!!scanData?.gs1})}
function selectArticleHtml(s,key){return '<select id=li onchange=fillCip()><option value="">Choisir un article…</option>'+catalogueFor(s).map(([k,c])=>`<option value="${esc(k)}" ${k===key?'selected':''}>${esc(c.dci)} · ${esc(c.cip||'—')}</option>`).join('')+'</select>'}
// Les tarifs locaux restent dans la sauvegarde, même après une actualisation Neon.
// Les inventaires validés conservent toujours leur valorisation historique.
function storedPrice(v){return v===null||v===undefined||String(v).trim()===''?null:parseCountPrice(v)}
function latestCountPrice(key){
 const c=S.cat[key]||{};
 if(storedPrice(c.lastCountPrice)!==null)return storedPrice(c.lastCountPrice);
 // Sessions et lignes sont rangées de la plus récente à la plus ancienne.
 // Les éditions récentes portent leur propre date, indépendante de cet ordre.
 let latest=null,at=-1;
 for(const session of S.sess)for(const l of session.lines||[]){
  if(l.ic!==key||!countedLine(l)||storedPrice(l.pv)===null||!sameCountUnit(l.u,c.unit))continue;
  const stamp=Number(l.priceUpdatedAt)||0;
  if(latest===null||stamp>at){latest=storedPrice(l.pv);at=stamp}
 }
 return latest;
}
function defaultCountPrice(key){
 const c=S.cat[key]||{};
 return storedPrice(c.localPrice)??storedPrice(c.prix)??latestCountPrice(key);
}
function recoverCountPrices(){
 let changed=false;
 for(const [key,c] of Object.entries(S.cat)){
  if(storedPrice(c.localPrice)!==null)continue;
  // Récupérer les saisies historiques sans toucher aux inventaires valorisés.
  const rows=S.sess.flatMap(s=>s.lines||[]).filter(l=>l.ic===key&&countedLine(l)&&storedPrice(l.pv)!==null&&sameCountUnit(l.u,c.unit));
  const general=rows.filter(l=>l.priceSource!=='lot').sort((a,b)=>(Number(b.priceUpdatedAt)||0)-(Number(a.priceUpdatedAt)||0))[0];
  const price=general?storedPrice(general.pv):storedPrice(c.prix)===null?latestCountPrice(key):null;
  if(price!==null){c.localPrice=price;changed=true}
 }
 return changed;
}
function lotCountPrice(key,lot,line){
 const c=S.cat[key]||{},own=c.lotPrices?.[JSON.stringify(lot||'')];
 if(line&&!sameCountUnit(line.u,c.unit))return storedPrice(line.pv);
 return storedPrice(own)??storedPrice(line?.pv)??defaultCountPrice(key);
}
function countPriceScope(line){
 if(line?.priceSource)return line.priceSource;
 const c=S.cat[line?.ic]||{};
 return line&&storedPrice(line.pv)!==null&&Number(line.pv)!==(storedPrice(c.localPrice)??storedPrice(c.prix))?'lot':'dci';
}
function countPriceOptions(line,key,lot){const scope=Object.prototype.hasOwnProperty.call(S.cat[key]?.lotPrices||{},JSON.stringify(lot||''))?'lot':countPriceScope(line);return '<label for=lprice-scope>Appliquer le prix</label><select id=lprice-scope><option value=dci '+(scope==='dci'?'selected':'')+'>À tous les lots de la DCI</option><option value=lot '+(scope==='lot'?'selected':'')+'>À ce lot uniquement</option></select><small>Enregistré hors ligne. Les prix spécifiques et les inventaires validés sont conservés.</small>'}
function applyCountPrice(key,lot,line,price,scope,initial){
 const c=S.cat[key],sig=JSON.stringify(lot||'');c.lotPrices=c.lotPrices||{};
 if(!sameCountUnit(line.u,c.unit)){line.pv=price;line.priceUpdatedAt=Date.now();line.priceSource='lot';return;}
 const changed=price!==storedPrice(initial),own=Object.prototype.hasOwnProperty.call(c.lotPrices,sig);
 if(scope==='lot'){
  c.lotPrices[sig]=price;line.priceSource='lot';
 }else{
  const reset=own||line.priceSource==='lot';delete c.lotPrices[sig];line.priceSource='dci';
  if(changed||reset){
   // Les anciens prix différents du catalogue restent des exceptions de lot.
   for(const session of S.sess){
    if(session.val)continue;
    for(const row of session.lines||[])if(row.ic===key&&row!==line&&sameCountUnit(row.u,line.u)&&countPriceScope(row)==='dci'&&!Object.prototype.hasOwnProperty.call(c.lotPrices,JSON.stringify(row.lot||''))){row.pv=price;row.priceSource='dci';session.sy=0}
   }
  }
  // Mémoriser aussi un prix accepté sans modification dans le formulaire.
  c.localPrice=price;
  if(S.pendingArticles[key])S.pendingArticles[key].unit_price_fcfa=price;
 }
 line.pv=price;line.priceUpdatedAt=Date.now();c.lastCountPrice=price;
}
function strictLineForm(s,l,p,key,c,id){
 if(!key)return openArticlePicker(p.unknown?p:null);
 const price=lotCountPrice(key,p.lot,l),association=p.unknown?(p.gs1?'PRODUCT':p.lot?'LOT':'PRODUCT'):'';
 stockSheet(sheetHeader(l?'Modifier le lot':p.newLot?'Ajouter un lot':'Compter un article',c.dci||l?.name||'')+
 `<div class=article-summary><small>Prix indicatif du catalogue : ${fmt(c.prix||0)}</small><div class=unit-label><label for=lu>Unité de comptage</label><input id=lu maxlength=80 value="${esc(l?.u||c.unit||'')}" ${s.oms?'readonly':''} oninput=updateCountUnit()></div><small>${s.oms?'Unité imposée par mSupply.':'Modifiez quantité et PU si le conditionnement change (aucune conversion automatique).'}</small><label for=lpv>Prix unitaire du comptage (FCFA)</label><div class=price-editor><input id=lpv inputmode=decimal data-initial="${esc(price??'')}" value="${price===null?'':esc(price.toLocaleString('fr-FR',{maximumFractionDigits:2}))}" oninput=updateLineValue() onblur="formatCountPrice(this)" aria-label="Prix unitaire du comptage (FCFA)"><span>FCFA</span></div>${countPriceOptions(l,key,p.lot)}</div><input type=hidden id=li value="${esc(key)}"><input type=hidden id=lnm value="${esc(l?.name||c.dci)}"><input type=hidden id=lpg value="${esc(l?.p||c.prog||s.prog)}"><div class=sheet-fields><label for=ll>Numéro de lot ${p.newLot?'*':''}</label><input id=ll list=dll maxlength=120 value="${esc(p.lot||'')}" onchange=fillLot() ${p.newLot?'required':''} placeholder="N° du lot"><datalist id=dll>${lots(key).map(([k])=>`<option value="${esc(k)}">`).join('')}</datalist><label for=le>Date de péremption</label><input id=le type=date value="${esc(p.exp||'')}"><label for=lq id=count-quantity-label>Quantité comptée (${esc(l?.u||c.unit||'unité')}) *</label><input id=lq type=number min=0 step=any inputmode=decimal placeholder="0 si aucun stock" value="${l?esc(l.q):''}" oninput=updateLineValue()><div class=count-value><span>Valeur du comptage</span><b id=line-value>${fmt(price*(l?num(l.q):0))}</b></div></div>${omsExplanationForm(s,l)}<div class=code-chooser><button type=button onclick="setLineCodeType('PRODUCT')">+ Code-barres DCI</button><button type=button onclick="setLineCodeType('LOT')">+ Code-barres lot</button></div><div id=line-code-box ${association?'':'hidden'}><label id=line-code-label>Code-barres ${association==='LOT'?'de ce lot':'de la DCI'}</label><div class=form-inline><input id=lc maxlength=120 data-gs1="${p.gs1?'1':''}" oninput="this.dataset.gs1=''" value="${esc(p.code||'')}" placeholder="Saisir ou scanner"><button type=button onclick="scanInto('lc')">Scanner</button></div><button type=button class=outline-action onclick="setLineCodeType('')">Ne pas associer de nouveau code</button></div><input type=hidden id=ltype value="${association}"><div class=count-actions><button class=b onclick="saveLine(${arg(id||'')})">Enregistrer le comptage</button><button class="b alt" onclick="saveLine(${arg(id||'')},true)">Enregistrer et scanner le suivant</button></div>${l&&!l.ol&&!l.omsLineId?`<button class="b alt" style="color:#a52626;border-color:#e3b5b5" onclick="delLine(${arg(id)})">Supprimer ce comptage</button>`:''}<button class="b alt" onclick="chooseLot(${arg(key)},'')">Retour à la fiche article</button>`);
 updateOmsExplanation();
 // Ne pas ouvrir automatiquement le clavier : prix et actions restent visibles.
}
function updateCountUnit(){const unit=$('#lu')?.value.trim(),label=$('#count-quantity-label');if(label)label.textContent='Quantité comptée ('+(unit||'unité')+') *';const c=S.cat[$('#li')?.value],scope=$('#lprice-scope');if(scope&&c&&!sameCountUnit(unit,c.unit))scope.value='lot'}
function parseCountPrice(raw){const value=String(raw??'').trim().replace(/[\s\u00a0\u202f]/g,'').replace(',','.');if(!/^\d+(?:\.\d{1,2})?$/.test(value))return null;const n=Number(value);return Number.isFinite(n)&&n>=0&&n<=999999999999.99?n:null}
function formatCountPrice(field){const n=parseCountPrice(field.value);if(n!==null)field.value=n.toLocaleString('fr-FR',{maximumFractionDigits:2})}
function updateLineValue(){updateOmsExplanation();const el=$('#line-value'),p=parseCountPrice($('#lpv').value);if(el)el.textContent=p===null?'Prix invalide':fmt(p*Math.max(0,num($('#lq').value)))}
function setLineCodeType(type){
 const box=$('#line-code-box');if(!box)return;
 const input=$('#lc');if(input?.dataset.gs1&&$('#ltype').value!==type){input.value='';input.dataset.gs1=''}$('#ltype').value=type;box.hidden=!type;$('#line-code-label').textContent=type==='LOT'?'Code-barres de ce lot':'Code-barres de la DCI';if(type)$('#lc').focus();
}
function lineForm(id,pre){const s=SS();if(s.val)return;const l=id?s.lines.find(x=>x.id==id):null,p=l?{...pre,code:pre?.unknown?pre.code:l.code,lot:l.lot,exp:pre?.gs1&&pre.exp?pre.exp:l.exp}:pre||{},key=l?l.ic:p.cip||'',c=S.cat[key]||{},ro=l&&l.ol?'readonly':'';
 if(key&&!allowedProduct(key)&&!l)return alert('Article hors programme.');
 if(s.strict)return strictLineForm(s,l,p,key,c,id);
 modal(`<h3>${l?'Modifier le comptage':p.newLot?'Ajouter un lot':'Compter un article'}</h3><label>Article du programme ${esc(s.prog)}</label>${s.strict?selectArticleHtml(s,key):`<input id=li list=dl value="${esc(key)}" onchange=fillCip() ${ro}><datalist id=dl>${productsFor(s).map(([k,x])=>`<option value="${esc(k)}">${esc(x.dci)}</option>`).join('')}</datalist>`}<label>DCI</label><input id=lnm value="${esc(l?l.name:c.dci)}" ${s.strict||c.districtId?'readonly':''}><div class=g><div><label>Programme</label><input id=lpg value="${esc(l?l.p:c.prog||s.prog)}" readonly></div><div><label>Unité</label><input id=lu maxlength=80 value="${esc(l?l.u:c.unit)}" ${s.oms?'readonly':''} oninput=updateCountUnit()><small>Vérifiez la quantité et le PU si vous changez d’unité.</small></div><div><label>N° de lot ${p.newLot?'*':''}</label><input id=ll list=dll value="${esc(p.lot)}" onchange=fillLot() ${ro} ${p.newLot?'required':''}><datalist id=dll>${lots(key).map(([k])=>`<option value="${esc(k)}">`).join('')}</datalist></div><div><label>Date de péremption</label><input id=le type=date value="${esc(p.exp)}" ${ro}></div></div><label>Prix de vente (FCFA)</label><input id=lpv type=number inputmode=decimal value="${lotCountPrice(key,p.lot,l)??''}" data-initial="${esc(lotCountPrice(key,p.lot,l)??'')}" >${countPriceOptions(l,key,p.lot)}<label>Quantité comptée *</label><input id=lq type=number inputmode=decimal min=0 step=any value="${l?l.q:''}"><details ${p.unknown?'open':''}><summary>Associer un code-barres (facultatif)</summary><label>Code-barres / QR</label><div class=form-inline><input id=lc data-gs1="${p.gs1?'1':''}" oninput="this.dataset.gs1=''" value="${esc(p.code||'')}" placeholder="Saisir ou scanner"><button type=button onclick="scanInto('lc')">Scanner</button></div><label>Association</label><select id=ltype onchange="if(document.getElementById('lc').dataset.gs1){document.getElementById('lc').value='';document.getElementById('lc').dataset.gs1=''}"><option value="">Ne pas créer d’association</option><option value="PRODUCT" ${p.unknown&&(p.gs1||!p.lot)?'selected':''}>DCI / Article</option><option value="LOT" ${p.unknown&&!p.gs1&&p.lot?'selected':''}>Lot de cet article</option></select><small>Choisissez DCI pour un code commun à tous les lots, ou Lot pour un code propre à ce lot.</small></details><div class=count-actions><button class=b onclick="saveLine(${arg(id||'')})">Enregistrer le comptage</button><button class="b alt" onclick="saveLine(${arg(id||'')},true)">Enregistrer et scanner le suivant</button></div>${l&&!l.ol&&!l.omsLineId?`<button class="b secondary" onclick="delLine(${arg(id)})">Supprimer cette ligne</button>`:''}<button class="b alt" onclick=closeM()>Annuler</button>`);
 if(s.strict&&key&&l)$('#li').disabled=true;
 if(p.newLot)$('#ll').focus();else if(key)$('#lq').focus();
}
function fillCip(){const s=SS(),key=$('#li').value.trim(),c=S.cat[key];if(!c||!allowedProduct(key,s))return;$('#lnm').value=c.dci||'';$('#lpg').value=c.prog||'';$('#lu').value=c.unit||'';$('#lpv').value=defaultCountPrice(key)??'';$('#lpv').dataset.initial=$('#lpv').value;$('#dll').innerHTML=lots(key).map(([k])=>`<option value="${esc(k)}">`).join('')}
function fillLot(){const key=$('#li').value.trim(),lot=$('#ll').value.trim(),c=S.cat[key],e=c?.lots?.[lot];if(e)$('#le').value=e.exp||'';
 const field=$('#lpv');if(storedPrice(field.value)===storedPrice(field.dataset.initial)){const price=lotCountPrice(key,lot,findLine(SS(),key,lot));field.value=price??'';field.dataset.initial=field.value;$('#lprice-scope').value=Object.prototype.hasOwnProperty.call(c?.lotPrices||{},JSON.stringify(lot||''))?'lot':'dci';if(SS().strict){formatCountPrice(field);updateLineValue()}}
}
function lotIsShared(key,lot){
 const sig=JSON.stringify([key,lot]);
 return (S.neonLotKeys||[]).includes(sig)||Object.values(S.codeDetails).some(b=>b.key===key&&b.type==='LOT'&&b.lot_number===lot&&!S.pendingCodes[b.code])||(!S.pendingLots[sig]&&!!S.cat[key]?.lots?.[lot]&&!S.pendingArticles[key]);
}
function correctPendingLot(key,lot,exp){const c=S.cat[key];c.lots[lot]={exp};const sig=JSON.stringify([key,lot]);S.pendingLots[sig]={key,lot_number:lot,expiry_date:exp||null};
 for(const b of Object.values(S.pendingCodes))if(b.key===key&&b.type==='LOT'&&b.lot_number===lot){b.expiry_date=exp||null;if(S.codeDetails[b.code])S.codeDetails[b.code].expiry_date=exp||null}
}
function cleanupUnusedPendingLot(key,lot){if(!lot||lotIsShared(key,lot)||S.sess.some(s=>s.lines.some(l=>l.ic===key&&l.lot===lot))||Object.values(S.codeDetails).some(b=>b.key===key&&b.type==='LOT'&&b.lot_number===lot))return;
 const sig=JSON.stringify([key,lot]);if(S.pendingLots[sig]){delete S.pendingLots[sig];delete S.cat[key]?.lots?.[lot]}
}
function saveLine(id,nextScan=false){const s=SS();if(!s||s.val)return;const code=$('#lc').value.trim(),key=$('#li').value.trim(),dci=$('#lnm').value.trim(),q=Number($('#lq').value);
 if(!key||!dci||$('#lq').value===''||!Number.isFinite(q)||q<0||q>99999999999.999)return alert('Article et quantité valides requis.');
 if(s.strict&&!allowedProduct(key,s))return alert('Choisissez uniquement un article du programme.');
 const lot=$('#ll').value.trim(),exp=$('#le').value,u=$('#lu').value.trim(),p=$('#lpg').value,pv=parseCountPrice($('#lpv').value),type=$('#ltype').value;
 if(!u||u.length>80)return alert('Renseignez une unité de comptage (80 caractères maximum).');
 if(s.oms&&u!==String((id?s.lines.find(x=>x.id===id)?.u:null)||S.cat[key]?.unit||'').trim())return alert('L’unité mSupply ne peut pas être modifiée.');
 if(pv===null)return alert('Renseignez un prix unitaire valide, positif ou nul (2 décimales maximum).');
 if($('#ll').required&&!lot)return alert('Renseignez le nouveau numéro de lot.');
 if(lot.length>120)return alert('Le numéro du lot ne doit pas dépasser 120 caractères.');
 const entered=id?s.lines.find(x=>x.id==id):null,duplicate=s.lines.find(x=>x.ic===key&&(x.lot||'')===lot&&x.id!==id);
 if(s.strict&&duplicate&&!entered?.ol)return alert('Ce lot est déjà compté. Ouvrez-le dans la fiche article pour modifier sa quantité.');
 const explanation={...(entered||{}),name:dci,q,u};try{omsSaveExplanation(s,explanation)}catch(e){return alert(e.message)}
 const c=S.cat[key]=S.cat[key]||{cip:key,lots:{}};if(!c.districtId&&!s.strict)Object.assign(c,{dci,prog:p,unit:c.unit||u,upd:Date.now()});
 const oldLot=entered?.lot||'',old=c.lots?.[lot]?.exp||'';
 let observedOnly=false,correctLocal=false;
 try{
  if(type){
   if(!code)throw Error('Saisissez ou scannez le code-barres.');
   if(code.length>120||code.includes('\0'))throw Error('Code-barres invalide.');
   if(type==='LOT'&&!lot)throw Error('Renseignez le numéro du lot avant d’associer son code-barres.');
   const existing=codeFor(code);if(existing&&(existing.key!==key||((existing.type==='LOT'||type==='LOT')&&(existing.type!==type||String(existing.lot_number||'')!==lot))))throw Error('Ce code-barres est déjà associé à un autre article ou lot.');
  }
  if(lot&&exp&&old&&old!==exp){
   if(s.strict&&entered&&entered.ic===key&&oldLot===lot){
    if(lotIsShared(key,lot)){
     if(type==='LOT')throw Error('La DLC observée diffère de Neon. Enregistrez d’abord le comptage, puis associez le code au lot de référence si approprié.');
     if(entered.exp!==exp&&!confirm('Neon indique une DLC au '+old+'. Enregistrer la DLC observée '+exp+' uniquement pour ce comptage ? Le lot partagé ne sera pas modifié.'))return;
     observedOnly=true;
    }else{
     if(!confirm('Corriger la date de péremption du lot local avant synchronisation ?'))return;
     correctLocal=true;
    }
   }else throw Error('Ce lot a déjà une autre date de péremption : '+old);
  }
  if(correctLocal)correctPendingLot(key,lot,exp);
  if(type)registerBarcode(key,code,type,lot,exp);
  if(lot&&!observedOnly)rememberLot(key,lot,exp);
 }catch(e){return alert(e.message)}
 const m=entered||findLine(s,key,lot);
 if(m){const price=pv;m.ol?Object.assign(m,{q,u,by:U.n,pv:price}):Object.assign(m,{q:id?q:num(m.q)+q,u,by:U.n,pv:price,code:code||(oldLot===lot?m.code||'':''),lot,exp:exp||c.lots?.[lot]?.exp||'',name:c.dci||dci,p:c.prog||p,ic:key})}
 else s.lines.unshift({id:uid(),ic:key,ii:c.omsId||(S.items[key]||{}).id,productId:c.districtId||null,code,name:c.dci||dci,p:c.prog||p,u,lot,exp:exp||c.lots?.[lot]?.exp||'',q,pv,by:U.n});
 if(s.oms){const row=m||s.lines[0];row.omsJustification=explanation.omsJustification;row.reasonOptionId=explanation.reasonOptionId;delete row.done;}
 applyCountPrice(key,lot,m||s.lines[0],pv,$('#lprice-scope').value,$('#lpv').dataset.initial);
 if(entered&&oldLot!==lot)cleanupUnusedPendingLot(key,oldLot);
 if(s.oms?.catalogKeys){s.oms.extraKeys||=[];if(!s.oms.extraKeys.includes(key))s.oms.extraKeys.push(key)}
 s.sy=0;save();closeM();R();if(nextScan)setTimeout(scanLine,200);
}
function delLine(id){const existing=SS()?.lines.find(l=>l.id===id);if(existing?.ol||existing?.omsLineId)return alert('Une ligne déjà liée à mSupply doit être corrigée, pas supprimée sur cet appareil.');if(!confirm('Supprimer cette ligne ?'))return;const s=SS();s.lines=s.lines.filter(x=>x.id!=id);s.sy=0;save();closeM();R()}
let barcodeContext=null;
function barcodeForm(key,prelot='',fromArticle=false,preexp=''){
 if(!S.cat[key]||(view==='s'&&(!allowedProduct(key)&&!SS()?.lines.some(l=>l.ic===key&&countedLine(l)))))return alert('Article hors programme ou indisponible.');
 const c=S.cat[key],type=prelot?'LOT':'PRODUCT',known=Object.values(S.codeDetails).filter(x=>x.key===key&&(!fromArticle||(prelot?x.type==='LOT'&&x.lot_number===prelot:x.type!=='LOT')));
 const centralExpiry=c.lots?.[prelot]?.exp||'',scan=window._ch?.cip===key&&window._ch?.scan?.unknown?window._ch.scan:null,pending=scan?(scan.gs1?(type==='LOT'?(scan.lot===prelot?scan.lotCode||'':''):scan.code):window._ch.code):'';
 barcodeContext={key,prelot,fromArticle};
 const html=sheetHeader(fromArticle?(prelot?'Ajouter un code au lot':'Ajouter un code à la DCI'):'Codes-barres',c.dci+(prelot?' · Lot '+prelot:''),fromArticle?'returnToArticle()':'closeM()')+
 `<div class=article-summary><small>Article</small><div class=price-row><b style="font-size:16px">${esc(c.dci)}</b><span>${fmt(c.prix||0)}</span></div></div>${known.length?'<div class=lot-heading>Codes déjà associés</div>'+known.map(x=>`<div class=rw><span>${esc(x.code)}</span><small>${x.type==='LOT'?'Lot '+esc(x.lot_number):'DCI'}</small></div>`).join(''):''}<label for=bcnew>Nouveau code-barres</label><div class=form-inline><input id=bcnew maxlength=120 oninput="this.dataset.gs1=''" placeholder="Saisir ou scanner" value="${esc(fromArticle?pending:'')}"><button type=button onclick="scanInto('bcnew')">Scanner</button></div>${fromArticle?`<input type=hidden id=bctype value="${type}">`:`<label>Type d’association</label><select id=bctype onchange=barcodeTypeChanged()><option value=PRODUCT>DCI / Article</option><option value=LOT ${prelot?'selected':''}>Lot de cet article</option></select>`}<div id=bclotbox ${prelot?'':'hidden'}><label>Numéro de lot</label><input id=bclot maxlength=120 list=bclots value="${esc(prelot)}" onchange="barcodeLotChanged(${arg(key)})" ${fromArticle?'readonly':''}><datalist id=bclots>${lots(key).map(([k])=>`<option value="${esc(k)}">`).join('')}</datalist><label>Date de péremption de référence</label><input type=date id=bcexp value="${esc(centralExpiry||preexp||'')}" ${fromArticle&&centralExpiry?'readonly':''}>${preexp&&centralExpiry&&preexp!==centralExpiry?'<p class=notice>Le lot de référence utilise la DLC '+esc(centralExpiry)+'. La DLC observée reste dans le comptage.</p>':''}</div><button class=b onclick="saveBarcode(${arg(key)})">Enregistrer le code-barres</button><button class="b alt" onclick="${fromArticle?'returnToArticle()':'closeM()'}">${fromArticle?'Retour à la fiche article':'Fermer'}</button>`;
 stockSheet(html);
}
function returnToArticle(){const ctx=barcodeContext;closeM();if(ctx?.fromArticle&&view==='s'){if(SS()?.val)openCountedArticle(ctx.key);else chooseLot(ctx.key,'')}}
function barcodeTypeChanged(){const input=$('#bcnew');if(input?.dataset.gs1){input.value='';input.dataset.gs1=''}$('#bclotbox').hidden=$('#bctype').value!=='LOT'}
function barcodeLotChanged(key){const lot=S.cat[key]?.lots?.[$('#bclot').value.trim()];if(lot)$('#bcexp').value=lot.exp||''}
function saveBarcode(key){try{const raw=$('#bcnew').value,type=$('#bctype').value,lot=$('#bclot').value.trim(),exp=$('#bcexp').value,scan=parseScan(raw);if(!scanAccepted(scan))return;if(type==='LOT'&&scan.gs1&&(scan.lot!==lot||!scan.lotCode||(scan.exp&&exp&&scan.exp!==exp)))throw Error('Lot ou DLC du DataMatrix différent du lot sélectionné.');registerBarcode(key,scan.gs1?(type==='LOT'?scan.lotCode:scan.code):raw,type,lot,exp||scan.exp);save();const back=barcodeContext?.fromArticle;closeM();R();if(back){if(SS()?.val)openCountedArticle(key);else chooseLot(key,'')}else alert('Code-barres enregistré sur cet appareil. Synchronisez pour le partager avec le District.');void automaticSync()}catch(e){alert(e.message)}}
