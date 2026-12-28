package ci.toumodi.inventaireds;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import androidx.test.core.app.ApplicationProvider;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowContentResolver;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class) @Config(sdk=28)
public class SharedReceiptStoreTest {
 Context context;File source;Uri uri=Uri.parse("content://receipt-fixture/original");
 byte[] bytes="%PDF-1.4\nSynthetic receipt for tests\n%%EOF\n".getBytes(StandardCharsets.UTF_8);
 private void clean(File file){File[] children=file.listFiles();if(children!=null)for(File child:children)clean(child);file.delete();}
 @Before public void setup()throws Exception{
  context=ApplicationProvider.getApplicationContext();clean(new File(context.getFilesDir(),"supplier-receipts"));source=new File(context.getCacheDir(),"incoming-receipt.pdf");Files.write(source.toPath(),bytes);
  ContentProvider provider=new ContentProvider(){
   public boolean onCreate(){return true;}public String getType(Uri u){return "application/pdf";}
   public Cursor query(Uri u,String[] p,String s,String[] a,String o){MatrixCursor c=new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME});c.addRow(new String[]{"Recu-test.pdf"});return c;}
   public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}public int delete(Uri u,String s,String[] a){return 0;}public int update(Uri u,ContentValues v,String s,String[] a){return 0;}
   @Override public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{return ParcelFileDescriptor.open(source,ParcelFileDescriptor.MODE_READ_ONLY);}
  };android.content.pm.ProviderInfo info=new android.content.pm.ProviderInfo();info.authority="receipt-fixture";info.exported=true;provider.attachInfo(context,info);ShadowContentResolver.registerProviderInternal("receipt-fixture",provider);
 }
 @Test public void sharedFileSurvivesSenderRemovalAndKeepsOwnerAndOriginalBytes()throws Exception{
  SharedReceiptStore store=new SharedReceiptStore(context,file->"NPSP Montant 300 FCFA");JSONObject entry=store.receive(uri);String id=entry.getString("id");
  assertEquals("NPSP Montant 300 FCFA",entry.getString("text"));assertEquals(SharedReceiptStore.digest(bytes),id);
  store.claim("Alice",id);assertTrue(source.delete());
  SharedReceiptStore restarted=new SharedReceiptStore(context);assertEquals(1,restarted.list("Alice").length());assertEquals(0,restarted.list("Bob").length());
  assertArrayEquals(bytes,android.util.Base64.decode(restarted.attachment("Alice",id).getString("data"),android.util.Base64.NO_WRAP));
  try{restarted.claim("Bob",id);fail("other owner");}catch(IOException expected){}
 }
 @Test public void reSharingSamePdfDoesNotCreateAnotherDraftAndMissingCopyCanBeRecovered()throws Exception{
  SharedReceiptStore store=new SharedReceiptStore(context,file->"Montant 100 FCFA");String id=store.receive(uri).getString("id");store.claim("Alice",id);
  assertEquals(id,store.receive(uri).getString("id"));assertEquals(1,store.list("Alice").length());
  assertTrue(store.file("Alice",id).delete());store.receive(uri);assertArrayEquals(bytes,Files.readAllBytes(store.file("Alice",id).toPath()));assertEquals(0,store.list("Bob").length());
  Files.write(store.file("Alice",id).toPath(),"damaged".getBytes(StandardCharsets.UTF_8));
  try{store.attachment("Alice",id);fail("damaged PDF");}catch(IOException expected){}
  store.receive(uri);assertArrayEquals(bytes,Files.readAllBytes(store.file("Alice",id).toPath()));
 }
 @Test public void recognitionFailurePreservesOriginalForManualReview()throws Exception{
  SharedReceiptStore store=new SharedReceiptStore(context,file->{throw new IOException("OCR unavailable");});JSONObject entry=store.receive(uri);assertTrue(entry.has("warning"));store.claim("Alice",entry.getString("id"));assertArrayEquals(bytes,Files.readAllBytes(store.file("Alice",entry.getString("id")).toPath()));
 }
 @Test public void invalidDataAndUnsupportedUrisAreRejected()throws Exception{
  try{SharedReceiptStore.validate("not a pdf".getBytes(StandardCharsets.UTF_8));fail();}catch(IOException expected){}
  try{new SharedReceiptStore(context).receive(Uri.parse("file:///etc/passwd"));fail();}catch(IOException expected){}
 }
}
