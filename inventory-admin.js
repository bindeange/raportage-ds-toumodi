(() => {
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let products=[],inventories=[],programs=[],settingsState={};
async function request(path,body){
 const res=await fetch('/api/inventory'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+window.clinicalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await res.json().catch(()=>({}));if(!res.ok||!data.ok)throw Error(data.error||'Données d’inventaire indisponibles.');return data;
}
function msg(id,text,error=false){const el=$(id);if(el){el.textContent=text;el.classList.toggle('error',error);}}
function installLink(){const url=location.origin+'/inventaire/';$('inventory-install-link').href=url;$('inventory-install-link').textContent='Ouvrir ou installer le PWA';try{const q=qrcode(0,'M');q.addData(url);q.make();$('inventory-qr').src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(q.createSvgTag(8,4))}catch(e){$('inventory-qr').src='https://quickchart.io/qr?size=240&margin=2&text='+encodeURIComponent(url)}$('inventory-qr').alt='Code QR pour installer le PWA '+url;}
function codeLine(d){const t=String(d.type||'PRODUCT').toUpperCase();return t==='PACK'?[d.code,'COLIS',d.label||'',Number(d.factor||1)].join(';'):t==='LOT'?[d.code,'LOT',d.lot_number||d.label||'',d.expiry_date||''].join(';'):d.code}
function codeLabel(d){const t=String(d.type||'PRODUCT').toUpperCase();return t==='PACK'?esc(d.code)+' <small>(colis ×'+Number(d.factor||1)+(d.label?' · '+esc(d.label):'')+')</small>':t==='LOT'?esc(d.code)+' <small>(lot '+esc(d.lot_number||d.label||'?')+(d.expiry_date?' · DLC '+esc(d.expiry_date):'')+')</small>':esc(d.code)}
function parseCodes(text){const out=[];for(const raw of String(text).split(/[\n\r]+/)){const p=raw.split(';').map(x=>x.trim());if(!p[0])continue;const t=(p[1]||'').toUpperCase();
 if(t==='COLIS'||t==='PACK'){const f=Number(String(p[3]||'1').replace(',','.'));if(!(f>0))throw Error('Facteur invalide pour le code '+p[0]+'.');out.push({code:p[0],type:'PACK',label:p[2]||'',factor:f})}
 else if(t==='LOT'){if(p[3]&&!/^\d{4}-\d{2}-\d{2}$/.test(p[3]))throw Error('DLC au format AAAA-MM-JJ pour le code '+p[0]+'.');out.push({code:p[0],type:'LOT',label:p[2]||'',factor:1,lot_number:p[2]||'',expiry_date:p[3]||null})}
 else out.push({code:p[0],type:'PRODUCT',label:'',factor:1})}
 return out}
function exportXlsx(){
 if(!window.XLSX){msg('inventory-admin-status','Module Excel indisponible.',true);return}
 const wb=XLSX.utils.book_new();
 const base=p=>(p.barcode_details||[]).find(x=>x.type==='PRODUCT')?.code||(p.barcodes||[])[0]||'';
 const articles=products.map(p=>({code:base(p),designation:p.name,programme:p.program_name||'',unite:p.unit||'',prix:Number(p.unit_price_fcfa||0)}));
 const packs=[],lots=[];
 for(const p of products)for(const b of p.barcode_details||[]){
  if(b.type==='PACK')packs.push({code_article:base(p),code_colis:b.code,libelle:b.label||'',facteur:Number(b.factor||1)});
  if(b.type==='LOT')lots.push({code_article:base(p),code_lot:b.code,lot:b.lot_number||b.label||'',peremption:b.expiry_date||''});
 }
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(articles),'Articles');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(packs),'Colis');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(lots),'Lots');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(programs.map(p=>({programme:p.name}))),'Programmes');
 XLSX.writeFile(wb,'options_inventaire_'+new Date().toISOString().slice(0,10)+'.xlsx');
}
async function importXlsx(input){
 const file=input.files?.[0];if(!file)return;
 try{
  if(!window.XLSX)throw Error('Module Excel indisponible.');
  const wb=XLSX.read(await file.arrayBuffer(),{type:'array'});
  const sheet=name=>{const n=wb.SheetNames.find(x=>x.toLocaleLowerCase('fr')===name.toLocaleLowerCase('fr'));return n?XLSX.utils.sheet_to_json(wb.Sheets[n],{defval:''}):[]};
  const norm=r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[String(k).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,'_'),v]));
  const rows=sheet('Articles').map(norm),packs=sheet('Colis').map(norm),lots=sheet('Lots').map(norm);
  const dateValue=v=>{if(typeof v==='number')return new Date(Math.round((v-25569)*864e5)).toISOString().slice(0,10);const t=String(v||'').trim();const m=t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);return m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):t};
  const names=new Map(programs.map(p=>[p.name.toLocaleLowerCase('fr'),Number(p.id)]));
  const incoming=[];
  for(const row of rows){
   const code=String(row.code||'').trim(),name=String(row.designation||'').trim();if(!code||!name)continue;
   const familyName=String(row.programme||'').trim(),family_id=familyName?(names.get(familyName.toLocaleLowerCase('fr'))||null):null;
   const old=products.find(p=>(p.barcodes||[]).includes(code)||p.name.toLocaleLowerCase('fr')===name.toLocaleLowerCase('fr'));
   const barcode_details=(old?.barcode_details||[]).map(x=>({code:x.code,type:x.type,factor:Number(x.factor||1),label:x.label||'',lot_number:x.lot_number||'',expiry_date:x.expiry_date||null}));
   if(!barcode_details.some(x=>x.code===code))barcode_details.push({code,type:'PRODUCT',factor:1,label:''});
   const put=d=>{const i=barcode_details.findIndex(x=>x.code===d.code);if(i>=0)barcode_details[i]=d;else barcode_details.push(d)};
   for(const x of packs.filter(x=>String(x.code_article||'').trim()===code)){const c=String(x.code_colis||'').trim();if(c)put({code:c,type:'PACK',factor:Number(x.facteur)||1,label:String(x.libelle||'')})}
   for(const x of lots.filter(x=>String(x.code_article||'').trim()===code)){const c=String(x.code_lot||'').trim();if(c)put({code:c,type:'LOT',factor:1,label:String(x.lot||''),lot_number:String(x.lot||''),expiry_date:dateValue(x.peremption)||null})}
   incoming.push({id:old?.id||crypto.randomUUID(),name,unit:String(row.unite||''),family_id:family_id||(old?Number(old.family_id)||null:null),unit_price_fcfa:Number(row.prix||0),barcodes:barcode_details.map(x=>x.code),barcode_details});
  }
  if(!incoming.length)throw Error('Aucun article valide dans la feuille Articles.');
  const r=await request('/barcodes/sync',{items:incoming});await load();const cf=r.conflicts||[];msg('inventory-admin-status',incoming.length+' article(s) importé(s) et synchronisé(s).'+(cf.length?' Conflits (non modifiés) : '+cf.slice(0,5).map(c=>c.barcode+' déjà lié à « '+c.linked_product_name+' »').join(' ; '):''),cf.length>0);
 }catch(e){msg('inventory-admin-status',e.message,true)}finally{input.value=''}
}
function exportCsv(inv){
 if(window.XLSX){const head=['Structure','Date inventaire','Programme','Article / DCI','Code-barres','Lot','Date de péremption','Quantité','Unité','Prix unitaire (FCFA)'];const rows=(inv.lines||[]).map(x=>[inv.structure,inv.inventory_date||inv.date,x.program_name||x.programName,x.product_name||x.productName,x.barcode,x.lot,x.expiry_date||x.expiry,Number(x.quantity),x.unit,Number(x.unit_price_fcfa??x.unitPriceFcfa??0)]);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([head,...rows]),'Inventaire');XLSX.writeFile(wb,'inventaire-'+String(inv.structure||'district').toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+String(inv.inventory_date||inv.date||'').slice(0,10)+'.xlsx');return}
 const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
 const rows=[['Structure','Date inventaire','Programme','Article / DCI','Code-barres','Lot','Date de péremption','Quantité','Unité','Prix unitaire (FCFA)'],...(inv.lines||[]).map(x=>[inv.structure,inv.inventory_date||inv.date,x.program_name||x.programName,x.product_name||x.productName,x.barcode,x.lot,x.expiry_date||x.expiry,x.quantity,x.unit,x.unit_price_fcfa??x.unitPriceFcfa??0])];
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(q).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));a.download='inventaire-'+String(inv.structure||'district').toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+String(inv.inventory_date||inv.date||'').slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
async function loadInventories(){const q=new URLSearchParams();const s=$('inventory-filter').value,f=$('inventory-date-from').value,t=$('inventory-date-to').value;if(s)q.set('structure',s);if(f)q.set('from',f);if(t)q.set('to',t);const data=await request('/inventories'+(q.toString()?'?'+q:''));inventories=data.inventories||[];renderInventories()}
async function load(){
 try{
  const [cat,hist,settings,programData]=await Promise.all([request('/catalog'),request('/inventories'),request('/settings'),request('/programs')]);
  products=cat.products||[];inventories=hist.inventories||[];programs=programData.programs||[];settingsState=settings.settings||{};
  if(!$('inventory-product-barcodes').value)$('inventory-product-barcodes').placeholder='Un code par ligne. Colis : CODE;COLIS;libellé;facteur — Lot : CODE;LOT;n° de lot;AAAA-MM-JJ';
  const selectedProgram=$('inventory-product-program').value;$('inventory-product-program').innerHTML='<option value="">Choisir un programme</option>'+(programData.programs||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');if(selectedProgram)$('inventory-product-program').value=selectedProgram;
  $('inventory-expiry-months').value=settingsState.expiry_alert_months??'3';$('inventory-require-lot-expiry').checked=settingsState.require_lot_expiry==='true';
  renderSettings();renderPrograms();renderProducts();renderInventories();msg('inventory-admin-status','Données synchronisées.');msg('inventory-sync-state','Catalogue, programmes et options chargés depuis Neon.');
 }catch(e){msg('inventory-admin-status',e.message,true);}
}
function renderSettings(){
 const rows=[['Alerte de péremption',String(settingsState.expiry_alert_months??'3')+' mois'],['Lot et DLC obligatoires',settingsState.require_lot_expiry==='true'?'Oui':'Non']];
 $('inventory-settings-body').innerHTML=rows.map(r=>'<tr><td>'+esc(r[0])+'</td><td>'+esc(r[1])+'</td></tr>').join('');
}
function renderPrograms(){
 $('inventory-programs-body').innerHTML=programs.map(p=>{const count=products.filter(x=>String(x.family_id||'')===String(p.id)).length;return'<tr><td>'+esc(p.name)+'</td><td>'+count+'</td></tr>'}).join('')||'<tr><td colspan="2">Aucun programme disponible.</td></tr>';
}
function renderProducts(){
 const q=($('inventory-product-search').value||'').toLocaleLowerCase('fr');
 const rows=products.filter(p=>(p.name+' '+(p.barcodes||[]).join(' ')).toLocaleLowerCase('fr').includes(q));
 $('inventory-products-body').innerHTML=rows.map(p=>'<tr><td>'+esc(p.program_name||'Non renseigné')+'</td><td>'+esc(p.name)+'</td><td>'+esc(p.unit)+'</td><td>'+(Number(p.unit_price_fcfa)>0?esc(Number(p.unit_price_fcfa).toLocaleString('fr-FR'))+' FCFA':'À renseigner')+'</td><td>'+((p.barcode_details||[]).map(codeLabel).join('<br>')||esc((p.barcodes||[]).join(', ')))+'</td><td><button type="button" data-edit="'+esc(p.id)+'">Modifier</button></td></tr>').join('')||'<tr><td colspan="6">Aucun article partagé.</td></tr>';
 $('inventory-products-body').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editProduct(b.dataset.edit));
}
function editProduct(id){
 const p=products.find(x=>x.id===id);if(!p)return;
 $('inventory-product-id').value=p.id;$('inventory-product-program').value=p.family_id||'';$('inventory-product-name').value=p.name;$('inventory-product-unit').value=p.unit||'';$('inventory-product-price').value=Number(p.unit_price_fcfa)||0;$('inventory-product-barcodes').value=(p.barcode_details||[]).map(codeLine).join('\n');$('inventory-product-cancel').hidden=false;$('inventory-product-name').focus();
}
function renderInventories(){
 const select=$('inventory-filter'),selected=select.value;
 const structures=[...new Set([...(window.clinicalStructures||[]).filter(x=>x.role==='USER').map(x=>x.nom_entite),...inventories.map(x=>x.structure)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr'));
 select.innerHTML='<option value="">Toutes les structures</option>'+structures.map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>').join('');if(structures.includes(selected))select.value=selected;
 const chosen=select.value;
 const rows=inventories.filter(x=>!chosen||String(x.structure||'')===chosen);
 $('inventory-history-body').innerHTML=rows.map(x=>'<tr><td>'+esc(x.structure)+'</td><td>'+esc(String(x.inventory_date).slice(0,10))+'</td><td>'+esc(x.line_count)+'</td><td><button type="button" data-view="'+esc(x.id)+'">Voir</button> <button type="button" data-export="'+esc(x.id)+'">Excel (CSV)</button></td></tr>').join('')||'<tr><td colspan="4">Aucun inventaire synchronisé.</td></tr>';
 $('inventory-history-body').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>viewInventory(b.dataset.view));
 $('inventory-history-body').querySelectorAll('[data-export]').forEach(b=>b.onclick=async()=>{try{const d=await request('/inventories/'+encodeURIComponent(b.dataset.export));exportCsv(d.inventory);}catch(e){msg('inventory-admin-status',e.message,true);}});
}
async function viewInventory(id){
 try{const d=await request('/inventories/'+encodeURIComponent(id)),inv=d.inventory;$('inventory-detail-title').textContent=inv.structure+' · '+inv.inventory_date;$('inventory-detail-body').innerHTML=(inv.lines||[]).map(x=>'<tr><td>'+esc(x.program_name||'Non renseigné')+'</td><td>'+esc(x.product_name)+'</td><td>'+esc(x.barcode)+'</td><td>'+esc(x.lot)+'</td><td>'+esc(x.expiry_date)+'</td><td>'+esc(x.quantity)+'</td><td>'+esc(x.unit)+'</td><td>'+esc(Number(x.unit_price_fcfa||0).toLocaleString('fr-FR'))+' FCFA</td></tr>').join('')||'<tr><td colspan="8">Inventaire vide.</td></tr>';$('inventory-detail').hidden=false;$('inventory-detail').scrollIntoView({behavior:'smooth',block:'start'});$('inventory-detail-export').onclick=()=>exportCsv(inv);}catch(e){msg('inventory-admin-status',e.message,true);}
}
async function saveProduct(e){
 e.preventDefault();const id=$('inventory-product-id').value||crypto.randomUUID(),name=$('inventory-product-name').value.trim(),unit=$('inventory-product-unit').value.trim(),family_id=Number($('inventory-product-program').value),unit_price_fcfa=Number($('inventory-product-price').value),details=parseCodes($('inventory-product-barcodes').value),barcodes=[...new Set(details.map(x=>x.code))];
 try{if(!barcodes.length)throw Error('Saisissez au moins un code-barres.');const r=await request('/barcodes/sync',{replace_barcodes:true,items:[{id,name,unit,family_id,unit_price_fcfa,barcodes,barcode_details:details}]});if((r.conflicts||[]).length)throw Error('Code déjà lié à un autre article : '+r.conflicts.map(c=>c.barcode+' → '+c.linked_product_name).join(' ; '));$('inventory-product-form').reset();$('inventory-product-id').value='';$('inventory-product-cancel').hidden=true;msg('inventory-product-status','Article enregistré et partagé avec les appareils synchronisés.');await load();}catch(e){msg('inventory-product-status',e.message,true);}
}
async function saveSettings(e){e.preventDefault();try{const data=await request('/settings',{settings:{expiry_alert_months:$('inventory-expiry-months').value,require_lot_expiry:$('inventory-require-lot-expiry').checked}});settingsState=data.settings||{};renderSettings();msg('inventory-settings-status','Options enregistrées dans Neon.');}catch(e){msg('inventory-settings-status',e.message,true);}}
window.showInventoryAdmin=async function(){
 if(typeof isDistrict!=='function'||!isDistrict())return;
 if(typeof setDistrictTab==='function')setDistrictTab('inventory');
 $('district-inventory-view').classList.remove('no-disp');installLink();await load();
};
window.InventoryAdmin={mount:load};
document.addEventListener('DOMContentLoaded',()=>{
 $('inventory-product-form')?.addEventListener('submit',saveProduct);
 $('inventory-product-cancel')?.addEventListener('click',()=>{$('inventory-product-form').reset();$('inventory-product-id').value='';$('inventory-product-cancel').hidden=true;});
 $('inventory-settings-form')?.addEventListener('submit',saveSettings);
 $('inventory-product-search')?.addEventListener('input',renderProducts);
 $('inventory-date-from')?.addEventListener('change',()=>loadInventories().catch(e=>msg('inventory-admin-status',e.message,true)));
 $('inventory-date-to')?.addEventListener('change',()=>loadInventories().catch(e=>msg('inventory-admin-status',e.message,true)));
 $('inventory-filter')?.addEventListener('change',async()=>{try{await loadInventories();}catch(e){msg('inventory-admin-status',e.message,true);}});
 $('inventory-refresh')?.addEventListener('click',load);
 $('inventory-refresh-catalog')?.addEventListener('click',load);
 $('inventory-export-xlsx')?.addEventListener('click',exportXlsx);
 $('inventory-import-xlsx')?.addEventListener('change',e=>importXlsx(e.target));
 $('inventory-close-detail')?.addEventListener('click',()=>$('inventory-detail').hidden=true);
 $('inventory-qr-print')?.addEventListener('click',()=>{document.body.classList.add('print-inventory-qr');window.print()});
 window.addEventListener('afterprint',()=>document.body.classList.remove('print-inventory-qr'));
});
})();