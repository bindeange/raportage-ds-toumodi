package ci.toumodi.inventaireds;

import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Base64;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/** PDF bytes stay in private storage until the District acknowledges the payment and its archive. */
public final class SharedReceiptStore {
 static final int LIMIT=8*1024*1024;
 private final Context context;
 private final File directory;
 interface Reader {String read(File file)throws Exception;}
 private final Reader reader;
 public SharedReceiptStore(Context context){this(context,null);}
 SharedReceiptStore(Context context,Reader reader){this.context=context.getApplicationContext();directory=new File(context.getFilesDir(),"supplier-receipts");directory.mkdirs();this.reader=reader==null?this::recognize:reader;}
 static String digest(byte[] bytes)throws Exception{StringBuilder out=new StringBuilder();for(byte b:MessageDigest.getInstance("SHA-256").digest(bytes))out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();}
 static void validate(byte[] bytes)throws IOException{
  if(bytes.length<12||bytes.length>LIMIT||!new String(bytes,0,5,StandardCharsets.US_ASCII).equals("%PDF-")||!new String(bytes,Math.max(0,bytes.length-1024),Math.min(bytes.length,1024),StandardCharsets.ISO_8859_1).contains("%%EOF"))throw new IOException("Choisissez un PDF valide de 8 Mo maximum.");
 }
 private File metadata(String id)throws IOException{if(id==null||!id.matches("[a-f0-9]{64}"))throw new IOException("Justificatif invalide.");return new File(directory,id+".json");}
 private synchronized JSONObject read(String id)throws Exception{return new JSONObject(new String(new AtomicFile(metadata(id)).readFully(),StandardCharsets.UTF_8));}
 private synchronized void write(JSONObject value)throws Exception{
  AtomicFile file=new AtomicFile(metadata(value.getString("id")));FileOutputStream out=null;
  try{out=file.startWrite();out.write(value.toString().getBytes(StandardCharsets.UTF_8));file.finishWrite(out);}catch(Exception failure){if(out!=null)file.failWrite(out);throw failure;}
 }
 public JSONObject receive(Uri uri)throws Exception{
  if(uri==null||!"content".equals(uri.getScheme()))throw new IOException("Partagez le fichier PDF depuis votre logiciel.");
  String name="Recu-fournisseur.pdf";
  try(Cursor cursor=context.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){if(cursor!=null&&cursor.moveToFirst()){String candidate=cursor.getString(0);if(candidate!=null)name=candidate.replaceAll("[\\\\/\\p{Cntrl}]","_");}}catch(RuntimeException ignored){}
  if(name.length()>160)name=name.substring(0,156)+".pdf";
  byte[] bytes;try(InputStream in=context.getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
   if(in==null)throw new IOException("PDF inaccessible.");byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>LIMIT)throw new IOException("Le PDF dépasse 8 Mo.");out.write(buffer,0,n);}bytes=out.toByteArray();
  }
  validate(bytes);String id=digest(bytes);JSONObject entry;
  synchronized(this){
   if(metadata(id).exists())try{if(digest(Files.readAllBytes(new File(directory,id+".pdf").toPath())).equals(id))return read(id);}catch(IOException missingOrDamaged){}
   AtomicFile file=new AtomicFile(new File(directory,id+".pdf"));FileOutputStream out=null;
   try{out=file.startWrite();out.write(bytes);file.finishWrite(out);}catch(Exception failure){if(out!=null)file.failWrite(out);throw failure;}
   entry=metadata(id).exists()?read(id):new JSONObject().put("id",id).put("sha256",id).put("name",name).put("size",bytes.length).put("owner","").put("text","").put("created",System.currentTimeMillis());write(entry);
  }
  try{entry.put("text",reader.read(new File(directory,id+".pdf")));}catch(Exception failure){entry.put("warning","Lecture incomplète ou impossible. Ouvrez le PDF et vérifiez tous les champs avant validation.");}
  synchronized(this){JSONObject current=read(id);current.put("text",entry.optString("text"));if(entry.has("warning"))current.put("warning",entry.getString("warning"));write(current);return current;}
 }
 private String recognize(File file)throws Exception{
  StringBuilder text=new StringBuilder();TextRecognizer reader=TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
  try(ParcelFileDescriptor fd=ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);PdfRenderer pdf=new PdfRenderer(fd)){
   if(pdf.getPageCount()>10)throw new IOException("Reçu de plus de dix pages.");
   for(int i=0;i<pdf.getPageCount();i++)try(PdfRenderer.Page page=pdf.openPage(i)){
    double scale=Math.min(3.0,2000.0/Math.max(page.getWidth(),page.getHeight()));
    Bitmap bitmap=Bitmap.createBitmap(Math.max(1,(int)(page.getWidth()*scale)),Math.max(1,(int)(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
    try{bitmap.eraseColor(android.graphics.Color.WHITE);page.render(bitmap,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);text.append(Tasks.await(reader.process(InputImage.fromBitmap(bitmap,0)),30,TimeUnit.SECONDS).getText()).append('\n');if(text.length()>60000)throw new IOException("Texte trop volumineux.");}finally{bitmap.recycle();}
   }
  }finally{reader.close();}return text.toString();
 }
 public synchronized JSONArray list(String owner)throws Exception{
  JSONArray entries=new JSONArray();File[] files=directory.listFiles((d,n)->n.matches("[a-f0-9]{64}\\.json"));if(files==null)return entries;
  for(File file:files){JSONObject entry=read(file.getName().substring(0,64));if(entry.optString("owner").isEmpty()||entry.optString("owner").equals(owner))entries.put(entry);}return entries;
 }
 public synchronized JSONObject claim(String owner,String id)throws Exception{
  if(owner==null||owner.trim().isEmpty()||owner.length()>120)throw new IOException("Connectez votre compte personnel.");
  JSONObject entry=read(id);if(!entry.optString("owner").isEmpty()&&!entry.optString("owner").equals(owner))throw new IOException("Ce reçu appartient à un autre utilisateur de l’appareil.");entry.put("owner",owner);write(entry);return entry;
 }
 public synchronized File file(String owner,String id)throws Exception{JSONObject entry=read(id);if(!entry.optString("owner").equals(owner))throw new IOException("Reçu non associé à cet utilisateur.");File file=new File(directory,id+".pdf");byte[] bytes=Files.readAllBytes(file.toPath());validate(bytes);if(!digest(bytes).equals(id))throw new IOException("Le contrôle du PDF a échoué.");return file;}
 public synchronized JSONObject attachment(String owner,String id)throws Exception{JSONObject entry=read(id);File file=file(owner,id);return new JSONObject().put("name",entry.getString("name")).put("sha256",id).put("data",Base64.encodeToString(Files.readAllBytes(file.toPath()),Base64.NO_WRAP));}
}
