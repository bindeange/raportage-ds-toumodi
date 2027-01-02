'use strict';

// Read-only outbound shipments from the district's configured Open mSupply store.
const {connect, collectPages, credentials} = require('./msupply-information-api');
const PREFIX = 'MSUPPLY_OUT:';
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
const code = value => String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const label = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const text = value => String(value ?? '').trim();
const key = (...values) => JSON.stringify(values);
const aliases = ['code1','code2','code3','code4','code5'];
const dateFields = ['shippedDatetime','deliveredDatetime','receivedDatetime'];
const statuses = ['SHIPPED','DELIVERED','RECEIVED','VERIFIED'];
const queryShipments = `query DistrictOutbound($store: String!, $page: PaginationInput, $filter: InvoiceFilterInput, $type: [InvoiceTypeInput!]) {
  invoices(storeId: $store, page: $page, filter: $filter, type: $type) {
    ... on InvoiceConnector {
      totalCount
      nodes {
        id invoiceNumber status otherPartyName shippedDatetime deliveredDatetime receivedDatetime
        otherParty(storeId: $store) { code name }
        lines { totalCount nodes { id itemCode itemName numberOfPacks packSize shippedNumberOfPacks item { code name } } }
      }
    }
  }
}`;
function monthBounds(month) {
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw fail('Sélectionnez un mois valide.');
  const [year, m] = month.split('-').map(Number);
  const end = new Date(Date.UTC(year, m, 1));
  return {year, m, month, start: month+'-01T00:00:00.000Z', end: end.toISOString(), last: new Date(+end-1).toISOString()};
}
function shipmentDate(invoice) {
  // Actual departure takes precedence over later status updates. Historical
  // shipments may have no departure time; use delivery/receipt only if absent.
  for (const field of dateFields) {
    if (invoice[field] == null || invoice[field] === '') continue;
    const date = new Date(invoice[field]);
    if (!Number.isFinite(+date)) throw fail('Date d’expédition mSupply invalide.', 502);
    return date.toISOString();
  }
  return '';
}
async function readOutbound(query, store, period) {
  const invoices = new Map();
  for (const field of dateFields) {
    const filter = {status:{equalAny:statuses}, [field]:{afterOrEqualTo:period.start,beforeOrEqualTo:period.last}};
    const rows = await collectPages(query,{store,filter,type:['OUTBOUND_SHIPMENT']},'invoices',queryShipments);
    const ids = new Set();
    for (const row of rows) {
      if (!row?.id || ids.has(row.id)) throw fail('Les expéditions mSupply sont incomplètes ou en double. Réessayez.',502);
      ids.add(row.id);
      if (!statuses.includes(row.status)) continue;
      const date = shipmentDate(row);
      if (date < period.start || date >= period.end) continue;
      if (!Array.isArray(row.lines?.nodes) || row.lines.nodes.length !== row.lines.totalCount) throw fail('Les lignes d’une expédition mSupply sont incomplètes. Aucun changement enregistré.',502);
      if (!invoices.has(row.id)) invoices.set(row.id,{...row,date:date.slice(0,10)});
    }
  }
  return [...invoices.values()];
}
function index(rows, values) {
  const result = new Map();
  for (const row of rows) for (const value of new Set(values(row).filter(Boolean))) {
    if (!result.has(value)) result.set(value,[]);
    result.get(value).push(row);
  }
  return result;
}
function catalog(products, sites) {
  return {products:index(products,p=>aliases.map(a=>code(p[a]))), sites:index(sites,s=>[code(s.code_structure)]), names:index(sites,s=>[label(s.nom_entite)])};
}
function matchSite(invoice, cat) {
  const byCode = cat.sites.get(code(invoice.otherParty?.code)) || [];
  if (byCode.length) return byCode.length===1?byCode[0]:null;
  const candidates = new Map();
  for (const name of [invoice.otherParty?.name,invoice.otherPartyName]) {
    for (const row of cat.names.get(label(name)) || []) candidates.set(text(row.id),row);
  }
  if (candidates.size!==1) return null;
  const site = [...candidates.values()][0];
  return cat.sites.get(code(site.code_structure))?.length===1?site:null;
}
function units(line) {
  const packs = line.numberOfPacks ?? line.shippedNumberOfPacks;
  if (packs == null || line.packSize == null) return null;
  const quantity = Number(packs)*Number(line.packSize);
  return Number.isFinite(Number(packs)) && Number(packs)>=0 && Number(line.packSize)>0 && Number.isSafeInteger(quantity) && quantity<=2147483647 ? quantity:null;
}
function mapOutbound(invoices, cat) {
  const rows = new Map(), issues = [];
  let lines = 0;
  for (const invoice of invoices) {
    const site = matchSite(invoice,cat), ids = new Set();
    for (const line of invoice.lines.nodes) {
      if (!line?.id || ids.has(line.id)) throw fail('Identifiants de ligne mSupply manquants ou dupliqués.',502);
      ids.add(line.id);
      const itemCode = text(line.itemCode || line.item?.code);
      // Ignore service/charge lines, which have no stock item.
      if (!itemCode && !line.item) continue;
      lines++;
      const matches = cat.products.get(code(itemCode)) || [], qty = units(line);
      if (qty === 0) continue;
      const detail = {structure:site?.nom_entite || invoice.otherPartyName || invoice.otherParty?.name || '', structureCode:text(invoice.otherParty?.code), code:itemCode, product:text(line.itemName || line.item?.name), invoice:text(invoice.invoiceNumber), date:invoice.date, quantity:qty};
      const reasons = [];
      if (!site) reasons.push('Structure inconnue ou ambiguë');
      if (matches.length!==1) reasons.push(matches.length?'Code produit ambigu':'Code produit inconnu');
      if (qty===null) reasons.push('Quantité/conditionnement invalide');
      if (!detail.invoice) reasons.push('Numéro de facture absent');
      if (reasons.length) { issues.push({...detail,reason:reasons.join(' · ')}); continue; }
      const med = matches[0];
      // Aggregate lots/aliases of the same medication within one shipment.
      const reference = PREFIX+invoice.id+':'+med.id;
      const row = rows.get(reference) || {...detail,structureCode:site.code_structure,product:med.dci,code:aliases.map(a=>med[a]).find(c=>code(c)===code(itemCode)),medId:text(med.id),reference,quantity:0};
      row.quantity += qty;
      if (row.quantity > 2147483647) throw fail('Quantité totale mSupply hors limite.',502);
      rows.set(reference,row);
    }
  }
  return {rows:[...rows.values()],issues,lines};
}
function isOwn(row) {return Number(row.id)<0 && text(row.reference_livraison).startsWith(PREFIX);}
function existingRows(existing, cat) {
  return existing.filter(row=>!isOwn(row)).flatMap(row=>{
    const matches = cat.products.get(code(row.code_med)) || [];
    if (matches.length!==1) return [];
    return [{...row,medId:text(matches[0].id),structureCode:row.code_structure,invoice:text(row.num_facture),date:text(row.date_livraison).slice(0,10),quantity:Number(row.quantite_livree)}];
  });
}
function reconciliation(mapped, existing, cat) {
  const incoming = index(mapped,r=>[key(code(r.structureCode),r.medId,r.date)]);
  const old = existingRows(existing,cat);
  const byDay = index(old,r=>[key(code(r.structureCode),r.medId,r.date)]);
  const byInvoice = index(old,r=>r.invoice?[key(code(r.structureCode),r.medId,r.invoice)]:[]);
  const insert = [], issues = [];
  let covered = 0;
  for (const [k,group] of incoming) {
    const sameDay = byDay.get(k)||[];
    const total = rows=>rows.reduce((sum,row)=>sum+row.quantity,0);
    const conflict = () => group.forEach(row=>issues.push({...row,reason:'Livraison existante à rapprocher (date, référence ou quantité différente)'}));
    // An invoice already present on another day in the same month needs review,
    // not an additional quantity in the monthly report.
    if (group.some(r=>(byInvoice.get(key(code(r.structureCode),r.medId,r.invoice))||[]).some(o=>o.date!==r.date))) { conflict(); continue; }
    if (!sameDay.length) {insert.push(...group);continue;}
    // Preserve imported/manual/legacy rows. Only count equal totals when the
    // references, if present, do not contradict the source.
    if (total(group)===total(sameDay) && [...index(sameDay,r=>r.invoice?[r.invoice]:[]).entries()].every(([invoice,rows])=>total(rows)===total(group.filter(r=>r.invoice===invoice)))) {covered+=group.length;continue;}
    const matched = new Set();
    let ambiguous = false;
    for (const [invoice, oldGroup] of index(sameDay,r=>r.invoice?[r.invoice]:['']).entries()) {
      if (!invoice) {ambiguous=true;break;}
      const candidates=group.filter(r=>r.invoice===invoice);
      if (!candidates.length||total(candidates)!==total(oldGroup)){ambiguous=true;break;}
      candidates.forEach(r=>matched.add(r.reference));
    }
    if (ambiguous) {conflict();continue;}
    covered+=matched.size;
    insert.push(...group.filter(r=>!matched.has(r.reference)));
  }
  return {insert,issues,covered};
}
async function synchronize(pool, period, invoices) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Same lock as Excel imports and local bulk delivery synchronization.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('livraisons_district:excel-sync'))");
    const meds=(await client.query('SELECT id,dci,code1,code2,code3,code4,code5 FROM medicaments')).rows;
    const sites=(await client.query("SELECT id,code_structure,nom_entite FROM entites WHERE role='USER' AND nullif(trim(code_structure),'') IS NOT NULL AND nom_entite NOT ILIKE 'ASC:%'")).rows;
    const cat=catalog(meds,sites);
    const mapped=mapOutbound(invoices,cat);
    const existing=(await client.query(`SELECT id,code_structure,code_med,quantite_livree,num_facture,date_livraison::date::text AS date_livraison,reference_livraison FROM livraisons_district WHERE (mois::text=$1 AND annee::text=$2) OR num_facture::text=ANY($3::text[])`,[String(period.m),String(period.year),[...new Set(mapped.rows.map(row=>row.invoice))]])).rows;
    const planned=reconciliation(mapped.rows,existing,cat);
    // Replace just this source's rows once a complete remote response was read.
    // Existing Excel/local/manual rows and other months are never deleted.
    await client.query(`DELETE FROM livraisons_district WHERE mois::text=$1 AND annee::text=$2 AND id<0 AND strpos(reference_livraison,'MSUPPLY_OUT:')=1`,[String(period.m),String(period.year)]);
    if (planned.insert.length) {
      await client.query(`INSERT INTO livraisons_district (id,code_structure,code_med,quantite_livree,mois,annee,num_facture,date_livraison,type_livraison,reference_livraison)
        SELECT (SELECT least(coalesce(min(id),0),0) FROM livraisons_district WHERE id<0)-row_number() OVER (ORDER BY r.reference),
               r."structureCode",r.code,r.quantity,$2,$3,r.invoice,r.date,'MENSUELLE',r.reference
        FROM jsonb_to_recordset($1::jsonb) AS r("structureCode" text,code text,quantity integer,invoice text,date date,reference text)`,[JSON.stringify(planned.insert),period.m,period.year]);
    }
    await client.query('COMMIT');
    const issues=[...mapped.issues,...planned.issues];
    return {ok:true,month:period.month,from:period.start.slice(0,10),to:period.last.slice(0,10),invoices:invoices.length,lines:mapped.lines,imported:planned.insert.length,covered:planned.covered,issueCount:issues.length,issues};
  } catch (err) {await client.query('ROLLBACK');throw err;} finally {client.release();}
}
function installDeliveryMsupply(app,pool) {
  app.post('/api/deliveries/msupply',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if (req.clinicalActor?.role!=='ADMIN') return res.status(403).json({ok:false,error:'Accès réservé au district.'});
    try {
      const period=monthBounds(req.body?.month), [username,password]=credentials(req.body);
      const {query,store}=await connect(username,password);
      const invoices=await readOutbound(query,store,period);
      res.json(await synchronize(pool,period,invoices));
    } catch(err) {
      if (!err.status) console.error('Synchronisation des livraisons mSupply :',err.code||'erreur interne');
      res.status(err.status===401?422:err.status||500).json({ok:false,error:err.status?err.message:'Synchronisation impossible. Les livraisons précédentes sont conservées.'});
    }
  });
}
module.exports={installDeliveryMsupply,monthBounds,readOutbound,mapOutbound,catalog,reconciliation,synchronize,units};
