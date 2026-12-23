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
 LocalCount localCount;
 final ExecutorService lanClient=Executors.newSingleThreadExecutor();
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
 Dialog scannerDialog;
 Camera scannerCamera;
 final ExecutorService decoding=Executors.newSingleThreadExecutor();
 final AtomicBoolean decodingFrame=new AtomicBoolean(false);
 final EnumMap<DecodeHintType,Object> hints=new EnumMap<>(DecodeHintType.class);
 static final int MAX_HTML=2_000_000;
 @Override protected void onPause(){super.onPause();if(scannerDialog!=null)scannerDialog.dismiss();}
 @Override protected void onDestroy(){if(scannerDialog!=null)scannerDialog.dismiss();decoding.shutdownNow();lanStop();lanClient.shutdownNow();super.onDestroy();}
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
 void endScanner(){Camera c=scannerCamera;scannerCamera=null;if(c!=null){try{c.setPreviewCallback(null);c.stopPreview();}catch(RuntimeException ignored){}c.release();}decodingFrame.set(false);}
 String decodedText(Result result){
  String value=result.getText();
  // ZXing transmet le séparateur FNC1 sous forme de GS (ASCII 29).
  // Conserver l'identifiant de symbologie afin de distinguer GS1 et DataMatrix propriétaire.
  Map<ResultMetadataType,Object> meta=result.getResultMetadata();
  Object sym=meta==null?null:meta.get(ResultMetadataType.SYMBOLOGY_IDENTIFIER);
  if(result.getBarcodeFormat()==BarcodeFormat.DATA_MATRIX&&"]d2".equals(sym)&&!value.startsWith("]d2"))return "]d2"+value;
  return value;
 }
 String readLuminance(MultiFormatReader reader,LuminanceSource source){
  for(int pass=0;pass<4;pass++){
   LuminanceSource image=pass%2==1?source.invert():source;
   try{return decodedText(reader.decodeWithState(new BinaryBitmap(pass<2?new HybridBinarizer(image):new com.google.zxing.common.GlobalHistogramBinarizer(image))));}
   catch(ReaderException ignored){}finally{reader.reset();}
  }return null;
 }
 String decodeFrame(byte[] data,int width,int height){
  MultiFormatReader reader=new MultiFormatReader();reader.setHints(hints);
  LuminanceSource source=new PlanarYUVLuminanceSource(data,width,height,0,0,width,height,false);
  String value=readLuminance(reader,source);if(value!=null)return value;
  // Un petit DataMatrix gagne en contraste lorsque le fond de l'image est exclu.
  int side=Math.min(width,height)*2/3;
  value=readLuminance(reader,source.crop((width-side)/2,(height-side)/2,side,side));if(value!=null)return value;
  byte[] rotated=new byte[width*height];for(int y=0;y<height;y++)for(int x=0;x<width;x++)rotated[x*height+height-y-1]=data[y*width+x];
  return readLuminance(reader,new PlanarYUVLuminanceSource(rotated,height,width,0,0,height,width,false));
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
  TextView instruction=new TextView(this);instruction.setText("Cadrez le code-barres, le DataMatrix ou le QR code");instruction.setTextColor(0xffffffff);instruction.setGravity(Gravity.CENTER);instruction.setPadding(10,20,10,20);layout.addView(instruction);
  SurfaceView surface=new SurfaceView(this);layout.addView(surface,new LinearLayout.LayoutParams(-1,0,1));
  Button light=new Button(this);light.setText("Lampe / éclairage");layout.addView(light,new LinearLayout.LayoutParams(-1,-2));light.setOnClickListener(v->{try{if(scannerCamera==null)return;Camera.Parameters p=scannerCamera.getParameters();List<String> available=p.getSupportedFlashModes();if(available!=null&&available.contains(Camera.Parameters.FLASH_MODE_TORCH)){p.setFlashMode(Camera.Parameters.FLASH_MODE_TORCH.equals(p.getFlashMode())?Camera.Parameters.FLASH_MODE_OFF:Camera.Parameters.FLASH_MODE_TORCH);scannerCamera.setParameters(p);}}catch(RuntimeException ignored){}});
  surface.setOnTouchListener((v,event)->{if(event.getAction()==MotionEvent.ACTION_UP&&scannerCamera!=null)try{scannerCamera.autoFocus((success,c)->{});}catch(RuntimeException ignored){}return true;});
  Button cancel=new Button(this);cancel.setText("Annuler / Saisir manuellement");layout.addView(cancel,new LinearLayout.LayoutParams(-1,-2));cancel.setOnClickListener(v->d.dismiss());
  d.setContentView(layout);d.setOnDismissListener(dialog->{if(scannerDialog==d){scannerDialog=null;endScanner();}});
  surface.getHolder().addCallback(new SurfaceHolder.Callback(){
   public void surfaceCreated(SurfaceHolder holder){
    try{scannerCamera=Camera.open();Camera.Parameters params=scannerCamera.getParameters();
     List<Camera.Size> sizes=params.getSupportedPreviewSizes();Camera.Size best=null;
     if(sizes!=null)for(Camera.Size candidate:sizes){int pixels=candidate.width*candidate.height;if(pixels<=1920*1080&&(best==null||pixels>best.width*best.height))best=candidate;}
     if(best!=null)params.setPreviewSize(best.width,best.height);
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
  web.addJavascriptInterface(new Object(){
   @JavascriptInterface public boolean isPilot(){return getPackageName().endsWith(".pilot");}
   @JavascriptInterface public void lanStart(String id,String hostId){
    runOnUiThread(()->{
     try {
      lanStop();localCount=new LocalCount(LocalCount.lanAddress(),raw->lanHandle(hostId,raw));
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      String invite=localCount.invite();
      lanResult(id,new org.json.JSONObject().put("invite",invite).put("qr",qrImage(invite)).toString(),"");
     } catch(Exception e){lanStop();lanResult(id,"",e.getMessage()==null?"Impossible de démarrer le réseau local.":e.getMessage());}
    });
   }
   @JavascriptInterface public void lanClose(){runOnUiThread(()->lanStop());}
   @JavascriptInterface public void lanReply(String id,String body){CompletableFuture<String> f=lanReplies.get(id);if(f!=null)f.complete(body);}
   @JavascriptInterface public void lanSend(String id,String invitation,String body){
    if(body.length()>LocalCount.LIMIT||invitation.length()>100){lanResult(id,"","Message invalide.");return;}
    lanClient.execute(()->{try{lanResult(id,LocalCount.request(invitation,body),"");}catch(Exception e){lanResult(id,"","Hôte indisponible : vérifiez le réseau local.");}});
   }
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
 public void onBackPressed(){web.evaluateJavascript("if(document.querySelector('.md')){if(document.querySelector('#vd'))stopScan();else closeM()}else if(document.querySelector('.smart-toggle[aria-expanded=true]'))smartClose();else if(U&&view==='collab'&&window.InvCollab)InvCollab.leave();else if(U&&view!='h')go('h');else 'quit'",v->{if("\"quit\"".equals(v))moveTaskToBack(true);});}
}
