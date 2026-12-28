package ci.toumodi.inventaireds;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.*;
import androidx.work.testing.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.util.List;
import java.util.concurrent.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class SyncWorkerTest {
 Context context;
 WorkManager manager;
 @Before public void setup(){
  context=ApplicationProvider.getApplicationContext();
  WorkManagerTestInitHelper.initializeTestWorkManager(context,new Configuration.Builder().setExecutor(new SynchronousExecutor()).setTaskExecutor(new SynchronousExecutor()).build());
  manager=WorkManager.getInstance(context);
 }
 @After public void close()throws Exception{manager.cancelAllWork().getResult().get();LocalDatabase.closeInstance();context.deleteDatabase("inventory-v5.db");}
 @Test public void pendingWorkWaitsForNetworkAndStopsAfterDraining()throws Exception{
  PeriodicWorkRequest legacy=new PeriodicWorkRequest.Builder(SyncWorker.class,15,TimeUnit.MINUTES).setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build();
  manager.enqueueUniquePeriodicWork("inventory-outbox-recovery",ExistingPeriodicWorkPolicy.KEEP,legacy).getResult().get();
  SyncWorker.schedule(context);
  assertEquals(WorkInfo.State.CANCELLED,manager.getWorkInfoById(legacy.getId()).get().getState());
  List<WorkInfo> work=manager.getWorkInfosForUniqueWork(SyncWorker.WORK_NAME).get();assertEquals(1,work.size());
  WorkInfo pending=work.get(0);assertEquals(WorkInfo.State.ENQUEUED,pending.getState());assertEquals(0,pending.getRunAttemptCount());
  assertEquals(NetworkType.CONNECTED,pending.getConstraints().getRequiredNetworkType());
  ExecutorService executor=Executors.newSingleThreadExecutor();
  try{executor.submit(()->WorkManagerTestInitHelper.getTestDriver(context).setAllConstraintsMet(pending.getId())).get();}finally{executor.shutdownNow();}
  assertEquals(WorkInfo.State.SUCCEEDED,manager.getWorkInfoById(pending.getId()).get().getState());
  assertEquals(1,manager.getWorkInfosForUniqueWork(SyncWorker.WORK_NAME).get().size());
 }
 @Test public void startupWithoutPendingDataSchedulesNothing()throws Exception{
  ExecutorService executor=Executors.newSingleThreadExecutor();
  try{executor.submit(()->SyncWorker.recover(context)).get();}finally{executor.shutdownNow();}
  assertTrue(manager.getWorkInfosForUniqueWork(SyncWorker.WORK_NAME).get().isEmpty());
 }
}
