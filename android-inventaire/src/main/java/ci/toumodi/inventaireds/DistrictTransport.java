package ci.toumodi.inventaireds;

import org.json.*;
import java.net.URL;
import java.io.*;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import java.util.Set;

/** Only documented HTTPS writes to the district are accepted. No credentials in logs. */
public class DistrictTransport {
 private static final Set<String> PATHS=new java.util.HashSet<>(java.util.Arrays.asList("inventory/articles/create","inventory/mobile/catalog/sync","inventory/inventories/sync","inventory/accounts/reconciliation/finalize","inventory/audit/sync","inventory/billing/receipts","inventory/billing/supplier-receipts"));
 public static final class Failure extends IOException {
  public final int status;
  public Failure(int status,String message){super(message);this.status=status;}
 }
 public JSONObject post(String path,JSONObject body,String token)throws Exception{
  if(!PATHS.contains(path)||token==null||token.isEmpty())throw new Failure(401,"Autorisation de l’appareil à renouveler.");
  HttpsURLConnection connection=(HttpsURLConnection)new URL("https://"+Main.HOST+"/api/"+path).openConnection();
  try{
   connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(12000);connection.setReadTimeout(20000);connection.setRequestMethod("POST");
   connection.setRequestProperty("Authorization","Bearer "+token);connection.setRequestProperty("Content-Type","application/json; charset=utf-8");connection.setRequestProperty("Cache-Control","no-store");
   byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);if(bytes.length>StateStore.MAX)throw new Failure(413,"Inventaire trop volumineux.");
   connection.setDoOutput(true);connection.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=connection.getOutputStream()){out.write(bytes);}
   int code=connection.getResponseCode();InputStream input=code>=400?connection.getErrorStream():connection.getInputStream();
   String text="";if(input!=null)try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){
    byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>StateStore.MAX)throw new IOException("Réponse du District trop volumineuse.");out.write(buffer,0,n);}text=out.toString("UTF-8");
   }
   JSONObject result;try{result=new JSONObject(text);}catch(JSONException invalid){throw new Failure(code>=400?code:503,"Réponse du District non lisible. Nouvel essai en attente.");}
   if(code<200||code>=300||!result.optBoolean("ok",false))throw new Failure(code,result.optString("error","Transmission refusée par le District."));
   return result;
  }finally{connection.disconnect();}
 }
}
