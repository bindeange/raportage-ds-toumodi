package ci.toumodi.inventaireds;
import android.app.*;
import android.os.Bundle;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.util.*;
public final class Main extends Activity {
 static final String HOST="raportage-ds-toumodi.onrender.com", BASE="https://"+HOST+"/inventaire/";
 WebView web;
 ValueCallback<Uri[]> chooser;
 PermissionRequest camera;
 byte[] pending;
 void note(String msg){Toast.makeText(this,msg,Toast.LENGTH_LONG).show();}
 public void onCreate(Bundle state){
  super.onCreate(state);
  web=new WebView(this);setContentView(web);
  WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
  s.setAllowFileAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  web.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){return !req.getUrl().toString().equals(BASE+"index.html");}
   public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
    Uri u=req.getUrl();String url=u.toString();
    if(url.startsWith(BASE)){
     String file=url.substring(BASE.length());
     if(Arrays.asList("index.html","xlsx.min.js","manifest.json").contains(file)){
      try{return new WebResourceResponse(file.endsWith("html")?"text/html":file.endsWith("js")?"application/javascript":"application/json","UTF-8",getAssets().open(file));}
      catch(IOException e){return blocked();}
     }
    }
    if(req.isForMainFrame()||!"https".equals(u.getScheme()))return blocked();
    return null;
   }
   WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));}
  });
  web.addJavascriptInterface(new Object(){
   @JavascriptInterface public void exportExcel(String data){
    runOnUiThread(()->{
     if(pending!=null)return;
     try{
      pending=android.util.Base64.decode(data,android.util.Base64.DEFAULT);
      startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").putExtra(Intent.EXTRA_TITLE,"articles.xlsx"),2);
     }catch(Exception e){pending=null;note("Export impossible");}
    });
   }
  },"InventaireAndroid");
  web.setWebChromeClient(new WebChromeClient(){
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
  web.loadUrl(BASE+"index.html");
 }
 public void onRequestPermissionsResult(int id,String[] p,int[] g){
  super.onRequestPermissionsResult(id,p,g);
  if(id==3&&camera!=null){if(g.length>0&&g[0]==0)camera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});else camera.deny();camera=null;}
 }
 protected void onActivityResult(int code,int result,Intent data){
  super.onActivityResult(code,result,data);
  Uri u=result==RESULT_OK&&data!=null?data.getData():null;
  if(u!=null&&!"content".equals(u.getScheme()))u=null;
  if(code==1&&chooser!=null){chooser.onReceiveValue(u==null?null:new Uri[]{u});chooser=null;}
  if(code==2){
   if(u!=null&&pending!=null)try(OutputStream out=getContentResolver().openOutputStream(u)){out.write(pending);note("Export enregistré");}catch(Exception ex){note("Échec de l’export");}
   pending=null;
  }
 }
 public void onBackPressed(){web.evaluateJavascript("if(document.querySelector('.md')){if(document.querySelector('#vd'))stopScan();else closeM()}else if(U&&view!='h')go('h');else 'quit'",v->{if("\"quit\"".equals(v))moveTaskToBack(true);});}
}