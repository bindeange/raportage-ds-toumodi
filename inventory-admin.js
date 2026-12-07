(() => {
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let products=[],inventories=[];
async function request(path,body){
 const res=await fetch('/api/inventory'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+window.clinicalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await res.json().catch(()=>({}));if(!res.ok||!data.ok)throw Error(data.error||'Données d’inventaire indisponibles.');return data;
}
function msg(id,text,error=false){const el=$(id);if(el){el.textContent=text;el.classList.toggle('error',error);}}
function installLink(){const url=location.origin+'/inventaire/';$('inventory-install-link').href=url;$('inventory-install-link').textContent=url;$('inventory-qr').src='https://quickchart.io/qr?size=240&margin=2&text='+encodeURIComponent(url);$('inventory-qr').alt='Code QR pour installer le PWA '+url;}
function exportCsv(inv){
 const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
 const rows=[['Structure','Date inventaire','Programme','Article / DCI','Code-barres','Lot','Date de péremption','Quantité','Unité','Prix unitaire (FCFA)'],...(inv.lines||[]).map(x=>[inv.structure,inv.inventory_date||inv.date,x.program_name||x.programName,x.product_name||x.productName,x.barcode,x.lot,x.expiry_date||x.expiry,x.quantity,x.unit,x.unit_price_fcfa??x.unitPriceFcfa??0])];
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(q).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));a.download='inventaire-'+String(inv.structure||'district').toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+String(inv.inventory_date||inv.date||'').slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
async function load(){
 try{
  const [cat,hist,settings,programData]=await Promise.all([request('/catalog'),request('/inventories'),request('/settings'),request('/programs')]);
  products=cat.products||[];inventories=hist.inventories||[];
  const selectedProgram=$('inventory-product-program').value;$('inventory-product-program').innerHTML='<option value="">Choisir un programme</option>'+(programData.programs||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');if(selectedProgram)$('inventory-product-program').value=selectedProgram;
  $('inventory-expiry-months').value=settings.settings?.expiry_alert_months??'3';$('inventory-require-lot-expiry').checked=settings.settings?.require_lot_expiry==='true';
  renderProducts();renderInventories();msg('inventory-admin-status','Données synchronisées.');
 }catch(e){msg('inventory-admin-status',e.message,true);}
}
function renderProducts(){
 const q=($('inventory-product-search').value||'').toLocaleLowerCase('fr');
 const rows=products.filter(p=>(p.name+' '+(p.barcodes||[]).join(' ')).toLocaleLowerCase('fr').includes(q));
 $('inventory-products-body').innerHTML=rows.map(p=>'<tr><td>'+esc(p.program_name||'Non renseigné')+'</td><td>'+esc(p.name)+'</td><td>'+esc(p.unit)+'</td><td>'+(Number(p.unit_price_fcfa)>0?esc(Number(p.unit_price_fcfa).toLocaleString('fr-FR'))+' FCFA':'À renseigner')+'</td><td>'+esc((p.barcodes||[]).join(', '))+'</td><td><button type="button" data-edit="'+esc(p.id)+'">Modifier</button></td></tr>').join('')||'<tr><td colspan="6">Aucun article partagé.</td></tr>';
 $('inventory-products-body').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editProduct(b.dataset.edit));
}
function editProduct(id){
 const p=products.find(x=>x.id===id);if(!p)return;
 $('inventory-product-id').value=p.id;$('inventory-product-program').value=p.family_id||'';$('inventory-product-name').value=p.name;$('inventory-product-unit').value=p.unit||'';$('inventory-product-price').value=Number(p.unit_price_fcfa)||0;$('inventory-product-barcodes').value=(p.barcodes||[]).join(', ');$('inventory-product-cancel').hidden=false;$('inventory-product-name').focus();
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
 e.preventDefault();const id=$('inventory-product-id').value||crypto.randomUUID(),name=$('inventory-product-name').value.trim(),unit=$('inventory-product-unit').value.trim(),family_id=Number($('inventory-product-program').value),unit_price_fcfa=Number($('inventory-product-price').value),barcodes=[...new Set($('inventory-product-barcodes').value.split(/[;,\n\r]+/).map(x=>x.trim()).filter(Boolean))];
 try{await request('/barcodes/sync',{items:[{id,name,unit,family_id,unit_price_fcfa,barcodes}]});$('inventory-product-form').reset();$('inventory-product-id').value='';$('inventory-product-cancel').hidden=true;msg('inventory-product-status','Article enregistré et partagé avec les appareils synchronisés.');await load();}catch(e){msg('inventory-product-status',e.message,true);}
}
async function saveSettings(e){e.preventDefault();try{await request('/settings',{settings:{expiry_alert_months:$('inventory-expiry-months').value,require_lot_expiry:$('inventory-require-lot-expiry').checked}});msg('inventory-settings-status','Paramètres enregistrés.');}catch(e){msg('inventory-settings-status',e.message,true);}}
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
 $('inventory-filter')?.addEventListener('change',async()=>{try{const selected=$('inventory-filter').value;const data=await request('/inventories'+(selected?'?structure='+encodeURIComponent(selected):''));inventories=data.inventories||[];renderInventories();}catch(e){msg('inventory-admin-status',e.message,true);}});
 $('inventory-refresh')?.addEventListener('click',load);
 $('inventory-close-detail')?.addEventListener('click',()=>$('inventory-detail').hidden=true);
 $('inventory-qr-print')?.addEventListener('click',()=>window.print());
});
})();