package ci.toumodi.inventaireds;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.*;
import org.json.*;
import java.util.concurrent.TimeUnit;

public final class SyncWorker extends Worker {
 static final String WORK_NAME="inventory-outbox";
 public SyncWorker(@NonNull Context context,@NonNull WorkerParameters parameters){super(context,parameters);}
 // Called off the UI thread at startup, including after an application upgrade.
 public static void recover(Context context){
  WorkManager.getInstance(context).cancelUniqueWork("inventory-outbox-recovery");
  if(LocalDatabase.open(context).queries().next()!=null)schedule(context);
 }
 public static void schedule(Context context){
  Constraints constraints=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
  OneTimeWorkRequest request=new OneTimeWorkRequest.Builder(SyncWorker.class).setConstraints(constraints).setBackoffCriteria(BackoffPolicy.EXPONENTIAL,5,TimeUnit.MINUTES).build();
  WorkManager manager=WorkManager.getInstance(context);manager.cancelUniqueWork("inventory-outbox-recovery");
  manager.enqueueUniqueWork(WORK_NAME,ExistingWorkPolicy.APPEND_OR_REPLACE,request);
 }
 @NonNull @Override public Result doWork(){
  LocalDatabase db=LocalDatabase.open(getApplicationContext());SecretStore secrets=new SecretStore(getApplicationContext());int processed=0;
  while(!isStopped()&&processed++<30){
   LocalDatabase.Job job=db.queries().next();if(job==null)return Result.success();
   job.status="SENDING";job.attempts++;job.updated=System.currentTimeMillis();if(!persist(db,job))continue;
   try{
    String authorization;try{authorization=secrets.get("device:"+job.owner);}catch(Exception invalid){throw new DistrictTransport.Failure(401,"Autorisation locale à renouveler. Vos comptages sont conservés.");}JSONObject auth=authorization.isEmpty()?new JSONObject():new JSONObject(authorization);
    JSONObject payload=new JSONObject(job.payload),prior=new JSONObject(job.progress),receipt=payload.optJSONObject("receipt");
    if(receipt!=null&&"SUPPLIER_PAYMENT".equals(receipt.optString("kind"))&&!prior.has("receipt"))try{receipt.put("attachment",new SharedReceiptStore(getApplicationContext()).attachment(job.owner,receipt.getString("source_id")));}catch(Exception unavailable){throw new DistrictTransport.Failure(422,"Justificatif PDF indisponible. Partagez à nouveau le même reçu puis reprenez l’envoi.");}
    JSONObject result=new SyncEngine(new DistrictTransport()).run(payload,prior,auth,progress->{
     job.progress=progress.toString();if(progress.has("receivedAt"))job.received=progress.getLong("receivedAt");job.updated=System.currentTimeMillis();if(!persist(db,job))throw new ObsoleteJob();
    });
    job.progress=result.toString();job.status=result.has("review")?"REVIEW":"RECEIVED";job.error=result.optString("review");job.updated=System.currentTimeMillis();persist(db,job);
   }catch(ObsoleteJob ignored){continue;}
   catch(DistrictTransport.Failure failure){
    job.error=failure.getMessage();job.updated=System.currentTimeMillis();
    if(failure.status==401)job.status="AUTH";else if(failure.status==409)job.status="CONFLICT";else if(failure.status>=400&&failure.status<500&&failure.status!=408&&failure.status!=429)job.status="REVIEW";else job.status="RETRY";
    if(!persist(db,job))continue;if(job.status.equals("RETRY"))return Result.retry();
   }catch(Exception failure){job.status="RETRY";job.error="Envoi interrompu. Reprise automatique au retour du réseau.";job.updated=System.currentTimeMillis();if(persist(db,job))return Result.retry();}
  }
  if(isStopped())return Result.retry();if(db.queries().next()!=null)schedule(getApplicationContext());return Result.success();
 }
 static boolean persist(LocalDatabase db,LocalDatabase.Job job){return db.queries().updateJob(job.id,job.fingerprint,job.status,job.progress,job.error,job.attempts,job.updated,job.received)==1;}
 private static final class ObsoleteJob extends Exception {}
}
