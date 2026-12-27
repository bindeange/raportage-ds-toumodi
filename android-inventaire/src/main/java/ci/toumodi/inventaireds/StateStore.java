package ci.toumodi.inventaireds;

import android.content.Context;
import android.util.AtomicFile;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Transactional records, five rotating recovery snapshots, and a persistent outbox. */
public final class StateStore {
 static final Set<String> OBJECTS=new HashSet<>(Arrays.asList("cat","bc","codeDetails","pendingArticles","pendingCodes","pendingLots","deviceAuth"));
 static final Set<String> ARRAYS=new HashSet<>(Arrays.asList("sess","audit","billingDocuments"));
 static final int MAX=32*1024*1024;
 private final Context context;
 private final LocalDatabase database;
 private final SecretStore secrets;
 private final File backups;
 private long lastBackup;
 private boolean recovery;
 private final boolean background;
 private long revision;
 private Map<String,LocalDatabase.Record> cachedRecords;
 public StateStore(Context context){this(context,LocalDatabase.open(context),new SecretStore(context),true);}
 StateStore(Context context,LocalDatabase database,SecretStore secrets,boolean background){this.context=context.getApplicationContext();this.database=database;this.secrets=secrets;this.background=background;backups=new File(context.getFilesDir(),"inventory-recovery");backups.mkdirs();}
 public static JSONObject parse(String value)throws JSONException{
  if(value==null||value.length()>MAX)throw new JSONException("Données locales trop volumineuses.");
  JSONObject root=new JSONObject(value);if(!(root.opt("users") instanceof JSONArray)||!(root.opt("sess") instanceof JSONArray))throw new JSONException("Sauvegarde locale incomplète.");
  return root;
 }
 JSONObject stripSecrets(JSONObject state)throws Exception{
  JSONObject auth=state.optJSONObject("deviceAuth");
  if(auth!=null)for(Iterator<String> it=auth.keys();it.hasNext();){String owner=it.next();JSONObject a=auth.optJSONObject(owner);if(a!=null&&a.has("token")){
   if(!a.optString("token").isEmpty())secrets.put("device:"+owner,a.toString());a.remove("token");
  }}
  JSONObject oms=state.optJSONObject("oms");if(oms!=null&&oms.has("token")){if(!oms.optString("token").isEmpty())secrets.put("oms",oms.optString("token"));oms.remove("token");}
  return state;
 }
 private Map<String,LocalDatabase.Record> rows(JSONObject state)throws JSONException{
  Map<String,LocalDatabase.Record> rows=new LinkedHashMap<>();JSONObject meta=new JSONObject(state.toString());
  for(String section:OBJECTS){JSONObject values=state.optJSONObject(section);if(values!=null){meta.remove(section);for(Iterator<String> i=values.keys();i.hasNext();){String key=i.next();add(rows,section,key,values.get(key));}}}
  JSONObject order=new JSONObject();
  for(String section:ARRAYS){JSONArray values=state.optJSONArray(section);if(values!=null){meta.remove(section);JSONArray keys=new JSONArray();order.put(section,keys);Set<String> ids=new HashSet<>();for(int i=0;i<values.length();i++){
   JSONObject object=values.getJSONObject(i);String key=object.optString("id",String.valueOf(i));if(!ids.add(key))throw new JSONException("Identifiant local en double : "+section);keys.put(key);add(rows,section,key,object);
  }}}
  meta.put("__nativeOrder",order).put("__nativeRevision",revision+1);add(rows,"meta","root",meta);return rows;
 }
 private void add(Map<String,LocalDatabase.Record> rows,String section,String key,Object value)throws JSONException{
  LocalDatabase.Record record=new LocalDatabase.Record();record.id=section+":"+android.util.Base64.encodeToString(key.getBytes(StandardCharsets.UTF_8),android.util.Base64.NO_WRAP);record.section=section;
  String encoded=new JSONArray().put(value).toString();record.json=encoded.substring(1,encoded.length()-1);record.updated=System.currentTimeMillis();
  if(value instanceof JSONObject){JSONObject v=(JSONObject)value;record.owner=v.optString("user",v.optString("by",""));record.label=v.optString("dci",v.optString("name",""));record.program=v.optString("prog",v.optString("p",""));}
  rows.put(record.id,record);
 }
 private void commit(JSONObject state,JSONArray jobs)throws Exception{
  Map<String,LocalDatabase.Record> desired=rows(state);
  database.runInTransaction(()->{
   LocalDatabase.Record metadata=database.queries().metadata();try{long current=metadata==null?0:new JSONObject(metadata.json).optLong("__nativeRevision");if(current!=revision)throw new IllegalStateException("Les données ont changé dans une autre fenêtre. Rouvrez l’application avant de poursuivre.");}catch(JSONException invalid){throw new IllegalStateException("L’index local nécessite une restauration.");}
   Map<String,LocalDatabase.Record> old=new HashMap<>();if(cachedRecords!=null)old.putAll(cachedRecords);else for(LocalDatabase.Record row:database.queries().records())old.put(row.id,row);
   for(LocalDatabase.Record row:desired.values()){LocalDatabase.Record before=old.remove(row.id);if(before==null||!before.json.equals(row.json))database.queries().put(row);}
   for(String id:old.keySet())database.queries().remove(id);
   if(jobs!=null)for(int i=0;i<jobs.length();i++)try{
    JSONObject item=jobs.getJSONObject(i);String owner=item.getString("owner"),id=item.getString("key");String fingerprint=item.getString("fingerprint");
    if(owner.trim().isEmpty()||owner.length()>120||id.length()>160)throw new JSONException("Identifiant de transmission invalide.");
    LocalDatabase.Job oldJob=database.queries().job(id);
    if(oldJob!=null&&!oldJob.owner.equals(owner))throw new JSONException("Inventaire associé à un autre opérateur.");
    if(oldJob!=null&&oldJob.fingerprint.equals(fingerprint))continue;
    LocalDatabase.Job job=new LocalDatabase.Job();job.id=id;job.owner=owner;job.fingerprint=fingerprint;job.payload=item.toString();job.updated=System.currentTimeMillis();
    database.queries().putJob(job);
   }catch(JSONException e){throw new IllegalArgumentException(e.getMessage(),e);}
  });
  revision++;cachedRecords=desired;
 }
 public synchronized JSONObject save(String raw,String jobsRaw)throws Exception{
  if(recovery)throw new IOException("Restaurez la sauvegarde avant de modifier les comptages.");
  JSONObject state=stripSecrets(parse(raw));if(jobsRaw!=null&&jobsRaw.length()>MAX*2)throw new IOException("File d’envoi trop volumineuse. Exportez une sauvegarde avant de poursuivre.");JSONArray jobs=new JSONArray(jobsRaw==null?"[]":jobsRaw);
  if(jobs.length()>5000)throw new IOException("Trop de transmissions simultanées.");
  commit(state,jobs);
  long now=System.currentTimeMillis();boolean needsBackup=lastBackup==0||now-lastBackup>60000||jobs.length()>0;
  if(needsBackup){try{snapshot(state.toString());}catch(IOException failure){return new JSONObject().put("ok",true).put("backupWarning","Base enregistrée, copie de secours indisponible.");}}
  if(background&&jobs.length()>0)SyncWorker.schedule(context);
  return new JSONObject().put("ok",true).put("backupAt",lastBackup);
 }
 public synchronized String load()throws Exception{
  try{
   List<LocalDatabase.Record> rows=database.queries().records();if(rows.isEmpty()){String backup=latestBackup();if(!backup.isEmpty()){recovery=true;return backup;}return "";}
   JSONObject result=null;for(LocalDatabase.Record row:rows)if(row.section.equals("meta")){result=new JSONObject(row.json);break;}
   if(result==null)throw new JSONException("Index local absent.");
   revision=result.optLong("__nativeRevision");result.remove("__nativeRevision");cachedRecords=new LinkedHashMap<>();for(LocalDatabase.Record row:rows)cachedRecords.put(row.id,row);
   JSONObject order=result.optJSONObject("__nativeOrder");result.remove("__nativeOrder");
   Map<String,Map<String,Object>> arrays=new HashMap<>();for(String name:OBJECTS)result.put(name,new JSONObject());for(String name:ARRAYS){result.put(name,new JSONArray());arrays.put(name,new LinkedHashMap<>());}
   for(LocalDatabase.Record row:rows){
    if(row.section.equals("meta"))continue;
    String key=new String(android.util.Base64.decode(row.id.substring(row.id.indexOf(':')+1),android.util.Base64.NO_WRAP),StandardCharsets.UTF_8);
    Object value=new JSONTokener(row.json).nextValue();if(OBJECTS.contains(row.section))result.getJSONObject(row.section).put(key,value);else if(ARRAYS.contains(row.section))arrays.get(row.section).put(key,value);
   }
   for(String name:ARRAYS){Map<String,Object> values=arrays.get(name);JSONArray keys=order==null?null:order.optJSONArray(name);if(keys!=null)for(int i=0;i<keys.length();i++){Object value=values.remove(keys.getString(i));if(value!=null)result.getJSONArray(name).put(value);}for(Object value:values.values())result.getJSONArray(name).put(value);}
   return parse(result.toString()).toString();
  }catch(Exception failure){recovery=true;String restored=latestBackup();if(restored.isEmpty())throw failure;return restored;}
 }
 private void snapshot(String value)throws IOException{
  int slot=context.getSharedPreferences("inventory-runtime",0).getInt("snapshot-slot",-1)+1;slot%=5;
  AtomicFile file=new AtomicFile(new File(backups,"state-"+slot+".json"));FileOutputStream out=null;
  try{out=file.startWrite();out.write(value.getBytes(StandardCharsets.UTF_8));file.finishWrite(out);lastBackup=System.currentTimeMillis();
   context.getSharedPreferences("inventory-runtime",0).edit().putInt("snapshot-slot",slot).putLong("backup-at",lastBackup).commit();
  }catch(IOException e){if(out!=null)file.failWrite(out);throw e;}
 }
 private String latestBackup(){File[] files=backups.listFiles((d,n)->n.endsWith(".json"));if(files==null)return "";Arrays.sort(files,Comparator.comparingLong(File::lastModified).reversed());for(File file:files)try{String text=new String(new AtomicFile(file).readFully(),StandardCharsets.UTF_8);return parse(text).toString();}catch(Exception ignored){}return "";}
 public synchronized JSONObject health()throws JSONException{return new JSONObject().put("ok",true).put("recovery",recovery).put("backupAt",context.getSharedPreferences("inventory-runtime",0).getLong("backup-at",0)).put("schema",1);}
 public synchronized String jobs(String owner)throws JSONException{JSONArray out=new JSONArray();for(LocalDatabase.Job job:database.queries().jobs(owner))out.put(new JSONObject().put("key",job.id).put("fingerprint",job.fingerprint).put("status",job.status).put("attempts",job.attempts).put("updated",job.updated).put("receivedAt",job.received).put("error",job.error).put("progress",new JSONObject(job.progress)));return out.toString();}
 public synchronized void retry(String owner,String id)throws Exception{LocalDatabase.Job job=database.queries().job(id);if(job==null||!job.owner.equals(owner))throw new IOException("Transmission introuvable.");if(job.status.equals("CONFLICT"))throw new IOException("Le District doit examiner le conflit avant une nouvelle validation.");job.status="QUEUED";job.error="";job.updated=System.currentTimeMillis();database.queries().putJob(job);SyncWorker.schedule(context);}
 public synchronized void authorized(String owner){boolean pending=false;for(LocalDatabase.Job job:database.queries().jobs(owner))if(job.status.equals("AUTH")){job.status="QUEUED";job.error="";job.updated=System.currentTimeMillis();database.queries().putJob(job);pending=true;}if(pending&&background)SyncWorker.schedule(context);}
 public synchronized void restoreSnapshot()throws Exception{
  if(!recovery)throw new IOException("Aucune restauration requise.");String value=latestBackup();if(value.isEmpty())throw new IOException("Aucune sauvegarde locale valide.");
  LocalDatabase.closeInstance();File original=context.getDatabasePath("inventory-v5.db");File preserved=new File(original.getParentFile(),"inventory-v5-preserved-"+System.currentTimeMillis()+".db");
  if(original.exists()&&!original.renameTo(preserved))throw new IOException("Impossible de préserver la base d’origine.");
  for(String suffix:new String[]{"-wal","-shm"}){File extra=new File(original.getPath()+suffix);if(extra.exists()&&!extra.renameTo(new File(preserved.getPath()+suffix)))throw new IOException("Le journal de la base d’origine n’a pas pu être préservé. La copie de secours reste disponible.");}
  JSONObject restored=parse(value);JSONArray inventories=restored.getJSONArray("sess");for(int i=0;i<inventories.length();i++){JSONObject inventory=inventories.getJSONObject(i);inventory.remove("nativeQueuedFingerprint");if(!inventory.optBoolean("sy"))inventory.remove("nativeStatus");}
  StateStore fresh=new StateStore(context);fresh.save(restored.toString(),"[]");
 }
}
