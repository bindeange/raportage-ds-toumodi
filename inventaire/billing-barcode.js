/* Generated from mobile-src/gs1.js by scripts/build-mobile.cjs. */
window.BillingBarcode=(()=>{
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

return {parse:parseScan};})();
