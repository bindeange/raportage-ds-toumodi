package ci.toumodi.inventaireds;

import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

/** GraphQL transport to the configured Côte d'Ivoire mSupply service. */
public class OmsTransport {
 static final String ENDPOINT="https://ci-web.msupply.org/graphql";
 static final int LIMIT=4*1024*1024;
 public static final class Result {public final int status;public final String body;Result(int status,String body){this.status=status;this.body=body;}}
 protected HttpsURLConnection connect()throws Exception{return (HttpsURLConnection)new URL(ENDPOINT).openConnection();}
 public Result post(String body,String token)throws Exception{
  byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
  if(bytes.length>LIMIT)throw new IOException("Requête mSupply trop volumineuse.");
  JSONObject payload=new JSONObject(body);if(payload.optString("query").isEmpty())throw new IOException("Requête mSupply invalide.");
  if(token==null)token="";if(token.length()>16384||token.indexOf('\r')>=0||token.indexOf('\n')>=0)throw new IOException("Autorisation mSupply invalide.");
  HttpsURLConnection connection=connect();
  try{
   connection.setInstanceFollowRedirects(false);connection.setConnectTimeout(12000);connection.setReadTimeout(25000);connection.setRequestMethod("POST");
   connection.setRequestProperty("Content-Type","application/json; charset=utf-8");connection.setRequestProperty("Accept","application/json");connection.setRequestProperty("Cache-Control","no-store");
   if(!token.isEmpty())connection.setRequestProperty("Authorization","Bearer "+token);
   connection.setDoOutput(true);connection.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=connection.getOutputStream()){out.write(bytes);}
   int status=connection.getResponseCode();
   if(status>=300&&status<400)throw new IOException("Adresse mSupply redirigée : connexion interrompue.");
   InputStream input=status>=400?connection.getErrorStream():connection.getInputStream();String text="";
   if(input!=null)try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){
    byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>LIMIT)throw new IOException("Réponse mSupply trop volumineuse.");out.write(buffer,0,n);}text=out.toString("UTF-8");
   }
   return new Result(status,text);
  }finally{connection.disconnect();}
 }
}
