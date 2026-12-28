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
 function scanAccepted(p){
  if(p.error){alert('DataMatrix GS1 : '+p.error+' Vérifiez l’emballage ou effectuez une saisie manuelle.');return false}
  if(p.legacyDay&&!confirm('Le code indique une péremption mensuelle (jour 00). Utiliser le dernier jour du mois : '+p.exp+' ? Vérifiez l’emballage.'))return false;
  return true;
 }
 function scanKeys(p,raw){return [...new Set([String(raw).trim(),p.payload,p.lotCode,p.code].filter(Boolean))]}
 function sameScanCode(a,b){return String(a)===String(b)||( /^\d+$/.test(String(a))&&/^\d+$/.test(String(b))&&nk(a)===nk(b) )}
 const nk=c=>String(c==null?'':c).trim().replace(/^0+(?=\d)/,'');
const findLine=(s,cip,lot)=>s.lines.find(l=>l.ic==cip&&(l.lot||'')==(lot||''))||null;
const progKey=p=>{const k=String(p||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');return /^(recouvrables?|medicaments?essentiels?|medicaments?essentiels?(et)?recouvrables?|recouvrables?(et)?medicaments?essentiels?)$/.test(k)?'recouvrables':/^(cmu|medicaments?cmu|cmumedicaments?|couverturemaladieuniverselle|cmucouverturemaladieuniverselle|couverturemaladieuniversellecmu)$/.test(k)?'cmu':k==='nonrenseigne'?'':k};
const catalogKey=(cip,prog)=>Object.keys(S.cat).filter(k=>S.cat[k].cip===cip&&progKey(S.cat[k].prog)===progKey(prog));
const newKey=(cip,prog)=>catalogKey(cip,prog)[0]||(!S.cat[cip]&&cip?cip:'local:'+uid());
const articleLabel=(k,c)=>c?.districtId||k!==c?.cip?[c?.cip,c?.prog,c?.dci].filter(Boolean).join(' · ')||k:k;
function resolveArticle(value,program){
 const entries=Object.entries(S.cat),labels=entries.filter(([k,c])=>articleLabel(k,c)===value);
 if(labels.length===1)return labels[0][0];
 const matches=entries.filter(([k,c])=>c.cip===value);
 if(matches.length===1)return matches[0][0];
 if(matches.length>1){const valid=matches.filter(([k,c])=>progKey(c.prog)===progKey(program));return valid.length===1?valid[0][0]:null}
 return S.cat[value]?value:value;
}
function codeFor(raw){raw=String(raw||'').trim();if(!raw)return null;if(S.codeDetails[raw])return S.codeDetails[raw];const matches=Object.values(S.codeDetails).filter(x=>nk(x.code)===nk(raw));if(matches.length===1)return matches[0];if(matches.length>1)return null;const key=S.bc[nk(raw)];return key?{key,code:raw,type:'PRODUCT'}:null}
function allowedProduct(key,s=SS()){if(Array.isArray(s?.oms?.catalogKeys))return !!S.cat[key]&&s.oms.catalogKeys.includes(key);return !!S.cat[key]&&(!s||!s.strict?(!s||s.prog==='Tous programmes'||!S.cat[key].prog||progKey(S.cat[key].prog)===progKey(s.prog)):productsFor(s).some(([k])=>k===key))}
const pickCip=raw=>{const d=codeFor(raw);if(d)return allowedProduct(d.key)?d.key:'';const candidates=catalogueFor(SS()).filter(([k,c])=>c.cip===raw);return candidates.length===1?candidates[0][0]:''};
function rememberLot(key,lot,exp){if(!lot)return;const c=S.cat[key];if(!c)throw Error('Article introuvable.');const old=c.lots?.[lot]?.exp||'';if(old&&exp&&old!==exp)throw Error('Ce lot est déjà enregistré avec une autre date de péremption : '+old);
 c.lots=c.lots||{};c.lots[lot]={exp:exp||old};S.pendingLots[JSON.stringify([key,lot])]={key,lot_number:lot,expiry_date:exp||old||null};
}
function registerBarcode(key,raw,type,lot,exp){const code=String(raw||'').trim();if(!code||code.length>120||code.includes('\0'))throw Error('Saisissez un code-barres valide (120 caractères maximum).');if(!S.cat[key])throw Error('Choisissez un article.');if(type==='LOT'&&!lot)throw Error('Renseignez le numéro du lot.');
 const old=codeFor(code);if(old&&(old.key!==key||((old.type==='LOT'||type==='LOT')&&(old.type!==type||String(old.lot_number||'')!==String(lot||'')))))throw Error('Ce code-barres est déjà associé à un autre article ou lot.');
 if(type==='LOT')rememberLot(key,lot,exp);
 if(old&&S.codeDetails[old.code]&&!S.pendingCodes[old.code])return;
 const entry={key,code,type,lot_number:type==='LOT'?lot:null,expiry_date:type==='LOT'?exp||S.cat[key].lots[lot]?.exp||null:null};
 S.codeDetails[code]=entry;S.bc[nk(code)]=key;S.pendingCodes[code]=entry;
}
function handleScan(raw){if(!raw)return;const p=parseScan(raw);if(!scanAccepted(p))return;
  const matches=scanKeys(p,raw).map(codeFor).filter(Boolean),keys=new Set(matches.map(x=>x.key));
  if(keys.size>1)return alert('Associations contradictoires : vérifiez le GTIN et le catalogue. Aucun comptage ajouté.');
  const lotMatches=matches.filter(x=>x.type==='LOT');if(new Set(lotMatches.map(x=>x.lot_number)).size>1)return alert('Associations de lots contradictoires. Vérifiez le catalogue.');
  const actual=lotMatches[0]||matches[0];
  if(actual&&!allowedProduct(actual.key))return alert('Ce code-barres appartient à un article d’un autre programme. Aucun comptage ajouté.');
  const candidates=p.gs1?catalogueFor(SS()).filter(([k,c])=>sameScanCode(c.cip,p.code)):[],key=actual?.key||(p.gs1?(candidates.length===1?candidates[0][0]:''):pickCip(p.code));
  if(!key){const unknown={...p,code:p.gs1?p.code:p.lot?String(raw):p.code,unknown:true};return SS()?.strict?openArticlePicker(unknown):lineForm(null,unknown)}
  if(actual?.type==='LOT'){
   if(p.lot&&p.lot!==actual.lot_number)return alert('Le lot du code scanné ne correspond pas au lot associé.');
   if(p.exp&&actual.expiry_date&&p.exp!==actual.expiry_date)return alert('La péremption scannée diffère du lot associé. Vérifiez l’emballage et le catalogue.');
   return openLot(key,actual.code,actual.lot_number,p.exp||actual.expiry_date,false,p);
  }
  return p.lot?openLot(key,p.code,p.lot,p.exp,false,p):chooseLot(key,p.code,p);
 }
 function scanLine(){smartClose();scan(handleScan,'MEDICINE')}
function manualScanLine(){const raw=prompt('Saisissez le code-barres :');if(raw)handleScan(raw)}
function createInventoryArticle(){
 const s=SS();if(s?.oms?.catalogKeys&&!s.val)return openArticlePicker(articlePicker.scan,true);if(!s?.strict||s.val||U.r!=='admin')return;
 if(!canCreateArticle())return alert('Synchronisez d’abord avec un compte administrateur du District.');
 stockSheet(sheetHeader('Créer un article',s.prog,'openArticlePicker(articlePicker.scan)')+`<p class=muted>Programme : ${esc(s.prog)} · ${esc(s.structureName)}. Cet article sera partagé sur Neon.</p><label>CIP (facultatif)</label><input id=new-cip maxlength=120><label>DCI *</label><input id=new-dci maxlength=300><label>Unité de comptage *</label><input id=new-unit maxlength=80 list=new-units><datalist id=new-units>${S.units.map(x=>'<option value="'+esc(x)+'">').join('')}</datalist><label>Prix de vente (FCFA) *</label><input id=new-price type=number min=0 step=0.01><button class=b onclick=saveInventoryArticle()>Créer et compter</button><button class="b alt" onclick="openArticlePicker(articlePicker.scan)">Retour au catalogue</button>`);
}
function saveInventoryArticle(){
 const s=SS();if(!s?.strict||s.val||U.r!=='admin'||S.districtRole!=='ADMIN'||S.districtLocalUser!==U.n)return;
 const cip=$('#new-cip').value.trim(),name=$('#new-dci').value.trim(),unit=$('#new-unit').value.trim(),raw=$('#new-price').value.trim(),price=Number(raw);
 if(!name||!unit||!raw||!Number.isFinite(price)||price<0||price>999999999999.99)return alert('Renseignez la DCI, l’unité et un prix valide (0 accepté).');
 const existing=productsFor(s).find(([k,c])=>cip?c.cip===cip:!c.cip&&nk(c.dci)===nk(name)&&nk(c.unit)===nk(unit));
 if(existing){if(confirm('Cet article existe déjà dans ce programme. Le compter ?')){closeM();selectPickerArticle(existing[0])}return}
 const id=guid(),key='district:'+id;
 S.pendingArticles[key]={id,cip,name,unit,program_name:s.prog,unit_price_fcfa:price};
 S.cat[key]={districtId:id,cip,dci:name,unit,prog:s.prog,prix:price,lots:{}};save();closeM();R();selectPickerArticle(key);
}
function countProduct(key){if(!allowedProduct(key))return alert('Cet article n’appartient pas au programme choisi.');chooseLot(key,'')}
