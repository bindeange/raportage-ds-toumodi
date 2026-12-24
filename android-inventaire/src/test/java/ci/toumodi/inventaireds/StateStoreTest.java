package ci.toumodi.inventaireds;

import android.content.Context;
import androidx.room.Room;
import androidx.test.core.app.ApplicationProvider;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.util.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class StateStoreTest {
 Context context;LocalDatabase db;StateStore store;MemorySecrets secrets;
 static class MemorySecrets extends SecretStore {
  final Map<String,String> values=new HashMap<>();MemorySecrets(Context context){super(context);}
  @Override public void put(String owner,String value){values.put(owner,value);}
  @Override public String get(String owner){return values.getOrDefault(owner,"");}
 }
 @Before public void setup(){context=ApplicationProvider.getApplicationContext();db=Room.inMemoryDatabaseBuilder(context,LocalDatabase.class).allowMainThreadQueries().build();secrets=new MemorySecrets(context);store=new StateStore(context,db,secrets,false);}
 @After public void close(){db.close();}
 JSONObject state()throws Exception{return new JSONObject("{users:[{n:'Alice',h:'local-hash',r:'admin'}],sess:[{id:'B',user:'Alice',lines:[{id:'b1',ic:'a',lot:'LOT2',q:0,pv:0}]},{id:'A',user:'Alice',lines:[{id:'a1',ic:'a',lot:'LOT1',q:2.5,pv:120.5}]}],cat:{a:{dci:'Produit fictif',prix:120.5,unit:'Boîte',lots:{LOT1:{exp:'2028-02-29'},LOT2:{exp:'2029-01-01'}}}},bc:{'01234':'a'},audit:[],deviceAuth:{Alice:{token:'invdev_fictif',user:{id:1,role:'ADMIN'}}},oms:{token:'oms-fictif',user:'operator'}}");}
 @Test public void migrationPreservesOrderPricesZerosAndCredentialsSeparately()throws Exception{
  store.save(state().toString(),"[]");JSONObject restored=new JSONObject(store.load());
  assertEquals("B",restored.getJSONArray("sess").getJSONObject(0).getString("id"));assertEquals("A",restored.getJSONArray("sess").getJSONObject(1).getString("id"));
  assertEquals(0,restored.getJSONArray("sess").getJSONObject(0).getJSONArray("lines").getJSONObject(0).getDouble("pv"),0);
  assertEquals(120.5,restored.getJSONObject("cat").getJSONObject("a").getDouble("prix"),0);
  assertEquals("2028-02-29",restored.getJSONObject("cat").getJSONObject("a").getJSONObject("lots").getJSONObject("LOT1").getString("exp"));
  assertFalse(restored.toString().contains("invdev_fictif"));assertFalse(restored.toString().contains("oms-fictif"));
  assertTrue(secrets.get("device:Alice").contains("invdev_fictif"));assertEquals("oms-fictif",secrets.get("oms"));
  assertTrue(store.health().getLong("backupAt")>0);
 }
 JSONObject job(String owner,String fingerprint)throws Exception{return new JSONObject().put("key","B").put("owner",owner).put("fingerprint",fingerprint).put("inventory",new JSONObject().put("id","fictif"));}
 @Test public void localWriteAndOutboxAreAtomicAndAnotherOwnerCannotOverwrite()throws Exception{
  JSONObject original=state();store.save(original.toString(),new JSONArray().put(job("Alice","first")).toString());
  original.getJSONObject("cat").getJSONObject("a").put("prix",999);
  try{store.save(original.toString(),new JSONArray().put(job("Bob","other")).toString());fail("cross-owner write");}catch(IllegalArgumentException expected){}
  assertEquals(120.5,new JSONObject(store.load()).getJSONObject("cat").getJSONObject("a").getDouble("prix"),0);
  assertEquals("Alice",db.queries().job("B").owner);assertEquals("first",db.queries().job("B").fingerprint);
 }
 @Test public void staleWorkerCannotReplaceNewerPayload()throws Exception{
  store.save(state().toString(),new JSONArray().put(job("Alice","first")).toString());
  store.save(state().toString(),new JSONArray().put(job("Alice","second")).toString());
  assertEquals(0,db.queries().updateJob("B","first","RECEIVED","{}","",1,1,1));
  assertEquals("second",db.queries().job("B").fingerprint);assertEquals("QUEUED",db.queries().job("B").status);
 }
 @Test public void anotherWindowCannotOverwriteNewerState()throws Exception{
  store.save(state().toString(),"[]");StateStore other=new StateStore(context,db,secrets,false);other.load();
  JSONObject changed=state();changed.getJSONObject("cat").getJSONObject("a").put("prix",150);store.save(changed.toString(),"[]");
  try{other.save(state().toString(),"[]");fail("stale state write");}catch(IllegalStateException expected){}
  assertEquals(150,new JSONObject(store.load()).getJSONObject("cat").getJSONObject("a").getDouble("prix"),0);
 }
 @Test public void unreadableIndexUsesSnapshotAndBlocksWritesUntilRecovery()throws Exception{
  store.save(state().toString(),"[]");LocalDatabase.Record meta=db.queries().records().stream().filter(row->row.section.equals("meta")).findFirst().get();meta.json="broken";db.queries().put(meta);
  assertEquals(2,new JSONObject(store.load()).getJSONArray("sess").length());assertTrue(store.health().getBoolean("recovery"));
  try{store.save(state().toString(),"[]");fail("write in recovery mode");}catch(java.io.IOException expected){}
 }
 @Test public void anEmptyDatabaseCannotHideAnExistingSnapshot()throws Exception{
  store.save(state().toString(),"[]");db.clearAllTables();assertEquals(2,new JSONObject(store.load()).getJSONArray("sess").length());assertTrue(store.health().getBoolean("recovery"));
 }
 @Test public void restoringPreservesOriginalDatabaseAndRebuildsPendingTransmission()throws Exception{
  java.util.concurrent.ExecutorService executor=java.util.concurrent.Executors.newSingleThreadExecutor();
  try{executor.submit(()->{try{
   LocalDatabase.closeInstance();StateStore disk=new StateStore(context);JSONObject data=state();data.put("deviceAuth",new JSONObject());data.getJSONObject("oms").remove("token");data.getJSONArray("sess").getJSONObject(0).put("nativeQueuedFingerprint","pending");
   disk.save(data.toString(),"[]");LocalDatabase.Record meta=LocalDatabase.open(context).queries().metadata();meta.json="corrupt";LocalDatabase.open(context).queries().put(meta);
   disk.load();disk.restoreSnapshot();JSONObject restored=new JSONObject(new StateStore(context).load());assertEquals(2,restored.getJSONArray("sess").length());assertFalse(restored.getJSONArray("sess").getJSONObject(0).has("nativeQueuedFingerprint"));
   assertTrue(java.util.Arrays.stream(context.getDatabasePath("inventory-v5.db").getParentFile().list()).anyMatch(name->name.startsWith("inventory-v5-preserved-")));
  }catch(Exception e){throw new RuntimeException(e);}finally{LocalDatabase.closeInstance();}}).get();}finally{executor.shutdownNow();}
 }
}
