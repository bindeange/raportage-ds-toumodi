(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),F=window.ClinicalFields;
 const api=async(path,body,method='POST')=>{const r=await fetch('/api/clinical/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+window.clinicalToken},body:method==='GET'?undefined:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(r.status===401&&window.sessionExpired)window.sessionExpired();if(!r.ok||!j.ok)throw Error(j.error||'Opération impossible.');return j;};
 window.clinicalStatuses=async(m,y)=>{if(typeof user==='undefined'||user?.role!=='ADMIN')return{};const j=await api(`statuses?mois=${m}&annee=${y}`,{},'GET');return Object.fromEntries(j.rows.map(x=>[x.code_dhis2,x]));};
 window.clinicalStatusCell=(s,map)=>'<td>'+(!s.code_dhis2?'—':!map[s.code_dhis2]?'Non saisie':map[s.code_dhis2].status==='VALIDE'?'Validée':'Brouillon')+'</td>';
 let state=null,sequence=0,page=0,pendingImport=null,actorRef=null,arvMode=false;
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
   const data=await api('view',c);
   if(seq!==sequence)return;
   state={...data,context:c,refDate:refDateFor(c.mois,c.annee)};page=0;render(baseView);const tab=typeof preferredTab==='string'?preferredTab:arvMode?'arv':null;if(tab)box.querySelector(`[data-tab="${tab}"]`)?.click();}catch(e){if(seq===sequence)box.innerHTML=`<p role="alert" class="portal-error">${esc(e.message)}</p>`;}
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
  $('clinical-result').innerHTML=`<div class="section-heading"><div><h3>${esc(state.structure.nom_entite)}</h3><p>${esc(state.status)} · ${state.context.mois}/${state.context.annee}${d?' · Vue combinée : un même code vu dans plusieurs structures n’apparaît qu’une fois, à sa structure la plus récente.':''}</p></div>${actions}${!d&&(state.rows.length||state.pnls_review?.length||state.last_dispensation)?'<button type="button" id="clinical-view-dispensation">Voir la dispensation</button>':''}</div><p id="clinical-notice" role="status"></p><div class="portal-kpis">${kpis.map(([n,l])=>`<article><strong>${n}</strong><span>${l}</span></article>`).join('')}</div>
  <div class="clinical-tabs" role="tablist" aria-label="File active">${tabs.map(([k,l],i)=>`<button role="tab" aria-selected="${i===(d?0:1)}" data-tab="${k}">${l}</button>`).join('')}</div>
  ${d?'':arvSection()}
  ${d?'':`<section id="clinical-tab-appointments" role="tabpanel"><div class="section-heading"><h3>Rendez-vous du mois</h3><label>Afficher<select id="appointment-filter"><option value="">Tous</option><option>Attendu</option><option>Servi</option></select></label></div><div id="appointment-table"></div></section>`}
  <section id="clinical-tab-patients" role="tabpanel" ${d?'':'hidden'}><div class="section-heading"><h3>${d?'Patients du district':'Fiches patients'}</h3><label>Rechercher un code<input id="clinical-search" type="search" placeholder="Code patient"></label></div><div id="patient-table"></div><div class="pagination"><button id="patients-prev">Précédent</button><span id="patients-page"></span><button id="patients-next">Suivant</button></div>${d?'':`<h4>AES / Mobile / PrEP du mois</h4><div id="specials-table"></div>`}</section>
  <section id="clinical-tab-lost" role="tabpanel" hidden><div class="section-heading"><h3>Perdus de vue</h3><p>Patients sans traitement en cours (rendez-vous dépassé, aucune nouvelle dispensation depuis). Les décès et les codes AES/Mobile/PrEP sont exclus de cette liste.</p></div><div id="lost-table"></div></section>
  <section id="clinical-tab-errors" role="tabpanel" hidden><div class="section-heading"><h3>Codes en erreur</h3><p>Code attendu : 5 chiffres / 2 caractères / 2 chiffres / 5 chiffres (ex. 22325/56/78/90123), un « e » final pour l’enfant d’une patiente (ex. …/90123e), ou les codes AES / MOBILE / PREP. Ces fiches sont conservées ; seul le format du code est signalé.</p></div><div id="errors-table"></div></section>
  <section id="clinical-tab-pivot" role="tabpanel" hidden><h3>Composer le tableau de file active</h3><p>Combinez les critères en lignes et en colonnes. Seules les combinaisons présentes apparaissent.</p><div class="pivot-controls"><fieldset><legend>Critères en lignes</legend>${Object.entries(F.dimensions).map(([k,l])=>`<label><input type="checkbox" name="pivot-row" value="${k}" ${k==='regime'?'checked':''}>${l}</label>`).join('')}</fieldset><label>Colonnes<select id="pivot-column">${Object.entries(F.dimensions).map(([k,l])=>`<option value="${k}" ${k==='sexe'?'selected':''}>${l}</option>`).join('')}</select></label><label>Population<select id="pivot-population"><option value="active">File active</option><option value="all">Tous les patients connus</option>${d?'':'<option value="monthly">Fiches du mois</option>'}</select></label><label>Tranche d’âge<select id="pivot-age"><option value="">Toutes</option><optgroup label="Grandes classes">${F.ageClassLabels.map(l=>`<option>${esc(l)}</option>`).join('')}</optgroup><optgroup label="Tranches de 5 ans">${[...F.ageBandLabels,F.ageMissing].map(l=>`<option>${esc(l)}</option>`).join('')}</optgroup></select></label><label>Sexe<select id="pivot-sex"><option value="">Tous</option><option>Masculin</option><option>Féminin</option><option>Non renseigné</option></select></label></div><div class="table-scroll" id="pivot-table" aria-live="polite"></div></section>
  ${d?'':`<section id="clinical-tab-summary" role="tabpanel" hidden><h3>Synthèse mensuelle</h3><div class="table-scroll">${window.renderClinicalSummary?renderClinicalSummary(state.summary):''}</div><h3>Fiches à compléter</h3>${table(['Code patient','Points à compléter','Action'],state.issues.map(x=>`<tr><td>${esc(x.row.patient_code)}</td><td>${esc(x.reasons.join(' ; '))}</td><td>${editButton(x.row.patient_code)}</td></tr>`).join('')||'<tr><td colspan="3">Aucune fiche signalée.</td></tr>')}<button id="clinical-validate" class="primary-action" ${!state.rows.length||state.pnls_review?.length?'disabled':''}>Valider la file active du mois</button><p class="muted">Les informations manquantes restent visibles après validation.</p></section>`}
  <dialog id="import-dialog"><div class="section-heading"><h2>Importer un tableau de dispensation</h2><button type="button" id="import-close">Fermer</button></div><p>Pour les structures à file active élevée : téléchargez un tableau, complétez-le hors ligne, puis importez-le. Chaque ligne met à jour un patient déjà connu (même code) ou crée une nouvelle inclusion (code inconnu). Une cellule laissée vide ne modifie pas l'information déjà enregistrée pour ce patient. La colonne « Periode » du fichier n'est pas utilisée : l'import se fait dans la période actuellement sélectionnée. Les codes AES, MOBILE et PREP peuvent se répéter.</p><div class="import-downloads"><button type="button" id="import-template">Télécharger le modèle vierge</button><button type="button" id="import-export">Télécharger la liste actuelle (modifiable)</button></div><label>Fichier à importer (.xlsx)<input type="file" id="import-file" accept=".xlsx"></label><div class="form-actions"><button type="button" id="import-analyze" class="primary-action">Analyser le fichier</button></div><div id="import-summary" aria-live="polite"></div><p id="import-error" class="portal-error" role="alert"></p></dialog>
  <dialog id="patient-dialog"><form id="patient-form"><div class="section-heading"><h2 id="patient-title"></h2><button type="button" id="patient-close">Fermer</button></div><p id="patient-context"></p><div id="patient-fields" class="patient-fields"></div><p id="patient-error" class="portal-error" role="alert"></p><div class="form-actions"><button type="button" id="patient-cancel">Annuler</button><button type="submit" id="patient-save" class="primary-action">Enregistrer</button></div></form></dialog>
  <dialog id="recode-dialog"><form id="recode-form"><div class="section-heading"><h2>Corriger le code patient</h2><button type="button" id="recode-close">Fermer</button></div><p id="recode-context"></p><label>Nouveau code<input id="recode-new" type="text" maxlength="150" required placeholder="22325/56/78/90123"></label><p class="muted">Le code est corrigé sur tout l’historique de la structure (tous les mois), pas seulement le mois en cours.</p><p id="recode-error" class="portal-error" role="alert"></p><div class="form-actions"><button type="button" id="recode-cancel">Annuler</button><button type="submit" class="primary-action">Enregistrer</button></div></form></dialog>`;
  const result=$('clinical-result');
  if(actorRef?.role==='ADMIN')result.insertAdjacentHTML('beforeend',`<section id="clinical-tab-base" role="tabpanel" hidden>
   <div class="section-heading"><h3>Base de la file active</h3><button id="base-export" type="button">Télécharger toute la base Excel</button></div>
   <div class="form-actions"><label>Structure<select id="base-structure"></select></label>
   <label>Statut<select id="base-status"></select></label><label>Recherche<input type="search" id="base-search"></label></div>
   <form id="base-recode-form" class="portal-filters">
     <label>Classeur avec les codes corrigés<input id="base-recode-file" type="file" accept=".xlsx" required></label>
     <button type="submit">Vérifier les corrections</button>
    </form><p>Renseignez la colonne « Code corrigé » du classeur pour les patients concernés.</p>
    <div id="base-recode-result" role="status"></div><p id="base-notice" role="status"></p><div id="base-grid"></div>
   <div class="pagination"><button id="base-prev" type="button">Précédent</button><span id="base-page"></span><button id="base-next" type="button">Suivant</button></div></section>`);
  let baseOpened=false;
  result.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{result.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b)));tabs.forEach(([k])=>{const el=$('clinical-tab-'+k);if(el)el.hidden=k!==b.dataset.tab;});if(b.dataset.tab==='base'&&!baseOpened){baseOpened=true;openBase(baseView);}});
  if($('clinical-view-dispensation'))$('clinical-view-dispensation').onclick=()=>{
   result.querySelector('[data-tab="arv"]').click();
   $('arv-dispensation').scrollIntoView({block:'start'});
  };
  if(!d){mountArv();$('clinical-new').onclick=()=>edit(null);$('clinical-aes').onclick=()=>edit(null,'AES');$('clinical-mobile').onclick=()=>edit(null,'MOBILE');$('clinical-prep').onclick=()=>edit(null,'PREP');$('clinical-import-open').onclick=openImport;$('appointment-filter').onchange=appointments;appointments();}
  $('clinical-search').oninput=()=>{page=0;patientList();};$('patients-prev').onclick=()=>{page--;patientList();};$('patients-next').onclick=()=>{page++;patientList();};
  document.querySelectorAll('.pivot-controls input,.pivot-controls select').forEach(el=>el.onchange=pivot);
  if(!d){$('clinical-validate').onclick=validate;bindEdits($('clinical-tab-summary'));specialsList();}
  patientList();lostList();errorsList();pivot();
 }
 function arvSection(){
  return `<section id="clinical-tab-arv" role="tabpanel" hidden>
   <h3>Saisir la dispensation ARV</h3>

   <button type="button" id="onvd-template">Exemple de fichier Excel de dispensation</button>
   <button type="button" id="onvd-open" class="primary-action">Compiler les grilles clinique et pharmacie</button>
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
   <div id="arv-pnls-check" hidden>
    <p>Utilisez « Synchroniser la file active » pour vérifier si la dispensation est disponible sur Bluesquare.</p>
    <label><input id="arv-pnls-confirm" type="checkbox"> J’ai vérifié qu’aucun rapport n’a été transmis pour cette structure et ce mois.</label>
   </div>
   <form id="arv-quick-form" class="portal-filters">
    <label>Code patient<input id="arv-quick-code" type="search" list="arv-code-suggestions" maxlength="150" autocomplete="off" required></label>
    <datalist id="arv-code-suggestions"></datalist>
    <button type="submit">Ajouter au tableau</button>
   </form>
   <p id="arv-quick-status" role="status"></p>
   <div class="table-scroll"><table><thead><tr><th>Code patient</th><th>Traitement</th><th>Statuts</th><th>Jour</th><th>Jours dispensés</th><th>Comprimés</th><th>Action</th></tr></thead><tbody id="arv-quick-rows"></tbody></table></div>
   <section id="arv-dispensation"></section>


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
 function mountQuickDispensation(current){
  const form=$('arv-quick-form'), input=$('arv-quick-code'), suggestions=$('arv-code-suggestions');
  const tbody=$('arv-quick-rows'), feedback=$('arv-quick-status'), confirm=$('arv-pnls-confirm');
  const ctx=current.context;
  const needsCheck=actorRef?.role==='ADMIN'&&current.status==='NON SAISI';
  $('arv-pnls-check').hidden=!needsCheck;
  form.querySelector('button').disabled=current.status==='VALIDE'||!!current.pnls_review?.length;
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
 function mountDispensationTable(current){
  const last=current.last_dispensation;
  const staged=current.pnls_review?.length?current.pnls_review:last?.pending;
  const pending=!!staged?.length, editableNow=pending&&!last;
  const rows=pending?staged:(last?.rows||current.rows).map((values,index)=>({
   excelRow:index+1,values,recovered:[],problem:[
    ...(!last?((current.issues||[]).find(item=>item.row?.patient_code===values.patient_code)?.reasons||[]):[]),
    ...(!F.codeFormatOk(values.patient_code)?['Format du code patient invalide.']:[])
   ].join(' · ')
  }));
  const keys=Object.keys(F.fields).filter(key=>rows.some(row=>row.values[key]!=null&&row.values[key]!==''));
  const primary=['patient_code','derniere_dispensation','jours_dispenses','comprimes_dispenses','regime'];
  const columns=[...primary,...keys.filter(key=>!primary.includes(key))];
  const editable=new Set([...columns,'sexe','age','poids','type_vih','ligne_therapeutique']);
  const host=$('arv-dispensation');
  host.innerHTML=`
   <h4>${last?'Dernier registre enregistré':'Dispensations enregistrées'} · ${esc(last?.mois??current.context.mois)}/${esc(last?.annee??current.context.annee)}</h4>
   ${last?'<button type="button" id="arv-disp-open-period">Ouvrir ce mois</button>':''}
   <p>${pending?(current.status==='VALIDE'&&!last?'Rapport validé. Les fiches à compléter restent modifiables.':'Import Bluesquare en attente de validation.'):'Les dates les plus récentes sont affichées en premier.'}</p>
   <div class="portal-filters">
    <label>Recherche<input type="search" id="arv-disp-search" placeholder="Code, date ou motif"></label>
    <label>Statut<select id="arv-disp-filter">
     <option value="">Toutes les fiches</option><option value="error">À corriger</option>
     <option value="recovered">Complétées depuis l’historique</option><option value="ready">Sans erreur</option>
    </select></label>
    <label>Motif<select id="arv-disp-problem"><option value="">Tous les motifs</option>
    ${[...new Set(rows.map(row=>row.problem).filter(Boolean))].sort().map(problem=>`<option>${esc(problem)}</option>`).join('')}</select></label>
   </div>
   <div id="arv-disp-grid"></div>
   <div class="pagination"><button id="arv-disp-prev" type="button">Précédent</button><span id="arv-disp-page"></span><button id="arv-disp-next" type="button">Suivant</button></div>
   ${editableNow?'<button type="button" class="primary-action" id="arv-disp-validate">Valider ou actualiser le registre</button>':''}
   <button type="button" id="arv-validation-export">Télécharger le rapport de validation Excel</button>
   ${editableNow?`<form id="arv-validation-import" class="portal-filters">
    <label>Rapport corrigé (.xlsx)<input id="arv-validation-file" type="file" accept=".xlsx" required></label>
    <label><input id="arv-validation-on-import" type="checkbox"> Valider le registre après l’import</label>
    <button type="submit">Importer les corrections</button>
   </form>`:''}
   <p id="arv-disp-feedback" role="status"></p>
   <dialog id="arv-disp-edit"><form id="arv-disp-edit-form">
    <h4>Corriger la fiche importée</h4><p id="arv-disp-edit-info"></p>
    <div class="patient-fields" id="arv-disp-edit-fields"></div>
    <p id="arv-disp-edit-status" role="status"></p>
    <button type="button" id="arv-disp-edit-close">Fermer</button>
    <button type="submit" id="arv-disp-edit-save">Enregistrer la correction</button>
   </form></dialog>`;
  const grid=$('arv-disp-grid'),search=$('arv-disp-search'),filter=$('arv-disp-filter'),feedback=$('arv-disp-feedback');
  const prev=$('arv-disp-prev'),next=$('arv-disp-next'),dialog=$('arv-disp-edit'),problemFilter=$('arv-disp-problem');
  if(last)$('arv-disp-open-period').onclick=()=>{
   $('clinical-month').value=last.mois;
   $('clinical-year').value=last.annee;
   refresh('arv');
  };
  const colors={error:'#9f1239',recovered:'#1d4ed8',ready:'#166534'};
  const category=row=>row.problem?'error':row.recovered.length?'recovered':'ready';
  const captions={error:'À corriger',recovered:'Complétée depuis l’historique',ready:'Sans erreur'};
  const sorted=[...rows].sort((a,b)=>String(b.values.derniere_dispensation||'').localeCompare(String(a.values.derniere_dispensation||''))||a.excelRow-b.excelRow);
  let index=0,editing;
  function paint(){
   const term=search.value.trim().toLowerCase();
   const visible=sorted.filter(row=>(!filter.value||category(row)===filter.value)&&(!problemFilter.value||row.problem===problemFilter.value)&&
    (!term||[row.problem,...Object.values(row.values)].some(value=>String(value??'').toLowerCase().includes(term))));
   const pages=Math.max(1,Math.ceil(visible.length/25));
   index=Math.min(index,pages-1);
   const body=visible.slice(index*25,(index+1)*25).map(row=>{
    const flag=category(row);
    return `<tr>${pending?`<td>${row.excelRow}</td>`:''}
     <td><strong style="color:${colors[flag]}">${captions[flag]}</strong>${row.problem?`<div>${esc(row.problem)}</div>`:''}</td>
     ${columns.map(key=>`<td ${row.recovered.includes(key)?'style="color:#1d4ed8" title="Valeur reprise de l’historique"':''}>${esc(row.values[key]??'—')}</td>`).join('')}
     ${editableNow?`<td><button type="button" data-disp-line="${row.excelRow}">Corriger</button></td>`:''}</tr>`;
   }).join('');
   grid.innerHTML=body?table([...(pending?['Ligne Excel']:[]),'Contrôle',...columns.map(key=>esc(F.fields[key]?.[0]||key)),...(editableNow?['Action']:[])],body):'<p>Aucune dispensation pour ce filtre.</p>';
   $('arv-disp-page').textContent=(index+1)+' / '+pages+' · '+visible.length+' fiche(s)';
   prev.disabled=index===0;next.disabled=index+1>=pages;
   grid.querySelectorAll('[data-disp-line]').forEach(button=>button.onclick=()=>{
    editing=rows.find(row=>row.excelRow===Number(button.dataset.dispLine));
    $('arv-disp-edit-info').textContent='Ligne '+editing.excelRow+(editing.problem?' · '+editing.problem:'');
    $('arv-disp-edit-status').textContent='';
    $('arv-disp-edit-fields').innerHTML=[...editable].map(key=>
     `<label>${esc(F.fields[key]?.[0]||key)}<input name="${esc(key)}" maxlength="500" value="${esc(editing.values[key]??'')}"></label>`
    ).join('');
    dialog.showModal();
   });
  }
  search.oninput=filter.onchange=problemFilter.onchange=()=>{index=0;paint();};
  prev.onclick=()=>{index--;paint();};next.onclick=()=>{index++;paint();};
  $('arv-disp-edit-close').onclick=()=>dialog.close();
  $('arv-disp-edit-form').onsubmit=async event=>{
   event.preventDefault();
   const save=$('arv-disp-edit-save');
   const values=Object.fromEntries([...new FormData(event.currentTarget)].filter(([key,value])=>value!==String(editing.values[key]??'')));
   if(!Object.keys(values).length){dialog.close();return;}
   save.disabled=true;
   try{
    await api('pnls/review',{...current.context,revision:current.revision,action:'edit',excelRow:editing.excelRow,values});
    dialog.close();
    const filters=[search.value,filter.value,problemFilter.value];
    await refresh('arv');
    const newSearch=$('arv-disp-search');
    if(newSearch){
     newSearch.value=filters[0];
     $('arv-disp-filter').value=filters[1];
     $('arv-disp-problem').value=filters[2];
     newSearch.oninput();
    }
   }catch(error){$('arv-disp-edit-status').textContent=error.message;}
   finally{save.disabled=false;}
  };
  $('arv-validation-export').onclick=async()=>{
   const month=last?.mois??current.context.mois, year=last?.annee??current.context.annee;
   const params=new URLSearchParams({code_dhis2:current.context.code_dhis2,mois:month,annee:year});
   const site=current.structure.nom_entite.replace(/[^a-z0-9]+/gi,'-');
   try{await downloadFile('pnls/validation-report?'+params,'Validation-'+site+'-'+year+'-'+String(month).padStart(2,'0')+'.xlsx');}
   catch(error){feedback.textContent=error.message;}
  };
  const importForm=$('arv-validation-import');
  if(importForm)importForm.onsubmit=async event=>{
   event.preventDefault();
   const submit=event.submitter;
   submit.disabled=true;
   feedback.textContent='Vérification du rapport corrigé…';
   try{
    const result=await api('pnls/review',{...current.context,revision:current.revision,action:'workbook',
     validate:$('arv-validation-on-import').checked,file_base64:await fileToBase64($('arv-validation-file').files[0])});
    await refresh('arv');
    const notice=$('arv-disp-feedback');
    if(notice)notice.textContent=result.validated?'Corrections importées. Registre validé. '+result.remaining+' fiche(s) restent à compléter.':
     result.checked+' fiche(s) vérifiée(s). '+result.remaining+' à corriger. Le rapport reste en attente.';
   }catch(error){feedback.textContent=error.message;}
   finally{submit.disabled=false;}
  };
  const validate=$('arv-disp-validate');
  if(validate){
   if(rows.some(row=>row.problem))feedback.textContent='Vous pouvez valider maintenant et compléter les fiches signalées plus tard.';
   validate.onclick=async()=>{
    validate.disabled=true;
    try{
     const result=await api('pnls/review',{...current.context,revision:current.revision,action:'validate'});
     await refresh('arv');
     if($('arv-disp-feedback'))$('arv-disp-feedback').textContent='Registre validé. '+result.remaining+' fiche(s) restent à compléter.';
    }catch(error){feedback.textContent=error.message;validate.disabled=false;}
   };
  }
  paint();
 }
 function mountArv(){
  const current=state, ctx=current.context;
  mountOnvd(current);
  mountQuickDispensation(current);
  mountDispensationTable(current);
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
  exportButton.onclick=async()=>{try{await downloadFile('base','base-file-active-district.xlsx',{...ctx,full:true,export:true});}catch(e){notice.textContent=e.message;}};
  const recodeForm=$('base-recode-form'),file=$('base-recode-file'),result=$('base-recode-result');
  file.onchange=()=>result.replaceChildren();
  recodeForm.onsubmit=async event=>{
   event.preventDefault();
   const button=event.submitter,selected=file.files[0];
   if(!selected)return;
   button.disabled=true;
   result.textContent='Vérification du classeur…';
   const showErrors=errors=>{
    result.innerHTML=table(['Ligne Excel','Motif'],errors.map(e=>'<tr><td>'+e.line+'</td><td>'+esc(e.message)+'</td></tr>').join(''));
   };
   try{
    const payload={file_base64:await fileToBase64(selected)};
    const preview=await api('base/recode-workbook',payload);
    if(file.files[0]!==selected)return;
    if(preview.errors.length){showErrors(preview.errors);return;}
    result.textContent=preview.changes+' correction(s) prête(s). ';
    const apply=document.createElement('button');
    apply.type='button';apply.textContent='Appliquer les corrections';result.append(apply);
    apply.onclick=async()=>{
     apply.disabled=button.disabled=file.disabled=true;
     try{
      const saved=await api('base/recode-workbook',{...payload,commit:true});
      if(!saved.applied){showErrors(saved.errors);return;}
      file.value='';
      await load();
      result.textContent=saved.changes+' code(s) corrigé(s) dans '+saved.months+' registre(s).';
     }catch(error){result.textContent=error.message;}
     finally{button.disabled=file.disabled=false;}
    };
   }catch(error){result.textContent=error.message;}
   finally{button.disabled=false;}
  };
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

 function mountPnlsOptions(host){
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
 function mountClinicalSync(){
  const host=$('pnls-online');
  host.innerHTML=`
   <button type="button" id="clinical-validate-drafts">Valider tous les brouillons du mois</button>
   <p id="clinical-validate-drafts-status" role="status"></p>
   <button type="button" id="clinical-district-report">Télécharger le rapport Excel du district</button>
   <p id="clinical-district-report-status" role="status"></p>
   <button type="button" id="clinical-sync-open" class="primary-action">Synchroniser la file active</button>
   <dialog id="clinical-sync-dialog" aria-labelledby="clinical-sync-title">
    <form method="dialog"><button type="submit" id="clinical-sync-close">Fermer</button></form>
    <h2 id="clinical-sync-title">Synchroniser la file active</h2>
    <p id="clinical-sync-period"></p>
    <form id="clinical-sync-form">
     <label>Action<select id="clinical-sync-action">
      <option value="import-all">Synchroniser toutes les structures du district</option>
      <option value="import">Importer la structure sélectionnée</option>
      <option value="export">Valider et envoyer la structure sélectionnée</option>
      <option value="export-all">Envoyer les rapports déjà validés du district</option>
     </select></label>
     <label id="clinical-sync-code-label" hidden>Code ETS sur Bluesquare
      <input id="clinical-sync-code" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" disabled>
     </label>
     <button type="submit" id="clinical-sync-submit">Continuer</button>
    </form>
    <p id="clinical-sync-status" role="status"></p>

    <div id="clinical-sync-access" hidden>
     <a href="https://dashboard.render.com/" target="_blank" rel="noopener noreferrer">Configurer les accès Bluesquare sur Render</a>
    </div>
    <div id="clinical-sync-transfer" hidden>
     <a href="https://fileactive-pnlsci.bluesquare.org/active_list/imports_list/" target="_blank" rel="noopener noreferrer">Vérifier l’historique des imports</a>
     <a href="https://fileactive-pnlsci.bluesquare.org/active_list/validation/" target="_blank" rel="noopener noreferrer">Consulter la validation District</a>
    </div>
   </dialog>
   <section id="clinical-sync-report" hidden aria-label="Rapport de synchronisation">
    <h3>Rapport de synchronisation</h3>
    <p id="clinical-sync-report-period"></p><div id="clinical-sync-results"></div>
   </section>`;
  mountPnlsOptions(host);
  $('clinical-district-report').onclick=async()=>{
   const button=$('clinical-district-report'),status=$('clinical-district-report-status');
   const mois=Number($('clinical-month').value),annee=Number($('clinical-year').value);
   const params=new URLSearchParams({mois,annee});
   button.disabled=true;status.textContent='Préparation du rapport Excel…';
   try{
    await downloadFile('pnls/validation-report-district?'+params,'Validation-District-Toumodi-'+annee+'-'+String(mois).padStart(2,'0')+'.xlsx');
    status.textContent='Rapport Excel prêt.';
   }catch(error){status.textContent=error.message;}
   finally{button.disabled=false;}
  };
  const dialog=$('clinical-sync-dialog'), form=$('clinical-sync-form'), action=$('clinical-sync-action');
  const code=$('clinical-sync-code'), submit=$('clinical-sync-submit'), close=$('clinical-sync-close');
  const status=$('clinical-sync-status'), access=$('clinical-sync-access'), transfer=$('clinical-sync-transfer');
  const results=$('clinical-sync-results');
  let target,busy=false;
  $('clinical-validate-drafts').onclick=async()=>{
   const button=$('clinical-validate-drafts'),notice=$('clinical-validate-drafts-status');
   const mois=Number($('clinical-month').value),annee=Number($('clinical-year').value);
   if(!window.confirm('Valider tous les brouillons du district pour '+mois+'/'+annee+' ?'))return;
   button.disabled=true;
   notice.textContent='Validation des brouillons…';
   try{
    const {results:rows}=await api('validate-drafts',{mois,annee});
    const count=rows.filter(row=>row.status==='validated_local').length;
    notice.textContent=rows.length?count+' registre(s) validé(s) sur '+rows.length+'.':'Aucun brouillon à valider pour ce mois.';
    if(rows.length)showSyncResults(rows,mois,annee);
    if(count)await refresh();
   }catch(error){notice.textContent=error.message;}
   finally{button.disabled=false;}
  };
  function showSyncResults(rows,month,year){
   $('clinical-sync-report').hidden=false;
   $('clinical-sync-report-period').textContent=month+'/'+year+' · '+rows.length+' résultat(s)';
   const labels={
    imported:'Importée et validée',pending_review:'Importée en attente de validation',existing:'Rapport déjà enregistré',
    not_transmitted:'Aucun rapport transmis',unmapped:'Correspondance Bluesquare manquante',
    validated:'Déposé et validé sur Bluesquare',submitted:'Déposé, validation District à confirmer',
    check_remote:'Dépôt à vérifier sur Bluesquare',remote_existing:'Rapport déjà présent sur Bluesquare',
    validated_local:'Validé dans le portail',no_local_report:'Aucun rapport local validé pour ce mois',error:'Opération impossible'
   };
   results.innerHTML=rows.map(row=>{
    const name=esc(row.structure);
    const label=esc(labels[row.status]||row.status);
    if(row.status!=='pending_review'||!row.errors?.length)return `<p><strong>${name}</strong> · ${label}${row.count?' · '+esc(row.count)+' fiche(s)':''}${row.message?' · '+esc(row.message):''}</p>`;
    const url=window.PnlsDownloads.url(row.pnls_id,month,year);
    const reasons=new Map();
    for(const error of row.errors)reasons.set(error.reason,(reasons.get(error.reason)||0)+1);
    const breakdown=[...reasons].sort((a,b)=>b[1]-a[1]).map(([reason,count])=>
     `<li>${count} · ${esc(reason)}</li>`).join('');
    return `<details ${rows.length===1?'open':''}><summary><strong>${name}</strong> · ${row.errors.length} fiche(s) à corriger</summary>
     <p>Ouvrez la structure dans Dispensations ARV pour corriger les fiches importées. Les numéros correspondent aux lignes du classeur.</p>
     ${url?`<p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Télécharger le registre source sur Bluesquare</a></p>`:''}
     <ul>${breakdown}</ul>
     ${errorTable(row.errors)}
    </details>`;
   }).join('');
  }
  const updateAction=()=>{
   const exporting=action.value==='export';
   $('clinical-sync-code-label').hidden=!exporting;
   code.disabled=!exporting;
   code.required=exporting;
   const missingStructure=['import','export'].includes(action.value)&&target?.district;
   submit.disabled=busy||missingStructure||(exporting&&(!target?.rows.length||!!target.pnls_review?.length&&target.status!=='VALIDE'));
   submit.textContent=action.value==='export-all'?'Envoyer les rapports validés':exporting?'Valider et envoyer':action.value==='import-all'?'Récupérer et envoyer les rapports':'Importer en brouillon';
   status.textContent=missingStructure?'Sélectionnez une structure dans la File active pour cette action.'
    :exporting&&submit.disabled?'Validez le registre importé dans Dispensations ARV avant l’envoi.':'';

   transfer.hidden=true;
  };
  action.onchange=updateAction;
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  $('clinical-sync-open').onclick=()=>{
   target=null;
   access.hidden=transfer.hidden=true;
   form.hidden=true;
   $('clinical-sync-period').textContent='';
   dialog.showModal();
   if(!state){status.textContent='Sélectionnez un mois dans la File active et attendez le chargement.';return;}
   target=state;
   const {mois,annee}=target.context;
   $('clinical-sync-period').textContent=target.structure.nom_entite+' · '+mois+'/'+annee;
   code.value=/^[0-9]{5}$/.test(target.context.code_dhis2||'')?target.context.code_dhis2:'';
   action.value='import-all';
   form.hidden=false;
   updateAction();
  };
  form.onsubmit=async event=>{
   event.preventDefault();
   if(busy||!target||submit.disabled)return;
   const exporting=action.value==='export', all=action.value==='import-all', sendAll=action.value==='export-all', context=target.context;

   busy=submit.disabled=close.disabled=action.disabled=true;
   access.hidden=transfer.hidden=true;
   status.textContent='Vérification des accès Bluesquare…';
   try{
    const {configured}=await api('pnls/access',{},'GET');
    if(!configured){
     status.textContent='Renseignez vos accès Bluesquare dans les variables PNLS_USERNAME et PNLS_PASSWORD de Render, puis relancez la synchronisation.';
     access.hidden=false;
     return;
    }
    if(sendAll){
     const {mois,annee}=context;
     status.textContent='Vérification et envoi des rapports validés…';
     const {results:rows}=await api('pnls/transfer-validated',{mois,annee});
     status.textContent=rows.length?rows.length+' rapport(s) validé(s) examiné(s).':'Aucun rapport validé pour ce mois.';
     showSyncResults(rows,mois,annee);
     dialog.close();
     transfer.hidden=false;
     return;
    }
    if(all){
     const {mois,annee}=context;
     const period={mois,annee},rows=[];
     status.textContent='Récupération des dispensations du district…';
     try{
      const {results}=await api('pnls/sync-month',period);
      rows.push(...results.map(row=>({...row,structure:row.structure+' · Import'})));
     }catch(error){rows.push({structure:'Import du district',status:'error',message:error.message});}
     showSyncResults(rows,mois,annee);
     status.textContent='Envoi des rapports locaux validés absents sur Bluesquare…';
     try{
      const {results}=await api('pnls/transfer-validated',period);
      rows.push(...results.map(row=>({...row,structure:row.structure+' · Envoi'})));
      if(!results.length)rows.push({structure:'Envoi du district',status:'no_local_report'});
     }catch(error){rows.push({structure:'Envoi du district',status:'error',message:error.message});}
     showSyncResults(rows,mois,annee);
     if(rows.some(row=>row.status==='pending_review'||row.status==='imported')){
      await refresh();
      target=state;
     }
     dialog.close();
     return;
    }
    if(!exporting){
     status.textContent='Import des dispensations en attente de validation…';
     const {mois,annee}=context;
     const result=await api('pnls/sync-month',all?{mois,annee}:context);
     const rows=all?result.results:[{...result,structure:target.structure.nom_entite}];
     const imported=rows.filter(row=>['pending_review','imported'].includes(row.status)).length;
     if(imported){
      await refresh(all?undefined:'arv');
      target=state;
     }
     const blocked=rows.filter(row=>row.status==='pending_review'&&row.errors?.length).length;
     status.textContent=imported+' structure(s) importée(s) en attente de validation sur '+rows.length+'.'+
      (blocked?' Ouvrez le détail des '+blocked+' structure(s) à corriger ci-dessous.':'');
     showSyncResults(rows,mois,annee);
     dialog.close();
     return;
    }
    if($('arv-quick-rows')?.querySelector('[data-pending]')){
     status.textContent='Enregistrez les lignes de saisie rapide avant l’export.';
     return;
    }
    if(target.status!=='VALIDE'){
     status.textContent='Validation du rapport…';
     await api('validate',{...context,revision:target.revision});
     await refresh('arv');
     target=state;
     if(!target||target.status!=='VALIDE')throw Error('Impossible de relire le rapport validé.');
    }
    status.textContent='Envoi vers Bluesquare et validation District…';
    const {status:remoteStatus}=await api('pnls/transfer',{...context,code_ets:code.value,revision:target.revision});
    transfer.hidden=false;
    status.textContent={
     validated:'Rapport déposé et validé sur Bluesquare.',
     submitted:'Rapport déposé sur Bluesquare. La validation District reste à confirmer.',
     check_remote:'Dépôt accepté. Vérifiez le statut dans Validation District avant de réessayer.'
    }[remoteStatus]||'Vérifiez le résultat sur Bluesquare.';
    showSyncResults([{structure:target.structure.nom_entite,status:remoteStatus}],context.mois,context.annee);
   }catch(error){status.textContent=error.message;if(exporting)transfer.hidden=false;}
   finally{
    busy=close.disabled=action.disabled=false;
    submit.disabled=!target||(!all&&!sendAll&&target.district)||(exporting&&(!target.rows.length||!!target.pnls_review?.length&&target.status!=='VALIDE'));
   }
  };
 }
 window.clinicalHome=async(actor,m,y,mode)=>{
  actorRef=actor;arvMode=mode?.feature==='arv';
  const host=$('clinical-home');for(const id of ['dashboard-zone','agent-home','district-zone','saisie-zone'])$(id).classList.add('no-disp');host.classList.remove('no-disp');if(window.setNav)window.setNav('clinical');
  const choices=(window.clinicalStructures||[]).filter(x=>actor.role==='ADMIN'?x.role==='USER'&&x.code_dhis2:x.id===actor.id);
  districtChoices=choices;
  const districtOption=actor.role==='ADMIN'?`<option value="DISTRICT">— District Sanitaire de Toumodi (toutes structures) —</option>`:'';
  host.innerHTML=`<section class="clinical-card"><h2>${arvMode?'Saisir la dispensation ARV':'File active'}</h2><p>Suivi des rendez-vous, fiches patients et nouvelles inclusions.</p><div class="portal-filters"><label>Structure<select id="clinical-structure" ${actor.role==='ADMIN'?'':'disabled'}>${districtOption}${choices.map(x=>`<option value="${esc(x.code_dhis2||'')}">${esc(x.nom_entite)}</option>`).join('')}</select></label><label>Mois<input id="clinical-month" type="number" min="1" max="12" value="${esc(m)}"></label><label>Année<input id="clinical-year" type="number" min="2020" max="2100" value="${esc(y)}"></label><button id="clinical-load">Actualiser</button></div>${actor.role==='ADMIN'?'<div id="pnls-online"></div>':''}<div id="clinical-district-box"></div><div id="clinical-result"></div></section>`;
  const selected=mode?.structure??(arvMode?choices[0]?.code_dhis2:null);
  if(selected&&choices.some(x=>x.code_dhis2===selected))$('clinical-structure').value=selected;
  if(actor.role==='ADMIN')mountClinicalSync();
  $('clinical-load').onclick=refresh;$('clinical-structure').onchange=()=>{renderDistrictPicker();refresh();};for(const id of ['clinical-month','clinical-year'])$(id).onchange=refresh;renderDistrictPicker();await refresh();
 };
})();
