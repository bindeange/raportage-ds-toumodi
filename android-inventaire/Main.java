package ci.toumodi.inventaireds;
import android.app.*;
import android.os.Bundle;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.*;
import android.widget.*;
import android.view.*;
import android.hardware.Camera;
import android.util.AtomicFile;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import java.io.*;
import java.util.*;
public final class Main extends Activity {
 static final String HOST="raportage-ds-toumodi.onrender.com", BASE="https://"+HOST+"/inventaire/";
 WebView web;
 ValueCallback<Uri[]> chooser;
 PermissionRequest camera;
 byte[] pending;
 Dialog scannerDialog;
 Camera scannerCamera;
 final ExecutorService decoding=Executors.newSingleThreadExecutor();
 final AtomicBoolean decodingFrame=new AtomicBoolean(false);
 final EnumMap<DecodeHintType,Object> hints=new EnumMap<>(DecodeHintType.class);
 static final int MAX_HTML=2_000_000;
 @Override protected void onPause(){super.onPause();if(scannerDialog!=null)scannerDialog.dismiss();}
 @Override protected void onDestroy(){if(scannerDialog!=null)scannerDialog.dismiss();decoding.shutdownNow();super.onDestroy();}
 // Même origine HTTPS, cache privé de la dernière interface valide, puis version embarquée.
 // Les comptages restent dans le stockage WebView, indépendamment des mises à jour d'interface.
 boolean validPage(byte[] bytes){String html=new String(bytes,StandardCharsets.UTF_8);return html.contains("name=\"inventaire-app\"")&&html.contains("id=\"app\"")&&html.trim().endsWith("</html>");}
 byte[] readPage(InputStream in)throws IOException{ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>MAX_HTML)throw new IOException("interface too large");out.write(buffer,0,n);}return out.toByteArray();}
 InputStream mobilePage()throws IOException{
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
 void endScanner(){Camera c=scannerCamera;scannerCamera=null;if(c!=null){try{c.setPreviewCallback(null);c.stopPreview();}catch(RuntimeException ignored){}c.release();}decodingFrame.set(false);}
 String decodeFrame(byte[] data,int width,int height){
  MultiFormatReader reader=new MultiFormatReader();reader.setHints(hints);
  try{return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new PlanarYUVLuminanceSource(data,width,height,0,0,width,height,false)))).getText();}catch(ReaderException ignored){}finally{reader.reset();}
  byte[] rotated=new byte[width*height];for(int y=0;y<height;y++)for(int x=0;x<width;x++)rotated[x*height+height-y-1]=data[y*width+x];
  try{return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new PlanarYUVLuminanceSource(rotated,height,width,0,0,height,width,false)))).getText();}catch(ReaderException ignored){return null;}finally{reader.reset();}
 }
 void scannerFrame(byte[] data,Camera cam){
  if(data==null||cam!=scannerCamera||!decodingFrame.compareAndSet(false,true))return;
  Camera.Size size;try{size=cam.getParameters().getPreviewSize();}catch(RuntimeException e){decodingFrame.set(false);return;}
  if(data.length<size.width*size.height){decodingFrame.set(false);return;}
  byte[] copy=data.clone();final Dialog current=scannerDialog;
  try{decoding.execute(()->{String result=null;try{result=decodeFrame(copy,size.width,size.height);}catch(RuntimeException ignored){}finally{decodingFrame.set(false);}
   final String value=result;if(value!=null&&!value.isEmpty())runOnUiThread(()->{if(scannerDialog!=current||current==null)return;current.dismiss();web.evaluateJavascript("window.nativeBarcodeResult("+org.json.JSONObject.quote(value)+")",null);});
  });}catch(RejectedExecutionException e){decodingFrame.set(false);}
 }
 void beginScanner(){
  if(scannerDialog!=null)return;
  if(checkSelfPermission(android.Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{android.Manifest.permission.CAMERA},4);return;}
  Dialog d=new Dialog(this,android.R.style.Theme_Material_Light_NoActionBar_Fullscreen);scannerDialog=d;
  LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);layout.setBackgroundColor(0xff0f172a);
  TextView instruction=new TextView(this);instruction.setText("Cadrez le code-barres ou le QR code");instruction.setTextColor(0xffffffff);instruction.setGravity(Gravity.CENTER);instruction.setPadding(10,20,10,20);layout.addView(instruction);
  SurfaceView surface=new SurfaceView(this);layout.addView(surface,new LinearLayout.LayoutParams(-1,0,1));
  Button cancel=new Button(this);cancel.setText("Annuler / Saisir manuellement");layout.addView(cancel,new LinearLayout.LayoutParams(-1,-2));cancel.setOnClickListener(v->d.dismiss());
  d.setContentView(layout);d.setOnDismissListener(dialog->{if(scannerDialog==d){scannerDialog=null;endScanner();}});
  surface.getHolder().addCallback(new SurfaceHolder.Callback(){
   public void surfaceCreated(SurfaceHolder holder){
    try{scannerCamera=Camera.open();Camera.Parameters params=scannerCamera.getParameters();
     List<String> modes=params.getSupportedFocusModes();if(modes!=null&&modes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
     scannerCamera.setParameters(params);scannerCamera.setDisplayOrientation(90);scannerCamera.setPreviewDisplay(holder);scannerCamera.setPreviewCallback((bytes,cam)->scannerFrame(bytes,cam));scannerCamera.startPreview();
    }catch(IOException|RuntimeException e){note("Caméra indisponible : saisissez le code manuellement.");d.dismiss();}
   }
   public void surfaceChanged(SurfaceHolder holder,int format,int w,int h){}
   public void surfaceDestroyed(SurfaceHolder holder){endScanner();}
  });d.show();
 }

 void note(String msg){Toast.makeText(this,msg,Toast.LENGTH_LONG).show();}
 public void onCreate(Bundle state){
  super.onCreate(state);
  hints.put(DecodeHintType.TRY_HARDER,Boolean.TRUE);hints.put(DecodeHintType.POSSIBLE_FORMATS,Arrays.asList(BarcodeFormat.DATA_MATRIX,BarcodeFormat.QR_CODE,BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.UPC_E,BarcodeFormat.CODE_128,BarcodeFormat.CODE_39,BarcodeFormat.ITF));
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
      try{return new WebResourceResponse(file.endsWith("html")?"text/html":file.endsWith("js")?"application/javascript":"application/json","UTF-8",file.equals("index.html")?mobilePage():getAssets().open(file));}
      catch(IOException e){return blocked();}
     }
    }
    if(req.isForMainFrame()||!"https".equals(u.getScheme()))return blocked();
    return null;
   }
   WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));}
  });
  web.addJavascriptInterface(new Object(){
   @JavascriptInterface public void scanBarcode(){runOnUiThread(()->beginScanner());}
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
  if(id==4){if(g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED)beginScanner();else note("Autorisation caméra refusée. Saisissez le code manuellement.");}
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