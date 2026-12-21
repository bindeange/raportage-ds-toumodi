package ci.toumodi.inventaireds;
import java.io.*;
import java.net.*;
import java.util.*;

public final class LocalCountSmoke {
 public static void main(String[] args)throws Exception{
  InetAddress ip=null;
  for(NetworkInterface network:Collections.list(NetworkInterface.getNetworkInterfaces()))
   for(InetAddress address:Collections.list(network.getInetAddresses()))
    if(LocalCount.privateV4(address)){ip=address;break;}
  if(ip==null)throw new IOException("Aucune interface IPv4 privée disponible pour cet essai.");
  try(LocalCount server=new LocalCount(ip,data->"Réponse "+data)){
   String invitation=server.invite();
   if(!"Réponse lot fictif A".equals(LocalCount.request(invitation,"lot fictif A")))throw new AssertionError();
   if(!"Réponse lot fictif B".equals(LocalCount.request(invitation,"lot fictif B")))throw new AssertionError();
  }
  System.out.println("OK : deux échanges TCP complets avec invitation et données fictives.");
 }
}
