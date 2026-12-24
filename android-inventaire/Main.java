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
 final ScanDecoder scannerDecoder=new ScanDecoder();
 final android.os.Handler scanHandler=new android.os.Handler();
 final Runnable refocus=new Runnable(){public void run(){Camera c=scannerCamera;if(c==null)return;try{Camera.Parameters p=c.getParameters();if(Camera.Parameters.FOCUS_MODE_AUTO.equals(p.getFocusMode()))c.autoFocus((ok,cam)->{});}catch(RuntimeException ignored){}scanHandler.postDelayed(this,1800);}};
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
 void endScanner(){scanHandler.removeCallbacks(refocus);Camera c=scannerCamera;scannerCamera=null;if(c!=null){try{c.setPreviewCallback(null);c.stopPreview();}catch(RuntimeException ignored){}c.release();}decodingFrame.set(false);}
 void scannerFrame(byte[] data,Camera cam){
  if(data==null||cam!=scannerCamera||!decodingFrame.compareAndSet(false,true))return;
  Camera.Size size;try{size=cam.getParameters().getPreviewSize();}catch(RuntimeException e){decodingFrame.set(false);return;}
  if(data.length<size.width*size.height){decodingFrame.set(false);return;}
  byte[] copy=data.clone();final Dialog current=scannerDialog;
  try{decoding.execute(()->{String result=null;try{result=scannerDecoder.decode(copy,size.width,size.height);}catch(RuntimeException ignored){}finally{decodingFrame.set(false);}
   final String value=result;if(value!=null&&!value.isEmpty())runOnUiThread(()->{if(scannerDialog!=current||current==null)return;current.dismiss();web.evaluateJavascript("window.nativeBarcodeResult("+org.json.JSONObject.quote(value)+")",null);});
  });}catch(RejectedExecutionException e){decodingFrame.set(false);}
 }
 void beginScanner(){
  if(scannerDialog!=null)return;
  if(checkSelfPermission(android.Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{android.Manifest.permission.CAMERA},4);return;}
  Dialog d=new Dialog(this,android.R.style.Theme_Material_Light_NoActionBar_Fullscreen);scannerDialog=d;
  LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);layout.setBackgroundColor(0xff0f172a);
  TextView instruction=new TextView(this);instruction.setText("Placez le DataMatrix au centre, puis ajustez le zoom. Touchez le code pour la netteté.");instruction.setTextColor(0xffffffff);instruction.setGravity(Gravity.CENTER);instruction.setPadding(10,20,10,20);layout.addView(instruction);
  FrameLayout preview=new FrameLayout(this);layout.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
  SurfaceView surface=new SurfaceView(this);preview.addView(surface,new FrameLayout.LayoutParams(-1,-1,Gravity.CENTER));
  View guide=new View(this){final android.graphics.Paint pen=new android.graphics.Paint();protected void onDraw(android.graphics.Canvas canvas){super.onDraw(canvas);float side=Math.min(getWidth(),getHeight())*.65f,left=(getWidth()-side)/2,top=(getHeight()-side)/2;pen.setColor(0xff5eead4);pen.setStyle(android.graphics.Paint.Style.STROKE);pen.setStrokeWidth(3);canvas.drawRect(left,top,left+side,top+side,pen);}};
  preview.addView(guide,new FrameLayout.LayoutParams(-1,-1));
  TextView zoomLabel=new TextView(this);zoomLabel.setText("Zoom : glissez pour agrandir le code");zoomLabel.setTextColor(0xffffffff);layout.addView(zoomLabel);
  SeekBar zoom=new SeekBar(this);zoom.setEnabled(false);layout.addView(zoom,new LinearLayout.LayoutParams(-1,-2));
  zoom.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onStartTrackingTouch(SeekBar v){}public void onStopTrackingTouch(SeekBar v){}public void onProgressChanged(SeekBar v,int value,boolean user){if(!user||scannerCamera==null)return;try{Camera.Parameters p=scannerCamera.getParameters();if(p.isZoomSupported()){p.setZoom(Math.min(value,p.getMaxZoom()));scannerCamera.setParameters(p);}}catch(RuntimeException ignored){}}});
  Button light=new Button(this);light.setText("Lampe / éclairage");layout.addView(light,new LinearLayout.LayoutParams(-1,-2));light.setOnClickListener(v->{try{if(scannerCamera==null)return;Camera.Parameters p=scannerCamera.getParameters();List<String> available=p.getSupportedFlashModes();if(available!=null&&available.contains(Camera.Parameters.FLASH_MODE_TORCH)){p.setFlashMode(Camera.Parameters.FLASH_MODE_TORCH.equals(p.getFlashMode())?Camera.Parameters.FLASH_MODE_OFF:Camera.Parameters.FLASH_MODE_TORCH);scannerCamera.setParameters(p);}}catch(RuntimeException ignored){}});
  guide.setOnTouchListener((v,event)->{if(event.getAction()==MotionEvent.ACTION_UP&&scannerCamera!=null)try{Camera.Parameters p=scannerCamera.getParameters();List<String> modes=p.getSupportedFocusModes();if(modes!=null&&modes.contains(Camera.Parameters.FOCUS_MODE_AUTO)){p.setFocusMode(Camera.Parameters.FOCUS_MODE_AUTO);scannerCamera.setParameters(p);}scannerCamera.autoFocus((success,c)->{});}catch(RuntimeException ignored){}return true;});
  Button cancel=new Button(this);cancel.setText("Annuler / Saisir manuellement");layout.addView(cancel,new LinearLayout.LayoutParams(-1,-2));cancel.setOnClickListener(v->d.dismiss());
  d.setContentView(layout);d.setOnDismissListener(dialog->{if(scannerDialog==d){scannerDialog=null;endScanner();}});
  surface.getHolder().addCallback(new SurfaceHolder.Callback(){
   public void surfaceCreated(SurfaceHolder holder){
    try{scannerCamera=Camera.open();Camera.Parameters params=scannerCamera.getParameters();
     List<Camera.Size> sizes=params.getSupportedPreviewSizes();Camera.Size best=null;
     if(sizes!=null)for(Camera.Size candidate:sizes){int pixels=candidate.width*candidate.height;if(pixels<=1920*1080&&(best==null||pixels>best.width*best.height))best=candidate;}
     if(best!=null)params.setPreviewSize(best.width,best.height);
     List<String> modes=params.getSupportedFocusModes();if(modes!=null&&modes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
     else if(modes!=null&&modes.contains(Camera.Parameters.FOCUS_MODE_AUTO))params.setFocusMode(Camera.Parameters.FOCUS_MODE_AUTO);
     scannerCamera.setParameters(params);
     if(params.isZoomSupported()){zoom.setMax(params.getMaxZoom());zoom.setProgress(params.getZoom());zoom.setEnabled(true);}
     // Preserve sensor proportions: stretching the preview makes a square matrix hard to frame.
     Camera.Size actual=scannerCamera.getParameters().getPreviewSize();
     preview.post(()->{if(scannerDialog!=d)return;int w=preview.getWidth(),h=preview.getHeight();float ratio=actual.height/(float)actual.width;int sw=w,sh=Math.round(w/ratio);if(sh>h){sh=h;sw=Math.round(h*ratio);}surface.setLayoutParams(new FrameLayout.LayoutParams(sw,sh,Gravity.CENTER));});
     scannerCamera.setDisplayOrientation(90);scannerCamera.setPreviewDisplay(holder);scannerCamera.setPreviewCallback((bytes,cam)->scannerFrame(bytes,cam));scannerCamera.startPreview();scanHandler.postDelayed(refocus,700);
    }catch(IOException|RuntimeException e){note("Caméra indisponible : saisissez le code manuellement.");d.dismiss();}
   }
   public void surfaceChanged(SurfaceHolder holder,int format,int w,int h){}
   public void surfaceDestroyed(SurfaceHolder holder){endScanner();}
  });d.show();
 }

 void note(String msg){Toast.makeText(this,msg,Toast.LENGTH_LONG).show();}
 public void onCreate(Bundle state){
  super.onCreate(state);
  getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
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
