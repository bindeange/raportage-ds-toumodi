package ci.toumodi.inventaireds;

import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import java.io.IOException;
import java.util.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class SyncEngineTest {
 static class FakeDistrict extends DistrictTransport {
  int inventoryCalls,payments;boolean loseInventory=true,losePayment=true;final Set<String> invoices=new HashSet<>(),receipts=new HashSet<>();
  @Override public JSONObject post(String path,JSONObject body,String token)throws Exception{
   assertEquals("invdev_fictif",token);
   if(path.equals("inventory/inventories/sync")){inventoryCalls++;String id=body.getJSONObject("inventory").getString("id");invoices.add(id);if(loseInventory){loseInventory=false;throw new IOException("accusé perdu");}return new JSONObject().put("ok",true).put("inventory_id",id).put("lines",2).put("sync_revision",1);}
   if(path.endsWith("/finalize")){String id=body.getString("inventory");if(receipts.add(id))payments++;if(losePayment){losePayment=false;throw new IOException("reçu perdu");}return new JSONObject().put("ok",true).put("finalized",true).put("physical",900).put("theoretical",1000);}
   if(path.endsWith("audit/sync"))return new JSONObject().put("ok",true).put("accepted",new JSONArray());
   throw new AssertionError(path);
  }
 }
 JSONObject job()throws Exception{return new JSONObject("{inventory:{id:'inv-unique',structure:'Centre fictif',agent:'Alice',date:'2025-01-01',validated:true,lines:[{id:'a',lot:'LOT1',quantity:2},{id:'b',lot:'LOT2',quantity:0}]},articles:[],catalog:{barcodes:[],lots:[]},requiresReconciliation:true,reconciliation:{entity:1,inventory:'inv-unique',payment:100,receipt:'REF-UNIQUE',expected:1100,complete:true},audit:[]}");}
 JSONObject auth()throws Exception{return new JSONObject("{token:'invdev_fictif',user:{id:1,role:'ADMIN'}}");}
 @Test public void lostAcknowledgmentsResumeWithoutDuplicatingInventoryOrPayment()throws Exception{
  FakeDistrict district=new FakeDistrict();SyncEngine engine=new SyncEngine(district);JSONObject progress=new JSONObject();List<String> saved=new ArrayList<>();
  for(int retry=0;retry<3;retry++)try{engine.run(job(),progress,auth(),p->saved.add(p.toString()));}catch(IOException expected){}
  assertEquals(1,district.invoices.size());assertEquals(2,district.inventoryCalls);assertEquals(1,district.payments);assertTrue(progress.has("accountResult"));
  assertTrue(saved.stream().anyMatch(s->s.contains("receivedAt")));assertTrue(progress.getBoolean("auditSent"));
 }
 @Test public void absentAuthorizationMakesNoNetworkRequest()throws Exception{
  FakeDistrict district=new FakeDistrict();try{new SyncEngine(district).run(job(),new JSONObject(),new JSONObject(),p->{});fail("missing auth");}catch(DistrictTransport.Failure e){assertEquals(401,e.status);}
  assertEquals(0,district.inventoryCalls);
 }
 @Test public void receivedInventoryRemainsVisibleWhenDistrictReviewIsRequired()throws Exception{
  FakeDistrict district=new FakeDistrict();district.loseInventory=false;JSONObject request=job();request.remove("reconciliation");JSONObject progress=new SyncEngine(district).run(request,new JSONObject(),auth(),p->{});
  assertTrue(progress.has("inventory"));assertTrue(progress.has("review"));assertEquals(0,district.payments);
 }
}
