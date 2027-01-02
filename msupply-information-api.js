'use strict';

// Read-only mSupply extracts for the District "Informations" page.
// mSupply may return the full store catalogue; only codes and structures present
// in the Rapportage database are returned to the browser.
const endpoint = 'https://ci-web.msupply.org/graphql';
const defaultStore = '51D5E6E0858F994EAC2EA2BA9CF50574';

const loginQuery = `query ($username: String!, $password: String!) {
  authToken(username: $username, password: $password) {
    ... on AuthToken { token user { stores { nodes { id } } } }
  }
}`;
const stockQuery = `query ($store: String!, $page: PaginationInput) {
  stockLines(storeId: $store, page: $page, sort: [{key: itemCode, desc: false}]) {
    ... on StockLineConnector {
      totalCount
      nodes { id batch packSize availableNumberOfPacks totalNumberOfPacks expiryDate onHold item { id code name unitName } }
    }
  }
}`;
const latestInventoryQuery = `query ($store: String!, $page: PaginationInput) {
  stocktakes(storeId: $store, page: $page,
    filter: {status: {equalTo: FINALISED}},
    sort: [{key: finalisedDatetime, desc: true}, {key: stocktakeNumber, desc: true}]) {
    ... on StocktakeConnector { totalCount nodes { id stocktakeNumber finalisedDatetime stocktakeDate status } }
  }
}`;
const inventoryLinesQuery = `query ($store: String!, $id: String!, $page: PaginationInput) {
  stocktakeLines(storeId: $store, stocktakeId: $id, page: $page) {
    ... on StocktakeLineConnector {
      totalCount
      nodes { id batch expiryDate packSize countedNumberOfPacks item { id code name unitName } }
    }
  }
}`;
const movementQuery = `query ($store: String!, $page: PaginationInput, $filter: InvoiceFilterInput, $type: [InvoiceTypeInput!]) {
  invoices(storeId: $store, page: $page, filter: $filter, type: $type) {
    ... on InvoiceConnector {
      totalCount
      nodes {
        id invoiceNumber otherPartyName status createdDatetime deliveredDatetime receivedDatetime
        otherParty(storeId: $store) { code name }
        lines {
          totalCount
          nodes {
            id itemCode itemName numberOfPacks packSize shippedNumberOfPacks receivedNumberOfPacks
            item { code name unitName }
          }
        }
      }
    }
  }
}`;

function fail(message, status = 400) { return Object.assign(new Error(message), { status }); }
function bounds(month) {
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw fail('Sélectionnez un mois valide.');
  const [year, m] = month.split('-').map(Number);
  return { start: month + '-01T00:00:00.000Z', end: new Date(Date.UTC(year, m, 1)).toISOString() };
}
function credentials(body) {
  const { username, password } = body || {};
  if (typeof username !== 'string' || !username.trim() || username.length > 200 ||
      typeof password !== 'string' || !password || password.length > 512) throw fail('Saisissez vos accès mSupply.');
  return [username.trim(), password];
}
async function graph(query, variables, token, signal) {
  let response;
  try {
    response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ query, variables }) });
  } catch (_) { throw fail('mSupply ne répond pas. Réessayez.', 502); }
  if (!response.ok) throw fail('mSupply ne répond pas (HTTP ' + response.status + ').', 502);
  const data = await response.json().catch(() => null);
  if (!data || data.errors?.length || !data.data) {
    const operation = query.match(/(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] || 'GraphQL';
    const detail = Array.isArray(data?.errors)
      ? data.errors.map(error => String(error?.message || '')).filter(Boolean).join('; ').slice(0, 300)
      : '';
    const safeDetail = detail.replace(/(password|token|authorization)\s*[:=]\s*[^,; ]+/gi, '$1=[masqué]');
    console.error('mSupply GraphQL refusal:', operation, safeDetail || 'no details');
    throw fail(safeDetail
      ? 'mSupply a refusé la requête ' + operation + ' : ' + safeDetail
      : 'mSupply a refusé la requête ' + operation + '.', 502);
  }
  return data.data;
}
const configuredStore = () => process.env.MSUPPLY_STORE_ID || defaultStore;
async function connect(username, password) {
  const store = configuredStore();
  const signal = AbortSignal.timeout(75000);
  const { authToken } = await graph(loginQuery, { username, password }, null, signal);
  if (!authToken?.token) throw fail('Identifiants mSupply refusés.', 401);
  if (!authToken.user?.stores?.nodes?.some(s => s.id === store)) throw fail('Ce compte n’a pas accès au magasin du district.', 403);
  return { store, signal, query: (q, v) => graph(q, v, authToken.token, signal) };
}
async function collectPages(query, variables, field, key, onProgress) {
  const rows = [];
  let total;
  do {
    const data = await query(key, { ...variables, page: { first: 100, offset: rows.length } });
    const page = data[field];
    total ??= page?.totalCount;
    if (!Number.isInteger(total) || total < 0 || page?.totalCount !== total ||
        !Array.isArray(page.nodes) || rows.length + page.nodes.length > total ||
        (!page.nodes.length && rows.length < total)) throw fail('mSupply a renvoyé une liste incomplète. Relancez la synchronisation.', 502);
    rows.push(...page.nodes);
    onProgress?.(rows.length, total);
  } while (rows.length < total);
  return rows;
}
function codeOf(line) { return String(line?.itemCode || line?.item?.code || ''); }
function normaliseStructure(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
const programs=['PNLP','PNLS ARV-IO','PNLS-TRC','PNN','PNSME'];
const programOf=value=>{
    const name=normaliseStructure(value);
    return programs.find(program=>{
      const key=normaliseStructure(program);
      return name===key||name.startsWith(key+' ')||
       (program==='PNSME'&&/^psme(?: |$)/.test(name))||
       (program==='PNLS ARV-IO'&&/\barv\s+io\b/.test(name))||
       (program==='PNLS-TRC'&&/\btrc\b/.test(name));
    });
  };
const programKey=value=>normaliseStructure(programOf(value)||value);
function qtyUnits(line, packsField) {
  const packs = line?.[packsField];
  const size = Number(line?.packSize);
  return Number.isFinite(packs) && Number.isFinite(size) && packs >= 0 && size > 0 ? packs * size : null;
}
function validExpiryDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))?value:null;
}

function shiftDateMonths(date, months) {
  const [year, month, day] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

function analyseInventoryLots(row, cmm, today = new Date().toISOString().slice(0, 10)) {
  if (!row.counted || !Array.isArray(row.inventoryLots)) return [];
  const conditioning = Math.max(1, Math.ceil(Number(row.conditioningMonths) || 1));
  const lots = row.inventoryLots.map(lot => {
    const expiry = lot.expiryDate;
    const useByDate = expiry && conditioning > 1 ? shiftDateMonths(expiry, -conditioning) : expiry;
    const transferDate = expiry ? shiftDateMonths(expiry, -4) : null;
    return { ...lot, useByDate, transferDate };
  }).sort((a, b) => (a.useByDate || '9999').localeCompare(b.useByDate || '9999'));
  let cumulativeQuantity = 0;
  return lots.map(lot => {
    cumulativeQuantity += lot.quantity;
    const monthsToUse = cmm > 0 ? cumulativeQuantity / cmm : null;
    const availableDays = lot.useByDate && row.inventoryDate
      ? (Date.parse(lot.useByDate) - Date.parse(row.inventoryDate)) / 86400000 : null;
    const expiryRisk = availableDays != null && monthsToUse != null && monthsToUse * 30.4375 > availableDays;
    let alert = '';
    if (!lot.expiryDate) alert = 'Péremption non renseignée';
    else if (row.inventoryDate >= lot.expiryDate) alert = 'Périmé à la date du relevé · lot à retirer du stock';
    else if (today >= lot.expiryDate) alert = 'Lot périmé · à retirer du stock';
    else if (today >= lot.useByDate) alert = 'Date limite liée au conditionnement atteinte';
    else if (today >= lot.transferDate) alert = 'Transfert à rechercher';
    if (expiryRisk && today < lot.useByDate) alert = [alert, 'Risque de péremption'].filter(Boolean).join(' · ');
    if (lot.expiryDate && monthsToUse == null) alert = [alert, 'Prévision impossible sans CMM positive'].filter(Boolean).join(' · ');
    return { ...lot, monthsToUse, alert };
  });
}

async function readCatalog(pool) {
  const [meds, structures] = await Promise.all([
    pool.query(`SELECT m.id::text AS id, m.dci AS name, m.unite_comptage AS unit,
        f.nom_famille AS program,
        CASE WHEN cmm_import.total IS NOT NULL THEN cmm_import.total WHEN COALESCE(m.cmm_theorique,0)<>0 THEN m.cmm_theorique ELSE NULL END::numeric AS cmm,
        COALESCE(ip.mois_conditionnement,1)::numeric AS conditioning_months,
        ARRAY_REMOVE(ARRAY[m.code1,m.code2,m.code3,m.code4,m.code5], NULL) AS codes
      FROM medicaments m LEFT JOIN familles f ON f.id=m.famille_id
      LEFT JOIN inventory_products ip ON ip.source_medicament_id=m.id
      LEFT JOIN LATERAL (
        SELECT SUM(cs.valeur_cmm_theorique)::numeric AS total
        FROM cmm_structures cs
        JOIN entites e ON e.code_structure=cs.code_structure AND e.role='USER'
        WHERE cs.medicament_id=m.id
      ) cmm_import ON TRUE
      WHERE COALESCE(m.dci,'')<>''`),
    pool.query(`SELECT id::text, nom_entite AS name, code_structure AS code
      FROM entites WHERE role='USER'`)
  ]);
  const byCode = new Map();
  for (const med of meds.rows) for (const code of med.codes || []) if (code) byCode.set(String(code), med);
  const byStructure = new Map();
  for (const structure of structures.rows) {
    for (const key of [structure.code, structure.name]) {
      const normalised = normaliseStructure(key);
      if (normalised) byStructure.set(normalised, structure.name);
    }
  }
  return { byCode, byStructure, medications: meds.rows };
}
async function addProductDetails(pool,data){
  const {medications}=await readCatalog(pool);
  const {rows}=await pool.query('SELECT * FROM msupply_product_details');
  const catalog=new Map(medications.map(med=>[String(med.id),med]));
  const settings=new Map(rows.map(row=>[row.medicament_id,row]));
  const effectiveProgram=med=>settings.get(String(med.id))?.program_override||med.program;
  const groups=new Map();
  for(const [id,med] of catalog){
    const group=settings.get(id)?.equivalence,unit=normaliseStructure(settings.get(String(med.id))?.unit_override || med.unit);
    if(!group||!unit||med.cmm==null)continue;
    const key=JSON.stringify([group,programKey(effectiveProgram(med)),unit]);
    if(!groups.has(key))groups.set(key,new Set());
    groups.get(key).add(Number(med.cmm));
  }
  const products=[...catalog].map(([id,med])=>{
    const details=settings.get(id)||{}, own=med.cmm==null?null:Number(med.cmm);
    const candidates=groups.get(JSON.stringify([details.equivalence,programKey(effectiveProgram(med)),normaliseStructure(settings.get(String(med.id))?.unit_override || med.unit)]));
    const unit=details.unit_override||med.unit;
    const donor=catalog.get(details.cmm_donor_id);
    const donorUnit=donor&&(settings.get(String(donor.id))?.unit_override||donor.unit);
    const unitsPerKit=details.cmm_units_per_kit==null?null:Number(details.cmm_units_per_kit);
    const sameUnit=normaliseStructure(unit)&&normaliseStructure(unit)===normaliseStructure(donorUnit);
    const donorCmm=donor?.cmm!=null&&(unitsPerKit!=null||sameUnit)?Number(donor.cmm)*(unitsPerKit??1):null;
    const donorName=donor&&(settings.get(String(donor.id))?.dci_override||donor.name);
    const donorSource=unitsPerKit==null?'CMM de '+donorName:
      'CMM de '+donorName+' × '+unitsPerKit+' '+unit+' par '+donorUnit;
    const cmm=own??(details.cmm_donor_id ? donorCmm : candidates?.size===1 ? [...candidates][0] : null);
    return {id,name:details.dci_override||med.name,unit,program:programOf(effectiveProgram(med))||effectiveProgram(med),cmm,
     codes:med.codes,ownCmm:own,donorId:details.cmm_donor_id||'',unitsPerKit,
     cmmSource:own!=null?'CMM du produit':cmm!=null?(donor?donorSource:'CMM du groupe interchangeable'):details.cmm_donor_id?'CMM du produit lié indisponible':candidates?.size>1?'CMM différentes dans le groupe':'CMM manquante',
     presentation:details.presentation||'',conditionnement:details.conditionnement||'',equivalence:details.equivalence||'',
     conditioningMonths:Number(med.conditioning_months||1)};
  });
  if(!data)return products;
  const byId=new Map(products.map(product=>[product.id,product]));
  const enrich=row=>{
    const product=byId.get(String(row.id));
    if(!product)return row;
    const {presentation,conditionnement,equivalence,name,unit}=product;
    const cmm=product.cmm??1;
    const cmmSource=product.cmm==null?'CMM par défaut (1)':product.cmmSource;
    return {...row,inventoryLotStatus:analyseInventoryLots(row,cmm),
     stockLotStatus:analyseInventoryLots({
       counted:row.available,inventoryLots:row.stockLots,inventoryDate:data.refreshedAt?.slice(0,10),
       conditioningMonths:row.conditioningMonths
     },cmm),cmm,cmmSource,presentation,conditionnement,equivalence,name,unit:unit||row.unit,program:programOf(effectiveProgram(catalog.get(String(row.id))))||settings.get(String(row.id))?.program_override||row.program,
     coverageMonths:cmm>0?row.usable/cmm:null,inventoryCoverageMonths:cmm>0&&row.counted!=null?row.counted/cmm:null};
  };
  const stock=(data.stock||[]).map(enrich);
  const inventoryLines=(data.inventoryLines||[]).map(enrich);
  const inventoried=new Set(inventoryLines.map(row=>String(row.id)));
  const referenceDate=data.inventory?.stocktakeDate||data.inventory?.finalisedDatetime;
  const dates=new Map((data.programDates||[]).map(row=>[programKey(row.program),row.date]));
  if(referenceDate){
    for(const row of stock){
      if(row.cmm<=1||inventoried.has(String(row.id)))continue;
      const key=programKey(row.program);
      const inventoryDate=dates.has(key)?dates.get(key):referenceDate.slice(0,10);
      if(inventoryDate)inventoryLines.push({...row,counted:0,inventoryDate,inventoryCoverageMonths:0,inventoryLotStatus:[]});
    }
  }
  const presence=new Map((data.inventoryPresence||[]).map(({id,date,quantity})=>[JSON.stringify([date,String(id)]),quantity]));
  for(const row of inventoryLines){
    const key=JSON.stringify([row.inventoryDate,String(row.id)]);
    if(presence.has(key)||row.counted<=0)continue;
    const lots=row.inventoryLots||[];
    const quantity=lots.length?lots.reduce((sum,lot)=>sum+(!lot.expiryDate||lot.expiryDate>row.inventoryDate?lot.quantity:0),0):row.counted;
    presence.set(key,quantity);
  }
  const links=new Map();
  const groupMembers=new Map();
  for(const product of products){
    if(product.donorId&&byId.has(product.donorId)){
      if(!links.has(product.id))links.set(product.id,new Set());
      if(!links.has(product.donorId))links.set(product.donorId,new Set());
      links.get(product.id).add(product.donorId);
      links.get(product.donorId).add(product.id);
    }
    if(product.equivalence&&product.unit){
      const key=JSON.stringify([product.equivalence,programKey(product.program),normaliseStructure(product.unit)]);
      if(!groupMembers.has(key))groupMembers.set(key,[]);
      groupMembers.get(key).push(product.id);
    }
  }
  for(const row of inventoryLines){
    if(row.counted>0||row.cmm<=1)continue;
    const id=String(row.id),product=byId.get(id);
    const groupKey=JSON.stringify([product?.equivalence,programKey(product?.program),normaliseStructure(product?.unit)]);
    const equivalents=[...(links.get(id)||[]),...(groupMembers.get(groupKey)||[])];
    const equivalent=equivalents.find(candidate=>candidate!==id&&presence.get(JSON.stringify([row.inventoryDate,candidate]))>0);
    if(equivalent)row.inventoryEquivalent=byId.get(equivalent)?.name;
  }
  inventoryLines.sort((a,b)=>a.program.localeCompare(b.program,'fr')||a.name.localeCompare(b.name,'fr'));
  return {...data,stock,inventoryLines};
}
async function readMovements(query, store, period, type, statuses, dateField) {
  const filter = {
    status: { equalAny: statuses },
    [dateField]: { afterOrEqualTo: period.start, beforeOrEqualTo: new Date(Date.parse(period.end) - 1).toISOString() }
  };
  const invoices = await collectPages(query, { store, filter, type }, 'invoices', movementQuery);
  return invoices;
}
async function readDistrict(pool, username, password, month, correctedPrograms=new Map()) {
  const period = bounds(month);
  const { byCode, byStructure } = await readCatalog(pool);
  const { store, query } = await connect(username, password);
  const today = new Date().toISOString().slice(0, 10);

  const rawStock = await collectPages(query, { store }, 'stockLines', stockQuery);
  const usable = new Map(), available = new Map(), stockLots = new Map();
  for (const line of rawStock) {
    const code = codeOf(line), med = byCode.get(code);
    if (!med || !line.item?.id || !line.id) continue;
    const units = qtyUnits(line, 'availableNumberOfPacks');
    if (units == null) throw fail('Quantité ou conditionnement de stock mSupply invalide.', 502);
    available.set(med.id,(available.get(med.id)||0)+units);
    const expiryDate=validExpiryDate(line.expiryDate);
    if(units>0&&expiryDate){
      const lots=stockLots.get(med.id)||[];
      lots.push({batch:String(line.batch||'').trim(),expiryDate,quantity:units});
      stockLots.set(med.id,lots);
    }
    if(line.onHold||(expiryDate&&expiryDate<=today))continue;
    const row = usable.get(med.id) || { id: med.id, code, name: med.name, unit: med.unit || line.item.unitName || '', program: med.program || 'Non classé', cmm: med.cmm == null ? null : Number(med.cmm), conditioningMonths: Number(med.conditioning_months || 1), quantity: 0, nearestExpiry: null };
    row.quantity += units;
    if (units > 0 && line.expiryDate && (!row.nearestExpiry || line.expiryDate < row.nearestExpiry)) row.nearestExpiry = line.expiryDate;
    usable.set(med.id, row);
  }

  const headers=await collectPages(query,{store},'stocktakes',latestInventoryQuery);
  const byDate=new Map();
  let inventoryLineCount=0,inventoryMatchedLines=0,inventoryCountedLines=0;
  for(const inv of headers){
    const date=String(inv.stocktakeDate||inv.finalisedDatetime||'').slice(0,10);
    if(!date.startsWith(month+'-')||!inv.id||inv.status!=='FINALISED')continue;
    const rows=await collectPages(query,{store,id:inv.id},'stocktakeLines',inventoryLinesQuery);
    const entry=byDate.get(date)||{programs:new Set(),items:new Map(),inventory:inv};
    byDate.set(date,entry);
    inventoryLineCount+=rows.length;
    const items=new Map();
    for(const line of rows){
      const med=byCode.get(codeOf(line));
      if(!med||!line.item?.id)continue;
      inventoryMatchedLines++;
      const units=qtyUnits(line,'countedNumberOfPacks');
      if(units==null)continue;
      inventoryCountedLines++;
      const program=programOf(correctedPrograms.get(med.id)||med.program);
      if(program)entry.programs.add(program);
      const item=items.get(med.id)||{quantity:0,lots:new Map()};
      item.quantity+=units;
      if(units>0){
        const batch=String(line.batch||'').trim();
        const expiryDate=validExpiryDate(line.expiryDate);
        const key=JSON.stringify([batch,expiryDate]);
        const lot=item.lots.get(key)||{batch,expiryDate,quantity:0};
        lot.quantity+=units;
        item.lots.set(key,lot);
      }
      items.set(med.id,item);
    }
    for(const [id,item] of items){
      if(!entry.items.has(id))entry.items.set(id,{quantity:item.quantity,lots:[...item.lots.values()],date,number:inv.stocktakeNumber});
    }
  }
  const dates=[...byDate.keys()].sort().reverse();
  const commonDate=dates.find(date=>programs.every(program=>byDate.get(date).programs.has(program)))||null;
  const programDates=programs.map(program=>({program,date:commonDate||dates.find(date=>byDate.get(date).programs.has(program))||null}));
  const selectedDates=new Map(programDates.map(row=>[row.program,row.date]));
  const counted=new Map();
  for(const med of byCode.values()){
    const program=programOf(correctedPrograms.get(med.id)||med.program),date=program?selectedDates.get(program):commonDate||dates[0];
    const item=byDate.get(date)?.items.get(med.id);
    if(item)counted.set(med.id,item);
  }
  const inventory=byDate.get(commonDate||dates[0])?.inventory||null;

  const inbound = await readMovements(query, store, period,
    ['INBOUND_SHIPMENT', 'INBOUND_SHIPMENT_EXTERNAL'], ['RECEIVED', 'VERIFIED'], 'receivedDatetime');
  const outbound = await readMovements(query, store, period,
    ['OUTBOUND_SHIPMENT'], ['RECEIVED', 'VERIFIED'], 'receivedDatetime');

  const movementRows = (invoices, inboundMode) => invoices.flatMap(invoice => {
    const structureCode = String(invoice.otherParty?.code || '');
    const structureName = [invoice.otherParty?.name, invoice.otherPartyName, structureCode]
      .map(normaliseStructure).map(key => byStructure.get(key)).find(Boolean);
    if (!inboundMode && !structureName) return [];
    if (!Array.isArray(invoice.lines?.nodes) || invoice.lines.nodes.length !== invoice.lines.totalCount) {
      throw fail('Les lignes d’une livraison mSupply sont incomplètes.', 502);
    }
    return invoice.lines.nodes.flatMap(line => {
      const code = codeOf(line), med = byCode.get(code);
      if (!med) return [];
      const quantity = qtyUnits(line, inboundMode ? 'numberOfPacks' : 'receivedNumberOfPacks') ??
        qtyUnits(line, 'shippedNumberOfPacks') ?? qtyUnits(line, 'numberOfPacks');
      if (quantity == null) throw fail('Quantité d’une livraison mSupply invalide.', 502);
      return [{
        date: inboundMode ? invoice.receivedDatetime : invoice.deliveredDatetime,
        receivedAt: inboundMode ? invoice.receivedDatetime : invoice.receivedDatetime,
        reference: invoice.invoiceNumber ?? '',
        structure: inboundMode ? (invoice.otherPartyName || 'Fournisseur non renseigné') : structureName,
        structureCode: inboundMode ? structureCode : structureCode,
        code, name: med.name, program: med.program || 'Non classé',
        unit: med.unit || line.item?.unitName || '', quantity, status: invoice.status
      }];
    });
  });

  const stockRows = [...new Map([...byCode.entries()].map(([code, med]) => {
    const key = med.id;
    return [key, {
      id: med.id, code, name: med.name, unit: med.unit || '', program: med.program || 'Non classé',
      available: available.get(key) ?? 0,
      stockLots:stockLots.get(key)??[],
      usable: usable.get(key)?.quantity ?? 0,
      cmm: med.cmm == null ? null : Number(med.cmm),
      conditioningMonths: Number(med.conditioning_months || 1),
      coverageMonths: med.cmm != null && Number(med.cmm) > 0 ? (usable.get(key)?.quantity ?? 0) / Number(med.cmm) : null,
      nearestExpiry: usable.get(key)?.nearestExpiry ?? null,
      counted: counted.get(key)?.quantity ?? null,
      inventoryLots: counted.get(key)?.lots ?? null,
      inventoryDate: counted.get(key)?.date ?? null,
      inventoryNumber: counted.get(key)?.number ?? null
    }];
  })).values()].sort((a,b) => a.program.localeCompare(b.program,'fr') || a.name.localeCompare(b.name,'fr'));

  const inboundRows = movementRows(inbound, true);
  const deliveryRows = movementRows(outbound, false);
  const inventoryRows = inventory ? stockRows.filter(row => row.counted != null) : [];
  return {
    refreshedAt: new Date().toISOString(), period: month, inventory, commonDate, programDates,
    inventoryPresence:[...byDate].flatMap(([date,entry])=>[...entry.items].flatMap(([id,item])=>{
      const quantity=item.lots.reduce((sum,lot)=>sum+(!lot.expiryDate||lot.expiryDate>date?lot.quantity:0),0);
      return quantity>0?[{id,date,quantity}]:[];
    })),
    diagnostics: {
      inventoryLineCount: inventory ? inventoryLineCount : 0,
      inventoryMatchedLines: inventory ? inventoryMatchedLines : 0,
      inventoryCountedLines: inventory ? inventoryCountedLines : 0,
      inboundInvoiceCount: inbound.length,
      inboundMatchedLines: inboundRows.length,
      outboundInvoiceCount: outbound.length,
      outboundMatchedLines: deliveryRows.length,
      managedMedicineCodeCount: byCode.size,
      managedStructureCount: byStructure.size
    },
    stock: stockRows, inventoryLines: inventoryRows, inbound: inboundRows, deliveries: deliveryRows
  };
}
function installMsupplyInformation(app, pool) {
  let cacheReady;
  function prepareCache(){
    cacheReady ??= pool.query(`CREATE TABLE IF NOT EXISTS msupply_district_snapshots (
      month text PRIMARY KEY, payload jsonb NOT NULL
    );
    CREATE TABLE IF NOT EXISTS msupply_product_details (
      medicament_id text PRIMARY KEY,presentation text NOT NULL,conditionnement text NOT NULL,equivalence text NOT NULL
    );
    ALTER TABLE msupply_product_details
      ADD COLUMN IF NOT EXISTS dci_override text,
      ADD COLUMN IF NOT EXISTS program_override text,
      ADD COLUMN IF NOT EXISTS unit_override text,
      ADD COLUMN IF NOT EXISTS cmm_donor_id text,
      ADD COLUMN IF NOT EXISTS cmm_units_per_kit integer CHECK (cmm_units_per_kit > 0)`).catch(error=>{cacheReady=undefined;throw error;});
    return cacheReady;
  }
  async function productDetails(req,res){
    res.set('Cache-Control','no-store');
    if(req.clinicalActor?.role!=='ADMIN')return res.status(403).json({ok:false,error:'Accès réservé au District.'});
    try{
      await prepareCache();
      if(req.method==='POST'){
        const {id,presentation,conditionnement,equivalence,dci='',program='',unit='',donorId='',unitsPerKit=null}=req.body||{};
        if(typeof id!=='string'||![presentation,conditionnement,equivalence,dci,program,unit,donorId].every(value=>typeof value==='string'&&value.length<=160)){
          throw fail('Vérifiez les informations du produit.');
        }
        if(!(await pool.query('SELECT 1 FROM medicaments WHERE id::text=$1',[id])).rowCount)throw fail('Produit introuvable.',404);
        if(unitsPerKit!==null&&(!donorId||!Number.isSafeInteger(unitsPerKit)||unitsPerKit<1||unitsPerKit>2147483647)){
          throw fail('Indiquez un nombre entier positif d’unités du composant par kit.');
        }
        if(donorId&&(donorId===id||!(await pool.query('SELECT 1 FROM medicaments WHERE id::text=$1',[donorId])).rowCount)){
          throw fail('Choisissez un autre produit du catalogue.');
        }
        await pool.query(`INSERT INTO msupply_product_details
          (medicament_id,presentation,conditionnement,equivalence,dci_override,program_override,unit_override,cmm_donor_id,cmm_units_per_kit)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT(medicament_id) DO UPDATE SET presentation=EXCLUDED.presentation,
           conditionnement=EXCLUDED.conditionnement,equivalence=EXCLUDED.equivalence,
           dci_override=EXCLUDED.dci_override,program_override=EXCLUDED.program_override,
           unit_override=EXCLUDED.unit_override,cmm_donor_id=EXCLUDED.cmm_donor_id,cmm_units_per_kit=EXCLUDED.cmm_units_per_kit`,
         [id,presentation.trim(),conditionnement.trim(),normaliseStructure(equivalence),
          dci.trim(),programOf(program)||program.trim(),unit.trim(),donorId,unitsPerKit]);
      }
      res.json({ok:true,products:await addProductDetails(pool,null)});
    }catch(error){res.status(error.status||500).json({ok:false,error:error.status?error.message:'Enregistrement ou lecture des produits impossible.'});}
  }
  app.get('/api/stock-information/products',productDetails);
  app.post('/api/stock-information/products',productDetails);
  app.get('/api/stock-information/district-full',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(req.clinicalActor?.role!=='ADMIN')return res.status(403).json({ok:false,error:'Accès réservé au District.'});
    try{
      const month=req.query.month;
      bounds(month);
      await prepareCache();
      const {rows}=await pool.query('SELECT payload FROM msupply_district_snapshots WHERE month=$1',[month]);
      res.json({ok:true,snapshot:rows[0]?await addProductDetails(pool,rows[0].payload):null});
    }catch(error){res.status(error.status||500).json({ok:false,error:error.status?error.message:'Lecture de la sauvegarde mSupply impossible.'});}
  });
  app.post('/api/stock-information/district-full', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.clinicalActor?.role !== 'ADMIN') return res.status(403).json({ ok: false, error: 'Accès réservé au District.' });
    try {
      const [username, password] = credentials(req.body);
      await prepareCache();
      const {rows}=await pool.query("SELECT medicament_id,program_override FROM msupply_product_details WHERE program_override<>''");
      const correctedPrograms=new Map(rows.map(row=>[row.medicament_id,row.program_override]));
      const data = await readDistrict(pool, username, password, req.body?.month, correctedPrograms);
      await pool.query(`INSERT INTO msupply_district_snapshots(month,payload) VALUES($1,$2)
       ON CONFLICT(month) DO UPDATE SET payload=EXCLUDED.payload
       WHERE (EXCLUDED.payload->>'refreshedAt') > (msupply_district_snapshots.payload->>'refreshedAt')`,[data.period,JSON.stringify(data)]);
      res.json({ ok: true, ...await addProductDetails(pool,data) });
    } catch (err) {
      if (!err.status) console.error('Informations mSupply : erreur de lecture', err.code || 'inconnue');
      res.status(err.status || 500).json({ ok: false, error: err.status ? err.message : 'Lecture mSupply impossible.' });
    }
  });
}
module.exports = { installMsupplyInformation, readDistrict, connect, collectPages, credentials, configuredStore };


