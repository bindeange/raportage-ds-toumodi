'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {monthBounds,readOutbound,catalog,mapOutbound,reconciliation,synchronize,installDeliveryMsupply}=require('../delivery-msupply');
const products=[{id:1,dci:'Paracétamol',code1:'001',code2:'A-1'},{id:2,dci:'Autre',code1:'002'},{id:3,dci:'Ambigu A',code1:'AMB'},{id:4,dci:'Ambigu B',code1:'AMB'}];
const sites=[{id:5,code_structure:'0200',nom_entite:'CSU Angoda'},{id:6,code_structure:'0300',nom_entite:'CSR Didiablé'}];
const cat=catalog(products,sites);
const line=(id,itemCode='001',numberOfPacks=2,packSize=3)=>({id,itemCode,itemName:'Produit',numberOfPacks,packSize});
const inv=(id,date,options={})=>({id,invoiceNumber:options.invoiceNumber||id,status:'VERIFIED',otherParty:{code:'0200',name:'CSU Angoda'},shippedDatetime:date+'T14:00:00Z',lines:{totalCount:1,nodes:[line('l'+id)]},date,...options});
const period=monthBounds('2026-12');

test('month boundaries: December, February, leap year, invalid input',()=>{
 assert.equal(period.start,'2026-12-01T00:00:00.000Z');assert.equal(period.last,'2026-12-31T23:59:59.999Z');
 assert.equal(monthBounds('2028-02').last,'2028-02-29T23:59:59.999Z');assert.equal(monthBounds('2027-02').last,'2027-02-28T23:59:59.999Z');
 assert.throws(()=>monthBounds('2026-13'));
});
test('outbound: paginate, include both endpoints, no double when delivered/received in another month',async()=>{
 const first=inv('a','2026-12-01'),last=inv('b','2026-12-31',{shippedDatetime:period.last}),previous=inv('c','2026-11-30',{deliveredDatetime:period.start});
 const fallback=inv('d','2026-12-02',{shippedDatetime:null,deliveredDatetime:'2026-12-02T10:00:00Z'});
 const draft=inv('e','2026-12-02',{status:'NEW'}),next=inv('f','2027-01-01');
 const calls=[];
 const rows=await readOutbound(async(query,v)=>{
  assert.match(query,/invoices\(storeId:/);assert.equal(v.store,'district');assert.deepEqual(v.type,['OUTBOUND_SHIPMENT']);
  const field=Object.keys(v.filter).find(x=>x!=='status');assert.deepEqual(v.filter[field],{afterOrEqualTo:period.start,beforeOrEqualTo:period.last});calls.push([field,v.page.offset]);
  const source=field==='shippedDatetime'?[first,last,draft,next]:field==='deliveredDatetime'?[last,previous,fallback]:[first];
  return {invoices:{totalCount:source.length,nodes:source.slice(v.page.offset,v.page.offset+2)}};
 },'district',period);
 assert.deepEqual(rows.map(x=>x.id),['a','b','d']);assert.equal(rows[1].date,'2026-12-31');assert.equal(calls.length,5);
 await assert.rejects(readOutbound(async()=>({invoices:{totalCount:2,nodes:[]}}),'district',period),/incomplète/);
 await assert.rejects(readOutbound(async()=>({invoices:{totalCount:1,nodes:[inv('bad','2026-12-02',{lines:{totalCount:2,nodes:[line('l1')]}})]}}),'district',period),/incomplètes/);
});
test('match actual product codes and site, sum lot quantities, flag ambiguous codes and unknown sites, do not deduplicate distinct invoices',()=>{
 const a=inv('a','2026-12-01',{lines:{totalCount:4,nodes:[line('1','001'),line('2','A-1',1,4),line('3','AMB'),line('4','ZZZ')]}});
 const b=inv('b','2026-12-01',{otherParty:{code:'not known',name:'CSR DIDIABLE'}});
 const c=inv('c','2026-12-01',{otherParty:{code:'unknown',name:'Ailleurs'}});
 const d=inv('d','2026-12-01',{lines:{totalCount:1,nodes:[line('5','001',1,10)]}});
 const {rows,issues}=mapOutbound([a,b,c,d],cat);
 assert.deepEqual(rows.map(r=>[r.invoice,r.structureCode,r.quantity]),[['a','0200',10],['b','0300',6],['d','0200',10]]);
 assert.equal(issues.length,3);assert.match(issues[0].reason,/ambigu/);assert.match(issues[1].reason,/inconnu/);assert.match(issues[2].reason,/Structure/);
 assert.equal(reconciliation(rows,[],cat).insert.length,3);
});
const legacy=(id,invoice,qty,date='2026-12-01',extra={})=>({id,code_structure:'0200',code_med:'A-1',num_facture:invoice,quantite_livree:qty,date_livraison:date,...extra});
test('reconciliation: exact reference, anonymous Excel total, mismatch, separate invoices and legacy wrong date',()=>{
 const rows=mapOutbound([inv('a','2026-12-01'),inv('b','2026-12-01')],cat).rows;
 let plan=reconciliation(rows,[legacy(1,'a',6)],cat);assert.equal(plan.covered,1);assert.equal(plan.insert[0].invoice,'b');
 plan=reconciliation(rows,[legacy(-1,'',12)],cat);assert.equal(plan.covered,2);assert.equal(plan.insert.length,0);
 plan=reconciliation(rows,[legacy(1,'a',5)],cat);assert.equal(plan.issues.length,2);assert.equal(plan.insert.length,0);
 plan=reconciliation(rows,[legacy(1,'a',6,'2026-11-30')],cat);assert.equal(plan.issues.length,2);
 plan=reconciliation(rows,[legacy(-1,'a',6,'2026-12-01',{reference_livraison:'MSUPPLY_OUT:a:1'})],cat);assert.equal(plan.insert.length,2);
});
test('admin only and invalid month cannot touch the source or database',async()=>{
 const paths={};installDeliveryMsupply({post:(p,h)=>paths[p]=h},{connect:()=>assert.fail('Unexpected DB access')});
 const res={set(){},status(s){this.statusCode=s;return this},json(value){this.value=value;}};
 const sync=paths['/api/deliveries/msupply'];await sync({clinicalActor:{role:'USER'}},res);assert.equal(res.statusCode,403);
 await sync({clinicalActor:{role:'ADMIN'},body:{month:'bad'}},res);assert.equal(res.statusCode,400);
});
test('DB transaction: failure rolls back, complete source is read before mutation',async()=>{
 const sqls=[];const client={async query(sql){sqls.push(sql);if(sql==='BEGIN'||sql==='ROLLBACK'||sql.includes('pg_advisory'))return {};if(sql.startsWith('SELECT id,dci'))return {rows:products};if(sql.startsWith('SELECT id,code_structure,nom_entite'))return{rows:sites};if(sql.startsWith('SELECT id,code_structure,code_med'))return{rows:[]};if(sql.includes('DELETE FROM'))return{};throw Error('Artificial insert failure');},release(){sqls.push('release')}};
 await assert.rejects(synchronize({connect:async()=>client},period,[inv('a','2026-12-01')]),/Artificial/);assert.equal(sqls.at(-2),'ROLLBACK');assert.equal(sqls.at(-1),'release');assert(!sqls.includes('COMMIT'));
});
