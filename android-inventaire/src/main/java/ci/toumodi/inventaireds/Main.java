package ci.toumodi.inventaireds;
import android.app.*;
import android.os.Bundle;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;
import android.view.*;
import androidx.activity.ComponentActivity;
import android.util.AtomicFile;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import com.google.zxing.*;

import java.io.*;
import java.util.*;
public final class Main extends ComponentActivity {
 static final String HOST="raportage-ds-toumodi.onrender.com", BASE="https://"+HOST+"/inventaire/";
 WebView web;
 LocalCount localCount;
 final ExecutorService lanClient=Executors.newSingleThreadExecutor();
 final ExecutorService omsClient=Executors.newSingleThreadExecutor();
 final ConcurrentHashMap<String,CompletableFuture<String>> lanReplies=new ConcurrentHashMap<>();
 void lanStop(){if(localCount!=null){localCount.close();localCount=null;}getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);}
 String lanHandle(String hostId,String raw)throws Exception{
  String id=UUID.randomUUID().toString();CompletableFuture<String> result=new CompletableFuture<>();
  lanReplies.put(id,result);
  try {
   runOnUiThread(()->web.evaluateJavascript("window.invLanHostRequest("+org.json.JSONObject.quote(id)+","+org.json.JSONObject.quote(hostId)+","+org.json.JSONObject.quote(raw)+")",null));
   return result.get(3,TimeUnit.SECONDS);
  } finally {lanReplies.remove(id);}
 }
 void lanResult(String id,String body,String error){
  runOnUiThread(()->web.evaluateJavascript("window.invLanResult("+org.json.JSONObject.quote(id)+","+org.json.JSONObject.quote(body)+","+org.json.JSONObject.quote(error)+")",null));
 }
 String qrImage(String invite)throws Exception{
  com.google.zxing.common.BitMatrix m=new com.google.zxing.qrcode.QRCodeWriter().encode(invite,BarcodeFormat.QR_CODE,320,320);
  android.graphics.Bitmap b=android.graphics.Bitmap.createBitmap(320,320,android.graphics.Bitmap.Config.ARGB_8888);
  int[] pixels=new int[320*320];
  for(int y=0;y<320;y++)for(int x=0;x<320;x++)pixels[y*320+x]=m.get(x,y)?0xff000000:0xffffffff;
  b.setPixels(pixels,0,320,0,0,320,320);
  ByteArrayOutputStream out=new ByteArrayOutputStream();b.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);b.recycle();
  return android.util.Base64.encodeToString(out.toByteArray(),android.util.Base64.NO_WRAP);
 }
 ValueCallback<Uri[]> chooser;
 PermissionRequest camera;
 byte[] pending;
 ThermalPrinter thermal;
 CameraScanner scanner;
 StateStore stateStore;
 SecretStore secretStore;
 AppLock appLock;
 SharedReceiptStore sharedReceipts;
 String pendingScanMode="AUTO";
 static final int MAX_HTML=2_000_000;
 @Override protected void onPause(){if(scanner!=null)scanner.dismiss();if(appLock!=null)appLock.pause();super.onPause();}
 @Override protected void onResume(){super.onResume();if(appLock!=null)appLock.resume();}
 @Override public void onConfigurationChanged(android.content.res.Configuration config){super.onConfigurationChanged(config);if(scanner!=null)scanner.rotationChanged();}
 @Override public void onUserInteraction(){super.onUserInteraction();if(appLock!=null)appLock.touch();}
 @Override protected void onDestroy(){if(thermal!=null)thermal.close();if(scanner!=null)scanner.close();if(appLock!=null)appLock.close();lanStop();lanClient.shutdownNow();omsClient.shutdownNow();super.onDestroy();}
 // Même origine HTTPS, cache privé de la dernière interface valide, puis version embarquée.
 // Les comptages restent dans le stockage WebView, indépendamment des mises à jour d'interface.
 boolean validPage(byte[] bytes){String html=new String(bytes,StandardCharsets.UTF_8);return html.contains("name=\"inventaire-app\"")&&html.contains("id=\"app\"")&&html.trim().endsWith("</html>");}
 byte[] readPage(InputStream in)throws IOException{ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>MAX_HTML)throw new IOException("interface too large");out.write(buffer,0,n);}return out.toByteArray();}
 InputStream mobilePage()throws IOException{
  if(getPackageName().endsWith(".pilot")||getPackageName().endsWith(".unified"))return getAssets().open("index.html");
  AtomicFile cache=new AtomicFile(new File(getFilesDir(),"mobile-interface.html"));
  HttpsURLConnection connection=null;
  try{
   connection=(HttpsURLConnection)new URL(BASE+"mobile.html").openConnection();
   connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(2500);connection.setReadTimeout(3500);connection.setUseCaches(false);
   if(connection.getResponseCode()==200){
    String type=connection.getContentType();
    if(type!=null&&type.toLowerCase(Locale.ROOT).contains("text/html")){
     byte[] page;try(InputStream in=connection.getInputStream()){page=readPage(in);}
     if(validPage(page)){FileOutputStream out=null;try{out=cache.startWrite();out.write(page);cache.finishWrite(out);}catch(IOException failure){if(out!=null)cache.failWrite(out);}return new ByteArrayInputStream(page);}
    }
   }
  }catch(IOException|RuntimeException ignored){}finally{if(connection!=null)connection.disconnect();}
  try{byte[] page=cache.readFully();if(validPage(page))return new ByteArrayInputStream(page);}catch(IOException ignored){}
  return getAssets().open("index.html");
 }
 void beginScanner(){if(scanner!=null)scanner.open(pendingScanMode);}

 void note(String msg){Toast.makeText(this,msg,Toast.LENGTH_LONG).show();}
 void receiveSharedReceipt(Intent intent){
  if(intent==null||!Intent.ACTION_SEND.equals(intent.getAction()))return;
  Uri uri=androidx.core.content.IntentCompat.getParcelableExtra(intent,Intent.EXTRA_STREAM,Uri.class);
  intent.removeExtra(Intent.EXTRA_STREAM);
  if(uri==null){note("Partagez le fichier PDF du reçu.");return;}
  note("Copie et lecture du reçu PDF…");
  lanClient.execute(()->{try{sharedReceipts.receive(uri);runOnUiThread(()->{note("Reçu conservé. Vérifiez-le dans Reçus fournisseurs.");web.evaluateJavascript("window.invSharedReceiptArrived&&window.invSharedReceiptArrived()",null);});}catch(Exception failure){runOnUiThread(()->note(failure.getMessage()==null?"Lecture du reçu impossible.":failure.getMessage()));}});
 }
 @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);receiveSharedReceipt(intent);}
 public void onCreate(Bundle state){
  super.onCreate(state);
  getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
  web=new WebView(this);setContentView(web);androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(web,(v,insets)->{androidx.core.graphics.Insets bars=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars()|androidx.core.view.WindowInsetsCompat.Type.displayCutout());v.setPadding(bars.left,bars.top,bars.right,bars.bottom);return insets;});stateStore=new StateStore(this);secretStore=new SecretStore(this);scanner=new CameraScanner(this);thermal=new ThermalPrinter(this);appLock=new AppLock(this);
  WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
  s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  web.setWebViewClient(new WebViewClient(){
   @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){if(scanner!=null)scanner.dismiss();lanStop();view.destroy();new AlertDialog.Builder(Main.this).setTitle("Reprendre l’inventaire").setMessage("L’affichage Android a été interrompu. Les comptages dont l’enregistrement a été confirmé sont conservés dans la base locale.").setCancelable(false).setPositiveButton("Rouvrir",(d,i)->recreate()).setNegativeButton("Fermer",(d,i)->finish()).show();return true;}
   public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){return !req.getUrl().toString().equals(BASE+"index.html");}
   public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
    Uri u=req.getUrl();String url=u.toString();
    if(url.startsWith(BASE)){
     String file=url.substring(BASE.length());
     if(Arrays.asList("index.html","xlsx.min.js","manifest.json","collaboratif.js").contains(file)){
      try{return new WebResourceResponse(file.endsWith("html")?"text/html":file.endsWith("js")?"application/javascript":"application/json","UTF-8",file.equals("index.html")?mobilePage():getAssets().open(file));}
      catch(IOException e){return blocked();}
     }
    }
    if(getPackageName().endsWith(".pilot")||req.isForMainFrame()||!"https".equals(u.getScheme()))return blocked();
    return null;
   }
   WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));}
  });
  web.addJavascriptInterface(new AndroidBridge(this),"InventaireAndroid");
  sharedReceipts=new SharedReceiptStore(this);
  web.setWebChromeClient(new WebChromeClient(){
   public boolean onJsAlert(WebView w,String url,String message,JsResult result){new AlertDialog.Builder(Main.this).setTitle("Inventaire DS").setMessage(message).setPositiveButton("Compris",(d,i)->result.confirm()).setOnCancelListener(d->result.confirm()).show();return true;}
   public boolean onJsConfirm(WebView w,String url,String message,JsResult result){new AlertDialog.Builder(Main.this).setTitle("Confirmer l’opération").setMessage(message).setPositiveButton("Confirmer",(d,i)->result.confirm()).setNegativeButton("Retour",(d,i)->result.cancel()).setOnCancelListener(d->result.cancel()).show();return true;}
   public boolean onJsPrompt(WebView w,String url,String message,String initial,JsPromptResult result){EditText input=new EditText(Main.this);input.setText(initial);if(message.toLowerCase(java.util.Locale.ROOT).contains("mot de passe"))input.setInputType(129);new AlertDialog.Builder(Main.this).setTitle(message).setView(input).setPositiveButton("Enregistrer",(d,i)->result.confirm(input.getText().toString())).setNegativeButton("Retour",(d,i)->result.cancel()).setOnCancelListener(d->result.cancel()).show();return true;}
   public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams params){
    if(chooser!=null)chooser.onReceiveValue(null);chooser=cb;
    try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);}
    catch(Exception e){chooser=null;cb.onReceiveValue(null);}
    return true;
   }
   public void onPermissionRequest(PermissionRequest r){
    if(!("https://"+HOST+"/").equals(r.getOrigin().toString())||!Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)){r.deny();return;}
    if(checkSelfPermission("android.permission.CAMERA")==PackageManager.PERMISSION_GRANTED)r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
    else{camera=r;requestPermissions(new String[]{"android.permission.CAMERA"},3);}
   }
   public void onPermissionRequestCanceled(PermissionRequest r){if(camera==r)camera=null;}
  });
  androidx.work.WorkManager.getInstance(this).getWorkInfosForUniqueWorkLiveData(SyncWorker.WORK_NAME).observe(this,work->web.evaluateJavascript("window.invNativeSyncChanged&&window.invNativeSyncChanged()",null));
  lanClient.execute(()->SyncWorker.recover(getApplicationContext()));
  web.loadUrl(BASE+"index.html");
  receiveSharedReceipt(getIntent());
 }
 public void onRequestPermissionsResult(int id,String[] p,int[] g){
  super.onRequestPermissionsResult(id,p,g);
  if(id==6&&thermal!=null)thermal.permission(g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED);
  if(id==4){if(g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED)beginScanner();else{note("Autorisation caméra refusée. Saisissez le code manuellement.");web.evaluateJavascript("window.nativeBarcodeCancelled&&window.nativeBarcodeCancelled()",null);}}
  if(id==3&&camera!=null){if(g.length>0&&g[0]==0)camera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});else camera.deny();camera=null;}
 }
 protected void onActivityResult(int code,int result,Intent data){
  super.onActivityResult(code,result,data);if(appLock!=null&&appLock.result(code,result))return;
  Uri u=result==RESULT_OK&&data!=null?data.getData():null;
  if(u!=null&&!"content".equals(u.getScheme()))u=null;
  if(code==1&&chooser!=null){chooser.onReceiveValue(u==null?null:new Uri[]{u});chooser=null;}
  if(code==2){
   if(u!=null&&pending!=null)try(OutputStream out=getContentResolver().openOutputStream(u)){out.write(pending);note("Export enregistré");}catch(Exception ex){note("Échec de l’export");}
   pending=null;
  }
 }
 public void onBackPressed(){web.evaluateJavascript("if(document.querySelector('.md')){if(document.querySelector('#vd'))stopScan();else closeM()}else if(document.querySelector('.smart-toggle[aria-expanded=true]'))smartClose();else if(U&&view==='collab'&&window.InvCollab)InvCollab.leave();else if(U&&view!='h')go('h');else 'quit'",v->{if("\"quit\"".equals(v))moveTaskToBack(true);});}
}
