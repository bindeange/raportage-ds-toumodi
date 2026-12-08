(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),F=window.ClinicalFields;
 const api=async(path,body,method='POST')=>{const r=await fetch('/api/clinical/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+window.clinicalToken},body:method==='GET'?undefined:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(r.status===401&&window.sessionExpired)window.sessionExpired();if(!r.ok||!j.ok)throw Error(j.error||'Opération impossible.');return j;};
 window.clinicalStatuses=async(m,y)=>{if(typeof user==='undefined'||user?.role!=='ADMIN')return{};const j=await api(`statuses?mois=${m}&annee=${y}`,{},'GET');return Object.fromEntries(j.rows.map(x=>[x.code_dhis2,x]));};
 window.clinicalStatusCell=(s,map)=>'<td>'+(!s.code_dhis2?'—':!map[s.code_dhis2]?'Non saisie':map[s.code_dhis2].status==='VALIDE'?'Validée':'Brouillon')+'</td>';
 let state=null,sequence=0,page=0,pendingImport=null,actorRef=null,arvMode=false;
 const pnlsChecks=new Map();
 const refDateFor=(m,y)=>{const monthEnd=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10),today=new Date().toISOString().slice(0,10);return today<monthEnd?today:monthEnd;};
 const fileToBase64=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Lecture du fichier impossible.'));r.readAsDataURL(file);});
 async function downloadFile(path,filename,body){const r=await fetch('/api/clinical/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+window.clinicalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});if(r.status===401&&window.sessionExpired){window.sessionExpired();return;}if(!r.ok){const j=await r.json().catch(()=>({}));throw Error(j.error||'Téléchargement impossible.');}const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 let districtChoices=[];
 const context=()=>{
  const c={code_dhis2:$('clinical-structure').value,mois:+$('clinical-month').value,annee:+$('clinical-year').value};
  const picker=$('clinical-district-picker');
  if(c.code_dhis2==='DISTRICT'&&picker)c.structures=[...picker.querySelectorAll('input[type=checkbox]:checked')].map(x=>x.value);
  return c;
 };
 function renderDistrictPicker(){
  const box=$('clinical-district-box');if(!box)return;
  if($('clinical-structure').value!=='DISTRICT'){box.innerHTML='';return;}
  box.innerHTML=`<fieldset id="clinical-district-picker"><legend>Structures à compiler</legend>${districtChoices.map(x=>`<label><input type="checkbox" value="${esc(x.code_dhis2)}" checked>${esc(x.nom_entite)}</label>`).join('')}</fieldset><div class="form-actions"><button type="button" id="clinical-district-all">Tout cocher</button><button type="button" id="clinical-district-none">Tout décocher</button><button type="button" id="clinical-district-apply" class="primary-action">Compiler la sélection</button></div>`;
  $('clinical-district-all').onclick=()=>{box.querySelectorAll('input').forEach(x=>x.checked=true);};
  $('clinical-district-none').onclick=()=>{box.querySelectorAll('input').forEach(x=>x.checked=false);};
  $('clinical-district-apply').onclick=refresh;
 }
 function bindEdits(host){host.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>edit(b.dataset.edit));host.querySelectorAll('[data-recode]').forEach(b=>b.onclick=()=>recode(b.dataset.recode,b.dataset.structure||state.context.code_dhis2));}
 const table=(headers,body)=>`<div class="table-scroll"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
 const editButton=code=>F.isSpecialCode(code)?'':`<button type="button" data-edit="${esc(code)}">Modifier / prise</button>`;
 const recodeButton=(code,structureCode)=>(actorRef?.role==='ADMIN'&&!F.isSpecialCode(code))?`<button type="button" class="link-action" data-recode="${esc(code)}" data-structure="${esc(structureCode||'')}">Corriger le code</button>`:'';
 const codeCell=r=>{const mother=F.motherCode(r.patient_code);return esc(r.patient_code)+(mother?` <span class="muted">(enfant de ${esc(mother)})</span>`:'');};

 async function refresh(preferredTab,baseView){
  const seq=++sequence,c=context(),box=$('clinical-result');state=null;
  if(!c.code_dhis2){box.innerHTML='<p>Le district doit renseigner le code DHIS2 de cette structure.</p>';return;}
  box.innerHTML='<p>Chargement…</p>';
  try{
   let data=await api('view',c);
   if(seq!==sequence)return;
   let pnlsCheck;
   if(arvMode&&!data.district&&data.status==='NON SAISI'){
    const key=c.code_dhis2+'/'+c.annee+'/'+c.mois;
    pnlsCheck=pnlsChecks.get(key);
    if(!pnlsCheck){
     box.innerHTML='<p role="status">Vérification de la dispensation sur PNLS-CI…</p>';
     try{
      pnlsCheck=await api('pnls/sync-month',c);
      if(['imported','existing','not_transmitted'].includes(pnlsCheck.status))pnlsChecks.set(key,pnlsCheck);
     }catch(error){pnlsCheck={status:'error',message:error.message};}
    }
    if(seq!==sequence)return;
    if(['imported','existing'].includes(pnlsCheck.status))data=await api('view',c);
   }
   if(seq!==sequence)return;
   state={...data,context:c,pnlsCheck,refDate:refDateFor(c.mois,c.annee)};page=0;render(baseView);const tab=typeof preferredTab==='string'?preferredTab:arvMode?'arv':null;if(tab)box.querySelector(`[data-tab="${tab}"]`)?.click();}catch(e){if(seq===sequence)box.innerHTML=`<p role="alert" class="portal-error">${esc(e.message)}</p>`;}
 }

 function render(baseView){
  const d=state.district;
  const kpis=d
   ?[[state.patients.length,'Patients connus (district)'],[state.perdus_de_vue.length,'Perdus de vue'],[state.codes_erreur.length,'Codes en erreur']]
   :[[state.patients.filter(r=>F.active(r,state.refDate)).length,'Patients actifs'],[state.agenda.filter(r=>r.statut==='Attendu').length,'Rendez-vous attendus'],[state.rows.length,'Fiches du mois'],[state.issues.length,'Fiches à compléter'],[state.perdus_de_vue.length,'Perdus de vue'],[state.codes_erreur.length,'Codes en erreur']];
  const tabs=d?[['patients','Patients'],['lost','Perdus de vue'],['errors','Codes en erreur'],['pivot','Tableau croisé']]
              :[['arv','Dispensations ARV'],['appointments','Rendez-vous'],['patients','Patients'],['lost','Perdus de vue'],['errors','Codes en erreur'],['pivot','Tableau croisé'],['summary','Synthèse et validation']];
  if(actorRef?.role==='ADMIN')tabs.push(['base','Base']);
  const actions=d?'':`<button id="clinical-new" class="primary-action">+ Nouvelle inclusion</button><button type="button" id="clinical-aes">+ AES</button><button type="button" id="clinical-mobile">+ Mobile</button><button type="button" id="clinical-prep">+ PrEP</button><button type="button" id="clinical-import-open">Importer un tableau</button>`;
  $('clinical-result').innerHTML=`<div class="section-heading"><div><h3>${esc(state.structure.nom_entite)}</h3><p>${esc(state.status)} · ${state.context.mois}/${state.context.annee}${d?' · Vue combinée : un même code vu dans plusieurs structures n’apparaît qu’une fois, à sa structure la plus récente.':''}</p></div>${actions}</div><p id="clinical-notice" role="status"></p><div class="portal-kpis">${kpis.map(([n,l])=>`<article><strong>${n}</strong><span>${l}</span></article>`).join('')}</div>
  <div class="clinical-tabs" role="tablist" aria-label="File active">${tabs.map(([k,l],i)=>`<button role="tab" aria-selected="${i===(d?0:1)}" data-tab="${k}">${l}</button>`).join('')}</div>
  ${d?'':arvSection()}
  ${d?'':`<section id="clinical-tab-appointments" role="tabpanel"><div class="section-heading"><h3>Rendez-vous du mois</h3><label>Afficher<select id="appointment-filter"><option value="">Tous</option><option>Attendu</option><option>Servi</option></select></label></div><div id="appointment-table"></div></section>`}
  <section id="clinical-tab-patients" role="tabpanel" ${d?'':'hidden'}><div class="section-heading"><h3>${d?'Patients du district':'Fiches patients'}</h3><label>Rechercher un code<input id="clinical-search" type="search" placeholder="Code patient"></label></div><div id="patient-table"></div><div class="pagination"><button id="patients-prev">Précédent</button><span id="patients-page"></span><button id="patients-next">Suivant</button></div>${d?'':`<h4>AES / Mobile / PrEP du mois</h4><div id="specials-table"></div>`}</section>
  <section id="clinical-tab-lost" role="tabpanel" hidden><div class="section-heading"><h3>Perdus de vue</h3><p>Patients sans traitement en cours (rendez-vous dépassé, aucune nouvelle dispensation depuis). Les décès et les codes AES/Mobile/PrEP sont exclus de cette liste.</p></div><div id="lost-table"></div></section>
  <section id="clinical-tab-errors" role="tabpanel" hidden><div class="section-heading"><h3>Codes en erreur</h3><p>Code attendu : 5 chiffres / 2 caractères / 2 chiffres / 5 chiffres (ex. 22325/56/78/90123), un « e » final pour l’enfant d’une patiente (ex. …/90123e), ou les codes AES / MOBILE / PREP. Ces fiches sont conservées ; seul le format du code est signalé.</p></div><div id="errors-table"></div></section>
  <section id="clinical-tab-pivot" role="tabpanel" hidden><h3>Composer le tableau de file active</h3><p>Combinez les critères en lignes et en colonnes. Seules les combinaisons présentes apparaissent.</p><div class="pivot-controls"><fieldset><legend>Critères en lignes</legend>${Object.entries(F.dimensions).map(([k,l])=>`<label><input type="checkbox" name="pivot-row" value="${k}" ${k==='regime'?'checked':''}>${l}</label>`).join('')}</fieldset><label>Colonnes<select id="pivot-column">${Object.entries(F.dimensions).map(([k,l])=>`<option value="${k}" ${k==='sexe'?'selected':''}>${l}</option>`).join('')}</select></label><label>Population<select id="pivot-population"><option value="active">File active</option><option value="all">Tous les patients connus</option>${d?'':'<option value="monthly">Fiches du mois</option>'}</select></label><label>Tranche d’âge<select id="pivot-age"><option value="">Toutes</option><optgroup label="Grandes classes">${F.ageClassLabels.map(l=>`<option>${esc(l)}</option>`).join('')}</optgroup><optgroup label="Tranches de 5 ans">${[...F.ageBandLabels,F.ageMissing].map(l=>`<option>${esc(l)}</option>`).join('')}</optgroup></select></label><label>Sexe<select id="pivot-sex"><option value="">Tous</option><option>Masculin</option><option>Féminin</option><option>Non renseigné</option></select></label></div><div class="table-scroll" id="pivot-table" aria-live="polite"></div></section>
  ${d?'':`<section id="clinical-tab-summary" role="tabpanel" hidden><h3>Synthèse mensuelle</h3><div class="table-scroll">${window.renderClinicalSummary?renderClinicalSummary(state.summary):''}</div><h3>Fiches à compléter</h3>${table(['Code patient','Points à compléter','Action'],state.issues.map(x=>`<tr><td>${esc(x.row.patient_code)}</td><td>${esc(x.reasons.join(' ; '))}</td><td>${editButton(x.row.patient_code)}</td></tr>`).join('')||'<tr><td colspan="3">Aucune fiche signalée.</td></tr>')}<button id="clinical-validate" class="primary-action" ${!state.rows.length||state.issues.length?'disabled':''}>Valider la file active du mois</button><p class="muted">Toute modification remet le rapport en brouillon.</p></section>`}
  <dialog id="import-dialog"><div class="section-heading"><h2>Importer un tableau de dispensation</h2><button type="button" id="import-close">Fermer</button></div><p>Pour les structures à file active élevée : téléchargez un tableau, complétez-le hors ligne, puis importez-le. Chaque ligne met à jour un patient déjà connu (même code) ou crée une nouvelle inclusion (code inconnu). Une cellule laissée vide ne modifie pas l'information déjà enregistrée pour ce patient. La colonne « Periode » du fichier n'est pas utilisée : l'import se fait dans la période actuellement sélectionnée. Les codes AES, MOBILE et PREP peuvent se répéter.</p><div class="import-downloads"><button type="button" id="import-template">Télécharger le modèle vierge</button><button type="button" id="import-export">Télécharger la liste actuelle (modifiable)</button></div><label>Fichier à importer (.xlsx)<input type="file" id="import-file" accept=".xlsx"></label><div class="form-actions"><button type="button" id="import-analyze" class="primary-action">Analyser le fichier</button></div><div id="import-summary" aria-live="polite"></div><p id="import-error" class="portal-error" role="alert"></p></dialog>
  <dialog id="patient-dialog"><form id="patient-form"><div class="section-heading"><h2 id="patient-title"></h2><button type="button" id="patient-close">Fermer</button></div><p id="patient-context"></p><div id="patient-fields" class="patient-fields"></div><p id="patient-error" class="portal-error" role="alert"></p><div class="form-actions"><button type="button" id="patient-cancel">Annuler</button><button type="submit" id="patient-save" class="primary-action">Enregistrer</button></div></form></dialog>
  <dialog id="recode-dialog"><form id="recode-form"><div class="section-heading"><h2>Corriger le code patient</h2><button type="button" id="recode-close">Fermer</button></div><p id="recode-context"></p><label>Nouveau code<input id="recode-new" type="text" maxlength="150" required placeholder="22325/56/78/90123"></label><p class="muted">Le code est corrigé sur tout l’historique de la structure (tous les mois), pas seulement le mois en cours.</p><p id="recode-error" class="portal-error" role="alert"></p><div class="form-actions"><button type="button" id="recode-cancel">Annuler</button><button type="submit" class="primary-action">Enregistrer</button></div></form></dialog>`;
  const result=$('clinical-result');
  if(actorRef?.role==='ADMIN')result.insertAdjacentHTML('beforeend',`<section id="clinical-tab-base" role="tabpanel" hidden>
   <div class="section-heading"><h3>Base de la file active</h3><button id="base-export" type="button">Télécharger Excel</button></div>
   <div class="form-actions"><label>Structure<select id="base-structure"></select></label>
   <label>Statut<select id="base-status"></select></label><label>Recherche<input type="search" id="base-search"></label></div>
   <p id="base-notice" role="status"></p><div id="base-grid"></div>
   <div class="pagination"><button id="base-prev" type="button">Précédent</button><span id="base-page"></span><button id="base-next" type="button">Suivant</button></div></section>`);
  let baseOpened=false;
  result.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{result.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b)));tabs.forEach(([k])=>{const el=$('clinical-tab-'+k);if(el)el.hidden=k!==b.dataset.tab;});if(b.dataset.tab==='base'&&!baseOpened){baseOpened=true;openBase(baseView);}});
  if(!d){mountArv();$('clinical-new').onclick=()=>edit(null);$('clinical-aes').onclick=()=>edit(null,'AES');$('clinical-mobile').onclick=()=>edit(null,'MOBILE');$('clinical-prep').onclick=()=>edit(null,'PREP');$('clinical-import-open').onclick=openImport;$('appointment-filter').onchange=appointments;appointments();}
  $('clinical-search').oninput=()=>{page=0;patientList();};$('patients-prev').onclick=()=>{page--;patientList();};$('patients-next').onclick=()=>{page++;patientList();};
  document.querySelectorAll('.pivot-controls input,.pivot-controls select').forEach(el=>el.onchange=pivot);
  if(!d){$('clinical-validate').onclick=validate;bindEdits($('clinical-tab-summary'));specialsList();}
  patientList();lostList();errorsList();pivot();
 }
 function arvSection(){
  return `<section id="clinical-tab-arv" role="tabpanel" hidden>
   <h3>Saisir la dispensation ARV</h3>
   <p id="arv-pnls-result" role="status"></p>
   <button type="button" id="onvd-template">Exemple de fichier Excel de dispensation</button>
   <button type="button" id="onvd-open" class="primary-action">Compiler les grilles clinique et pharmacie</button>
${actorRef?.role==='ADMIN'?'<button type="button" id="onvd-export">Préparer le registre pour transfert PNLS-CI</button>':''}
   <dialog id="onvd-dialog"><div class="section-heading"><h3>Registre commun ONVD-FACT</h3><button type="button" id="onvd-close">Fermer</button></div>
    <form id="onvd-files" class="portal-filters">
     <label>Grille pharmacie (.xlsx ou .xlsm)<input type="file" id="onvd-pharmacy" accept=".xlsx,.xlsm" required></label>
     <label>Grille clinique (.xlsx ou .xlsm)<input type="file" id="onvd-clinic" accept=".xlsx,.xlsm" required></label>
     <button type="submit">Analyser les deux grilles</button>
    </form>
    <p id="onvd-status" role="status"></p><div id="onvd-review" hidden>
     <div class="portal-filters"><label>Rechercher un code<input type="search" id="onvd-search"></label>
      <label><input id="onvd-only" type="checkbox" checked> Fiches à vérifier</label>
      <button id="onvd-check" type="button">Vérifier les corrections</button>
      <button id="onvd-save" type="button" class="primary-action">Actualiser la file active en brouillon</button></div>
     <div id="onvd-rows"></div>
     <div class="pagination"><button type="button" id="onvd-prev">Précédent</button><span id="onvd-page"></span><button type="button" id="onvd-next">Suivant</button></div>
    </div>
   </dialog>
   <form id="arv-search" class="portal-filters"><label>Code patient<input id="arv-code" type="search" maxlength="150" required></label><button type="submit">Rechercher</button></form>
   <p id="arv-search-status" role="status"></p><div id="arv-card"></div>
   <h4>Saisie rapide des dispensations</h4>
   <div id="arv-pnls-download-panel" class="import-downloads" hidden>
    <label>Établissement sur PNLS-CI<select id="arv-pnls-site"></select></label>
    <button type="button" id="arv-pnls-sync" class="primary-action" hidden>Importer la dispensation · <span id="arv-pnls-period"></span></button>
   </div>
   <div id="arv-pnls-check" hidden>
    <p>Si la dispensation est disponible sur Bluesquare, importez-la avant de saisir manuellement.</p>
    <label><input id="arv-pnls-confirm" type="checkbox"> J’ai vérifié qu’aucun rapport n’a été transmis pour cette structure et ce mois.</label>
   </div>
   <form id="arv-quick-form" class="portal-filters">
    <label>Code patient<input id="arv-quick-code" type="search" list="arv-code-suggestions" maxlength="150" autocomplete="off" required></label>
    <datalist id="arv-code-suggestions"></datalist>
    <button type="submit">Ajouter au tableau</button>
   </form>
   <p id="arv-quick-status" role="status"></p>
   <div class="table-scroll"><table><thead><tr><th>Code patient</th><th>Traitement</th><th>Statuts</th><th>Jour</th><th>Jours dispensés</th><th>Comprimés</th><th>Action</th></tr></thead><tbody id="arv-quick-rows"></tbody></table></div>
   <h4>Patients reçus pendant le mois</h4><div id="arv-received"></div>
   <h4>Actualisation des fiches</h4><div id="arv-updates"></div>
   <button type="button" id="arv-validate" class="primary-action">Valider le rapport de dispensation du mois</button>
   <p id="arv-validation-status" role="status"></p>
  </section>`;
 }
 function mountOnvd(current){
  const dialog=$('onvd-dialog'), status=$('onvd-status'), save=$('onvd-save'), check=$('onvd-check');
  const search=$('onvd-search'), only=$('onvd-only');
  let files, preview, index=0, corrections=Object.create(null), dirty=false;
  const pending=r=>r.missing.length||r.unresolved.length||r.errors.length;
  const review=r=>pending(r)||r.sources.length===1||r.inherited.length||r.warning||Object.hasOwn(corrections,r.id);
  $('onvd-template').onclick=async()=>{
   const {code_dhis2,mois,annee}=current.context;
   try{
    const params=new URLSearchParams({code_dhis2,mois,annee});
    await downloadFile('onvd/template?'+params,'Exemple-dispensation-PNLS-'+annee+'-'+String(mois).padStart(2,'0')+'.xlsx');
   }catch(error){$('arv-validation-status').textContent=error.message;}
  };
  $('onvd-open').onclick=()=>dialog.showModal();
  $('onvd-close').onclick=()=>dialog.close();
  if($('onvd-export'))$('onvd-export').disabled=current.status!=='VALIDE';
  if($('onvd-export'))$('onvd-export').onclick=async()=>{
   const code=window.prompt('Code ETS à cinq chiffres sur PNLS-CI',current.structure.code_structure||'');
   if(code==null)return;
   try{await downloadFile('onvd/export','REGISTRE-PNLS-'+current.context.annee+'-'+current.context.mois+'.xlsx',
    {...current.context,code_ets:code.trim(),revision:current.revision});}
   catch(error){$('arv-validation-status').textContent=error.message;}
  };
  function renderReview(){
   const visible=preview.rows.filter(row=>row.code.toLowerCase().includes(search.value.trim().toLowerCase())&&(!only.checked||review(row)));
   const pageCount=Math.max(1,Math.ceil(visible.length/20));
   index=Math.min(index,pageCount-1);
   $('onvd-page').textContent=(index+1)+' / '+pageCount;
   $('onvd-prev').disabled=index===0;
   $('onvd-next').disabled=index+1>=pageCount;
   const host=$('onvd-rows');
   host.replaceChildren();
   for(const row of visible.slice(index*20,index*20+20)){
    const panel=document.createElement('details');
    const heading=document.createElement('summary');
    heading.textContent=row.code+' · '+row.sources.join(' + ')+(pending(row)?' · À corriger':'');
    panel.append(heading);
    const message=document.createElement('p');
    message.textContent=[...row.errors,row.warning,row.inherited.length?'Historique : '+row.inherited.map(k=>F.fields[k][0]).join(', '):''].filter(Boolean).join(' · ');
    panel.append(message);
    const grid=document.createElement('div');
    grid.className='patient-fields';
    for(const [key,[label,type]] of Object.entries(F.fields)){
     if(key==='patient_code')continue;
     const cell=document.createElement('label');
     const candidates=row.conflicts[key];
     cell.textContent=label+(candidates?' · Écart : '+candidates.join(' / '):'')+(row.missing.includes(key)?' · Manquant':'');
     const input=document.createElement(type==='bool'?'select':'input');
     if(type==='bool'){
      input.replaceChildren(new Option('Non renseigné',''),new Option('Oui','1'),new Option('Non','0'));
     }
     input.maxLength=500;
     const value=corrections[row.id]?.[key]??row.draft[key]??'';
     input.value=type==='bool'&&value!==''?(F.truth(value)?'1':'0'):String(value);
     input.onchange=()=>{
      (corrections[row.id]??=Object.create(null))[key]=input.value;
      dirty=true;save.disabled=true;
     };
     if(candidates){
      const use=document.createElement('button');use.type='button';use.textContent='Confirmer la valeur affichée';
      use.onclick=()=>{input.onchange();use.textContent='Valeur choisie';};
      cell.append(use);
     }
     cell.append(input);grid.append(cell);
    }
    panel.append(grid);host.append(panel);
   }
   if(!visible.length)host.textContent='Aucune fiche pour ce filtre.';
   save.disabled=dirty||preview.pending>0;
  }
  async function analyze(){
   if(!files)return;
   check.disabled=true;save.disabled=true;
   status.textContent='Analyse des sources et de l’historique…';
   try{
    preview=await api('onvd',{...current.context,...files,corrections});
    dirty=false;
    status.textContent=preview.rows.length+' fiche(s) rapprochée(s) · '+preview.pending+' à corriger.';
    $('onvd-review').hidden=false;
    renderReview();
   }catch(error){status.textContent=error.message;}
   finally{check.disabled=false;}
  }
  $('onvd-files').onsubmit=async e=>{
   e.preventDefault();status.textContent='Lecture des fichiers…';
   const button=e.submitter;button.disabled=true;
   $('onvd-review').hidden=true;
   try{
    const pharmacy=$('onvd-pharmacy').files[0],clinic=$('onvd-clinic').files[0];
    if([pharmacy,clinic].some(f=>!f||f.size>8*1024*1024))throw Error('Sélectionnez deux classeurs de 8 Mo maximum.');
    const [a,b]=await Promise.all([fileToBase64(pharmacy),fileToBase64(clinic)]);
    files={pharmacy:a,clinic:b};index=0;corrections=Object.create(null);
    await analyze();
   }catch(error){status.textContent=error.message;}
   finally{button.disabled=false;}
  };
  check.onclick=analyze;
  only.onchange=search.oninput=()=>{index=0;renderReview();};
  $('onvd-prev').onclick=()=>{index--;renderReview();};
  $('onvd-next').onclick=()=>{index++;renderReview();};
  save.onclick=async()=>{
   if(dirty||preview.pending)return;
   save.disabled=true;check.disabled=true;
   try{
    const result=await api('onvd',{...current.context,...files,corrections,revision:preview.revision,commit:true});
    dialog.close();await refresh('arv');
    if($('arv-validation-status'))$('arv-validation-status').textContent=result.saved+' fiche(s) enregistrée(s). Vérifiez puis validez le registre.';
   }catch(error){status.textContent=error.message;check.disabled=false;}
  };
 }
 function mountPnlsSync(prefix, report, feedback, onImported){
  const site=$(prefix+'-site'), button=$(prefix+'-sync'), label=$(prefix+'-period');
  let sequence=0,busy=false;
  site.disabled=true;
  const update=async()=>{
   const request=++sequence, selection=report();
   button.hidden=true;
   label.textContent=selection?String(selection.mois).padStart(2,'0')+'/'+selection.annee:'';
   site.replaceChildren(new Option(selection?'Recherche du rattachement DHIS2…':'Sélectionnez une structure',''));
   if(!selection?.code)return;
   try{
    const {id}=await api('pnls/link?'+new URLSearchParams({code_dhis2:selection.code}),{},'GET');
    if(request!==sequence||!site.isConnected)return;
    const facility=window.PnlsDownloads.directory.find(([key])=>key===id);
    site.replaceChildren(new Option(facility?.[1]||(id?'Établissement Bluesquare '+id:'Association à renseigner dans Options'),id));
    button.hidden=!facility;
   }catch(error){if(request===sequence&&site.isConnected)site.replaceChildren(new Option(error.message,''));}
  };
  button.onclick=async()=>{
   const selection=report(), request=sequence;
   if(busy||button.hidden||!selection?.code)return;
   busy=button.disabled=true;
   feedback.textContent='Import de la dispensation depuis Bluesquare…';
   try{
    const result=await api('pnls/sync-month',{code_dhis2:selection.code,mois:selection.mois,annee:selection.annee});
    if(request!==sequence||!site.isConnected)return;
    if(result.status==='imported'){
     const message=result.count+' fiche(s) importée(s). La File active est actualisée.';
     feedback.textContent=message;
     pnlsChecks.clear();
     await onImported(selection,message);
    }else{
     feedback.textContent={
      existing:'Une File active existe déjà pour cette structure et ce mois. Elle a été conservée.',
      not_transmitted:'Aucune dispensation transmise pour ce mois sur Bluesquare.'
     }[result.status]||result.message||'Import impossible.';
    }
   }catch(error){if(request===sequence&&site.isConnected)feedback.textContent=error.message;}
   finally{busy=button.disabled=false;}
  };
  update();
  return update;
 }
 function mountQuickDispensation(current){
  const form=$('arv-quick-form'), input=$('arv-quick-code'), suggestions=$('arv-code-suggestions');
  const tbody=$('arv-quick-rows'), feedback=$('arv-quick-status'), confirm=$('arv-pnls-confirm');
  const ctx=current.context;
  const verified=current.pnlsCheck?.status==='not_transmitted';
  const needsCheck=actorRef?.role==='ADMIN'&&current.status==='NON SAISI'&&!verified;
  const result=$('arv-pnls-result');
  if(verified){
   result.className='portal-error';
   result.textContent='Dispensation non encore transmise sur le site PNLS';
  }else if(current.pnlsCheck?.status==='imported'){
   result.textContent=current.pnlsCheck.count+' fiche(s) récupérée(s) sur PNLS-CI. Le rapport est validé dans le logiciel.';
  }else if(current.pnlsCheck?.message){
   result.className='portal-error';
   result.textContent='Vérification PNLS-CI impossible · '+current.pnlsCheck.message;
  }
  $('arv-pnls-check').hidden=!needsCheck;
  if(actorRef?.role==='ADMIN'){
   $('arv-pnls-download-panel').hidden=false;
   mountPnlsSync('arv-pnls',()=>({code:ctx.code_dhis2,mois:ctx.mois,annee:ctx.annee}),result,async(_selection,message)=>{
    await refresh('arv');
    const updated=$('arv-pnls-result');
    if(updated)updated.textContent=message;
   });
  }
  form.querySelector('button').disabled=current.status==='VALIDE';
  if(current.status==='VALIDE')feedback.textContent='Le rapport du mois est déjà validé.';
  let revision=current.revision, saving=false, saved=false;
  const pending=new Set();
  const compact=code=>String(code).replaceAll('/','').toLowerCase();
  const patients=new Map(current.patients.map(row=>[row.patient_code,row]));
  const prefix=ctx.annee+'-'+String(ctx.mois).padStart(2,'0')+'-';
  input.oninput=event=>{
   if(!event.inputType?.startsWith('delete'))input.value=F.formatQuickCode(input.value);
   const query=compact(input.value);
   suggestions.replaceChildren(...(query?[...patients.keys()].filter(code=>compact(code).includes(query)).slice(0,25).map(code=>new Option(code)):[]));
  };
  function finish(){
   if(!pending.size&&saved)refresh('arv');
  }
  form.onsubmit=event=>{
   event.preventDefault();
   if(needsCheck&&!confirm.checked){feedback.textContent='Vérifiez le portail PNLS-CI avant d’ajouter une ligne.';return;}
   const code=input.value.trim();
   const patient=patients.get(code)||[...patients.values()].find(r=>compact(r.patient_code)===compact(code));
   if(!patient){feedback.textContent='Patient introuvable. Créez sa fiche avant la saisie rapide.';return;}
   if(pending.has(patient.patient_code)){feedback.textContent='Ce patient est déjà dans le tableau de saisie.';return;}
   if(current.rows.some(r=>r.patient_code===patient.patient_code)){
    feedback.textContent='Ce patient figure déjà dans le rapport du mois. Vérifiez la date avant de valider une nouvelle dispensation.';
   }else feedback.textContent='';
   const key=patient.patient_code;
   const tr=tbody.insertRow();
   tr.dataset.pending="true";
   pending.add(key);
   tr.insertCell().textContent=key;
   const regime=document.createElement('select');
   const options=(current.options.regime||[]).filter(r=>r.active).map(r=>new Option(r.label||r.value,r.value));
   if(patient.regime&&!options.some(o=>o.value===patient.regime))options.unshift(new Option(patient.regime,patient.regime));
   regime.replaceChildren(new Option('Choisir',''),...options);
   regime.value=patient.regime||'';
   regime.setAttribute('aria-label','Traitement '+key);
   tr.insertCell().append(regime);
   const statuses=tr.insertCell();
   const box=document.createElement('details'), summary=document.createElement('summary');
   summary.textContent=F.status(patient,refDateFor(ctx.mois,ctx.annee));
   box.append(summary);statuses.append(box);
   const flags={};
   for(const flag of ['nouvelle_inclusion','transfert_in','retour_soins','transfert_out','deces','arret_tarv','perdu_vue','servi_ailleurs','file_active']){
    const label=document.createElement('label'), check=document.createElement('input');
    check.type='checkbox';
    const monthly=current.rows.some(r=>r.patient_code===key);
    check.checked=(monthly||!['nouvelle_inclusion','transfert_in','retour_soins'].includes(flag))&&F.truth(patient[flag]);
    label.append(check,' '+F.fields[flag][0]);
    box.append(label,document.createElement('br'));flags[flag]=check;
   }
   function cellInput(type,label){
    const field=document.createElement('input');field.type=type;field.required=true;
    field.setAttribute('aria-label',label+' '+key);
    tr.insertCell().append(field);
    return field;
   }
   const day=cellInput('date','Jour');
   day.min=prefix+'01';day.max=new Date(Date.UTC(ctx.annee,ctx.mois,0)).toISOString().slice(0,10);
   const now=new Date().toISOString().slice(0,10);
   day.value=now.startsWith(prefix)?now:'';
   const days=cellInput('number','Jours dispensés');
   days.min='1';days.step='1';
   const tablets=cellInput('number','Comprimés');
   tablets.min='1';tablets.step='1';
   const actions=tr.insertCell(), save=document.createElement('button'), remove=document.createElement('button');
   save.type=remove.type='button';save.textContent='Valider la ligne';save.className='primary-action';remove.textContent='Retirer';
   actions.append(save,remove);
   remove.onclick=()=>{if(!saving){pending.delete(key);tr.remove();finish();}};
   save.onclick=async()=>{
    if(saving)return;
    if(needsCheck&&!confirm.checked){feedback.textContent='Vérifiez le portail PNLS-CI avant de valider.';return;}
    if(!regime.value){feedback.textContent='Sélectionnez le traitement.';regime.focus();return;}
    if(![day,days,tablets].every(field=>field.reportValidity()))return;
    saving=true;save.disabled=true;remove.disabled=true;
    try{
     const values=Object.fromEntries(Object.entries(flags).map(([k,v])=>[k,v.checked?'1':'0']));
     const result=await api('arv/quick',{...ctx,revision,row:{...values,patient_code:key,regime:regime.value,
      derniere_dispensation:day.value,jours_dispenses:days.value,comprimes_dispenses:tablets.value}});
     revision=result.revision;saved=true;
     pending.delete(key);
     for(const field of tr.querySelectorAll('input,select,button'))field.disabled=true;
     delete tr.dataset.pending;
     actions.textContent='Enregistrée';
     feedback.textContent='Dispensation enregistrée en brouillon.';
     finish();
    }catch(error){feedback.textContent=error.message;save.disabled=false;remove.disabled=false;}
    finally{saving=false;}
   };
   input.value='';suggestions.replaceChildren();input.focus();
  };
 }
 function mountArv(){
  const current=state, ctx=current.context;
  mountOnvd(current);
  mountQuickDispensation(current);
  const prefix=ctx.annee+'-'+String(ctx.mois).padStart(2,'0')+'-';
  const received=current.rows.filter(r=>String(r.derniere_dispensation||'').startsWith(prefix));
  const category=r=>F.isSpecialCode(r.patient_code)?F.status(r):'Suivi individuel';
  $('arv-received').innerHTML=table(['Code patient','Catégorie','Date de dispensation','Jours','Comprimés'],received.map(r=>
   `<tr><td>${esc(r.patient_code)}</td><td>${esc(category(r))}</td><td>${esc(r.derniere_dispensation)}</td><td>${esc(r.jours_dispenses)}</td><td>${esc(r.comprimes_dispenses??'—')}</td></tr>`).join('')||'<tr><td colspan="5">Aucune dispensation enregistrée pour le mois.</td></tr>');
  const validated=current.status==='VALIDE';
  $('arv-updates').innerHTML=validated
   ?table(['Code patient','Catégorie','Dernière dispensation'],current.rows.map(r=>`<tr><td>${esc(r.patient_code)}</td><td>${esc(category(r))}</td><td>${esc(r.derniere_dispensation)}</td></tr>`).join('')||'<tr><td colspan="3">Aucune fiche.</td></tr>')
   :`<p>${current.rows.length} fiche(s) en attente de validation du rapport.${current.issues.length?' '+current.issues.length+' fiche(s) à compléter dans « Synthèse et validation ».':''}</p>`;
  const validateButton=$('arv-validate'), feedback=$('arv-validation-status');
  validateButton.disabled=validated||!current.rows.length||!!current.issues.length;
  validateButton.onclick=async()=>{
   if($('arv-quick-rows').querySelector('[data-pending]')){feedback.textContent='Validez ou retirez les lignes de saisie rapide encore ouvertes.';return;}
   validateButton.disabled=true;
   try{await api('validate',{...ctx,revision:current.revision});await refresh('arv');$('arv-validation-status').textContent='Rapport de dispensation validé.';}
   catch(error){feedback.textContent=error.message;validateButton.disabled=false;}
  };
  const form=$('arv-search'), input=$('arv-code'), card=$('arv-card'), notice=$('arv-search-status');
  let lookup=0;
  input.oninput=()=>{lookup++;card.replaceChildren();notice.textContent='';};
  async function saved(code){await refresh('arv');const field=$('arv-code');if(!field)return;field.value=code;$('arv-search').requestSubmit();}
  form.onsubmit=async event=>{
   event.preventDefault();
   const code=input.value.trim(), request=++lookup;
   card.replaceChildren();notice.textContent='';
   if(!code)return;
   if(F.isSpecialCode(code)){notice.textContent='Utilisez les boutons + AES, + Mobile ou + PrEP pour ajouter une dispensation.';return;}
   const local=current.patients.find(r=>r.patient_code===code);
   if(local){
    const fields=Object.entries(F.fields).map(([key,[label,type]])=>{
     const value=local[key]==null?'—':type==='bool'?(F.truth(local[key])?'Oui':'Non'):local[key];
     const text=`<strong>${esc(label)}</strong><br>${esc(value)}`;
     return key==='patient_code'?`<p>${text}</p>`:`<button type="button" data-arv-field="${esc(key)}">${text}</button>`;
    }).join('');
    card.innerHTML=`<h4>Fiche patient</h4><div class="patient-fields">${fields}</div>`;
    card.querySelectorAll('[data-arv-field]').forEach(button=>button.onclick=()=>
     edit(code,null,current,()=>saved(code),button.dataset.arvField));
    if(current.rows.some(r=>r.patient_code===code))notice.textContent='Patient déjà enregistré pour le mois. Cliquez sur une information pour la corriger.';
   }else{
    notice.textContent='Patient introuvable dans la structure sélectionnée.';
    const create=document.createElement('button');
    create.type='button';create.textContent='Créer la fiche patient';
    create.onclick=()=>edit(null,null,current,()=>saved(code),null,code);
    card.append(create);
   }
   if(actorRef?.role!=='ADMIN')return;
   try{
    const {last}=await api('arv/last-dispensation',{...ctx,patient_code:code});
    if(request!==lookup||!card.isConnected||!last||last.code_dhis2===ctx.code_dhis2)return;
    const warning=document.createElement('p');
    warning.className='portal-error';
    warning.textContent='Dernière dispensation dans une autre structure · '+last.structure+' · '+last.date;
    card.prepend(warning);
    const open=document.createElement('button');
    open.type='button';open.textContent='Ouvrir la fiche dans '+last.structure;
    open.onclick=async()=>{
     $('clinical-structure').value=last.code_dhis2;renderDistrictPicker();
     await refresh('arv');
     if($('arv-code')){$('arv-code').value=code;$('arv-search').requestSubmit();}
    };
    card.insertBefore(open,warning.nextSibling);
   }catch(error){if(request===lookup&&card.isConnected)notice.textContent=error.message;}
  };
 }
 function appointments(){const filter=$('appointment-filter').value,rows=state.agenda.filter(r=>!filter||r.statut===filter),host=$('appointment-table');host.innerHTML=table(['Code patient','Rendez-vous','Statut','Action'],rows.map(r=>`<tr><td>${codeCell(r)}</td><td>${esc(r.date_rendez_vous)}</td><td><span class="pill ${r.statut==='Servi'?'pill-ok':'pill-wait'}">${esc(r.statut)}</span></td><td>${editButton(r.patient_code)}</td></tr>`).join('')||'<tr><td colspan="4">Aucun rendez-vous pour ce filtre.</td></tr>');bindEdits(host);}
 function patientList(){
  const q=$('clinical-search').value.toLocaleLowerCase('fr'),rows=state.patients.filter(r=>String(r.patient_code).toLocaleLowerCase('fr').includes(q)).sort((a,b)=>a.patient_code.localeCompare(b.patient_code,'fr'));
  page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(rows.length/50)-1)));const host=$('patient-table');
  const headers=state.district?['Code patient','Sexe','Âge','Statut','Dernière prise','Lieux (historique)','Action']:['Code patient','Sexe','Âge','Régime','Statut','Action'];
  host.innerHTML=table(headers,rows.slice(page*50,page*50+50).map(r=>{
   const common=`<td>${codeCell(r)}</td><td>${esc(r.sexe||'—')}</td><td>${esc(r.age??'—')}</td>`;
   if(state.district){
    const hist=r._location_history||[],last=hist[hist.length-1];
    return `<tr>${common}<td>${esc(F.status(r,state.refDate))}</td><td>${last?`${esc(last.nom_entite)} (${last.mois}/${last.annee})`:'—'}</td><td>${hist.length>1?`<details><summary>${hist.length} structures</summary><ul>${hist.map(h=>`<li>${esc(h.nom_entite)} — ${h.mois}/${h.annee}</li>`).join('')}</ul></details>`:'Inchangé'}</td><td>${recodeButton(r.patient_code,r._structure?.code_dhis2)}</td></tr>`;
   }
   return `<tr>${common}<td>${esc(r.regime||'—')}</td><td>${esc(F.status(r,state.refDate))}</td><td>${editButton(r.patient_code)} ${recodeButton(r.patient_code)}</td></tr>`;
  }).join('')||`<tr><td colspan="${headers.length}">Aucun patient.</td></tr>`);
  $('patients-page').textContent=`${rows.length} patients · page ${page+1}/${Math.max(1,Math.ceil(rows.length/50))}`;$('patients-prev').disabled=page===0;$('patients-next').disabled=(page+1)*50>=rows.length;bindEdits(host);
 }
 function specialsList(){const host=$('specials-table');if(!host)return;const rows=state.specials||[];host.innerHTML=table(['Code','Date','Sexe','Âge'],rows.map(r=>`<tr><td>${esc(r.patient_code)}</td><td>${esc(r.derniere_dispensation||'—')}</td><td>${esc(r.sexe||'—')}</td><td>${esc(r.age??'—')}</td></tr>`).join('')||'<tr><td colspan="4">Aucune dispensation AES, Mobile ou PrEP ce mois-ci.</td></tr>');}
 function lostList(){const host=$('lost-table');const rows=[...state.perdus_de_vue].sort((a,b)=>(b.jours_retard??0)-(a.jours_retard??0));const cols=state.district?['Code patient','Structure','Dernière dispensation','Jours de retard','Action']:['Code patient','Dernière dispensation','Jours de retard','Action'];
  host.innerHTML=table(cols,rows.map(r=>`<tr><td>${codeCell(r)}</td>${state.district?`<td>${esc(r._structure?.nom_entite||'—')}</td>`:''}<td>${esc(r.derniere_dispensation||'—')}</td><td>${r.jours_retard??'—'}</td><td>${state.district?recodeButton(r.patient_code,r._structure?.code_dhis2):editButton(r.patient_code)}</td></tr>`).join('')||`<tr><td colspan="${cols.length}">Aucun patient perdu de vue.</td></tr>`);bindEdits(host);}
 function errorsList(){const host=$('errors-table');const rows=state.codes_erreur;const cols=state.district?['Code patient','Structure','Action']:['Code patient','Action'];
  host.innerHTML=table(cols,rows.map(r=>`<tr><td>${esc(r.patient_code)}</td>${state.district?`<td>${esc(r._structure?.nom_entite||'—')}</td>`:''}<td>${state.district?recodeButton(r.patient_code,r._structure?.code_dhis2):`${editButton(r.patient_code)} ${recodeButton(r.patient_code)}`}</td></tr>`).join('')||`<tr><td colspan="${cols.length}">Aucun code en erreur de format.</td></tr>`);bindEdits(host);}
 function pivot(){
  const col=$('pivot-column').value;document.querySelectorAll('[name="pivot-row"]').forEach(x=>{x.disabled=x.value===col;if(x.disabled)x.checked=false;});
  let keys=[...document.querySelectorAll('[name="pivot-row"]:checked')].map(x=>x.value);if(!keys.length){const first=document.querySelector('[name="pivot-row"]:not(:disabled)');first.checked=true;keys=[first.value];}
  const pop=$('pivot-population').value,age=$('pivot-age').value,sex=$('pivot-sex').value,source=pop==='monthly'?state.rows:state.patients;
  const rows=source.filter(r=>(pop!=='active'||F.active(r,state.refDate))&&(!age||F.dimension(r,'age_group')===age||F.dimension(r,'age_class')===age)&&(!sex||F.dimension(r,'sexe')===sex));
  const p=F.pivot(rows,keys,col),totals=Object.fromEntries(p.columns.map(c=>[c,0]));for(const r of p.rows)for(const c of p.columns)totals[c]+=r.counts[c]||0;
  $('pivot-table').innerHTML=`<table><caption>${p.total} patients · Colonnes : ${esc(F.dimensions[col])}</caption><thead><tr>${p.keys.map(k=>`<th>${F.dimensions[k]}</th>`).join('')}${p.columns.map(c=>`<th>${esc(c)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${p.rows.map(r=>`<tr>${r.labels.map(l=>`<td>${esc(l)}</td>`).join('')}${p.columns.map(c=>`<td>${r.counts[c]||0}</td>`).join('')}<td><b>${r.total}</b></td></tr>`).join('')||`<tr><td colspan="${p.keys.length+p.columns.length+1}">Aucune combinaison pour ces filtres.</td></tr>`}</tbody><tfoot><tr><th colspan="${p.keys.length}">Total</th>${p.columns.map(c=>`<td>${totals[c]}</td>`).join('')}<td>${p.total}</td></tr></tfoot></table>`;
 }
 function openBase(previousView){
  const panel=$('clinical-tab-base'),notice=$('base-notice'),grid=$('base-grid'),site=$('base-structure'),status=$('base-status'),search=$('base-search');
  const prev=$('base-prev'),next=$('base-next'),exportButton=$('base-export');
  const {mois,annee}=state.context,ctx={mois,annee},columns=Object.entries(F.fields),limit=40;
  let data,offset=previousView?.offset||0;
  search.value=previousView?.filters.search||'';
  const filters=()=>({structure:site.value,status:status.value,search:search.value});
  function renderGrid(){
   if(!data)return;
   const f=filters(),needle=f.search.trim().toLocaleLowerCase('fr');
   const filtered=data.rows.filter(r=>(!f.structure||r.code_dhis2===f.structure)&&(!f.status||r.status===f.status)
     &&(!needle||[r.structure,r.status,...columns.map(([k])=>r[k])].some(v=>String(v??'').toLocaleLowerCase('fr').includes(needle))));
   offset=Math.min(offset,Math.max(0,Math.ceil(filtered.length/limit)-1));
   const visible=filtered.slice(offset*limit,(offset+1)*limit);
   grid.innerHTML=table(['Structure','Statut',...columns.map(([,field])=>field[0]),'Action'],
    visible.map((r,i)=>`<tr><td>${esc(r.structure)}</td><td>${esc(r.status)}</td>${columns.map(([k,[,type]])=>`<td>${esc(type==='bool'&&r[k]!=null?(F.truth(r[k])?'Oui':'Non'):r[k])}</td>`).join('')}<td><button type="button" data-base-edit="${i}">Modifier</button></td></tr>`).join(''));
   grid.querySelectorAll('[data-base-edit]').forEach(b=>b.onclick=()=>{
    const r=visible[Number(b.dataset.baseEdit)];
    edit(r.patient_code,null,{patients:[r],rows:r.monthly?[r]:[],options:data.options,structure:{nom_entite:r.structure},
      revision:r.revision,context:{...ctx,code_dhis2:r.code_dhis2}},()=>refresh('base',{filters:filters(),offset}));
   });
   prev.disabled=offset===0;next.disabled=(offset+1)*limit>=filtered.length;
   $('base-page').textContent=filtered.length?`${offset*limit+1}–${Math.min((offset+1)*limit,filtered.length)} sur ${filtered.length}`:'Aucune fiche';
  }
  function setOptions(element,items,label,value){
   element.innerHTML=`<option value="">${label}</option>`+items.map(([key,name])=>`<option value="${esc(key)}">${esc(name)}</option>`).join('');
   if(items.some(([key])=>key===value))element.value=value;
  }
  async function load(){
   exportButton.disabled=true;notice.textContent='Chargement…';
   try{
    data=await api('base',ctx);
    if(!panel.isConnected)return;
    setOptions(site,data.structures.map(s=>[s.code_dhis2,s.nom_entite]),'Toutes les structures',previousView?.filters.structure);
    setOptions(status,[...new Set(data.rows.map(r=>r.status))].sort().map(s=>[s,s]),'Tous les statuts',previousView?.filters.status);
    renderGrid();notice.textContent=previousView?'Fiche enregistrée. Le rapport est en brouillon.':'';exportButton.disabled=false;
   }catch(error){if(panel.isConnected){data=null;grid.replaceChildren();notice.textContent=error.message;}}
  }
  site.onchange=status.onchange=search.oninput=()=>{offset=0;renderGrid();};
  prev.onclick=()=>{offset--;renderGrid();};next.onclick=()=>{offset++;renderGrid();};
  exportButton.onclick=async()=>{try{await downloadFile('base',`file-active-${annee}-${String(mois).padStart(2,'0')}.xlsx`,{...ctx,filters:filters(),export:true});}catch(e){notice.textContent=e.message;}};
  load();
 }
 function edit(code,special,editState=state,onSaved=null,focusField=null,prefillCode=''){
  const state=editState;
  const isNew=code===null,old=isNew?null:state.patients.find(r=>r.patient_code===code);if(!isNew&&!old)return;
  const baseline={...old};if(old&&!state.rows.some(r=>r.patient_code===code))for(const k of ['nouvelle_inclusion','transfert_in','retour_soins'])baseline[k]='0';
  if(special)baseline.patient_code=special;else if(isNew)baseline.patient_code=prefillCode;
  const forced=['nouvelle_inclusion','file_active','transfert_in','retour_soins','transfert_out','deces','arret_tarv','perdu_vue','code_ok'],
   required=special?['patient_code','derniere_dispensation','jours_dispenses']:['patient_code','sexe','age','poids','type_vih','ligne_therapeutique','regime','derniere_dispensation','jours_dispenses'];
  $('patient-title').textContent=special?({AES:'Nouveau cas AES',MOBILE:'Nouvelle dispensation mobile',PREP:'Nouvelle dispensation PrEP'}[special]):isNew?'Nouvelle inclusion':'Modifier la fiche patient';
  $('patient-context').textContent=`${state.structure.nom_entite} · ${state.context.mois}/${state.context.annee}${isNew?' · Ajout à la file active':''}`;
  $('patient-fields').innerHTML=Object.entries(F.fields).filter(([key])=>(!isNew||!forced.includes(key))&&!(special&&isNew&&!['patient_code','sexe','age','poids','type_vih','ligne_therapeutique','regime','derniere_dispensation','jours_dispenses','stable'].includes(key))).map(([key,[label,type]])=>{
   const val=baseline[key]??'',need=isNew&&required.includes(key)?'required':'',v=type==='bool'?(val===''?'':F.truth(val)?'1':'0'):String(val);let input;
   if(type==='choice'||type==='bool'){
    const opts=type==='bool'?[{value:'1',label:'Oui'},{value:'0',label:'Non'}]:(state.options[key]||[]).filter(o=>o.active||String(o.value)===v);
    if(v&&!opts.some(o=>String(o.value)===v))opts.push({value:v,label:v});
    input=`<select name="${key}" ${need}><option value="">Non renseigné</option>${opts.map(o=>`<option value="${esc(o.value)}" ${String(o.value)===v?'selected':''}>${esc(o.label||o.value)}</option>`).join('')}</select>`;
   }else input=`<input name="${key}" type="${type==='date'?'date':type==='text'?'text':'number'}" ${type==='text'?'maxlength="150"':type==='date'?`max="${new Date(Date.UTC(state.context.annee,state.context.mois,0)).toISOString().slice(0,10)}"`:`min="${type==='integer'?1:0}" step="${type==='integer'?1:'any'}"`} value="${esc(v)}" ${key==='patient_code'&&(!isNew||special)?'readonly':''} ${need}>`;
   return `<label>${label}${need?' *':''}${input}</label>`;
  }).join('');
  $('patient-error').textContent='';const dialog=$('patient-dialog');$('patient-close').onclick=$('patient-cancel').onclick=()=>dialog.close();const c={...state.context,revision:state.revision};
  if(isNew&&!special){
   const input=$('patient-form').elements.patient_code;
   const monthlyCodes=new Set(state.rows.map(row=>row.patient_code));
   const check=()=>{
    const exists=monthlyCodes.has(input.value.trim());
    const message=exists?'Ce patient est déjà à jour pour la période sélectionnée.':'';
    input.setCustomValidity(message);
    $('patient-error').textContent=message;
   };
   input.oninput=check;
   input.onblur=check;
  }
  $('patient-form').onsubmit=async e=>{e.preventDefault();const save=$('patient-save');save.disabled=true;$('patient-error').textContent='';try{const row=Object.fromEntries(new FormData(e.currentTarget));if(special)row.patient_code=special;await api(isNew?'create':'edit',{...c,original_code:code,row});dialog.close();if(onSaved){await onSaved();return;}await refresh();const notice=$('clinical-notice');if(notice)notice.textContent=isNew?'Enregistré. Le rapport est en brouillon.':'Fiche enregistrée. Le rapport est en brouillon.';}catch(error){$('patient-error').textContent=error.message;}finally{save.disabled=false;}};dialog.showModal();
  if(focusField)$('patient-form').elements.namedItem(focusField)?.focus();
 }
 function recode(oldCode,structureCode){
  const dialog=$('recode-dialog');$('recode-error').textContent='';$('recode-new').value='';
  $('recode-context').textContent=`Code actuel : ${oldCode}${state.district?' · '+(state.patients.find(r=>r.patient_code===oldCode)?._structure?.nom_entite||''):''}`;
  $('recode-close').onclick=$('recode-cancel').onclick=()=>dialog.close();
  $('recode-form').onsubmit=async e=>{e.preventDefault();const btn=e.currentTarget.querySelector('button[type=submit]');btn.disabled=true;$('recode-error').textContent='';
   try{await api('recode',{code_dhis2:structureCode,old_code:oldCode,new_code:$('recode-new').value.trim()});dialog.close();await refresh();if(state)$('clinical-notice').textContent='Code patient corrigé.';}
   catch(error){$('recode-error').textContent=error.message;}finally{btn.disabled=false;}};
  dialog.showModal();
 }
 function errorTable(errors){return errors.length?table(['Ligne','Code patient','Motif'],errors.map(e=>`<tr><td>${e.excelRow}</td><td>${esc(e.code||'—')}</td><td>${esc(e.reason)}</td></tr>`).join('')):'';}
 function openImport(){
  pendingImport=null;const dialog=$('import-dialog'),c=state.context;
  $('import-file').value='';$('import-summary').innerHTML='';$('import-error').textContent='';
  $('import-close').onclick=()=>dialog.close();
  $('import-template').onclick=async()=>{try{await downloadFile(`import/template?code_dhis2=${encodeURIComponent(c.code_dhis2)}&mois=${c.mois}&annee=${c.annee}`,`modele-dispensation-${c.mois}-${c.annee}.xlsx`);}catch(e){$('import-error').textContent=e.message;}};
  $('import-export').onclick=async()=>{try{await downloadFile(`import/export?code_dhis2=${encodeURIComponent(c.code_dhis2)}&mois=${c.mois}&annee=${c.annee}`,`dispensation-${c.mois}-${c.annee}.xlsx`);}catch(e){$('import-error').textContent=e.message;}};
  $('import-analyze').onclick=()=>runImport(false);
  dialog.showModal();
 }
 async function runImport(commit){
  const err=$('import-error'),summary=$('import-summary'),button=commit?$('import-commit'):$('import-analyze');err.textContent='';
  if(!commit){const file=$('import-file').files[0];if(!file){err.textContent='Choisissez un fichier .xlsx.';return;}try{pendingImport=await fileToBase64(file);}catch(e){err.textContent=e.message;return;}}
  if(!pendingImport){err.textContent='Analysez d’abord le fichier.';return;}
  button.disabled=true;summary.innerHTML=`<p>${commit?'Import en cours…':'Analyse du fichier…'}</p>`;
  try{
   const payload={...state.context,revision:state.revision,commit,file_base64:pendingImport};
   const res=await api('import',payload);
   if(!commit){
    summary.innerHTML=`<p>${res.total} ligne(s) lue(s) · <strong>${res.valid} prête(s) à importer</strong>${res.errors.length?` · ${res.errors.length} en erreur`:''}</p>${res.missingColumns.length?`<p class="muted">Colonnes absentes du fichier, non modifiées : ${res.missingColumns.map(esc).join(', ')}</p>`:''}${errorTable(res.errors)}${res.valid?`<div class="form-actions"><button type="button" id="import-commit" class="primary-action">Importer ${res.valid} fiche(s)</button></div>`:''}`;
    if(res.valid)$('import-commit').onclick=()=>runImport(true);
   }else{
    pendingImport=null;$('import-dialog').close();await refresh();
    if(state)$('clinical-notice').textContent=`${res.imported} fiche(s) importée(s) par tableau${res.skipped?`, ${res.skipped} ignorée(s) (déjà signalée(s) lors de l’analyse)`:''}. Le rapport est en brouillon.`;
   }
  }catch(e){err.textContent=e.message;}finally{button.disabled=false;}
 }
 async function validate(){const button=$('clinical-validate');button.disabled=true;try{await api('validate',{...state.context,revision:state.revision});await refresh();if(state)$('clinical-notice').textContent='File active du mois validée.';}catch(e){$('clinical-notice').textContent=e.message;button.disabled=false;}}

 function mountPnlsOptions(host,onSaved){
  host.insertAdjacentHTML('afterbegin',`
   <button type="button" id="clinical-options" aria-haspopup="dialog">Options</button>
   <dialog id="clinical-options-dialog" aria-labelledby="clinical-options-title" style="width:min(56rem,calc(100% - 2rem))">
    <form method="dialog"><button type="submit">Fermer</button></form>
    <h2 id="clinical-options-title">Correspondances avec File Active (Bluesquare)</h2>
    <p>Pour chaque structure, choisissez le nom affiché sur le site File Active.</p>
    <p id="clinical-options-status" role="status"></p>
    <div id="clinical-options-table"></div>
   </dialog>`);
  const dialog=$('clinical-options-dialog'), status=$('clinical-options-status'), results=$('clinical-options-table');
  const directory=window.PnlsDownloads.directory;
  const options=directory.map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');
  let saving=0;
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  const close=dialog.querySelector('button');
  $('clinical-options').onclick=async()=>{
   results.replaceChildren();
   status.textContent='Chargement des structures…';
   dialog.showModal();
   try{
    const {structures}=await api('pnls/links',{},'GET');
    results.innerHTML=table(['Structure du rapportage','Code DHIS2','Établissement sur File Active'],structures.map(s=>{
     const code=s.code_dhis2;
     const unknown=s.pnls_id&&!directory.some(([id])=>id===s.pnls_id)
      ? `<option value="${esc(s.pnls_id)}">Établissement actuel · ${esc(s.pnls_id)}</option>` : '';
     return `<tr><td>${esc(s.nom_entite)}</td><td>${esc(code||'À renseigner')}</td><td>${code?`
      <form data-dhis2="${esc(code)}" data-pnls-id="${esc(s.pnls_id)}">
       <select aria-label="Établissement sur File Active pour ${esc(s.nom_entite)}" required>
        <option value="">Choisir un établissement</option>${options}${unknown}
       </select>
       <button type="submit" disabled>Enregistrer</button>
       <div role="status"></div>
      </form>`:'Code DHIS2 requis'}</td></tr>`;
    }).join(''));
    status.textContent=structures.length?'':'Aucune structure disponible.';
    for(const form of results.querySelectorAll('form')){
     const select=form.querySelector('select'), button=form.querySelector('button'), notice=form.querySelector('[role=status]');
     let saved=form.dataset.pnlsId;
     select.value=saved;
     const updateButton=()=>{button.disabled=!select.value||select.value===saved;};
     select.onchange=()=>{notice.textContent='';updateButton();};
     form.onsubmit=async event=>{
      event.preventDefault();
      if(button.disabled)return;
      const id=select.value;
      select.disabled=button.disabled=close.disabled=true;
      saving++;
      notice.textContent='Enregistrement…';
      try{
       await api('pnls/link',{code_dhis2:form.dataset.dhis2,pnls_id:id});
       saved=id;
       notice.textContent='Correspondance enregistrée.';
       onSaved();
      }catch(error){notice.textContent=error.message;}
      finally{
       saving--;
       close.disabled=saving>0;
       select.disabled=false;
       updateButton();
      }
     };
    }
   }catch(error){status.textContent=error.message;}
  };
 }
 function mountMissingFileActive(){
  const host=$('pnls-online');
  host.innerHTML=`<details><summary>Synchroniser la file active PNLS-CI</summary>
   <div class="import-downloads">
    <a class="portal-link" href="https://fileactive-pnlsci.bluesquare.org/active_list/validation/" target="_blank" rel="noopener noreferrer">Validation District sur PNLS-CI</a>
   </div>
   <p class="muted">Choisissez le mois et la structure pour importer sa dernière dispensation depuis Bluesquare et actualiser la File active.</p>
   <label>Mois de dispensation<input type="month" id="pnls-download-month" required></label><button type="button" id="pnls-auto-sync" class="primary-action">Synchroniser toutes les structures</button><button type="button" id="pnls-missing">Choisir une structure</button><div id="pnls-auto-results" role="status"></div>
   <form id="pnls-import" class="portal-filters" hidden>
    <label>Structure<select id="pnls-structure" required></select></label>
    <label>Établissement sur PNLS-CI<select id="sync-pnls-site"></select></label>
    <button type="button" id="sync-pnls-sync" class="primary-action" hidden>Importer la dispensation · <span id="sync-pnls-period"></span></button>
    <label>Situation du rapport<select id="pnls-source" required>
     <option value="">Sélectionnez le statut constaté</option>
     <option value="validated">Validé sur PNLS-CI</option>
     <option value="submitted">Transmis sur PNLS-CI, en attente de validation</option>
     <option value="local">Non transmis sur PNLS-CI · classeur reçu de la structure</option>
    </select></label>
    <label>Classeur de la structure<input id="pnls-file" type="file" accept=".xlsx" required></label>
    <button type="submit">Analyser le classeur</button>
   </form>
   <div id="pnls-notice" role="status"></div></details>
   <details id="pnls-transfer">
    <summary>Transférer les dispensations vers PNLS-CI</summary>
    <button type="button" id="pnls-ready">Afficher les files actives validées du mois</button>
    <form id="pnls-transfer-form" hidden>
     <div class="portal-filters">
      <label>Structure à transférer<select id="pnls-send-site" required></select></label>
      <label>Code ETS sur PNLS-CI<input id="pnls-send-code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required></label>
     </div>
     <p>Vérifiez la structure et le mois dans l’historique PNLS-CI avant de déposer un fichier.</p>
     <div class="import-downloads">
      <a href="https://fileactive-pnlsci.bluesquare.org/active_list/imports_list/" target="_blank" rel="noopener noreferrer">Vérifier l’historique des imports PNLS-CI</a>
      <a href="https://fileactive-pnlsci.bluesquare.org/active_list/upload/" target="_blank" rel="noopener noreferrer">Déposer le fichier sur PNLS-CI</a>
     </div>
     <label><input type="checkbox" id="pnls-send-checked" required> J’ai vérifié que le rapport de cette structure n’a pas déjà été déposé pour ce mois.</label>
     <div><button type="submit" class="primary-action">Préparer le fichier à transférer</button></div>
    </form>
    <p id="pnls-send-status" role="status"></p>
   </details>`;
  mountPnlsOptions(host,()=>{pnlsChecks.clear();updatePnlsSync();});
  $('pnls-transfer').addEventListener('toggle',()=>{
   if($('pnls-transfer').open&&!transferData)loadTransfers();
  });
  const transferForm=$('pnls-transfer-form'), transferSite=$('pnls-send-site'), transferCode=$('pnls-send-code');
  const verified=$('pnls-send-checked'), transferStatus=$('pnls-send-status'), listReady=$('pnls-ready');
  let transferData;
  function setTransferSite(){
   const site=transferData?.rows[Number(transferSite.value)];
   transferCode.value=/^[0-9]{5}$/.test(site?.code_structure||'')?site.code_structure:'';
   verified.checked=false;
  }
  async function loadTransfers(){
   listReady.disabled=true;transferForm.hidden=true;transferStatus.textContent='Chargement…';
   try{
    transferData=await api('pnls/ready',{},'GET');
    transferSite.replaceChildren(...transferData.rows.map((r,i)=>new Option(r.nom_entite+' · '+r.fiches+' fiche(s)',i)));
    transferForm.hidden=!transferData.rows.length;
    setTransferSite();
    transferStatus.textContent=transferData.mois+'/'+transferData.annee+' · '+(transferData.rows.length
     ?transferData.rows.length+' structure(s) avec un rapport validé.':'Aucun rapport validé à transférer.');
   }catch(error){transferStatus.textContent=error.message;}finally{listReady.disabled=false;}
  }
  listReady.onclick=loadTransfers;
  transferSite.onchange=setTransferSite;
  transferCode.oninput=()=>{verified.checked=false;};
  transferForm.onsubmit=async event=>{
   event.preventDefault();
   const {mois,annee,rows}=transferData, site=rows[Number(transferSite.value)];
   const button=event.submitter;
   button.disabled=true;
   try{
    const month=String(mois).padStart(2,'0');
    await downloadFile('pnls/workbook','PNLS-'+transferCode.value+'-'+annee+'-'+month+'.xlsx',{
     code_dhis2:site.code_dhis2,code_ets:transferCode.value,revision:site.revision,mois,annee
    });
    transferStatus.textContent='Fichier préparé pour '+site.nom_entite+' · '+month+'/'+annee+'. Déposez-le sur PNLS-CI en sélectionnant la même structure et le même mois.';
    verified.checked=false;
   }catch(error){transferStatus.textContent=error.message;}finally{button.disabled=false;}
  };
  const form=$('pnls-import'),select=$('pnls-structure'),file=$('pnls-file'),notice=$('pnls-notice');
  const list=$('pnls-missing'), source=$('pnls-source'), monthPicker=$('pnls-download-month');
  monthPicker.value=new Date().toISOString().slice(0,7);
  let period,sequence=0;
  const updatePnlsSync=mountPnlsSync('sync-pnls',()=>period&&!form.hidden&&select.value?{...period,code:select.value}:null,notice,async selection=>{
   $('clinical-structure').value=selection.code;
   $('clinical-month').value=selection.mois;
   $('clinical-year').value=selection.annee;
   renderDistrictPicker();
   await refresh();
  });
  const reload=async(message='')=>{
   sequence++;list.disabled=true;form.hidden=true;updatePnlsSync();file.value='';notice.textContent='Chargement…';
   try{
    if(!monthPicker.reportValidity()){notice.textContent='Choisissez un mois.';return;}
    const [annee,mois]=monthPicker.value.split('-').map(Number);
    const data=await api('missing-current?'+new URLSearchParams({mois,annee}),{},'GET');
    period={mois:data.mois,annee:data.annee};
    select.replaceChildren(...data.rows.map(r=>new Option(r.nom_entite,r.code_dhis2)));
    form.hidden=!data.rows.length;
    updatePnlsSync();
    notice.textContent=message+data.mois+'/'+data.annee+' · '+(data.rows.length?
     data.rows.length+' structure(s) sans file active.':'Aucune structure sans file active.');
   }catch(e){notice.textContent=e.message;}finally{list.disabled=false;}
  };
  list.onclick=()=>reload();
  const auto=$('pnls-auto-sync'), summary=$('pnls-auto-results');
  auto.onclick=async()=>{
   if(!monthPicker.reportValidity())return;
   const [annee,mois]=monthPicker.value.split('-').map(Number);
   auto.disabled=true;monthPicker.disabled=true;list.disabled=true;
   summary.textContent='Synchronisation des structures en cours…';
   try{
    const {results}=await api('pnls/sync-month',{mois,annee});
    const labels={imported:'Importée et validée',existing:'Rapport local déjà présent',
     not_transmitted:'Dispensation non encore transmise sur le site PNLS',error:'Erreur',unmapped:'Correspondance à renseigner'};
    const imported=results.filter(row=>row.status==='imported').length;
    summary.innerHTML='<p>'+imported+' structure(s) actualisée(s) sur '+results.length+'.</p>'+
     table(['Structure','Résultat'],results.map(row=>'<tr><td>'+esc(row.structure)+'</td><td class="'+
      (row.status==='not_transmitted'||row.status==='error'?'portal-error':'')+'">'+esc(labels[row.status]||row.status)+
      (row.message?' · '+esc(row.message):'')+'</td></tr>').join(''));
    pnlsChecks.clear();
    await refresh();
   }catch(error){summary.textContent=error.message;}
   finally{auto.disabled=false;monthPicker.disabled=false;list.disabled=false;}
  };
  const reset=()=>{sequence++;notice.replaceChildren();};
  file.onchange=source.onchange=reset;
  select.onchange=()=>{reset();updatePnlsSync();};
  monthPicker.onchange=()=>{reset();form.hidden=true;updatePnlsSync();};
  form.onsubmit=async e=>{
   e.preventDefault();
   const request=++sequence;
   notice.textContent='Analyse du classeur…';
   try{
    const payload={...period,code_dhis2:select.value,revision:0,missing_only:true,pnls_origin:source.value,
     file_base64:await fileToBase64(file.files[0])};
    const result=await api('import',payload);
    if(request!==sequence||!host.isConnected)return;
    notice.innerHTML=`<p>${result.valid} fiche(s) prête(s) sur ${result.total} pour ${esc(select.selectedOptions[0]?.text)} · ${period.mois}/${period.annee}.</p>${errorTable(result.errors)}`;
    if(!result.valid||result.errors.length)return;
    const commit=document.createElement('button');
    commit.type='button';commit.className='primary-action';commit.textContent=payload.pnls_origin==='local'?'Importer en attente de validation':'Importer comme validé dans le logiciel';
    notice.append(commit);
    commit.onclick=async()=>{
     commit.disabled=true;
     try{
      const saved=await api('import',{...payload,commit:true});
      await reload(saved.imported+' fiche(s) importée(s) · '+(saved.status==='VALIDE'?'validé dans le logiciel. ':'en attente de validation. '));
      await refresh();
     }catch(error){notice.textContent=error.message;}
    };
   }catch(error){if(request===sequence)notice.textContent=error.message;}
  };
 }
 window.clinicalHome=async(actor,m,y,mode)=>{
  actorRef=actor;arvMode=mode?.feature==='arv';pnlsChecks.clear();
  const host=$('clinical-home');for(const id of ['dashboard-zone','agent-home','district-zone','saisie-zone'])$(id).classList.add('no-disp');host.classList.remove('no-disp');if(window.setNav)window.setNav('clinical');
  const choices=(window.clinicalStructures||[]).filter(x=>actor.role==='ADMIN'?x.role==='USER'&&x.code_dhis2:x.id===actor.id);
  districtChoices=choices;
  const districtOption=actor.role==='ADMIN'?`<option value="DISTRICT">— District Sanitaire de Toumodi (toutes structures) —</option>`:'';
  host.innerHTML=`<section class="clinical-card"><h2>${arvMode?'Saisir la dispensation ARV':'File active'}</h2><p>Suivi des rendez-vous, fiches patients et nouvelles inclusions.</p><div class="portal-filters"><label>Structure<select id="clinical-structure" ${actor.role==='ADMIN'?'':'disabled'}>${districtOption}${choices.map(x=>`<option value="${esc(x.code_dhis2||'')}">${esc(x.nom_entite)}</option>`).join('')}</select></label><label>Mois<input id="clinical-month" type="number" min="1" max="12" value="${esc(m)}"></label><label>Année<input id="clinical-year" type="number" min="2020" max="2100" value="${esc(y)}"></label><button id="clinical-load">Actualiser</button></div>${actor.role==='ADMIN'?'<div id="pnls-online"></div>':''}<div id="clinical-district-box"></div><div id="clinical-result"></div></section>`;
  const selected=mode?.structure??(arvMode?choices[0]?.code_dhis2:null);
  if(selected&&choices.some(x=>x.code_dhis2===selected))$('clinical-structure').value=selected;
  if(actor.role==='ADMIN')mountMissingFileActive();
  $('clinical-load').onclick=refresh;$('clinical-structure').onchange=()=>{renderDistrictPicker();refresh();};for(const id of ['clinical-month','clinical-year'])$(id).onchange=refresh;renderDistrictPicker();await refresh();
 };
})();
