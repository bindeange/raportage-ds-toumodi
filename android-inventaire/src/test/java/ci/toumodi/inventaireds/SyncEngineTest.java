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
 @Test public void receiptAcknowledgmentLossReusesSameIdAndPersistsConfirmation()throws Exception{
  Set<String> ids=new HashSet<>();int[] calls={0};DistrictTransport transport=new DistrictTransport(){@Override public JSONObject post(String path,JSONObject body,String token)throws Exception{
   assertEquals("inventory/billing/receipts",path);calls[0]++;ids.add(body.getString("id"));if(calls[0]==1)throw new IOException("ack lost");return new JSONObject().put("ok",true).put("document",new JSONObject().put("id",body.getString("id")).put("number","REC-DS-0000001"));
  }};
  JSONObject request=new JSONObject().put("receipt",new JSONObject().put("id","receipt-test").put("amount",100));JSONObject progress=new JSONObject();List<String> saved=new ArrayList<>();SyncEngine engine=new SyncEngine(transport);
  try{engine.run(request,progress,auth(),p->saved.add(p.toString()));fail();}catch(IOException expected){}
  engine.run(request,progress,auth(),p->saved.add(p.toString()));engine.run(request,progress,auth(),p->saved.add(p.toString()));
  assertEquals(1,ids.size());assertEquals(2,calls[0]);assertTrue(progress.has("receipt"));assertTrue(saved.get(0).contains("receivedAt"));
 }
 @Test public void supplierPaymentRequiresArchiveAcknowledgmentAndAcceptsLinkedExistingDocument()throws Exception{
  JSONObject request=new JSONObject().put("receipt",new JSONObject().put("id","new-local-receipt").put("kind","SUPPLIER_PAYMENT").put("source_id","pdf-sha").put("amount",300).put("day","2026-01-02"));
  int[] calls={0};DistrictTransport transport=new DistrictTransport(){@Override public JSONObject post(String path,JSONObject body,String token)throws Exception{
   assertEquals("inventory/billing/supplier-receipts",path);calls[0]++;
   JSONObject result=new JSONObject().put("document",new JSONObject().put("id","existing-payment").put("number","VFN-DS-1").put("amount",300).put("day","2026-01-02"));
   if(calls[0]>1)result.put("attachment",new JSONObject().put("id","archive-id").put("sha256","pdf-sha"));return result;
  }};
  JSONObject progress=new JSONObject();SyncEngine engine=new SyncEngine(transport);
  try{engine.run(request,progress,auth(),p->{});fail("archive not confirmed");}catch(IOException expected){}
  assertFalse(progress.has("receivedAt"));
  engine.run(request,progress,auth(),p->{});engine.run(request,progress,auth(),p->{});
  assertEquals(2,calls[0]);assertEquals("existing-payment",progress.getJSONObject("receipt").getString("id"));assertEquals("pdf-sha",progress.getJSONObject("attachment").getString("sha256"));
 }
}
