package ci.toumodi.inventaireds;

import android.webkit.JavascriptInterface;
import android.content.Intent;
import android.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.*;

/** Trusted bundled interface only. Credentials never enter the Room state or exports. */
public final class AndroidBridge {
 private final Main activity;
 AndroidBridge(Main activity){this.activity=activity;}
 private interface Read {Object value()throws Exception;}
 private String response(Read read){try{return new JSONObject().put("ok",true).put("value",read.value()).toString();}catch(Exception e){return "{\"ok\":false,\"error\":"+JSONObject.quote(e.getMessage()==null?"Opération locale indisponible.":e.getMessage())+"}";}}
 @JavascriptInterface public void omsGraphql(String id,String body,String token){
  if(id==null||id.length()>100||body==null||body.length()>OmsTransport.LIMIT)return;
  activity.omsClient.execute(()->{int status=0;String response="",error="";try{OmsTransport.Result r=new OmsTransport().post(body,token);status=r.status;response=r.body;}catch(Exception failure){error="Connexion mSupply impossible. Vérifiez Internet et réessayez.";}final int code=status;final String text=response,note=error;activity.runOnUiThread(()->activity.web.evaluateJavascript("window.invOmsResponse&&window.invOmsResponse("+JSONObject.quote(id)+","+code+","+JSONObject.quote(text)+","+JSONObject.quote(note)+")",null));});
 }
 @JavascriptInterface public void printReceipt(String text,int width){activity.runOnUiThread(()->activity.thermal.send(text,width));}
 @JavascriptInterface public String runtimeVersion(){try{return activity.getPackageManager().getPackageInfo(activity.getPackageName(),0).versionName;}catch(Exception e){return "5.5.2";}}
 @JavascriptInterface public int runtimeVersionCode(){try{return (int)androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(activity.getPackageManager().getPackageInfo(activity.getPackageName(),0));}catch(Exception e){return 0;}}
 @JavascriptInterface public String runtimePackage(){return activity.getPackageName();}
 @JavascriptInterface public void openApkDownload(){activity.runOnUiThread(()->AppUpdates.open(activity));}
 @JavascriptInterface public String sharedReceipts(String owner){return response(()->activity.sharedReceipts.list(owner));}
 @JavascriptInterface public String claimSharedReceipt(String owner,String id){return response(()->activity.sharedReceipts.claim(owner,id));}
 @JavascriptInterface public String openSharedReceipt(String owner,String id){return response(()->{java.io.File file=activity.sharedReceipts.file(owner,id);android.net.Uri uri=androidx.core.content.FileProvider.getUriForFile(activity,activity.getPackageName()+".receipts",file);activity.runOnUiThread(()->{try{activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));}catch(android.content.ActivityNotFoundException failure){activity.note("Installez un lecteur PDF pour ouvrir le justificatif.");}});return true;});}
 @JavascriptInterface public String contentFingerprint(String text){try{if(text.length()>StateStore.MAX)throw new IllegalArgumentException();byte[] hash=java.security.MessageDigest.getInstance("SHA-256").digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));StringBuilder result=new StringBuilder(64);for(byte value:hash)result.append(String.format(java.util.Locale.ROOT,"%02x",value&255));return result.toString();}catch(Exception failure){throw new IllegalArgumentException("Impossible de vérifier la transmission.");}}
 @JavascriptInterface public boolean isPilot(){return activity.getPackageName().endsWith(".pilot");}
 @JavascriptInterface public String loadState(){return response(()->activity.stateStore.load());}
 @JavascriptInterface public String commitState(String state,String jobs){return response(()->activity.stateStore.save(state,jobs));}
 @JavascriptInterface public String storageHealth(){return response(()->activity.stateStore.health());}
 @JavascriptInterface public String nativeJobs(String owner){return response(()->activity.stateStore.jobs(owner));}
 @JavascriptInterface public String retryJob(String owner,String id){return response(()->{activity.stateStore.retry(owner,id);return true;});}
 @JavascriptInterface public String getDeviceAuth(String owner){return response(()->activity.secretStore.get("device:"+owner));}
 @JavascriptInterface public String forgetDeviceAuth(String owner){return response(()->{activity.secretStore.remove("device:"+owner);return true;});}
 @JavascriptInterface public String putDeviceAuth(String owner,String value){return response(()->{JSONObject auth=new JSONObject(value);if(auth.optString("token").isEmpty()||auth.optJSONObject("user")==null)throw new IllegalArgumentException("Autorisation invalide.");activity.secretStore.put("device:"+owner,value);activity.stateStore.authorized(owner);return true;});}
 @JavascriptInterface public String secret(String name){return response(()->{if(!"oms".equals(name))throw new IllegalArgumentException("Clé non autorisée.");return activity.secretStore.get(name);});}
 @JavascriptInterface public String setSecret(String name,String value){return response(()->{if(!"oms".equals(name))throw new IllegalArgumentException("Clé non autorisée.");if(value.isEmpty())activity.secretStore.remove(name);else activity.secretStore.put(name,value);return true;});}
 @JavascriptInterface public String restoreSnapshot(){return response(()->{activity.stateStore.restoreSnapshot();activity.stateStore=new StateStore(activity);return true;});}
 @JavascriptInterface public String lockSettings(){return response(()->activity.appLock.settings());}
 @JavascriptInterface public String setLockTimeout(int seconds){return response(()->{activity.appLock.setTimeout(seconds);return true;});}
 @JavascriptInterface public void lockNow(){activity.runOnUiThread(()->activity.appLock.lock());}
 @JavascriptInterface public String scannerStats(){return response(()->{android.content.SharedPreferences p=activity.getSharedPreferences("inventory-runtime",0);return new JSONObject().put("frames",p.getInt("scanner-frames",0)).put("reads",p.getInt("scanner-reads",0)).put("averageMs",p.getLong("scanner-average-ms",0)).put("durationMs",p.getLong("scanner-duration-ms",0));});}
 @JavascriptInterface public void startScanner(String mode){activity.runOnUiThread(()->{activity.pendingScanMode=mode;activity.beginScanner();});}
 @JavascriptInterface public void scanBarcode(){startScanner("AUTO");}
 @JavascriptInterface public void scanDecision(boolean valid,String label){activity.scanner.decision(valid,label==null?"":label.substring(0,Math.min(350,label.length())));}
 @JavascriptInterface public void lanStart(String id,String hostId){activity.runOnUiThread(()->{
  try{activity.lanStop();activity.localCount=new LocalCount(LocalCount.lanAddress(),raw->activity.lanHandle(hostId,raw));activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);String invite=activity.localCount.invite();activity.lanResult(id,new JSONObject().put("invite",invite).put("qr",activity.qrImage(invite)).toString(),"");}
  catch(Exception e){activity.lanStop();activity.lanResult(id,"",e.getMessage()==null?"Réseau local indisponible.":e.getMessage());}
 });}
 @JavascriptInterface public void lanClose(){activity.runOnUiThread(activity::lanStop);}
 @JavascriptInterface public void lanReply(String id,String body){CompletableFuture<String> reply=activity.lanReplies.get(id);if(reply!=null)reply.complete(body);}
 @JavascriptInterface public void lanSend(String id,String invite,String body){if(body.length()>LocalCount.LIMIT||invite.length()>100){activity.lanResult(id,"","Message invalide.");return;}activity.lanClient.execute(()->{try{activity.lanResult(id,LocalCount.request(invite,body),"");}catch(Exception e){activity.lanResult(id,"","Hôte indisponible : vérifiez le réseau local.");}});}
 @JavascriptInterface public void exportExcel(String data){activity.runOnUiThread(()->{
  if(activity.pending!=null)return;try{activity.pending=Base64.decode(data,Base64.DEFAULT);activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").putExtra(Intent.EXTRA_TITLE,"Inventaire-DS.xlsx"),2);}
  catch(Exception e){activity.pending=null;activity.note("Export impossible.");}
 });}
}
