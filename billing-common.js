'use strict';
const {createHash,randomUUID}=require('node:crypto');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const uuid=v=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(v||''));
const text=(v,max=200)=>{const s=String(v??'').trim();if(s.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s))throw fail('Texte trop long ou caractères invalides.');return s};
function date(v,{future=false}={}){const s=String(v||'');if(!/^20\d\d-\d\d-\d\d$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s||!future&&s>new Date().toISOString().slice(0,10))throw fail('Date incorrecte ou future.');return s}
function scaled(v,places=2){const s=String(v??'').trim().replace(/[\s\u00a0\u202f]/g,'').replace(',','.');if(!new RegExp('^\\d+(?:\\.\\d{1,'+places+'})?$').test(s))throw fail('Montant ou quantité invalide.');const [a,b='']=s.split('.');const n=Number(a)*10**places+Number(b.padEnd(places,'0'));if(!Number.isSafeInteger(n)||n>999999999999*10**places)throw fail('Montant ou quantité hors limites.');return n}
const money=v=>scaled(v,2)/100;
const qty=v=>{const n=scaled(v,3);if(n>99999999999999)throw fail('Quantité hors limites.');return n/1000};
const round=v=>Math.round((v+Number.EPSILON)*100)/100;
const lineTotal=(quantity,price)=>{const n=(BigInt(scaled(quantity,3))*BigInt(scaled(price,2))+500n)/1000n;if(n>99999999999999n)throw fail('Montant de ligne hors limites.');return Number(n)/100};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const schema=`
CREATE TABLE IF NOT EXISTS ds_billing_documents(
 id UUID PRIMARY KEY,kind TEXT NOT NULL,entity_id BIGINT,day DATE NOT NULL,number TEXT UNIQUE NOT NULL,
 amount NUMERIC(14,2) NOT NULL,body JSONB NOT NULL,request_hash TEXT NOT NULL,actor BIGINT NOT NULL,created TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ds_district_stock_moves(
 document_id UUID NOT NULL,line_no INTEGER NOT NULL,product_id UUID NOT NULL REFERENCES inventory_products(id),
 lot TEXT NOT NULL,expiry DATE NOT NULL,quantity NUMERIC(14,3) NOT NULL,buy_price NUMERIC(14,2) NOT NULL,sale_price NUMERIC(14,2) NOT NULL,
 source_kind TEXT NOT NULL,source_ref TEXT NOT NULL,unit TEXT NOT NULL,recorded TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(document_id,line_no));
ALTER TABLE ds_district_stock_moves ADD COLUMN IF NOT EXISTS fiscal_day date;
CREATE INDEX IF NOT EXISTS ds_district_stock_product ON ds_district_stock_moves(product_id,lot,expiry);
CREATE TABLE IF NOT EXISTS ds_supplier_product_codes(code TEXT NOT NULL,program_id BIGINT NOT NULL,product_id UUID NOT NULL REFERENCES inventory_products(id),PRIMARY KEY(code,program_id));
CREATE TABLE IF NOT EXISTS ds_billing_audit(id BIGSERIAL PRIMARY KEY,document_id TEXT NOT NULL,actor BIGINT NOT NULL,action TEXT NOT NULL,data JSONB NOT NULL,recorded TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE SEQUENCE IF NOT EXISTS ds_supplier_payment_number;
REVOKE ALL ON ds_billing_documents,ds_district_stock_moves,ds_supplier_product_codes,ds_billing_audit FROM PUBLIC;
`;
const preparations=new WeakMap();
async function ensure(db){await db.query(schema)}
function initialize(pool,prepare){if(process.env.ARCHIVE_READ_ONLY==='1')return Promise.resolve().then(prepare);if(!preparations.has(pool)){const pending=Promise.resolve().then(prepare).then(()=>pool.query(require('./district-accounting').schema)).then(()=>ensure(pool)).then(()=>pool.query(require('./npsp').schema)).then(()=>pool.query(require('./billing-attachments').schema)).then(()=>pool.query(require('./fiscal-archive').schema)).catch(e=>{preparations.delete(pool);throw e});preparations.set(pool,pending)}return preparations.get(pool)}
async function audit(db,id,actor,action,data){await db.query('INSERT INTO ds_billing_audit(document_id,actor,action,data) VALUES($1,$2,$3,$4)',[id,actor,action,JSON.stringify(data)])}
function supplier(input){
 const bl=text(input.bl,60).toUpperCase(),fac=text(input.fac,60).toUpperCase();
 if(!/^BL\d{2}-[A-Z]{3}-\d{4}-\d{4,6}$/.test(bl))throw fail('N° de BL attendu : BL01-REC-2612-1055.');
 if(fac&&!/^FAC\d{4}-\d{4,6}$/.test(fac))throw fail('N° de facture attendu : FAC2612-4529.');
 if(!Array.isArray(input.lignes)||!input.lignes.length||input.lignes.length>500)throw fail('Ajoutez entre 1 et 500 lignes.');
 const dateBl=date(input.date_bl),dateFac=input.date_fac?date(input.date_fac):'';
 if(bl.split('-')[2]!==dateBl.slice(2,4)+dateBl.slice(5,7))throw fail('La date du BL diffère du mois inscrit dans son numéro.');
 if(fac&&dateFac&&fac.slice(3,7)!==dateFac.slice(2,4)+dateFac.slice(5,7))throw fail('La date de facture diffère du mois inscrit dans son numéro FAC.');
 const lignes=input.lignes.map((l,i)=>{
  const designation=text(l.designation,300),code=text(l.code,100),lot=text(l.lot,100),unite=text(l.unite,60),unite_stock=text(l.unite_stock,60);
  const quantite=qty(l.quantite),prix_achat=money(l.prix_achat),prix_vente=l.prix_vente===''||l.prix_vente==null?null:money(l.prix_vente);
  if(!designation||!code||!unite||quantite<=0)throw fail('Ligne '+(i+1)+' : code, désignation, unité et quantité positive requis.');
  const barcode=text(l.barcode,300),product_id=l.product_id?String(l.product_id):null;
  if(product_id&&!uuid(product_id))throw fail('Article sélectionné invalide.');
  return {code,designation,lot,unite,unite_stock,quantite,prix_achat,prix_vente,barcode,barcode_type:l.barcode_type==='LOT'?'LOT':'PRODUCT',product_id,peremption:l.peremption?date(l.peremption,{future:true}):'',facteur:l.facteur==null||l.facteur===''?1:qty(l.facteur)};
 });
 const brut=lignes.reduce((s,l)=>s+scaled(lineTotal(l.quantite,l.prix_achat),2),0)/100;
 if(!Number.isSafeInteger(Math.round(brut*100))||brut>999999999999)throw fail('Total de facture hors limites.');
 const declared=input.brut==null||input.brut===''?brut:money(input.brut),remise=input.remise===''||input.remise==null?null:money(input.remise),net=money(input.net);
 if(net<=0)throw fail('Montant net positif requis.');
 if(remise!=null&&remise>100)throw fail('Remise entre 0 et 100 % requise.');
 const warnings=[];
 if(Math.abs(declared-brut)>1)warnings.push('TOTAL_LIGNES');
 if(remise!==8)warnings.push('REMISE_8_ABSENTE');
 if(remise!=null&&Math.abs(Math.round(declared*(1-remise/100))-net)>1)warnings.push('TOTAL_NET');
 if(lignes.some(l=>!l.lot||!l.peremption))warnings.push('LOT_DLC_MANQUANT');
 if(lignes.some(l=>l.peremption&&l.peremption<new Date().toISOString().slice(0,10)))warnings.push('PEREMPTION');
 return {bl,fac,date_bl:date(input.date_bl),date_fac:input.date_fac?date(input.date_fac):'',val:text(input.val,100),commande:text(input.commande,100),programme:text(input.programme||'Recouvrables',100),brut:declared,brut_calcule:brut,remise,net,lignes,received:input.received===true,exception_reason:text(input.exception_reason,500),warnings};
}
async function saveSupplierCatalog(db,invoice,docId,actor){
 const program=(await db.query('SELECT id::text FROM inventory_programs WHERE lower(name)=lower($1)',[invoice.programme])).rows;
 if(program.length!==1)throw fail('Choisissez un programme du catalogue.');
 const programId=program[0].id,result=[];
 for(let i=0;i<invoice.lignes.length;i++){
  const l=invoice.lignes[i];let product;
  if(l.product_id)product=(await db.query('SELECT * FROM inventory_products WHERE id=$1 FOR UPDATE',[l.product_id])).rows[0];
  else{
   const candidates=(await db.query(`SELECT DISTINCT p.* FROM inventory_products p LEFT JOIN ds_supplier_product_codes c ON c.product_id=p.id AND c.program_id=$2
    WHERE p.program_id=$2 AND (p.cip=$1 OR c.code=$1) ORDER BY p.id`,[l.code,programId])).rows;
   if(candidates.length>1)throw fail('Code '+l.code+' : plusieurs articles possibles, choisissez la DCI.',409);
   product=candidates[0];
  }
  if(l.product_id&&!product)throw fail('Article introuvable.',409);
  if(product&&String(product.program_id)!==String(programId))throw fail('Le programme de l’article sélectionné diffère.',409);
  if(!product){
   if(l.facteur!==1&&!l.unite_stock)throw fail('Indiquez l’unité du catalogue pour convertir le conditionnement du nouvel article.');
   if(l.prix_vente==null)throw fail('Indiquez le prix de vente du nouvel article '+l.designation+'.');
   product=(await db.query(`INSERT INTO inventory_products(id,name,unit,program_id,cip,unit_price_fcfa,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,[randomUUID(),l.designation,l.unite_stock||l.unite,programId,l.code,l.prix_vente,actor])).rows[0];
  }
  const unit=String(product.unit||'').trim();
  if(unit.toLowerCase()!==l.unite.toLowerCase()&&(!l.facteur||l.facteur===1))throw fail('Unité différente pour '+l.designation+' : indiquez le facteur de conversion.');
  if(l.facteur<=0)throw fail('Facteur de conversion positif requis.');
  const mapped=(await db.query('SELECT product_id::text FROM ds_supplier_product_codes WHERE code=$1 AND program_id=$2',[l.code,programId])).rows[0];
  if(mapped&&mapped.product_id!==product.id)throw fail('Ce code fournisseur appartient déjà à une autre DCI.',409);
  await db.query('INSERT INTO ds_supplier_product_codes VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[l.code,programId,product.id]);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['billing-stock:'+product.id]);
  const oldLot=(await db.query('SELECT expiry_date::text AS expiry FROM inventory_product_lots WHERE product_id=$1 AND lot_number=$2',[product.id,l.lot])).rows[0];
  if(oldLot?.expiry&&oldLot.expiry!==l.peremption)throw fail('Le lot '+l.lot+' existe avec une autre péremption.',409);
  const lotSaved=await db.query('INSERT INTO inventory_product_lots(product_id,lot_number,expiry_date,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(product_id,lot_number) DO UPDATE SET expiry_date=COALESCE(inventory_product_lots.expiry_date,EXCLUDED.expiry_date) WHERE inventory_product_lots.expiry_date IS NULL OR inventory_product_lots.expiry_date=EXCLUDED.expiry_date RETURNING product_id',[product.id,l.lot,l.peremption,actor]);
  if(!lotSaved.rowCount)throw fail('Le lot vient d’être modifié avec une autre péremption. Actualisez.',409);
  if(l.barcode){
   const old=(await db.query('SELECT product_id::text,barcode_type,lot_number FROM inventory_barcodes WHERE barcode=$1',[l.barcode])).rows[0];
   if(old&&(old.product_id!==product.id||old.barcode_type!==l.barcode_type||old.barcode_type==='LOT'&&old.lot_number!==l.lot))throw fail('Code-barres déjà associé à un autre article ou lot.',409);
   await db.query(`INSERT INTO inventory_barcodes(barcode,product_id,barcode_type,lot_number,expiry_date,updated_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[l.barcode,product.id,l.barcode_type,l.barcode_type==='LOT'?l.lot:null,l.barcode_type==='LOT'?l.peremption:null,actor]);
   const bound=(await db.query('SELECT product_id::text,barcode_type,lot_number,expiry_date::text AS expiry FROM inventory_barcodes WHERE barcode=$1',[l.barcode])).rows[0];
   if(!bound||bound.product_id!==product.id||bound.barcode_type!==l.barcode_type||l.barcode_type==='LOT'&&(bound.lot_number!==l.lot||bound.expiry&&bound.expiry!==l.peremption))throw fail('Le code-barres a changé d’association. Actualisez avant de valider.',409);
  }
  const sale=l.prix_vente==null?Number(product.unit_price_fcfa):l.prix_vente;
  if(l.prix_vente!=null)await db.query('UPDATE inventory_products SET unit_price_fcfa=$2,updated_by=$3,updated_at=now() WHERE id=$1',[product.id,sale,actor]);
  const quantity=qty((Math.round(l.quantite*l.facteur*1000)/1000).toFixed(3)),purchase=round(l.prix_achat*(1-(invoice.remise||0)/100)/l.facteur);
  if(invoice.received)await db.query(`INSERT INTO ds_district_stock_moves(document_id,line_no,product_id,lot,expiry,quantity,buy_price,sale_price,source_kind,source_ref,unit,fiscal_day) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'NPSP',$9,$10,$11)`,[docId,i,product.id,l.lot,l.peremption,quantity,purchase,sale,invoice.bl,unit||l.unite,invoice.date_bl]);
  result.push({...l,product_id:product.id,quantity_stock:quantity,unit_stock:unit||l.unite,buy_price_stock:purchase,prix_vente:sale});
 }
 return result;
}
module.exports={fail,uuid,text,date,money,qty,scaled,round,lineTotal,hash,ensure,initialize,audit,supplier,saveSupplierCatalog};
