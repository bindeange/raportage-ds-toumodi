package ci.toumodi.inventaireds;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** An invitation is scoped to one LAN session. No district credentials cross this socket. */
final class LocalCount implements Closeable {
 static final int LIMIT = 4 * 1024 * 1024;
 static final SecureRandom RANDOM = new SecureRandom();
 static final int TIMEOUT = 4000;
 interface Handler { String reply(String request) throws Exception; }
 final ServerSocket listener;
 final byte[] key = new byte[32];
 final ExecutorService workers = new ThreadPoolExecutor(4,4,0,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<Runnable>(16));
 final Thread acceptor;
 final InetAddress address;
 LocalCount(InetAddress address, Handler handler) throws IOException {
  if (!privateV4(address)) throw new IOException("Réseau Wi-Fi local requis.");
  this.address=address;
  listener=new ServerSocket();listener.bind(new InetSocketAddress(address,0),16);
  RANDOM.nextBytes(key);
  acceptor=new Thread(()->{
   while(!listener.isClosed())try {
    Socket s=listener.accept();
    try {workers.execute(()->serve(s,handler));} catch(RejectedExecutionException full){s.close();}
   } catch(IOException stop){break;}
  },"inventaire-lan");
  acceptor.setDaemon(true);acceptor.start();
 }
 String invite(){return "INVDS1:"+address.getHostAddress()+":"+listener.getLocalPort()+":"+Base64.getUrlEncoder().withoutPadding().encodeToString(key);}
 static boolean privateV4(InetAddress ip){return ip instanceof Inet4Address && ip.isSiteLocalAddress();}
 static InetAddress lanAddress() throws IOException {
  List<InetAddress> fallback=new ArrayList<>();
  for(NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())){
   if(!ni.isUp()||ni.isLoopback()||ni.isVirtual())continue;
   String n=ni.getName().toLowerCase(Locale.ROOT);
   if(!(n.startsWith("wlan")||n.startsWith("ap")||n.startsWith("swlan")||n.startsWith("wifi")))continue;
   for(InetAddress a:Collections.list(ni.getInetAddresses()))if(privateV4(a)){
    if(n.startsWith("ap")||n.startsWith("swlan"))return a;fallback.add(a);
   }
  }
  if(!fallback.isEmpty())return fallback.get(0);
  throw new IOException("Connectez les téléphones au même Wi-Fi ou activez le point d’accès de l’hôte.");
 }
 void serve(Socket socket, Handler handler){
  try(Socket s=socket){
   s.setSoTimeout(TIMEOUT);
   byte[] packet=read(s.getInputStream());
   String raw=unseal(key,(byte)1,null,packet);
   String reply=handler.reply(raw);
   if(reply!=null)write(s.getOutputStream(),seal(key,(byte)2,Arrays.copyOf(packet,12),reply));
  }catch(Exception ignored){}
 }
 static String request(String invitation,String request)throws Exception{
  String[] p=invitation.split(":",-1);
  if(p.length!=4||!"INVDS1".equals(p[0])||!p[1].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")||!p[2].matches("[0-9]{1,5}")||!p[3].matches("[A-Za-z0-9_-]{43}"))throw new IOException("Invitation invalide.");
  for(String oct:p[1].split("\\."))if(Integer.parseInt(oct)>255)throw new IOException("Adresse invalide.");
  InetAddress ip=InetAddress.getByName(p[1]); int port=Integer.parseInt(p[2]);
  if(!privateV4(ip)||port<1||port>65535)throw new IOException("Adresse Wi-Fi locale invalide.");
  byte[] key=Base64.getUrlDecoder().decode(p[3]);
  try(Socket s=new Socket()){
   s.connect(new InetSocketAddress(ip,port),2500);s.setSoTimeout(TIMEOUT);
   byte[] packet=seal(key,(byte)1,null,request);
   write(s.getOutputStream(),packet);
   return unseal(key,(byte)2,Arrays.copyOf(packet,12),read(s.getInputStream()));
  }
 }
 static byte[] read(InputStream in)throws IOException{
  DataInputStream d=new DataInputStream(in);int size=d.readInt();
  if(size<28||size>LIMIT)throw new IOException("Message invalide.");
  byte[] b=new byte[size];d.readFully(b);return b;
 }
 static void write(OutputStream out,byte[] b)throws IOException{
  if(b.length>LIMIT)throw new IOException("Inventaire trop volumineux.");
  DataOutputStream d=new DataOutputStream(out);d.writeInt(b.length);d.write(b);d.flush();
 }
 static Cipher cipher(byte[] key,byte dir,byte[] requestNonce,byte[] nonce,int mode)throws Exception{
  Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
  cipher.init(mode,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,nonce));
  cipher.updateAAD(new byte[]{(byte)'I',(byte)'D',(byte)'S',1,dir});
  if(requestNonce!=null)cipher.updateAAD(requestNonce);
  return cipher;
 }
 static byte[] seal(byte[] key,byte dir,byte[] requestNonce,String data)throws Exception{
  byte[] nonce=new byte[12];RANDOM.nextBytes(nonce);
  byte[] ct=cipher(key,dir,requestNonce,nonce,Cipher.ENCRYPT_MODE).doFinal(data.getBytes(StandardCharsets.UTF_8));
  byte[] out=Arrays.copyOf(nonce,12+ct.length);System.arraycopy(ct,0,out,12,ct.length);return out;
 }
 static String unseal(byte[] key,byte dir,byte[] requestNonce,byte[] packet)throws Exception{
  Cipher c=cipher(key,dir,requestNonce,Arrays.copyOf(packet,12),Cipher.DECRYPT_MODE);
  return new String(c.doFinal(packet,12,packet.length-12),StandardCharsets.UTF_8);
 }
 @Override public void close(){try{listener.close();}catch(IOException ignored){}workers.shutdownNow();}
}
