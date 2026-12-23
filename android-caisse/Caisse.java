package ci.toumodi.caisseds;
import android.app.*;
import android.bluetooth.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

public class Caisse extends Activity {
 static final String ORIGIN="https://raportage-ds-toumodi.onrender.com", PAGE=ORIGIN+"/inventaire/caisse.html";
 static final String CONNECT="android.permission.BLUETOOTH_CONNECT";
 WebView view;
 String pending;
 int columns;
 final AtomicBoolean sending=new AtomicBoolean();
 void tell(String message){runOnUiThread(()->Toast.makeText(this,message,Toast.LENGTH_LONG).show());}
 public final class Printer {
  @JavascriptInterface public void send(String value,int width){
   if(value==null||value.length()>2500)return;
   runOnUiThread(()->{
    if(!PAGE.equals(view.getUrl())||sending.get())return;
    pending=value;columns=width==48?48:32;
    if(Build.VERSION.SDK_INT>=31&&checkSelfPermission(CONNECT)!=PackageManager.PERMISSION_GRANTED)
     requestPermissions(new String[]{CONNECT},2);
    else choose();
   });
  }
 }
 public void onRequestPermissionsResult(int code,String[] names,int[] grants){
  super.onRequestPermissionsResult(code,names,grants);
  if(code==2&&grants.length>0&&grants[0]==0)choose();
  else tell("Autorisez les appareils à proximité pour imprimer.");
 }
 void choose(){
  BluetoothAdapter a=getSystemService(BluetoothManager.class).getAdapter();
  if(a==null||!a.isEnabled()){tell("Activez le Bluetooth puis relancez l’impression.");return;}
  ArrayList<BluetoothDevice> devices=new ArrayList<>(a.getBondedDevices());
  if(devices.isEmpty()){tell("Associez l’imprimante dans les paramètres Bluetooth.");return;}
  String[] labels=new String[devices.size()];
  for(int i=0;i<labels.length;i++)labels[i]=devices.get(i).getName()+" · "+devices.get(i).getAddress();
  final String text=pending;final int width=columns;
  new AlertDialog.Builder(this).setTitle("Imprimante ESC/POS appairée")
   .setItems(labels,(d,i)->print(devices.get(i),text,width)).setNegativeButton("Annuler",null).show();
 }
 void print(BluetoothDevice device,String text,int width){
  if(!sending.compareAndSet(false,true))return;
  new Thread(()->{
   try(BluetoothSocket socket=device.createRfcommSocketToServiceRecord(UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"))){
    socket.connect();
    OutputStream out=socket.getOutputStream();
    out.write(new byte[]{27,64});
    String clean=Normalizer.normalize(text,Normalizer.Form.NFD).replaceAll("\\p{M}+","").replaceAll("[^ -~\\n]"," ");
    for(String line:clean.split("\\n",-1)){
     for(int i=0;i<line.length();i+=width){
      if(i>0)out.write(10);
      out.write(line.substring(i,Math.min(i+width,line.length())).getBytes(StandardCharsets.US_ASCII));
     }
     out.write(10);
    }
    out.write(new byte[]{10,10,10});out.flush();Thread.sleep(500);
    tell("Reçu envoyé. Vérifiez le papier.");
   }catch(Exception e){tell("Impression interrompue. Utilisez le même reçu pour réessayer.");}
   finally{sending.set(false);}
  }).start();
 }
 public void onCreate(Bundle b){
  super.onCreate(b);
  view=new WebView(this);setContentView(view);
  WebSettings s=view.getSettings();s.setJavaScriptEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
  s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  view.setWebChromeClient(new WebChromeClient());
  view.addJavascriptInterface(new Printer(),"Thermal");
  view.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){return true;}
   public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
    String url=req.getUrl().toString();
    if(req.isForMainFrame()&&PAGE.equals(url)){
     try{return new WebResourceResponse("text/html","UTF-8",getAssets().open("caisse.html"));}catch(IOException ignored){}
    }
    if(!req.isForMainFrame()&&url.startsWith(ORIGIN+"/api/"))return null;
    return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
   }
  });
  view.loadUrl(PAGE);
 }
 protected void onDestroy(){view.destroy();super.onDestroy();}
}
