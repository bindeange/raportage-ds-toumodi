const crypto=require('crypto');
const {Pool}=require('pg');
const model=require('./clinical-model');
const stats=require('./clinical-stats');
const fields=require('./clinical-fields');
const importer=require('./clinical-import');
const safeEqual=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);};
module.exports=function installClinical(app,pool,databaseUrl,legacyTables){
 if(!process.env.SESSION_SECRET)console.warn('⚠️  SESSION_SECRET absent : la clé de session est dérivée de DATABASE_URL. Définissez SESSION_SECRET (chaîne aléatoire de 32+ caractères).');
 const signingKey=crypto.createHash('sha256').update('clinical-session:'+(process.env.SESSION_SECRET||databaseUrl)).digest();let legacyPool;
 const fail=(message,status=400)=>Object.assign(new Error(message),{status});
 const ready=(async()=>{
  if(process.env.ARCHIVE_READ_ONLY==='1'){legacyPool=pool;return;}
  await pool.query(`ALTER TABLE entites ADD COLUMN IF NOT EXISTS code_dhis2 text;
   CREATE TABLE IF NOT EXISTS clinical_reports(code_dhis2 text NOT NULL,mois integer NOT NULL,annee integer NOT NULL,rows_json jsonb NOT NULL DEFAULT '[]',summary_json jsonb,status text NOT NULL DEFAULT 'BROUILLON',revision integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(code_dhis2,mois,annee));
   ALTER TABLE clinical_reports ADD COLUMN IF NOT EXISTS pnls_review jsonb;
   CREATE TABLE IF NOT EXISTS inventory_devices(id uuid PRIMARY KEY, token_hash text UNIQUE NOT NULL, entity_id bigint NOT NULL, operator_name text NOT NULL, revoked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
   CREATE TABLE IF NOT EXISTS clinical_options(id integer PRIMARY KEY DEFAULT 1,payload jsonb NOT NULL);
   CREATE TABLE IF NOT EXISTS pnls_dhis2_links(code_dhis2 text PRIMARY KEY, pnls_id text NOT NULL UNIQUE);`);
  // The legacy SQL endpoint uses a separate login that has no access to patient tables or passwords.
  const role='reporting_legacy_api',pw=crypto.createHmac('sha256',signingKey).update('legacy-db-login').digest('hex');
  await pool.query(`DO $$ BEGIN CREATE ROLE ${role} LOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$; ALTER ROLE ${role} PASSWORD '${pw}'; GRANT USAGE ON SCHEMA public TO ${role};`);
  for(const table of legacyTables){if(['entites','parametres'].includes(table))continue;if(!(await pool.query('SELECT to_regclass($1) AS name',[table])).rows[0].name)continue;await pool.query(`GRANT SELECT ON TABLE public.${table} TO ${role}`);if(['rapports','rapport_stock_details','rapport_indicateurs'].includes(table)){await pool.query(`GRANT INSERT,UPDATE,DELETE ON TABLE public.${table} TO ${role}`);const q=await pool.query('SELECT pg_get_serial_sequence($1,$2) AS seq',[table,'id']);if(q.rows[0]?.seq)await pool.query(`GRANT USAGE,SELECT ON SEQUENCE ${q.rows[0].seq} TO ${role}`);}}
  await pool.query(`GRANT SELECT(id,nom_entite,login,role,code_structure,code_dhis2) ON entites TO ${role}; REVOKE ALL ON inventory_devices,clinical_reports,clinical_options,pnls_dhis2_links FROM PUBLIC,${role};`);
  const url=new URL(databaseUrl);url.username=role;url.password=pw;legacyPool=new Pool({connectionString:url.toString(),ssl:process.env.DATABASE_SSL==='disable'?false:{rejectUnauthorized:false}});
 })();ready.catch(e=>console.error('Clinical initialization failed:',e.message));
 const allowed=s=>s&&s.role==='ADMIN'||s&&s.role==='USER'&&!/ICCM/i.test((s.nom_entite||'')+' '+(s.code_structure||''));
 const actorById=async id=>(await pool.query('SELECT id,nom_entite,role,code_structure,code_dhis2 FROM entites WHERE id=$1',[id])).rows[0];
 const tokenFor=id=>{const payload=Buffer.from(JSON.stringify({id,exp:Date.now()+8*3600*1000})).toString('base64url');return payload+'.'+crypto.createHmac('sha256',signingKey).update(payload).digest('base64url');};
 const route=fn=>async(req,res)=>{res.set('Cache-Control','no-store');try{await ready;await fn(req,res);}catch(e){if(!e.status)console.error('❌ '+req.method+' '+req.path+' :',e.message);res.status(e.status||500).json({ok:false,error:e.status?e.message:'Opération impossible. Réessayez ou contactez le district.'});}};
 // Route publique volontairement minimale : uniquement de quoi remplir la liste déroulante de la page d'accès.
 app.get('/api/clinical/bootstrap',route(async(_req,res)=>{const ents=await pool.query("SELECT id,nom_entite,role FROM entites WHERE role IN ('ADMIN','USER') AND upper(nom_entite) NOT LIKE '%ICCM%' AND upper(coalesce(code_structure,'')) NOT LIKE '%ICCM%' AND nom_entite NOT ILIKE 'ASC:%' ORDER BY role,nom_entite");res.json({ok:true,structures:ents.rows});}));
 const attempts=new Map(),WINDOW=15*60*1000;
 const throttle=(key,limit)=>{const now=Date.now();let e=attempts.get(key);if(!e||e.until<now)e={count:0,until:now+WINDOW};e.count++;attempts.set(key,e);if(e.count>limit)throw fail('Trop de tentatives. Réessayez dans 15 minutes.',429);};
 setInterval(()=>{const now=Date.now();for(const [k,e] of attempts)if(e.until<now)attempts.delete(k);},10*60*1000).unref();
 app.post('/api/clinical/login',route(async(req,res)=>{const id=Number(req.body?.id),password=req.body?.password;throttle('ip:'+req.ip,60);const key=req.ip+':'+id;throttle(key,10);if(!Number.isInteger(id)||typeof password!=='string'||!password)throw fail('Identifiants incorrects.',401);const q=await pool.query('SELECT * FROM entites WHERE id=$1',[id]);const u=q.rows[0];let valid=allowed(u)&&u.mot_de_passe&&safeEqual(password,u.mot_de_passe);if(u?.role==='ADMIN'){const g=(await pool.query("SELECT valeur FROM parametres WHERE cle='mot_de_passe_global'")).rows[0]?.valeur;if(g)valid ||=safeEqual(password,g);}if(!valid)throw fail('Identifiants incorrects.',401);attempts.delete(key);res.json({ok:true,token:tokenFor(id),user:await actorById(id)});}));
 app.use('/api',async(req,res,next)=>{try{await ready;const token=String(req.headers.authorization||'').replace(/^Bearer /,'');if(token.startsWith('invdev_')){
 const device=(await pool.query('SELECT id,entity_id,operator_name FROM inventory_devices WHERE token_hash=$1 AND revoked=false',[crypto.createHash('sha256').update(token).digest('hex')])).rows[0];
 if(!device)throw fail('Autorisation de cet appareil révoquée.',401);
 const actor=await actorById(device.entity_id);if(!allowed(actor))throw fail('Accès refusé.',403);
 if(!(req.path.startsWith('/inventory/')&& !req.path.startsWith('/inventory/devices') && !req.path.startsWith('/inventory/apk'))&&req.path!=='/clinical/context')throw fail('Autorisation limitée à l’inventaire.',403);
 req.clinicalActor=actor;req.inventoryDevice=device;return next();
 }const [p,sig]=token.split('.');if(!p||!safeEqual(sig,crypto.createHmac('sha256',signingKey).update(p).digest('base64url')))throw fail('Connexion requise.',401);let data;try{data=JSON.parse(Buffer.from(p,'base64url'));}catch{throw fail('Session invalide.',401);}if(data.exp<Date.now())throw fail('Session expirée.',401);const actor=await actorById(data.id);if(!allowed(actor))throw fail('Accès refusé.',403);req.clinicalActor=actor;if(!req.path.startsWith('/clinical/')&&!req.path.startsWith('/inventory/')&&req.path!=='/query'&&actor.role!=='ADMIN')throw fail('Accès réservé au district.',403);next();}catch(e){res.status(e.status||503).json({ok:false,error:e.status?e.message:'Service en cours de démarrage.'});}});
 app.post('/api/inventory/devices',route(async(req,res)=>{
 const name=String(req.body?.operator_name||'').trim();if(!name||name.length>120)throw fail('Nom de l’utilisateur requis.');
 const id=crypto.randomUUID(),token='invdev_'+crypto.randomBytes(32).toString('base64url');
 await pool.query('INSERT INTO inventory_devices(id,token_hash,entity_id,operator_name) VALUES($1,$2,$3,$4)',[id,crypto.createHash('sha256').update(token).digest('hex'),req.clinicalActor.id,name]);
 res.json({ok:true,device_id:id,token,user:req.clinicalActor});
 }));
 app.delete('/api/inventory/devices/:id',route(async(req,res)=>{
 if(req.clinicalActor.role!=='ADMIN')throw fail('Accès réservé au district.',403);
 await pool.query('UPDATE inventory_devices SET revoked=true WHERE id=$1',[req.params.id]);res.json({ok:true});
 }));
 async function scope(req){const requested=String(req.body?.code_dhis2??req.query?.code_dhis2??'').trim(),a=req.clinicalActor;if(a.role!=='ADMIN'&&requested!==String(a.code_dhis2||''))throw fail('Accès limité aux patients de votre structure.',403);const q=await pool.query("SELECT id,nom_entite,role,code_structure,code_dhis2 FROM entites WHERE code_dhis2=$1 AND role='USER' AND upper(nom_entite) NOT LIKE '%ICCM%' AND upper(coalesce(code_structure,'')) NOT LIKE '%ICCM%'",[requested]);if(q.rows.length!==1)throw fail('Structure DHIS2 introuvable ou ambiguë.');return q.rows[0];}
 function period(b){const m=Number(b.mois),y=Number(b.annee);if(!Number.isInteger(m)||m<1||m>12||!Number.isInteger(y)||y<2020||y>2100)throw fail('Période invalide.');return[m,y];}
 app.post('/api/deliveries/import',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès réservé au district.',403);
  res.json(await require('./delivery-import').importDeliveries(pool,req.body));
 }));
 app.get('/api/clinical/report-archive',route(async(req,res)=>{
  const actor=req.clinicalActor;
  if(actor.role!=='USER')throw fail('Accès réservé aux structures.',403);
  const [m,y]=period(req.query),pdf=await require('./report-archive').readArchive(pool,actor,m,y);
  if(!pdf)throw fail('Aucun rapport de stock enregistré pour ce mois.',404);
  res.attachment(`rapports-${y}-${String(m).padStart(2,'0')}.pdf`).type('application/pdf').send(pdf);
 }));
 async function reports(client,s,m,y){return(await client.query('SELECT * FROM clinical_reports WHERE code_dhis2=$1 AND (annee<$2 OR (annee=$2 AND mois<=$3)) ORDER BY annee,mois',[s.code_dhis2,y,m])).rows;}
 const listStructures=async actor=>actor.role==='ADMIN'?(await pool.query("SELECT id,nom_entite,role,code_structure,code_dhis2 FROM entites WHERE role='USER' AND upper(nom_entite) NOT LIKE '%ICCM%' AND upper(coalesce(code_structure,'')) NOT LIKE '%ICCM%' AND nom_entite NOT ILIKE 'ASC:%' ORDER BY nom_entite")).rows:[actor];
 // Données de session : uniquement après connexion (un ESPC ne reçoit que sa propre structure).
 app.get('/api/clinical/context',route(async(req,res)=>{const a=req.clinicalActor,[structures,params,families]=await Promise.all([listStructures(a),pool.query("SELECT cle,valeur FROM parametres WHERE cle IN ('mois_actif','annee_active','saisie_ouverte')"),pool.query('SELECT * FROM familles ORDER BY nom_famille')]);res.json({ok:true,user:a,structures,params:params.rows,families:families.rows});}));
 // Stock reports use the same authenticated session and commit all lines together.
 app.post('/api/clinical/stock-report',route(async(req,res)=>{
  try { res.json(await require('./report-save').saveReport(pool,req.clinicalActor,req.body)); }
  catch(e) {
   if(e.status)throw e;
   console.error('Stock report save failed:',e.code,e.table,e.constraint,e.message);
   const messages={ '22P02':'Une quantité a un format incompatible avec la base.', '22003':'Une quantité dépasse la limite de la base.', '23503':'Un médicament ou indicateur est introuvable. Rechargez le rapport.', '23505':'Une ligne existe en double. Contactez le district.', '42501':'La base refuse cette opération. Contactez le district.' };
   throw fail((messages[e.code]||'Enregistrement refusé par la base.')+' Aucun enregistrement complet n’a été confirmé. Gardez vos valeurs et vérifiez le rapport avant de réessayer.'+(e.code?' Référence : '+(e.code==='23505'?[e.code,e.table,e.constraint].filter(Boolean).join('/'):e.code)+'.':''),500);
  }
 }));
 // Suivi des validations (ancien tableau de bord public, désormais réservé aux utilisateurs connectés).
 app.get('/api/clinical/tracking',route(async(req,res)=>{
  const [m,y]=period(req.query),a=req.clinicalActor,mine=a.role!=='ADMIN';
  const [structures,families,regular,clinical]=await Promise.all([
   listStructures(a),
   pool.query('SELECT id,nom_famille FROM familles ORDER BY nom_famille'),
   pool.query(`SELECT DISTINCT r.entite_id,COALESCE(r.famille_id,m.famille_id) AS famille_id,r.statut FROM rapports r LEFT JOIN rapport_stock_details d ON d.rapport_id=r.id LEFT JOIN medicaments m ON m.id=d.medicament_id WHERE r.mois=$1 AND r.annee=$2 AND ($3::int IS NULL OR r.entite_id=$3)`,[m,y,mine?a.id:null]),
   pool.query('SELECT code_dhis2,status,updated_at,jsonb_array_length(rows_json) AS fiche_count FROM clinical_reports WHERE mois=$1 AND annee=$2 AND ($3::text IS NULL OR code_dhis2=$3)',[m,y,mine?String(a.code_dhis2||''):null])
  ]);
  res.json({ok:true,mois:m,annee:y,structures:structures.map(s=>({id:s.id,nom_entite:s.nom_entite,code_dhis2:s.code_dhis2})),families:families.rows,reports:regular.rows,clinical:clinical.rows});
 }));
 // Tableau de bord PVVIH : effectifs agrégés par structure et combinés (district). Aucun code patient n'est renvoyé.
 app.get('/api/clinical/dashboard',route(async(req,res)=>{
  const [m,y]=period(req.query),a=req.clinicalActor,structures=await listStructures(a),codes=structures.map(s=>s.code_dhis2).filter(Boolean).map(String);
  const reports=codes.length?(await pool.query('SELECT code_dhis2,mois,annee,rows_json,status FROM clinical_reports WHERE code_dhis2=ANY($1::text[]) AND (annee<$2 OR (annee=$2 AND mois<=$3))',[codes,y,m])).rows:[];
  res.json({ok:true,scope:a.role==='ADMIN'?'district':'structure',...stats.build({structures,reports,m,y})});
 }));
 function refDateFor(m,y){const monthEnd=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10),today=new Date().toISOString().slice(0,10);return today<monthEnd?today:monthEnd;}
 app.post('/api/clinical/base',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès réservé au district.',403);
  const [m,y]=req.body.export&&req.body.full===true?[12,2100]:period(req.body),ref=refDateFor(m,y);
  const structures=(await listStructures(req.clinicalActor)).filter(s=>s.code_dhis2);
  const {rows: history}=await pool.query(`SELECT code_dhis2,mois,annee,revision,rows_json,pnls_review FROM clinical_reports
   WHERE code_dhis2=ANY($1::text[]) AND (annee,mois)<=($2,$3) ORDER BY annee,mois`,[structures.map(s=>s.code_dhis2),y,m]);
  const byStructure=new Map(structures.map(s=>[s.code_dhis2,[]]));
  for(const record of history)byStructure.get(record.code_dhis2).push(record);
  const {rows: options}=await pool.query('SELECT payload FROM clinical_options WHERE id=1');
  const rows=structures.flatMap(s=>{
   const records=byStructure.get(s.code_dhis2),target=records.find(r=>Number(r.mois)===m&&Number(r.annee)===y);
   const monthly=new Set((target?.rows_json||[]).map(r=>r.patient_code));
   const snapshot=model.snapshot(records,m,y);
   if(req.body.full===true&&req.body.export){
    const known=new Set(snapshot.map(row=>row.patient_code));
    for(const record of [...records].reverse())for(const item of record.pnls_review||[]){
     const code=String(item.raw.patient_code??'').trim();
     if(code&&!known.has(code)&&!fields.isSpecialCode(code)){
      known.add(code);
      snapshot.push({...item.raw,patient_code:code,mois:record.mois,annee:record.annee});
     }
    }
   }
   return snapshot
    .map(r=>({...r,structure:s.nom_entite,code_dhis2:s.code_dhis2,revision:target?.revision||0,
      monthly:monthly.has(r.patient_code),status:fields.status(r,ref)}))
    .sort((a,b)=>String(a.patient_code).localeCompare(String(b.patient_code),'fr'));
  });
  if(!req.body.export)return res.json({ok:true,rows,structures,options:options[0]?.payload||{}});
  const {structure='',status='',search=''}=req.body.filters||{};
  const keys=Object.keys(fields.fields),needle=String(search).trim().toLocaleLowerCase('fr');
  const selected=rows.filter(r=>(!structure||r.code_dhis2===structure)&&(!status||r.status===status)
    &&(!needle||[r.structure,r.status,...keys.map(k=>r[k])].some(v=>String(v??'').toLocaleLowerCase('fr').includes(needle))));
  const book=new (require('exceljs').Workbook)(),sheet=book.addWorksheet('File active',{views:[{state:'frozen',ySplit:1}]});
  sheet.addRow(['Structure','Code DHIS2','Code d’origine','Code corrigé','Statut','Mois','Année',...keys.filter(k=>k!=='patient_code').map(k=>fields.fields[k][0])]);
  for(const r of selected)sheet.addRow([r.structure,r.code_dhis2,r.patient_code,'',r.status,r.mois??'',r.annee??'',...keys.filter(k=>k!=='patient_code').map(k=>r[k]??'')]);
  sheet.autoFilter={from:{row:1,column:1},to:{row:selected.length+1,column:keys.length+6}};
  sheet.getRow(1).font={bold:true};
  sheet.columns.forEach((column,i)=>{column.width=i<3?28:23;});
  res.attachment(req.body.full===true?'base-file-active-district.xlsx':`file-active-${y}-${String(m).padStart(2,'0')}.xlsx`)
   .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(await book.xlsx.writeBuffer()));
 }));
 // Vue combinée district : fusionne tous les patients de toutes les structures rattachées, par code (hors AES/MOBILE).
 // Lecture seule — un patient se modifie toujours depuis sa propre structure.
 async function districtPatients(structures,m,y){
  const byCode=new Map();
  for(const s of structures){
   const rs=await reports(pool,s,m,y);
   for(const rep of rs){
    if(Number(rep.annee)*100+Number(rep.mois)>y*100+m)continue;
    for(const r of rep.rows_json||[]){
     if(fields.isSpecialCode(r.patient_code))continue;
     const code=String(r.patient_code),key=Number(rep.annee)*100+Number(rep.mois);
     let entry=byCode.get(code);if(!entry){entry={bestKey:-1,row:null,history:[]};byCode.set(code,entry);}
     entry.history.push({code_dhis2:s.code_dhis2,nom_entite:s.nom_entite,mois:Number(rep.mois),annee:Number(rep.annee)});
     if(key>entry.bestKey){entry.bestKey=key;entry.row={...r,_structure:{code_dhis2:s.code_dhis2,nom_entite:s.nom_entite}};}
    }
   }
  }
  const result=[];
  for(const entry of byCode.values()){
   entry.history.sort((a,b)=>a.annee*100+a.mois-(b.annee*100+b.mois));
   const changes=[];for(const h of entry.history)if(!changes.length||changes[changes.length-1].code_dhis2!==h.code_dhis2)changes.push(h);
   result.push({...entry.row,_location_history:changes});
  }
  return result.sort((a,b)=>String(a.patient_code).localeCompare(String(b.patient_code),'fr'));
 }
 app.post('/api/clinical/view',route(async(req,res)=>{
  const [m,y]=period(req.body),a=req.clinicalActor,ref=refDateFor(m,y);
  if(String(req.body.code_dhis2||'')==='DISTRICT'){
   if(a.role!=='ADMIN')throw fail('Accès réservé au district.',403);
   let structures=(await listStructures(a)).filter(x=>x.code_dhis2);
   // Compilation personnalisée : seulement les structures cochées, si une sélection est fournie.
   const picked=Array.isArray(req.body.structures)?new Set(req.body.structures.map(String)):null;
   if(picked)structures=structures.filter(x=>picked.has(String(x.code_dhis2)));
   if(!structures.length)throw fail('Choisissez au moins une structure à compiler.');
   const patients=await districtPatients(structures,m,y);
   res.json({ok:true,district:true,structure:{nom_entite:picked?`District Sanitaire de Toumodi (${structures.length} structure(s) choisie(s))`:'District Sanitaire de Toumodi (toutes structures)',code_dhis2:'DISTRICT'},
    patients,rows:[],revision:null,status:'Vue combinée (lecture seule)',agenda:[],issues:[],summary:null,
    perdus_de_vue:patients.filter(r=>fields.overdue(r,ref)&&!model.truth(r.deces)).map(r=>({...r,jours_retard:model.due(r)?Math.max(0,Math.round((Date.parse(ref)-Date.parse(model.due(r)))/864e5)):null})),
    codes_erreur:patients.filter(r=>r.code_ok==='0'),options:{}});
   return;
  }
  const s=await scope(req),rs=await reports(pool,s,m,y),report=rs.find(r=>r.mois===m&&r.annee===y),opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const patients=model.snapshot(rs,m,y),monthlyRows=report?.rows_json||[];
  const last=!monthlyRows.length&&!report?.pnls_review
   ? [...rs].reverse().find(item=>item.pnls_review?.length||item.rows_json?.length) : null;
  res.json({ok:true,district:false,structure:s,rows:monthlyRows,patients,revision:report?.revision||0,status:report?.status||'NON SAISI',agenda:model.agenda(rs,m,y),
   issues:monthlyRows.map(row=>({row,reasons:model.issues(row,m,y)})).filter(r=>r.reasons.length),summary:model.summary(rs,m,y,s,report?.status||'NON SAISI'),options:opts,
   perdus_de_vue:patients.filter(r=>fields.overdue(r,ref)&&!model.truth(r.deces)).map(r=>({...r,jours_retard:model.due(r)?Math.max(0,Math.round((Date.parse(ref)-Date.parse(model.due(r)))/864e5)):null})),
   codes_erreur:patients.filter(r=>r.code_ok==='0'),
   pnls_review:report?.pnls_review?(await reviewData(pool,s,report.pnls_review,rs,opts,m,y)).entries:[],
   last_dispensation:last?{mois:last.mois,annee:last.annee,rows:last.rows_json,
    pending:last.pnls_review?(await reviewData(pool,s,last.pnls_review,rs,opts,last.mois,last.annee)).entries:[]}:null,
   specials:monthlyRows.filter(r=>fields.isSpecialCode(r.patient_code))});
 }));
 app.post('/api/clinical/lookup',route(async(req,res)=>{const s=await scope(req),[m,y]=period(req.body),rs=await reports(pool,s,m,y),row=model.snapshot(rs,m,y).find(r=>r.patient_code===String(req.body.patient_code||'').trim());if(!row)throw fail('Patient introuvable dans votre structure.',404);res.json({ok:true,row,revision:rs.find(r=>r.mois===m&&r.annee===y)?.revision||0});}));
 // This lookup is separate from ordinary patient reads and never runs for a structure account.
 app.post('/api/clinical/arv/last-dispensation',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [month,year]=period(req.body);
  const code=String(req.body.patient_code||'').trim();
  if(!code||code.length>150||fields.isSpecialCode(code))throw fail('Code patient individuel invalide.');
  const until=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  const {rows}=await pool.query(`SELECT e.nom_entite AS structure, e.code_dhis2, p->>'derniere_dispensation' AS date
   FROM clinical_reports r JOIN entites e ON e.code_dhis2=r.code_dhis2 AND e.role='USER'
   CROSS JOIN LATERAL jsonb_array_elements(r.rows_json) p
   WHERE r.rows_json @> jsonb_build_array(jsonb_build_object('patient_code',$1::text))
     AND p->>'patient_code'=$1 AND p->>'derniere_dispensation'<=$2
     AND left(p->>'derniere_dispensation',7)=(r.annee::text||'-'||lpad(r.mois::text,2,'0'))
     AND concat(e.nom_entite,' ',e.code_structure) NOT ILIKE '%ICCM%' AND e.nom_entite NOT ILIKE 'ASC:%'
   ORDER BY p->>'derniere_dispensation' DESC, r.updated_at DESC, e.id
   LIMIT 1`,[code,until]);
  res.json({ok:true,last:rows[0]||null});
 }));
 app.post('/api/clinical/arv/quick',route(async(req,res)=>{
  const options=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const incoming=req.body.row||{};
  const out=await mutate(req,(target,records,structure,month,year)=>{
   if(target.status==='VALIDE')throw fail('Le rapport du mois est déjà validé. Ouvrez la fiche pour corriger une erreur.',409);
   const code=String(incoming.patient_code||'').trim();
   const old=model.snapshot(records,month,year).find(row=>row.patient_code===code);
   if(!old)throw fail('Patient introuvable dans la structure sélectionnée.',404);
   const date=String(incoming.derniere_dispensation||'');
   if(!date.startsWith(year+'-'+String(month).padStart(2,'0')+'-'))throw fail('La date doit appartenir au mois choisi.');
   let row;
   const input=Object.fromEntries(['patient_code','regime','derniere_dispensation','jours_dispenses','comprimes_dispenses',
    'nouvelle_inclusion','transfert_in','retour_soins','transfert_out','deces','arret_tarv','perdu_vue','servi_ailleurs','file_active']
    .filter(key=>Object.hasOwn(incoming,key)).map(key=>[key,incoming[key]]));
   try{row=fields.normalize(input,old,options,month,year);}catch(error){throw fail(error.message);}
   if(!row.regime||!row.comprimes_dispenses||!model.due(row))throw fail('Renseignez le traitement, le jour, la durée et le nombre de comprimés.');
   const index=target.rows_json.findIndex(r=>r.patient_code===code);
   if(index>=0&&target.rows_json[index].derniere_dispensation===date&&target.rows_json[index].comprimes_dispenses){
    throw fail('Cette dispensation est déjà enregistrée. Ouvrez la fiche pour la corriger.',409);
   }
   if(index>=0&&String(target.rows_json[index].derniere_dispensation||'')>date)throw fail('Une dispensation plus récente est déjà enregistrée.',409);
   const record={...row,code_dhis2:structure.code_dhis2,mois:month,annee:year,updated_at:new Date().toISOString()};
   if(index>=0)target.rows_json[index]=record;else target.rows_json.push(record);
   target.status='BROUILLON';
  });
  res.json({ok:true,...out});
 }));
 async function mutate(req,fn,{review=false}={}){const s=await scope(req),[m,y]=period(req.body),c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[s.code_dhis2]);await c.query('SELECT pg_advisory_xact_lock(hashtext($1),$2)',[s.code_dhis2,y*100+m]);let rs=await reports(c,s,m,y);let target=rs.find(r=>r.mois===m&&r.annee===y);if(Number(req.body.revision)!==Number(target?.revision||0))throw fail('Les données ont changé. Rechargez la page.',409);if(!target){target={code_dhis2:s.code_dhis2,mois:m,annee:y,rows_json:[],revision:0,status:'BROUILLON'};rs.push(target);}if(target.pnls_review&&!review)throw fail('Corrigez ou validez le registre importé dans Dispensations ARV.',409);await fn(target,rs,s,m,y,c);const sum=model.summary(rs,m,y,s,target.status);const saved=await c.query('INSERT INTO clinical_reports(code_dhis2,mois,annee,rows_json,summary_json,status,revision,pnls_review) VALUES($1,$2,$3,$4,$5,$6,1,$7) ON CONFLICT(code_dhis2,mois,annee) DO UPDATE SET rows_json=EXCLUDED.rows_json,summary_json=EXCLUDED.summary_json,status=EXCLUDED.status,revision=clinical_reports.revision+1,updated_at=now(),pnls_review=EXCLUDED.pnls_review RETURNING revision',[s.code_dhis2,m,y,JSON.stringify(target.rows_json),JSON.stringify(sum),target.status,target.pnls_review?JSON.stringify(target.pnls_review):null]);await c.query('COMMIT');return saved.rows[0];}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
 app.post('/api/clinical/visit',route(async(req,res)=>{const out=await mutate(req,async(t,rs,s,m,y)=>{const code=String(req.body.patient_code||'').trim(),old=model.snapshot(rs,m,y).find(r=>r.patient_code===code);if(!old)throw fail('Patient introuvable.',404);const date=String(req.body.derniere_dispensation||''),days=Number(req.body.jours_dispenses);if(!date.startsWith(`${y}-${String(m).padStart(2,'0')}-`)||!model.due({derniere_dispensation:date,jours_dispenses:days}))throw fail('Date ou durée invalide pour le mois choisi.');if(['deces','transfert_out','arret_tarv','perdu_vue'].some(k=>model.truth(old[k])))throw fail('Corrigez le statut de sortie avant la prise.');const i=t.rows_json.findIndex(r=>r.patient_code===code),row={...old,derniere_dispensation:date,jours_dispenses:days,updated_at:new Date().toISOString(),mois:m,annee:y};if(i<0){for(const k of ['nouvelle_inclusion','transfert_in','retour_soins'])row[k]=false;t.rows_json.push(row);}else t.rows_json[i]=row;t.status='BROUILLON';});res.json({ok:true,...out});}));
 app.post('/api/clinical/edit',route(async(req,res)=>{
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const out=await mutate(req,async(t,rs,s,m,y)=>{
   const code=String(req.body.original_code||'').trim(),old=model.snapshot(rs,m,y).find(r=>r.patient_code===code);
   if(!old)throw fail('Patient introuvable.',404);
   const i=t.rows_json.findIndex(r=>r.patient_code===code),baseline={...old};
   if(i<0)for(const k of ['nouvelle_inclusion','transfert_in','retour_soins'])baseline[k]='0';
   let row;try{row=fields.normalize(req.body.row,baseline,opts,m,y);}catch(e){throw fail(e.message);}
   row={...row,code_dhis2:s.code_dhis2,mois:m,annee:y,updated_at:new Date().toISOString()};
   if(i<0)t.rows_json.push(row);else t.rows_json[i]=row;
   t.status='BROUILLON';
  });res.json({ok:true,...out});
 }));
 app.post('/api/clinical/create',route(async(req,res)=>{
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const out=await mutate(req,async(t,rs,s,m,y)=>{
   let row;try{row=fields.normalize(req.body.row,null,opts,m,y,true);}catch(e){throw fail(e.message);}
   if(!fields.isSpecialCode(row.patient_code)){
    if(t.rows_json.some(patient=>patient.patient_code===row.patient_code)){
     throw fail('Ce patient est déjà à jour pour la période sélectionnée. Ouvrez sa fiche pour la corriger.',409);
    }
    const exists=await pool.query("SELECT 1 FROM clinical_reports WHERE code_dhis2=$1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(rows_json) p WHERE p->>'patient_code'=$2) LIMIT 1",[s.code_dhis2,row.patient_code]);
    if(exists.rows.length)throw fail('Ce code patient existe déjà dans cette structure. Utilisez Modifier.',409);
   }
   const issues=model.issues(row,m,y);if(issues.length)throw fail(issues.join(' ; '));
   t.rows_json.push({...row,code_dhis2:s.code_dhis2,mois:m,annee:y,updated_at:new Date().toISOString()});t.status='BROUILLON';
  });res.json({ok:true,...out});
 }));
 // Correction du code patient (district uniquement) : renomme le code sur TOUTES les fiches mensuelles
// existantes de la structure (historique compris), pas seulement le mois en cours.
app.post('/api/clinical/base/recode-workbook',route(async(req,res)=>{
 if(req.clinicalActor.role!=='ADMIN')throw fail('Accès réservé au district.',403);
 const buffer=Buffer.from(String(req.body.file_base64||''),'base64');
 if(!buffer.length||buffer.length>8*1024*1024)throw fail('Classeur manquant ou trop volumineux (8 Mo maximum).');
 const book=new (require('exceljs').Workbook)();
 try{await book.xlsx.load(buffer);}catch{throw fail('Le classeur Excel est illisible.');}
 const sheet=book.getWorksheet('File active');
 const headers=['Structure','Code DHIS2','Code d’origine','Code corrigé'];
 if(!sheet||headers.some((label,i)=>sheet.getRow(1).getCell(i+1).value!==label)){
  throw fail('Téléchargez un nouveau classeur de la base et conservez ses en-têtes.');
 }
 const groups=new Map(),errors=[];
 const allowed=new Set((await listStructures(req.clinicalActor)).map(s=>s.code_dhis2));
 sheet.eachRow((row,line)=>{
  if(line===1)return;
  const value=row.getCell(4).value;
  if(value==null||value==='')return;
  const code=String(row.getCell(2).value??'').trim(),from=String(row.getCell(3).value??'').trim();
  const to=typeof value==='string'?value.trim():'';
  if(typeof value==='string'&&(!to||to===from))return;
  if(!code||!allowed.has(code)||!from||fields.isSpecialCode(from)||fields.isSpecialCode(to)||!fields.codeFormatOk(to)){
   errors.push({line,message:'Structure ou code patient invalide.'});return;
  }
  if(!groups.has(code))groups.set(code,[]);
  groups.get(code).push({line,from,to});
 });
 if(!groups.size&&!errors.length)throw fail('Renseignez la colonne « Code corrigé ».');
 const commit=req.body.commit===true,client=await pool.connect();
 let changes=0,months=0;
 try{
  await client.query('BEGIN');
  for(const code of [...groups.keys()].sort()){
   await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[code]);
   const {rows:history}=await client.query('SELECT mois,annee,rows_json,pnls_review FROM clinical_reports WHERE code_dhis2=$1',[code]);
   const originals=new Set(history.flatMap(row=>[
    ...row.rows_json.map(patient=>patient.patient_code),
    ...(row.pnls_review||[]).map(item=>String(item.raw.patient_code??'').trim())
   ]));
   const replacements=new Map(),used=new Set();
   for(const {line,from,to} of groups.get(code)){
    if(!originals.has(from)||originals.has(to)||replacements.has(from)||used.has(to)){
     errors.push({line,message:'Code d’origine introuvable, code corrigé déjà utilisé ou correction en double.'});continue;
    }
    replacements.set(from,to);used.add(to);changes++;
   }
   if(!commit||errors.length)continue;
   for(const report of history){
    let touched=false;
    const rows=report.rows_json.map(patient=>{
     const next=replacements.get(patient.patient_code);
     if(!next)return patient;
     touched=true;
     return {...patient,patient_code:next,code_ok:'1',updated_at:new Date().toISOString()};
    });
    const draft=report.pnls_review?.map(item=>{
     const next=replacements.get(String(item.raw.patient_code??'').trim());
     if(!next)return item;
     touched=true;
     return {...item,raw:{...item.raw,patient_code:next}};
    });
    if(!touched)continue;
    await client.query('UPDATE clinical_reports SET rows_json=$1,pnls_review=$2,revision=revision+1,updated_at=now() WHERE code_dhis2=$3 AND mois=$4 AND annee=$5',
     [JSON.stringify(rows),draft?JSON.stringify(draft):null,code,report.mois,report.annee]);
    months++;
   }
  }
  const applied=commit&&!errors.length;
  await client.query(applied?'COMMIT':'ROLLBACK');
  res.json({ok:true,applied,changes,months:applied?months:0,errors});
 }catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}));
app.post('/api/clinical/recode',route(async(req,res)=>{
 if(req.clinicalActor.role!=='ADMIN')throw fail('Accès réservé au district.',403);
 const s=await scope(req),oldCode=String(req.body.old_code||'').trim(),newCodeRaw=String(req.body.new_code||'').trim();
 if(!oldCode||!newCodeRaw)throw fail('Code manquant.');
 const newCode=fields.isSpecialCode(newCodeRaw)?newCodeRaw.toUpperCase():newCodeRaw;
 if(newCode===oldCode)throw fail('Le nouveau code est identique à l’ancien.');
 if(fields.isSpecialCode(oldCode)||fields.isSpecialCode(newCode))throw fail('Les codes AES, MOBILE et PrEP ne peuvent pas être renommés ni utilisés comme nouveau code.');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[s.code_dhis2]);
  const all=(await c.query('SELECT mois,annee,rows_json,revision FROM clinical_reports WHERE code_dhis2=$1',[s.code_dhis2])).rows;
  const hasOld=all.some(r=>(r.rows_json||[]).some(x=>x.patient_code===oldCode));
  if(!hasOld)throw fail('Ce code est introuvable dans l’historique de cette structure.',404);
  const clash=all.some(r=>(r.rows_json||[]).some(x=>x.patient_code===newCode));
  if(clash)throw fail('Le nouveau code est déjà utilisé par un autre patient de cette structure.',409);
  let touched=0;
  for(const r of all){
   const rows=r.rows_json||[];if(!rows.some(x=>x.patient_code===oldCode))continue;
   const updated=rows.map(x=>x.patient_code===oldCode?{...x,patient_code:newCode,code_ok:fields.codeFormatOk(newCode)?'1':'0',updated_at:new Date().toISOString()}:x);
   await c.query('UPDATE clinical_reports SET rows_json=$1,revision=revision+1,updated_at=now() WHERE code_dhis2=$2 AND mois=$3 AND annee=$4',[JSON.stringify(updated),s.code_dhis2,r.mois,r.annee]);
   touched++;
  }
  await c.query('COMMIT');res.json({ok:true,months_updated:touched});
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}));
app.post('/api/clinical/validate',route(async(req,res)=>{const out=await mutate(req,async(t,_rs,_s,m,y)=>{if(!t.rows_json.length)throw fail('Aucun patient enregistré.');t.status='VALIDE';});res.json({ok:true,...out});}));
function evaluateImport(rawRows,known,monthlyRows,opts,m,y,origin,{review=false}={}){
  const byCode=new Map(known.map(r=>[String(r.patient_code),r])),monthlySet=new Set(monthlyRows.map(r=>r.patient_code));
  const seen=new Set(),ready=[],errors=[];
  const remote=origin==='validated'||origin==='submitted';
  for(const {excelRow,raw} of rawRows){
   const {code,input}=importer.coerceRow(raw,opts);
   if(!code){errors.push({excelRow,code:'',reason:'Code patient manquant.'});continue;}
   if(review&&!fields.codeFormatOk(code)){errors.push({excelRow,code,reason:'Format du code patient invalide.'});continue;}
   if(seen.has(code)&&!fields.isSpecialCode(code)){errors.push({excelRow,code,reason:'Code patient en double dans le fichier : ligne ignorée.'});continue;}
   seen.add(code);
   const old=byCode.get(code)||null,isNew=!old;
   const baseline=old?{...old}:null;if(baseline&&!monthlySet.has(code))for(const k of ['nouvelle_inclusion','transfert_in','retour_soins'])baseline[k]='0';
   const values={...input,patient_code:code};
   if(review)for(const key of ['derniere_dispensation','jours_dispenses','comprimes_dispenses'])values[key]=input[key]??null;
   if(remote&&isNew&&!fields.isSpecialCode(code))values.file_active='1';
   let row;try{row=fields.normalize(values,baseline,opts,m,y,isNew&&!remote);}catch(e){errors.push({excelRow,code,reason:e.message});continue;}
   if(remote&&(fields.truth(row.deces)||fields.truth(row.arret_tarv)||fields.truth(row.perdu_vue)||fields.truth(row.cas_aes)||fields.truth(row.patient_mobile)))row.file_active='0';
   if(isNew||remote){const issues=model.issues(row,m,y);if(issues.length){errors.push({excelRow,code,reason:issues.join(' ; ')});if(!review)continue;}}
   ready.push({code,row,excelRow});
  }
  return {ready,errors};
 }
 // Modèle Excel à compléter, puis liste actuelle (pour mise à jour) : mêmes colonnes, pour l'import en lot.
 app.get('/api/clinical/import/template',route(async(req,res)=>{const s=await scope(req),[m,y]=period(req.query),buf=await importer.buildWorkbook({structure:s,mois:m,annee:y,mode:'template'});res.set('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.set('Content-Disposition',`attachment; filename="modele-dispensation-${s.code_structure||s.id}.xlsx"`);res.send(buf);}));
 app.get('/api/clinical/import/export',route(async(req,res)=>{const s=await scope(req),[m,y]=period(req.query),rs=await reports(pool,s,m,y),rows=model.snapshot(rs,m,y),buf=await importer.buildWorkbook({structure:s,mois:m,annee:y,mode:'export',rows});res.set('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.set('Content-Disposition',`attachment; filename="dispensation-${s.code_structure||s.id}-${y}-${String(m).padStart(2,'0')}.xlsx"`);res.send(buf);}));
 // Import en lot : mode aperçu (commit=false, aucune écriture) puis import réel (commit=true), par lots de 8 Mo maximum.
 // Les valeurs historiques viennent de la même structure et du même identifiant patient.
 const pnlsHistoryFields=['sexe','age','poids','type_vih','ligne_therapeutique','regime','stable'];
 async function reviewData(client,structure,draft,records,opts,m,y){
  const later=(await client.query(`SELECT DISTINCT ON (item.record_data->>'patient_code')
    item.record_data->>'patient_code' AS patient_code,item.record_data->>'sexe' AS sexe,item.record_data->>'type_vih' AS type_vih
   FROM clinical_reports r CROSS JOIN LATERAL jsonb_array_elements(r.rows_json) item(record_data)
   WHERE r.code_dhis2=$1 AND (r.annee,r.mois)>($2,$3)
    AND item.record_data->>'patient_code'=ANY($4::text[])
   ORDER BY item.record_data->>'patient_code',r.annee,r.mois`,
   [structure.code_dhis2,y,m,draft.map(line=>String(line.raw.patient_code??'').trim()).filter(Boolean)])).rows;
  return buildPnlsReview(draft,model.snapshot(records,m===1?12:m-1,m===1?y-1:y),opts,m,y,later);
 }
 function buildPnlsReview(draft,known,opts,m,y,later=[]){
  const history=new Map(known.map(row=>[String(row.patient_code),row]));
  const nextByCode=new Map(later.map(row=>[row.patient_code,row]));
  const rows=draft.map(({excelRow,raw})=>{
   const past=history.get(String(raw.patient_code??'').trim());
   const next=nextByCode.get(String(raw.patient_code??'').trim());
   const recoveredValues=Object.fromEntries(pnlsHistoryFields.map(key=>[key,past?.[key]||(['sexe','type_vih'].includes(key)?next?.[key]:null)])
    .filter(([key,value])=>!String(raw[key]??'').trim()&&String(value??'').trim()));
   return {excelRow,raw:{...raw,...recoveredValues},recovered:Object.keys(recoveredValues)};
  });
  const {ready,errors}=evaluateImport(rows,known,[],opts,m,y,'submitted',{review:true});
  const normalized=new Map(ready.map(entry=>[entry.excelRow,entry.row]));
  const problems=new Map(errors.map(entry=>[entry.excelRow,entry.reason]));
  const entries=rows.map(({excelRow,raw,recovered})=>({
   excelRow,values:{...raw,...Object.fromEntries(Object.keys(raw).filter(key=>normalized.has(excelRow)).map(key=>[key,normalized.get(excelRow)[key]??raw[key]]))},
   recovered,problem:problems.get(excelRow)||''
  }));
  return {entries,ready,errors};
 }
 const validationFields=Object.keys(fields.fields);
 const validationHeaders=['Ligne Excel','Informations manquantes ou à corriger',...validationFields.map(key=>fields.fields[key][0])];
 function validationSheet(book,name,headers){
  const sheet=book.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=headers.map((header,index)=>({header,width:index===1?55:Math.min(32,Math.max(15,header.length+2))}));
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
  sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF144E45'}};
  sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:headers.length}};
  return sheet;
 }
 function validationProblems(row,m,y){
  return [...model.issues(row,m,y),...(!fields.codeFormatOk(row.patient_code)?['Format du code patient invalide.']:[])].join(' · ');
 }
 app.get('/api/clinical/pnls/validation-report-district',route(async(req,res)=>{
  const actor=req.clinicalActor;
  if(actor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=period(req.query),structures=await listStructures(actor);
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const book=new(require('exceljs').Workbook)();
  const prefix=['Structure','Code DHIS2'];
  const overview=validationSheet(book,'Structures',[...prefix,'Période','État','Fiches','Fiches à compléter','Perdus de vue']);
  const sheet=validationSheet(book,'Dispensation',[...prefix,...validationHeaders]);
  const patients=validationSheet(book,'Patients',[...prefix,'Code patient','Informations manquantes ou à corriger','Dernière dispensation','Régime']);
  const lost=validationSheet(book,'Perdus de vue',[...prefix,'Code patient','Informations manquantes ou à corriger','Dernière dispensation','Retard (jours)']);
  const ref=refDateFor(m,y),month=periodKey(m,y);
  for(const structure of structures){
   const identity=[structure.nom_entite,structure.code_dhis2||''];
   if(!structure.code_dhis2){overview.addRow([...identity,month,'Code DHIS2 manquant',0,0,0]);continue;}
   const records=await reports(pool,structure,m,y);
   const target=records.find(row=>row.mois===m&&row.annee===y);
   const entries=target?.pnls_review
    ? (await reviewData(pool,structure,target.pnls_review,records,opts,m,y)).entries
    : (target?.rows_json||[]).map((values,index)=>({excelRow:index+1,values,problem:validationProblems(values,m,y)}));
   for(const {excelRow,values,problem} of entries){
    sheet.addRow([...identity,excelRow,problem,...validationFields.map(key=>values[key]??null)]);
   }
   let lostCount=0;
   for(const patient of model.snapshot(records,m,y)){
    const details=validationProblems(patient,m,y);
    patients.addRow([...identity,patient.patient_code,details,patient.derniere_dispensation,patient.regime]);
    if(fields.overdue(patient,ref)&&!model.truth(patient.deces)){
     lostCount++;
     const due=model.due(patient);
     lost.addRow([...identity,patient.patient_code,details,patient.derniere_dispensation,
      due?Math.max(0,Math.round((Date.parse(ref)-Date.parse(due))/864e5)):null]);
    }
   }
   overview.addRow([...identity,month,target?.status||'NON SAISI',entries.length,entries.filter(row=>row.problem).length,lostCount]);
  }
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('Validation-District-Toumodi-'+month+'.xlsx');
  res.send(Buffer.from(await book.xlsx.writeBuffer()));
 }));
 app.get('/api/clinical/pnls/validation-report',route(async(req,res)=>{
  const structure=await scope(req),[m,y]=period(req.query);
  const records=await reports(pool,structure,m,y), target=records.find(row=>row.mois===m&&row.annee===y);
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const book=new(require('exceljs').Workbook)();
  const metadata=book.addWorksheet('Rapport');
  metadata.addRows([
   ['Structure',structure.nom_entite],['Code DHIS2',structure.code_dhis2],['Mois',m],['Année',y],
   ['Révision',target?.revision||0],['État',target?.status||'NON SAISI'],
   ['Corrections','Modifiez les valeurs de la feuille Dispensation. Conservez les en-têtes et numéros de ligne.']
  ]);
  metadata.columns=[{width:21},{width:90}];
  const sheet=validationSheet(book,'Dispensation',validationHeaders);
  const entries=target?.pnls_review
   ? (await reviewData(pool,structure,target.pnls_review,records,opts,m,y)).entries
   : (target?.rows_json||[]).map((values,index)=>({excelRow:index+1,values,problem:validationProblems(values,m,y),recovered:[]}));
  for(const {excelRow,values,problem,recovered} of entries){
   const missing=target?.pnls_review?validationProblems({...importer.coerceRow(values,opts).input,patient_code:values.patient_code},m,y):'';
   const details=[...new Set([problem,missing].filter(Boolean))].join(' · ');
   const row=sheet.addRow([excelRow,details,...validationFields.map(key=>values[key]??null)]);
   if(problem)row.getCell(2).font={color:{argb:'FF9F1239'}};
   for(const key of recovered)row.getCell(validationFields.indexOf(key)+3).font={color:{argb:'FF1D4ED8'}};
  }
  const lost=validationSheet(book,'Perdus de vue',['Code patient','Informations manquantes ou à corriger','Dernière dispensation','Retard (jours)']);
  const ref=refDateFor(m,y);
  const patients=validationSheet(book,'Patients',['Code patient','Informations manquantes ou à corriger','Dernière dispensation','Régime']);
  for(const patient of model.snapshot(records,m,y)){
   patients.addRow([patient.patient_code,validationProblems(patient,m,y),patient.derniere_dispensation,patient.regime]);
   if(fields.overdue(patient,ref)&&!model.truth(patient.deces)){
    const due=model.due(patient);
    lost.addRow([patient.patient_code,validationProblems(patient,m,y),patient.derniere_dispensation,
     due?Math.max(0,Math.round((Date.parse(ref)-Date.parse(due))/864e5)):null]);
   }
  }
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('Validation-'+String(structure.nom_entite).replace(/[^a-z0-9]+/gi,'-')+'-'+periodKey(m,y)+'.xlsx');
  res.send(Buffer.from(await book.xlsx.writeBuffer()));
 }));
 async function readValidationWorkbook(file,structure,m,y,revision){
  const data=Buffer.from(String(file||''),'base64');
  if(!data.length||data.length>8*1024*1024)throw fail('Classeur manquant ou trop volumineux (8 Mo maximum).');
  const book=new(require('exceljs').Workbook)();
  try{await book.xlsx.load(data);}catch{throw fail('Le classeur Excel est illisible.');}
  const meta=book.getWorksheet('Rapport'),sheet=book.getWorksheet('Dispensation');
  const value=(row,column)=>row.getCell(column).value;
  if(!meta||!sheet||String(value(meta.getRow(2),2))!==structure.code_dhis2||
     Number(value(meta.getRow(3),2))!==m||Number(value(meta.getRow(4),2))!==y||
     Number(value(meta.getRow(5),2))!==revision)throw fail('Ce classeur ne correspond pas à la structure, au mois ou à la version actuelle. Téléchargez un nouveau rapport.',409);
  if(validationHeaders.some((header,index)=>value(sheet.getRow(1),index+1)!==header)){
   throw fail('Conservez les en-têtes du rapport de validation.');
  }
  const rows=new Map();
  sheet.eachRow((row,index)=>{
   if(index===1)return;
   const line=Number(value(row,1));
   if(!Number.isSafeInteger(line)||line<1||rows.has(line))throw fail('Numéro de ligne manquant ou en double dans le classeur.');
   const values=Object.fromEntries(validationFields.map((key,column)=>{
    const cell=value(row,column+3);
    if(cell instanceof Date)return [key,cell.toISOString().slice(0,10)];
    if(cell!=null&&!['string','number','boolean'].includes(typeof cell))throw fail('Remplacez les formules par leur valeur dans les cellules corrigées.');
    const text=String(cell??'').trim();
    if(text.length>500)throw fail('Une valeur du classeur dépasse 500 caractères.');
    return [key,text];
   }));
   rows.set(line,values);
  });
  if(!rows.size)throw fail('Aucune ligne de correction trouvée.');
  return rows;
 }
 function validatePnlsDraft(target,pending,structure,m,y){
   target.rows_json=pending.ready.map(({row})=>({...row,code_dhis2:structure.code_dhis2,mois:m,annee:y,updated_at:new Date().toISOString()}));
   if(!pending.errors.length)target.pnls_review=null;
   target.status='VALIDE';
 }
 app.post('/api/clinical/validate-drafts',route(async(req,res)=>{
  const actor=req.clinicalActor;
  if(actor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=period(req.body);
  const structures=await listStructures(actor);
  const names=new Map(structures.map(site=>[site.code_dhis2,site.nom_entite]));
  const {rows}=await pool.query(`SELECT code_dhis2,revision FROM clinical_reports
   WHERE mois=$1 AND annee=$2 AND status='BROUILLON' AND code_dhis2=ANY($3::text[])
   AND (jsonb_array_length(rows_json)>0 OR pnls_review IS NOT NULL)`,[m,y,[...names.keys()].filter(Boolean)]);
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const results=[];
  for(const row of rows){
   const structure=names.get(row.code_dhis2);
   let remaining=0;
   try{
    await mutate({...req,body:{...req.body,code_dhis2:row.code_dhis2,revision:row.revision}},async(target,records,site,month,year,client)=>{
     if(target.status!=='BROUILLON')throw fail('Le statut du registre a changé. Actualisez la page.',409);
     if(target.pnls_review?.length){
      const pending=await reviewData(client,site,target.pnls_review,records,opts,month,year);
      remaining=pending.errors.length;
      validatePnlsDraft(target,pending,site,month,year);
     }else{
      remaining=target.rows_json.filter(item=>model.issues(item,month,year).length).length;
      target.status='VALIDE';
     }
    },{review:true});
    results.push({structure,status:'validated_local',message:remaining?remaining+' fiche(s) restent à compléter.':''});
   }catch(error){
    results.push({structure,status:'error',message:error.status?error.message:'Échec de la validation du registre.'});
   }
  }
  res.json({ok:true,results});
 }));
 app.post('/api/clinical/pnls/review',route(async(req,res)=>{
  const action=req.body.action;
  if(!['edit','workbook','validate'].includes(action))throw fail('Action de correction inconnue.');
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  let result;
  const workbook=action==='workbook'?await readValidationWorkbook(req.body.file_base64,await scope(req),...period(req.body),Number(req.body.revision)):null;
  const out=await mutate(req,async(target,records,structure,m,y,client)=>{
   const draft=target.pnls_review;
   if(!draft?.length)throw fail('Aucun registre Bluesquare en attente.',409);
   if(action==='edit'){
    const line=draft.find(row=>row.excelRow===Number(req.body.excelRow));
    const changes=req.body.values;
    if(!line||!changes||typeof changes!=='object'||Array.isArray(changes))throw fail('Ligne de correction introuvable.');
    for(const [key,value] of Object.entries(changes)){
     if(!Object.hasOwn(fields.fields,key)||typeof value!=='string'||value.length>500)throw fail('Correction invalide.');
     line.raw[key]=value.trim();
    }
   }
   if(workbook){
    const before=await reviewData(client,structure,draft,records,opts,m,y);
    const saved=new Map(draft.map(line=>[line.excelRow,line]));
    const displayed=new Map(before.entries.map(line=>[line.excelRow,line.values]));
    for(const [line,values] of workbook){
     if(!saved.has(line))throw fail('Une ligne du classeur ne correspond pas au brouillon.');
     for(const [key,value] of Object.entries(values)){
      if(value!==String(displayed.get(line)[key]??'').trim())saved.get(line).raw[key]=value;
     }
    }
   }
   const pending=await reviewData(client,structure,draft,records,opts,m,y);
   const validated=target.status==='VALIDE'||action==='validate'||(workbook&&req.body.validate===true);
   result={checked:workbook?.size,remaining:pending.errors.length,validated:Boolean(validated)};
   if(!validated)return;
   validatePnlsDraft(target,pending,structure,m,y);
  },{review:true});
  res.json({ok:true,...out,...result});
 }));
 const { pnlsPeriod }=require('./pnls-transfer');
 const currentPeriod=()=>new Date().toISOString().slice(0,7);
 app.get('/api/clinical/pnls/ready',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [y,m]=currentPeriod().split('-').map(Number);
  const {rows}=await pool.query(`SELECT e.nom_entite,e.code_dhis2,e.code_structure,r.revision,
    jsonb_array_length(r.rows_json) AS fiches
   FROM clinical_reports r JOIN entites e ON e.code_dhis2=r.code_dhis2 AND e.role='USER'
   WHERE r.mois=$1 AND r.annee=$2 AND r.status='VALIDE' AND jsonb_array_length(r.rows_json)>0
     AND e.nom_entite NOT ILIKE 'ASC:%' AND concat(e.nom_entite,' ',e.code_structure) NOT ILIKE '%ICCM%'
     AND (SELECT count(*) FROM entites other WHERE other.role='USER' AND other.code_dhis2=e.code_dhis2)=1
   ORDER BY e.nom_entite`,[m,y]);
  res.json({ok:true,mois:m,annee:y,rows});
 }));
 app.post('/api/clinical/pnls/workbook',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=period(req.body);
  if(periodKey(m,y)!==currentPeriod())throw fail('Le transfert est réservé au mois en cours.');
  const code=String(req.body.code_ets||'').trim();
  if(!/^\d{5}$/.test(code))throw fail('Renseignez le code ETS à cinq chiffres de la structure sur PNLS-CI.');
  const structure=await scope(req);
  const {rows:[report]}=await pool.query(`SELECT status,revision,rows_json FROM clinical_reports
    WHERE code_dhis2=$1 AND mois=$2 AND annee=$3`,[structure.code_dhis2,m,y]);
  if(report?.status!=='VALIDE'||!report.rows_json.length||report.revision!==Number(req.body.revision)){
   throw fail('Le rapport validé a changé. Actualisez la liste avant de préparer le fichier.',409);
  }
  const buf=await importer.buildWorkbook({structure,mois:m,annee:y,rows:report.rows_json,mode:'pnls',pnlsCode:code});
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('PNLS-'+code+'-'+periodKey(m,y)+'.xlsx');
  res.send(Buffer.from(buf));
 }));
 const periodKey=(m,y)=>y+'-'+String(m).padStart(2,'0');
 const {reader:pnlsReader}=require('./pnls-sync');
 const pnlsDirectory=require('./pnls-download');
 function configuredPnlsLinks(){
  let links;
  try{links=JSON.parse(process.env.PNLS_STRUCTURE_IDS||'{}');}
  catch{throw fail('Le paramètre PNLS_STRUCTURE_IDS est invalide.',503);}
  if(!links||Array.isArray(links)||typeof links!=='object')throw fail('Le paramètre PNLS_STRUCTURE_IDS doit associer les codes DHIS2 aux identifiants PNLS-CI.',503);
  const ids=Object.values(links).map(String);
  if(new Set(ids).size!==ids.length||ids.some(id=>!/^[1-9][0-9]{0,9}$/.test(id))){
   throw fail('Identifiants PNLS-CI invalides ou répétés dans PNLS_STRUCTURE_IDS.',503);
  }
  return links;
 }
 async function pnlsIdByDhis2(code){
  const links=configuredPnlsLinks();
  const {rows}=await pool.query('SELECT pnls_id FROM pnls_dhis2_links WHERE code_dhis2=$1',[code]);
  const id=String(rows[0]?.pnls_id??(Object.hasOwn(links,code)?links[code]:''));
  if(!id)return '';
  if(Object.entries(links).some(([other,configured])=>other!==code&&String(configured)===id))throw fail('Cet identifiant PNLS-CI est déjà rattaché à un autre code DHIS2.',409);
  const {rows:others}=await pool.query('SELECT code_dhis2 FROM pnls_dhis2_links WHERE pnls_id=$1 AND code_dhis2<>$2',[id,code]);
  if(others.length)throw fail('Cet identifiant PNLS-CI est déjà rattaché à un autre code DHIS2.',409);
  return id;
 }
 app.get('/api/clinical/pnls/access',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  res.json({ok:true,configured:Boolean(process.env.PNLS_SESSION_COOKIE?.trim()||
   (process.env.PNLS_USERNAME?.trim()&&process.env.PNLS_PASSWORD))});
 }));
 app.get('/api/clinical/pnls/links',route(async(req,res)=>{
  const actor=req.clinicalActor;
  if(actor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const configured=configuredPnlsLinks();
  const [structures,{rows}]=await Promise.all([
   listStructures(actor),
   pool.query('SELECT code_dhis2,pnls_id FROM pnls_dhis2_links')
  ]);
  const saved=new Map(rows.map(row=>[row.code_dhis2,row.pnls_id]));
  res.json({ok:true,structures:structures.map(({nom_entite,code_dhis2})=>({
   nom_entite,code_dhis2,pnls_id:code_dhis2
    ? String(saved.get(code_dhis2)??(Object.hasOwn(configured,code_dhis2)?configured[code_dhis2]:''))
    : ''
  }))});
 }));
 app.get('/api/clinical/pnls/link',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const structure=await scope(req);
  res.json({ok:true,id:await pnlsIdByDhis2(structure.code_dhis2)});
 }));
 app.post('/api/clinical/pnls/link',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const structure=await scope(req);
  const code=structure.code_dhis2,id=String(req.body.pnls_id||'');
  if(!pnlsDirectory.directory.some(([key])=>key===id))throw fail('Sélectionnez un établissement PNLS-CI de Toumodi.');
  if(Object.entries(configuredPnlsLinks()).some(([other,configured])=>other!==code&&String(configured)===id)){
   throw fail('Cet établissement PNLS-CI est déjà rattaché à un autre code DHIS2.',409);
  }
  try{
   await pool.query('INSERT INTO pnls_dhis2_links(code_dhis2,pnls_id) VALUES($1,$2) ON CONFLICT(code_dhis2) DO UPDATE SET pnls_id=EXCLUDED.pnls_id',[code,id]);
  }catch(error){
   if(error.code==='23505')throw fail('Cet établissement PNLS-CI est déjà rattaché à un autre code DHIS2.',409);
   throw error;
  }
  res.json({ok:true,id});
 }));
 async function transferValidated(structure,report,code,m,y,reader){
  if(report.pnls_review?.length>report.rows_json.length){
   throw fail('Certaines lignes ne peuvent pas être rattachées ou lues. Le registre complet est conservé dans le portail. Corrigez ces lignes avant l’envoi à Bluesquare.',409);
  }
  const id=await pnlsIdByDhis2(structure.code_dhis2);
  if(!id)throw fail('Renseignez la correspondance Bluesquare dans Options.',409);
  const workbook=await importer.buildWorkbook({structure,mois:m,annee:y,rows:report.rows_json,mode:'pnls',pnlsCode:code});
  return reader.transfer(id,m,y,workbook,'PNLS-'+code+'-'+periodKey(m,y)+'.xlsx');
 }
 app.post('/api/clinical/pnls/transfer-validated',route(async(req,res)=>{
  const actor=req.clinicalActor;
  if(actor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=period(req.body),structures=await listStructures(actor);
  const {rows}=await pool.query(`SELECT code_dhis2,revision FROM clinical_reports
   WHERE mois=$1 AND annee=$2 AND status='VALIDE' AND jsonb_array_length(rows_json)>0`,[m,y]);
  const saved=new Map(rows.map(report=>[report.code_dhis2,report]));
  const candidates=structures.filter(structure=>saved.has(structure.code_dhis2));
  const reader=pnlsReader(),results=[];
  for(let index=0;index<candidates.length;index+=3){
   const batch=await Promise.all(candidates.slice(index,index+3).map(async structure=>{
    const name=structure.nom_entite, dhis=structure.code_dhis2;
    const code=String(dhis).trim();
    if(!/^\d{5}$/.test(code)||candidates.filter(item=>item.code_dhis2===dhis).length!==1){
     return {structure:name,status:'error',message:'Code ETS manquant ou code DHIS2 ambigu. Vérifiez la structure.'};
    }
    try{
     const {rows:[report]}=await pool.query(`SELECT rows_json,pnls_review FROM clinical_reports WHERE code_dhis2=$1 AND mois=$2 AND annee=$3
      AND status='VALIDE' AND revision=$4`,[dhis,m,y,saved.get(dhis).revision]);
     if(!report)return {structure:name,status:'error',message:'Le rapport a changé depuis le lancement.'};
     return {structure:name,...await transferValidated(structure,report,code,m,y,reader)};
    }
    catch(error){
     if(error.remoteExists)return {structure:name,status:'remote_existing'};
     return {structure:name,status:'error',message:error.status?error.message:'Transfert Bluesquare impossible.'};
    }
   }));
   results.push(...batch);
  }
  res.json({ok:true,results});
 }));
 app.post('/api/clinical/pnls/transfer',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=period(req.body),structure=await scope(req);
  const code=String(structure.code_dhis2||'').trim();
  if(!/^\d{5}$/.test(code))throw fail('Renseignez le code ETS à cinq chiffres.');
  const {rows:[report]}=await pool.query('SELECT status,revision,rows_json,pnls_review FROM clinical_reports WHERE code_dhis2=$1 AND mois=$2 AND annee=$3',[structure.code_dhis2,m,y]);
  if(report?.status!=='VALIDE'||!report.rows_json.length||report.revision!==Number(req.body.revision)){
   throw fail('Le rapport validé a changé. Actualisez la File active avant de le transférer.',409);
  }
  const result=await transferValidated(structure,report,code,m,y,pnlsReader());
  res.json({ok:true,...result});
 }));
 async function syncPnlsStructure(req,structure,m,y,download,opts){
  const stored=await reports(pool,structure,m,y);
  const local=stored.find(r=>r.mois===m&&r.annee===y);
  if(local)return {status:'existing',message:local.pnls_review?.length?
   'Un registre est déjà disponible dans Dispensations ARV.':'Un rapport local existe pour ce mois.'};
  const key=structure.code_dhis2;
  const id=await pnlsIdByDhis2(key);
  if(!id)return {status:'unmapped',message:'Aucune correspondance PNLS-CI pour le code DHIS2 '+key+'.'};
  let data;
  try{data=await download(id,m,y);}
  catch(error){if(error.status)throw error;throw fail('Téléchargement Bluesquare interrompu ('+(error.name==='TimeoutError'?'délai dépassé':'connexion interrompue')+').',502);}
  let parsed;
  try{parsed=await importer.parseWorkbook(data,{includeMetadata:true});}
  catch{throw fail('Le fichier reçu de PNLS-CI ne correspond pas au modèle de dispensation.',502);}
  if(parsed.format!=='grille standard'){
   throw fail('Le fichier PNLS-CI ne contient pas le registre de dispensation attendu.',502);
  }
  if(!parsed.rows.length)return {status:'not_transmitted'};
  const codes=[String(structure.code_structure||''),structure.code_dhis2];
  const periods=[periodKey(m,y),pnlsPeriod(m,y),String(m).padStart(2,'0')+'/'+y,m+'/'+y];
  for(const {metadata} of parsed.rows){
   const code=String(metadata?.code_ets??'').trim(), p=metadata?.periode;
   const month=p instanceof Date?p.toISOString().slice(0,7):String(p??'').trim();
   if(!code||!codes.includes(code)||!periods.includes(month)){
    throw fail(!codes.includes(code)
      ? 'Code ETS du registre incompatible avec le code enregistré pour cette structure. Vérifiez le rattachement dans Options.'
      : 'La période inscrite dans le registre Bluesquare diffère du mois sélectionné.',409);
   }
  }
  let review;
  let stage='préparation du brouillon';
  try{await mutate({...req,body:{code_dhis2:key,mois:m,annee:y,revision:0}},(target,records)=>{
   target.pnls_review=parsed.rows.map(({excelRow,raw})=>({
    excelRow,raw:Object.fromEntries(Object.entries(raw).map(([field,value])=>[
     field,value instanceof Date?importer.coerceRow({[field]:value},opts).input[field]:value
    ]))
   }));
   target.status='BROUILLON';
   review=buildPnlsReview(target.pnls_review,model.snapshot(records,m,y),opts,m,y);
   stage='enregistrement du brouillon';
  });}catch(error){
   if(error.status)throw error;
   const code=/^[A-Z0-9]{5}$/.test(error.code||'')?' · SQL '+error.code:'';
   throw fail('Échec pendant '+stage+code+'.',500);
  }
  return {status:'pending_review',count:parsed.rows.length,errors:review.errors,pnls_id:id};
 }
 // Triggered only by the explicit ARV entry point and by the district synchronization button.
 app.post('/api/clinical/pnls/sync-month',route(async(req,res)=>{
  const [m,y]=period(req.body),download=pnlsReader();
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  if(req.body.code_dhis2){
   const structure=await scope(req);
   return res.json({ok:true,...await syncPnlsStructure(req,structure,m,y,download,opts)});
  }
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const structures=(await listStructures(req.clinicalActor)).filter(s=>s.code_dhis2);
  const results=[];
  for(let i=0;i<structures.length;i+=6){
   const batch=await Promise.all(structures.slice(i,i+6).map(async structure=>{
    try{return {structure:structure.nom_entite,...await syncPnlsStructure(req,structure,m,y,download,opts)};}
    catch(error){return {structure:structure.nom_entite,status:'error',message:error.status?error.message:'Connexion ou lecture PNLS-CI impossible.'};}
   }));
   results.push(...batch);
  }
  res.json({ok:true,results});
 }));
 app.get('/api/clinical/missing-current',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const [m,y]=req.query?.mois==null ? currentPeriod().split('-').map(Number).reverse() : period(req.query);
  const {rows}=await pool.query(`SELECT e.code_dhis2,e.nom_entite FROM entites e
   WHERE e.role='USER' AND NULLIF(btrim(e.code_dhis2),'') IS NOT NULL
     AND e.nom_entite NOT ILIKE 'ASC:%'
     AND concat(e.nom_entite,' ',e.code_structure) NOT ILIKE '%ICCM%'
     AND NOT EXISTS (SELECT 1 FROM clinical_reports r WHERE r.code_dhis2=e.code_dhis2
        AND r.mois=$1 AND r.annee=$2)
   ORDER BY e.nom_entite`,[m,y]);
  res.json({ok:true,mois:m,annee:y,rows});
 }));
 app.post('/api/clinical/import',route(async(req,res)=>{
  const missingOnly=req.body.missing_only===true;
  const origin=req.body.pnls_origin;
  if(origin!=null&&(!missingOnly||!['validated','submitted','local'].includes(origin)))throw fail('Provenance PNLS-CI invalide.');
  if(missingOnly&&req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);
  const opts=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  let buffer;try{buffer=Buffer.from(String(req.body.file_base64||''),'base64');}catch{buffer=Buffer.alloc(0);}
  if(!buffer.length||buffer.length>8*1024*1024)throw fail('Fichier manquant ou trop volumineux (8 Mo maximum).');
  let parsed;try{parsed=await importer.parseWorkbook(buffer,{includeMetadata:missingOnly});}catch(e){throw fail(e.message);}
  if(!parsed.rows.length)throw fail('Aucune ligne de données trouvée dans le fichier.');
  if(missingOnly){
   const [m,y]=period(req.body);
   if(!origin&&periodKey(m,y)!==currentPeriod())throw fail('Cet import est réservé au mois en cours.');
   const structure=await scope(req),dhis=structure.code_dhis2;
   for(const {metadata} of parsed.rows){
    const code=String(metadata?.code_ets??'').trim();
    if(origin&&origin!=='local'&&(!code||!metadata?.periode))throw fail('Un export PNLS-CI doit indiquer le code ETS et la période.');
    if(code&&code!==dhis&&code!==String(structure.code_structure||'').trim())throw fail('Le code établissement du classeur diffère de celui de la structure sélectionnée.');
    const cell=metadata?.periode;
    const sourcePeriod=cell instanceof Date?cell.toISOString().slice(0,7):String(cell??'').trim();
    if(sourcePeriod&&![periodKey(m,y),pnlsPeriod(m,y),String(m).padStart(2,'0')+'/'+y,m+'/'+y].includes(sourcePeriod)){
     throw fail('La période du classeur diffère du mois de rapportage sélectionné.');
    }
   }
  }
  if(!req.body.commit){
   const s=await scope(req),[m,y]=period(req.body),rs=await reports(pool,s,m,y),known=model.snapshot(rs,m,y),monthly=rs.find(r=>r.mois===m&&r.annee===y)?.rows_json||[];
   if(missingOnly&&rs.some(r=>r.mois===m&&r.annee===y))throw fail('Une file active existe déjà pour cette structure ce mois-ci.',409);
   const {ready,errors}=evaluateImport(parsed.rows,known,monthly,opts,m,y,origin);
   res.json({ok:true,commit:false,total:parsed.rows.length,valid:ready.length,errors:errors.slice(0,500),missingColumns:parsed.missingColumns});return;
  }
  let report;
  const out=await mutate(req,async(t,rs,s,m,y)=>{
   if(missingOnly&&t.revision)throw fail('Une file active existe déjà pour cette structure ce mois-ci.',409);
   const known=model.snapshot(rs,m,y),monthly=t.rows_json;
   const {ready,errors}=evaluateImport(parsed.rows,known,monthly,opts,m,y,origin);
   if(missingOnly&&errors.length)throw fail('Corrigez les lignes signalées avant d’importer la file active entière.');
   if(!ready.length)throw fail('Aucune fiche valide dans le fichier. Corrigez les erreurs puis réessayez.');
   for(const {code,row} of ready){const finalRow={...row,code_dhis2:s.code_dhis2,mois:m,annee:y,updated_at:new Date().toISOString()};const i=fields.isSpecialCode(code)?-1:t.rows_json.findIndex(r=>r.patient_code===code);if(i<0)t.rows_json.push(finalRow);else t.rows_json[i]=finalRow;}
   t.status=['validated','submitted'].includes(origin)?'VALIDE':'BROUILLON';report={imported:ready.length,errors,status:t.status};
  });
  res.json({ok:true,commit:true,...out,imported:report.imported,status:report.status,skipped:report.errors.length,errors:report.errors.slice(0,500)});
 }));
 app.get('/api/clinical/onvd/template',route(async(req,res)=>{
  const structure=await scope(req),[m,y]=period(req.query);
  const localCode=String(structure.code_structure||'').trim();
  const buf=await importer.buildWorkbook({structure,mois:m,annee:y,mode:'pnls-template',pnlsCode:/^[0-9]{5}$/.test(localCode)?localCode:''});
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('Modele-dispensation-PNLS-'+periodKey(m,y)+'.xlsx');
  res.send(Buffer.from(buf));
 }));
 app.post('/api/clinical/onvd',route(async(req,res)=>{
  const [month,year]=period(req.body),structure=await scope(req);
  const decode=(key)=>{
   const value=req.body[key];
   if(typeof value!=='string'||value.length>11200000)throw fail('Choisissez un classeur Excel de 8 Mo maximum par source.');
   const bytes=Buffer.from(value,'base64');
   if(!bytes.length||bytes.length>8*1024*1024)throw fail('Le classeur est vide ou dépasse 8 Mo.');
   return bytes;
  };
  const files=await Promise.all([
   importer.parseOnvd(decode('pharmacy'),'pharmacy',year,month),
   importer.parseOnvd(decode('clinic'),'clinic',year,month)
  ]).catch(error=>{throw fail(error.message);});
  const expectedCodes=[structure.code_dhis2,String(structure.code_structure||'').trim()];
  const expectedPeriods=[periodKey(month,year),pnlsPeriod(month,year),String(month).padStart(2,'0')+'/'+year,month+'/'+year];
  for(const {metadata} of files.flat()){
   if(!metadata)continue;
   const code=String(metadata.code_ets??'').trim();
   const p=metadata.periode instanceof Date?metadata.periode.toISOString().slice(0,7):String(metadata.periode??'').trim();
   if(code&&!expectedCodes.includes(code))throw fail('Le code ETS du fichier diffère de celui de la structure sélectionnée.');
   if(p&&!expectedPeriods.includes(p))throw fail('La période du fichier diffère du mois sélectionné.');
  }
  if(!files[0].length&&!files[1].length)throw fail('Aucune fiche patient trouvée dans les deux classeurs.');
  const {compile}=require('./onvd-compile');
  const corrections=req.body.corrections||{};
  if(typeof corrections!=='object'||Array.isArray(corrections)||Object.entries(corrections).some(([id,patch])=>
   id.length>700||!patch||typeof patch!=='object'||Array.isArray(patch)
   ||Object.entries(patch).some(([field,value])=>field==='patient_code'||!Object.hasOwn(fields.fields,field)||typeof value!=='string'||value.length>500)
  ))throw fail('Corrections invalides.');
  const options=(await pool.query('SELECT payload FROM clinical_options WHERE id=1')).rows[0]?.payload||{};
  const apply=records=>compile({pharmacy:files[0],clinic:files[1],history:model.snapshot(records,month,year),
   corrections,month,year,coerce:importer.coerceRow,options});
  const blocked=r=>r.missing.length||r.unresolved.length||r.errors.length;
  if(!req.body.commit){
   const records=await reports(pool,structure,month,year);
   const results=apply(records);
   const pending=results.filter(blocked).length;
   const revision=records.find(r=>r.mois===month&&r.annee===year)?.revision||0;
   return res.json({ok:true,revision,pending,rows:results.map(({row,...visible})=>visible)});
  }
  let saved=0;
  const result=await mutate(req,(target,records)=>{
   const results=apply(records);
   if(!results.length||results.some(blocked))throw fail('Corrigez les écarts avant d’enregistrer le registre.');
   const original=new Map(target.rows_json.map((row,i)=>[row.patient_code,i]));
   for(const {row} of results){
    const index=original.get(row.patient_code);
    const record={...row,code_dhis2:structure.code_dhis2,mois:month,annee:year,updated_at:new Date().toISOString()};
    if(fields.isSpecialCode(row.patient_code)){
     const duplicate=target.rows_json.some(old=>['patient_code','derniere_dispensation','jours_dispenses','regime','sexe','age','poids']
      .every(key=>String(old[key]??'')===String(row[key]??'')));
     if(duplicate)continue;
    }
    if(index!=null&&!fields.isSpecialCode(row.patient_code))target.rows_json[index]=record;
    else target.rows_json.push(record);
    saved++;
   }
   if(saved)target.status='BROUILLON';
  });
  res.json({ok:true,...result,saved});
 }));
 app.post('/api/clinical/onvd/export',route(async(req,res)=>{
  if(req.clinicalActor.role!=='ADMIN')throw fail('Le transfert PNLS-CI est réservé à l’administration.',403);
  const [m,y]=period(req.body),structure=await scope(req);
  const code=String(req.body.code_ets||'').trim();
  if(!/^[0-9]{5}$/.test(code))throw fail('Renseignez le code ETS à cinq chiffres.');
  const {rows:[report]}=await pool.query('SELECT status,revision,rows_json FROM clinical_reports WHERE code_dhis2=$1 AND mois=$2 AND annee=$3',[structure.code_dhis2,m,y]);
  if(report?.status!=='VALIDE'||!report.rows_json.length)throw fail('Validez d’abord le registre de la période.',409);
  if(Number(req.body.revision)!==report.revision)throw fail('Le registre a changé. Actualisez la page.',409);
  const buffer=await importer.buildWorkbook({structure,mois:m,annee:y,rows:report.rows_json,mode:'pnls',pnlsCode:code});
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('PNLS-'+code+'-'+periodKey(m,y)+'.xlsx');
  res.send(Buffer.from(buffer));
 }));
 app.get('/api/clinical/statuses',route(async(req,res)=>{if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);const [m,y]=period(req.query);res.json({ok:true,rows:(await pool.query('SELECT code_dhis2,status,revision FROM clinical_reports WHERE mois=$1 AND annee=$2',[m,y])).rows});}));
 app.post('/api/clinical/sync',route(async(req,res)=>{if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);const {structures=[],records=[],options}=req.body;if(!Array.isArray(records)||records.length>50)throw fail('Lot trop volumineux.');const c=await pool.connect();try{await c.query('BEGIN');for(const s of structures){if(!s.code_dhis2||/ICCM/i.test(s.code_structure))continue;const q=await c.query('SELECT id FROM entites WHERE code_structure=$1 AND role=$2',[s.code_structure,'USER']);if(q.rows.length!==1)throw fail('Structure non résolue : '+s.code_structure);await c.query('UPDATE entites SET code_dhis2=$1 WHERE id=$2',[s.code_dhis2,q.rows[0].id]);}if(options)await c.query('INSERT INTO clinical_options(id,payload) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload',[JSON.stringify(options)]);const result=[];for(const r of records){const [m,y]=period(r),dhis=String(r.code_dhis2);await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[dhis]);if(!Array.isArray(r.rows)||r.rows.some(x=>String(x.code_dhis2)!==dhis))throw fail('Rattachement DHIS2 invalide.');if(new Set(r.rows.map(x=>x.patient_code)).size!==r.rows.length)throw fail('Doublons dans le lot.');await c.query('SELECT pg_advisory_xact_lock(hashtext($1),$2)',[dhis,y*100+m]);const old=(await c.query('SELECT revision FROM clinical_reports WHERE code_dhis2=$1 AND mois=$2 AND annee=$3',[dhis,m,y])).rows[0];if(Number(old?.revision||0)!==Number(r.base_revision||0))throw fail('Conflit de synchronisation : '+dhis+' '+y+'-'+m,409);const q=await c.query('INSERT INTO clinical_reports(code_dhis2,mois,annee,rows_json,summary_json,status) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code_dhis2,mois,annee) DO UPDATE SET rows_json=EXCLUDED.rows_json,summary_json=EXCLUDED.summary_json,status=EXCLUDED.status,revision=clinical_reports.revision+1,updated_at=now() RETURNING revision',[dhis,m,y,JSON.stringify(r.rows),JSON.stringify(r.summary||null),r.status||'BROUILLON']);result.push({code_dhis2:dhis,mois:m,annee:y,revision:q.rows[0].revision});}await c.query('COMMIT');res.json({ok:true,records:result});}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}));
 app.get('/api/clinical/sync/export',route(async(req,res)=>{if(req.clinicalActor.role!=='ADMIN')throw fail('Accès district requis.',403);const after=Number(req.query.offset||0);res.json({ok:true,records:(await pool.query('SELECT * FROM clinical_reports ORDER BY code_dhis2,annee,mois LIMIT 30 OFFSET $1',[after])).rows});}));
 return {ready,query:async(req,sql,params)=>{await ready;if(req.clinicalActor.role==='ADMIN')return pool.query(sql,params);if(/^\s*SELECT\s+cle\s*,\s*valeur\s+FROM\s+parametres\s*;?\s*$/i.test(sql))return pool.query("SELECT cle,valeur FROM parametres WHERE cle IN ('mois_actif','annee_active','saisie_ouverte')");return legacyPool.query(sql,params);}};
};

