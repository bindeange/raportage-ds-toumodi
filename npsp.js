// Saisie des factures / BL NPSP, avec lecture facultative du scan par une IA.
const schema=`CREATE TABLE IF NOT EXISTS ds_npsp(bl TEXT PRIMARY KEY, data JSONB NOT NULL, actor BIGINT, saved TIMESTAMPTZ NOT NULL DEFAULT now());`;
const fail=(m,status=400)=>Object.assign(Error(m),{status});
const PROMPT='Lis ce bon de livraison NPSP. Réponds uniquement en JSON : {"bl":"","fac":"","val":"","commande":"","date_bl":"AAAA-MM-JJ","programme":"","brut":0,"remise":0,"net":0,"lignes":[{"code":"","designation":"","lot":"","peremption":"AAAA-MM-JJ","quantite":0,"unite":"","prix_achat":0}]}. prix_achat = P. Brut. Laisse vide ce qui est illisible, n’invente rien.';
async function read(body){
 const key=String(process.env.ANTHROPIC_API_KEY||body.key||'').trim();
 if(!key)throw fail('Saisissez une clé API, ou définissez ANTHROPIC_API_KEY sur le serveur.');
 if(!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(body.type))throw fail('Choisissez un PDF ou une image.');
 const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({model:'claude-sonnet-5-6',max_tokens:8000,messages:[{role:'user',content:[{type:body.type==='application/pdf'?'document':'image',source:{type:'base64',media_type:body.type,data:body.data}},{type:'text',text:PROMPT}]}]})});
 if(!r.ok)throw fail('L’IA a refusé la demande (code '+r.status+'). Vérifiez la clé et le crédit.',502);
 const text=((await r.json()).content||[]).map(c=>c.text||'').join('');
 try{return JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1))}catch{throw fail('Réponse de l’IA illisible. Saisissez à la main.',502)}
}
function install(app,base,{pool,prepare}){
 let ready;
 const run=fn=>async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   if(req.clinicalActor?.role!=='ADMIN')throw fail('Accès réservé au district.',403);
   await prepare();await(ready||=pool.query(schema).catch(e=>{ready=null;throw e}));
   res.json({ok:true,...await fn(req)});
  }catch(e){
   if(!e.status)console.error('NPSP',e.code,e.message);
   res.status(e.status||500).json({ok:false,error:e.status?e.message:'Service indisponible.'});
  }
 };
 app.post(base+'/npsp/ia',run(async req=>({facture:await read(req.body)})));
 app.get(base+'/npsp',run(async()=>({
  // Une facture est « sur le relevé » si son n° FAC y figure.
  factures:(await pool.query(`SELECT n.data, EXISTS(SELECT 1 FROM ds_district_ops o WHERE o.kind='BL' AND o.cancelled IS NULL AND o.piece=n.data->>'fac') AS releve FROM ds_npsp n ORDER BY n.data->>'date_bl' DESC`)).rows
 })));
 app.post(base+'/npsp',run(async req=>{
  const f=req.body,bl=String(f.bl||'').trim().toUpperCase(),net=Number(f.net),fac=String(f.fac||'').trim().toUpperCase();
  if(!/^BL\d{2}-[A-Z]{3}-\d{4}-\d{4}$/.test(bl))throw fail('N° de BL attendu sous la forme BL01-REC-2612-1055.');
  if(fac&&!/^FAC\d{4}-\d{4}$/.test(fac))throw fail('N° de facture attendu sous la forme FAC2612-4529.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(f.date_bl)||!(net>0))throw fail('Date du BL et montant net obligatoires.');
  if(!Array.isArray(f.lignes)||!f.lignes.length)throw fail('Ajoutez au moins un article.');
  const data={...f,bl,fac,net};
  await pool.query('INSERT INTO ds_npsp(bl,data,actor) VALUES($1,$2,$3) ON CONFLICT(bl) DO UPDATE SET data=$2,actor=$3,saved=now()',[bl,JSON.stringify(data),req.clinicalActor.id]);
  // Avec un n° FAC, la facture entre dans la balance ; l'import du relevé ne la doublera pas.
  let added=0;
  if(fac)added=(await pool.query("INSERT INTO ds_district_ops(day,kind,piece,label,amount,actor) VALUES($1,'BL',$2,$3,$4,$5) ON CONFLICT DO NOTHING",[f.date_fac||f.date_bl,fac,bl,net,req.clinicalActor.id])).rowCount;
  return {added};
 }));
}
module.exports={install};
