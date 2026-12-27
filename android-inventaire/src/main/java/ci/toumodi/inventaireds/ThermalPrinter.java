package ci.toumodi.inventaireds;

import android.app.AlertDialog;
import android.bluetooth.*;
import android.content.pm.PackageManager;
import android.os.Build;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Paired Bluetooth Classic ESC/POS printers. Never creates a financial document. */
final class ThermalPrinter implements AutoCloseable {
 static final String CONNECT="android.permission.BLUETOOTH_CONNECT";
 final Main activity;final AtomicBoolean busy=new AtomicBoolean();
 final ScheduledExecutorService executor=Executors.newScheduledThreadPool(2);
 volatile BluetoothSocket socket;String pending;int columns;
 ThermalPrinter(Main activity){this.activity=activity;}
 void send(String text,int width){
  if(text==null||text.length()>8000){activity.note("Ticket trop volumineux.");return;}
  if(!busy.compareAndSet(false,true)){activity.note("Une impression est déjà en cours.");return;}
  pending=text;columns=width==48?48:32;
  if(Build.VERSION.SDK_INT>=31&&activity.checkSelfPermission(CONNECT)!=PackageManager.PERMISSION_GRANTED)activity.requestPermissions(new String[]{CONNECT},6);else choose();
 }
 void permission(boolean granted){if(granted)choose();else{busy.set(false);activity.note("Autorisez les appareils à proximité pour imprimer.");}}
 void choose(){
  try{
   BluetoothManager manager=activity.getSystemService(BluetoothManager.class);BluetoothAdapter adapter=manager==null?null:manager.getAdapter();
   if(adapter==null||!adapter.isEnabled()){busy.set(false);activity.note("Activez le Bluetooth puis relancez l’impression du même reçu.");return;}
   ArrayList<BluetoothDevice> devices=new ArrayList<>(adapter.getBondedDevices());
   if(devices.isEmpty()){busy.set(false);activity.note("Associez l’imprimante dans les paramètres Bluetooth.");return;}
   String[] labels=new String[devices.size()];for(int i=0;i<labels.length;i++)labels[i]=String.valueOf(devices.get(i).getName())+" · "+devices.get(i).getAddress();
   new AlertDialog.Builder(activity).setTitle("Imprimante thermique ESC/POS")
    .setItems(labels,(dialog,index)->print(devices.get(index),pending,columns))
    .setNegativeButton("Annuler",(d,i)->busy.set(false)).setOnCancelListener(d->busy.set(false)).show();
  }catch(SecurityException e){busy.set(false);activity.note("Autorisation Bluetooth requise.");}
 }
 static byte[] encode(String text,int width)throws IOException{
  width=width==48?48:32;ByteArrayOutputStream output=new ByteArrayOutputStream();output.write(new byte[]{27,64});
  String clean=Normalizer.normalize(text,Normalizer.Form.NFD).replaceAll("\\p{M}+","").replaceAll("[^ -~\\n]"," ");
  for(String line:clean.split("\\n",-1)){for(int i=0;i<line.length();i+=width){if(i>0)output.write(10);output.write(line.substring(i,Math.min(i+width,line.length())).getBytes(StandardCharsets.US_ASCII));}output.write(10);}
  output.write(new byte[]{10,10,10});return output.toByteArray();
 }
 void print(BluetoothDevice device,String text,int width){executor.execute(()->{
  ScheduledFuture<?> timeout=null;
  try{
   BluetoothSocket connection=device.createRfcommSocketToServiceRecord(UUID.fromString("00001101-0000-1000-8000-00805f9b34fb"));socket=connection;
   timeout=executor.schedule(()->{try{connection.close();}catch(IOException ignored){}},20,TimeUnit.SECONDS);
   try(BluetoothSocket close=connection){connection.connect();OutputStream output=connection.getOutputStream();output.write(encode(text,width));output.flush();}
   activity.runOnUiThread(()->activity.note("Ticket envoyé. Vérifiez le papier avant de réimprimer."));
  }catch(Exception failure){activity.runOnUiThread(()->activity.note("Impression interrompue. Réessayez avec le même reçu, sans créer un nouveau versement."));}
  finally{if(timeout!=null)timeout.cancel(false);socket=null;busy.set(false);pending=null;}
 });}
 @Override public void close(){BluetoothSocket connection=socket;if(connection!=null)try{connection.close();}catch(IOException ignored){}executor.shutdownNow();busy.set(false);}
}
