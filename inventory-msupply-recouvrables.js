'use strict';
// Catalogue de comparaison : lecture seule dans mSupply, cache privé du District.
const {connect,collectPages,credentials,configuredStore}=require('./msupply-information-api');
const {canonicalProgram}=require('./inventory-catalog');
const masterListsQuery='query MasterListsRecouvrables($s:String!,$page:PaginationInput){masterLists(storeId:$s,page:$page){... on MasterListConnector{totalCount nodes{id name}}}}';
const masterLinesQuery='query MasterListRecouvrables($s:String!,$i:String!,$page:PaginationInput){masterListLines(storeId:$s,masterListId:$i,page:$page){... on MasterListLineConnector{totalCount nodes{id item{id code name unitName}}}}}';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function isRecouvrables(name){
 return canonicalProgram(name)==='Recouvrables'||/(^|[^a-z0-9])recouvrables?([^a-z0-9]|$)/.test(norm(name))||/(^|[^a-z0-9])rec([^a-z0-9]|$)/.test(norm(name));
}
async function readRecouvrables(username,password,selectedId,open=connect){
 const {store,query}=await open(username,password);
 const raw=await collectPages(query,{s:store},'masterLists',masterListsQuery);
 if(!raw.length)throw fail('Aucune liste de produits disponible dans ce magasin mSupply.',404);
 if(raw.some(x=>typeof x.id!=='string'||!x.id||typeof x.name!=='string'||!x.name)||new Set(raw.map(x=>x.id)).size!==raw.length)
  throw fail('Listes mSupply invalides. Relancez la synchronisation.',502);
 const matching=raw.filter(x=>isRecouvrables(x.name));
 // Une seule liste Recouvrables clairement nommée : choix automatique.
 // Si le nom est absent ou ambigu, le pharmacien choisit la liste explicitement.
 const choices=(matching.length?matching:raw).map(({id,name})=>({id,name}));
 if(!selectedId&&matching.length!==1)return {choices,explicit:matching.length===0};
 const list=choices.find(x=>x.id===(selectedId||matching[0]?.id));
 if(!list)throw fail('Choisissez une liste Recouvrables proposée par mSupply.');
 const lines=await collectPages(query,{s:store,i:list.id},'masterListLines',masterLinesQuery);
 const unique=new Map();
 for(const {item} of lines){
  const id=String(item?.id||''),code=String(item?.code||'').trim(),name=String(item?.name||'').trim(),unit=String(item?.unitName||'').trim();
  if(!id||id.length>200||!code||code.length>120||!name||name.length>300||unit.length>80)throw fail('Un produit mSupply ne dispose pas d’une identité complète.',502);
  const entry={id,code,name,unit};
  if(unique.has(id)&&JSON.stringify(unique.get(id))!==JSON.stringify(entry))throw fail('Identité produit mSupply contradictoire.',502);
  unique.set(id,entry);
 }
 if(!unique.size)throw fail('La liste Recouvrables sélectionnée est vide.',404);
 return {snapshot:{store,list,refreshedAt:new Date().toISOString(),items:[...unique.values()]}};
}
// Sans filtre de liste principale : tous les articles accessibles au magasin.
const catalogueQuery='query CatalogueComplet($s:String!,$page:PaginationInput){items(storeId:$s,page:$page){... on ItemConnector{totalCount nodes{id code name unitName}}}}';
async function readFullCatalogue(username,password,_unused,open=connect){
 const {store,query}=await open(username,password);
 const rows=await collectPages(query,{s:store},'items',catalogueQuery),unique=new Map();
 for(const item of rows){
  const id=String(item?.id||''),code=String(item?.code||'').trim(),name=String(item?.name||'').trim(),unit=String(item?.unitName||'').trim();
  if(!id||id.length>200||!code||code.length>120||!name||name.length>300||unit.length>80)throw fail('Un produit mSupply ne dispose pas d’une identité complète.',502);
  const entry={id,code,name,unit};
  if(unique.has(id))throw fail('Pagination mSupply : produit répété. Relancez la synchronisation.',502);
  unique.set(id,entry);
 }
 if(!unique.size)throw fail('Le catalogue mSupply accessible à ce magasin est vide.',404);
 return {snapshot:{store,scope:'all-items',list:{id:'all-items',name:'Catalogue complet mSupply'},refreshedAt:new Date().toISOString(),items:[...unique.values()]}};
}
function installRecouvrablesComparison(app,pool,{read=readFullCatalogue,store=configuredStore}={}){
 let ready;
 const prepare=()=>ready??=(pool.query(`CREATE TABLE IF NOT EXISTS inventory_msupply_catalogue_complet (
  store_id text PRIMARY KEY, payload jsonb NOT NULL, refreshed_at timestamptz NOT NULL
 ); REVOKE ALL ON inventory_msupply_catalogue_complet FROM PUBLIC;`).catch(e=>{ready=null;throw e}));
 const admin=(req,res)=>{res.set('Cache-Control','no-store');if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice){res.status(403).json({ok:false,error:'Accès réservé au District.'});return false}return true};
 const error=(res,e)=>res.status(e.status===401?422:e.status||500).json({ok:false,error:e.status?e.message:'Lecture du catalogue complet mSupply impossible.'});
 app.get('/api/inventory/msupply-recouvrables',async(req,res)=>{
  if(!admin(req,res))return;
  try{await prepare();const {rows}=await pool.query('SELECT payload FROM inventory_msupply_catalogue_complet WHERE store_id=$1',[store()]);res.json({ok:true,snapshot:rows[0]?.payload||null})}catch(e){error(res,e)}
 });
 app.post('/api/inventory/msupply-recouvrables',async(req,res)=>{
  if(!admin(req,res))return;
  try{
   const [username,password]=credentials(req.body);
   const data=await read(username,password);
   if(!data.snapshot)return res.json({ok:true,...data});
   const s=data.snapshot;
   if(s.store!==store())throw fail('Magasin mSupply différent du magasin configuré.',409);
   await prepare();
   await pool.query(`INSERT INTO inventory_msupply_catalogue_complet(store_id,payload,refreshed_at) VALUES($1,$2,$3)
    ON CONFLICT(store_id) DO UPDATE SET payload=EXCLUDED.payload,refreshed_at=EXCLUDED.refreshed_at
    WHERE inventory_msupply_catalogue_complet.refreshed_at<=EXCLUDED.refreshed_at`,[s.store,JSON.stringify(s),s.refreshedAt]);
   res.json({ok:true,...data});
  }catch(e){error(res,e)}
 });
}
module.exports={installRecouvrablesComparison,readRecouvrables,readFullCatalogue,isRecouvrables};
