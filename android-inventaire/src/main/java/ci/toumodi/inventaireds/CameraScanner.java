package ci.toumodi.inventaireds;

import android.Manifest;
import android.app.Dialog;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import androidx.camera.core.*;
import androidx.camera.core.resolutionselector.*;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.*;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import org.json.JSONObject;
import java.nio.ByteBuffer;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** CameraX preview and latest-frame ML Kit analysis; model is bundled for offline use. */
public final class CameraScanner implements AutoCloseable {
 private final Main activity;
 private final ExecutorService analyzer=Executors.newSingleThreadExecutor();
 private final Handler ui=new Handler(Looper.getMainLooper());
 private final AtomicBoolean busy=new AtomicBoolean();
 private final ScanDecoder fallback=new ScanDecoder();
 private volatile Dialog dialog;
 private PreviewView preview;
 private TextView status;
 private Guide guide;
 private SeekBar zoom;
 private ProcessCameraProvider provider;
 private Preview boundPreview;
 private ImageAnalysis boundAnalysis;
 private androidx.camera.core.Camera camera;
 private volatile BarcodeScanner detector;
 private volatile boolean waiting,alternative;
 private boolean accepted,torch;
 private String pending="",mode="AUTO";
 private String lastRejected="";
 private long rejectUntil;
 private long lastFallback,lastZoom,opened;
 private int candidateVersion;
 private volatile int session;
 private byte[] fallbackBuffer;
 private int frames,reads;
 private long decodingNanos;
 CameraScanner(Main activity){this.activity=activity;}
 public boolean showing(){return dialog!=null;}
 public void open(String requested){
  if(dialog!=null)return;
  if(activity.checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){activity.pendingScanMode=requested;activity.requestPermissions(new String[]{Manifest.permission.CAMERA},4);return;}
  session++;mode=requested;waiting=false;accepted=false;alternative=false;torch=false;frames=reads=0;decodingNanos=0;opened=System.currentTimeMillis();
  Dialog current=new Dialog(activity,android.R.style.Theme_Material_Light_NoActionBar_Fullscreen);dialog=current;
  LinearLayout layout=new LinearLayout(activity);layout.setOrientation(LinearLayout.VERTICAL);layout.setPadding(12,16,12,16);layout.setBackgroundColor(0xff0f172a);
  androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(layout,(v,insets)->{androidx.core.graphics.Insets bars=insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars()|androidx.core.view.WindowInsetsCompat.Type.displayCutout());v.setPadding(12+bars.left,16+bars.top,12+bars.right,16+bars.bottom);return insets;});
  TextView title=new TextView(activity);title.setText("Scanner un médicament");title.setTextSize(20);title.setTextColor(Color.WHITE);layout.addView(title);
  TextView help=new TextView(activity);help.setText("Placez le DataMatrix au centre du cadre. Touchez le code pour la netteté.");help.setTextColor(0xffcbd5e1);help.setPadding(0,8,0,12);layout.addView(help);
  FrameLayout stage=new FrameLayout(activity);layout.addView(stage,new LinearLayout.LayoutParams(-1,0,1));
  preview=new PreviewView(activity);preview.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);preview.setScaleType(PreviewView.ScaleType.FILL_CENTER);stage.addView(preview,new FrameLayout.LayoutParams(-1,-1));
  guide=new Guide();stage.addView(guide,new FrameLayout.LayoutParams(-1,-1));
  guide.setOnTouchListener((v,e)->{if(e.getAction()==MotionEvent.ACTION_UP&&camera!=null){MeteringPoint point=preview.getMeteringPointFactory().createPoint(e.getX(),e.getY());camera.getCameraControl().startFocusAndMetering(new FocusMeteringAction.Builder(point,FocusMeteringAction.FLAG_AF|FocusMeteringAction.FLAG_AE).setAutoCancelDuration(3,TimeUnit.SECONDS).build());message("Mise au point sur le code…",false);}return true;});
  status=new TextView(activity);status.setTextColor(Color.WHITE);status.setPadding(0,10,0,8);status.setText("Lecture hors ligne prête");layout.addView(status);
  zoom=new SeekBar(activity);zoom.setMax(100);layout.addView(zoom);zoom.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){public void onStartTrackingTouch(SeekBar b){}public void onStopTrackingTouch(SeekBar b){}public void onProgressChanged(SeekBar b,int progress,boolean user){if(user&&camera!=null){ZoomState z=camera.getCameraInfo().getZoomState().getValue();if(z!=null)camera.getCameraControl().setZoomRatio(z.getMinZoomRatio()+progress/100f*(z.getMaxZoomRatio()-z.getMinZoomRatio()));}}});
  LinearLayout actions=new LinearLayout(activity);layout.addView(actions);
  Button light=button("Lampe",()->{if(camera!=null&&camera.getCameraInfo().hasFlashUnit()){torch=!torch;camera.getCameraControl().enableTorch(torch);}else message("Lampe indisponible sur cet appareil.",false);});actions.addView(light,new LinearLayout.LayoutParams(0,-2,1));
  Button exposure=button("Moins de reflets",()->{if(camera==null)return;ExposureState e=camera.getCameraInfo().getExposureState();if(e.isExposureCompensationSupported()){int value=e.getExposureCompensationIndex()==0?Math.max(e.getExposureCompensationRange().getLower(),-2):0;camera.getCameraControl().setExposureCompensationIndex(value);message(value==0?"Exposition automatique":"Exposition réduite : inclinez légèrement la boîte.",false);}});actions.addView(exposure,new LinearLayout.LayoutParams(0,-2,1));
  LinearLayout types=new LinearLayout(activity);layout.addView(types);
  types.addView(button("DataMatrix",()->{mode="MATRIX";configureDetector();message("Lecture DataMatrix uniquement",false);}),new LinearLayout.LayoutParams(0,-2,1));
  types.addView(button("Autres codes",()->{mode="ALL";configureDetector();message("EAN, Code 128, QR et autres formats",false);}),new LinearLayout.LayoutParams(0,-2,1));
  layout.addView(button("Lecture alternative",()->{alternative=!alternative;lastFallback=0;message(alternative?"Lecture ZXing de secours activée":"Lecture optimisée ML Kit",false);}));
  layout.addView(button("Annuler / saisie manuelle",()->current.dismiss()));
  current.setContentView(layout);current.setOnDismissListener(v->{if(dialog!=current)return;dialog=null;session++;candidateVersion++;waiting=false;pending="";if(provider!=null)provider.unbindAll();if(detector!=null){detector.close();detector=null;}if(!accepted)activity.web.evaluateJavascript("window.nativeBarcodeCancelled&&window.nativeBarcodeCancelled()",null);saveStats();});
  current.show();configureDetector();
  ListenableFuture<ProcessCameraProvider> future=ProcessCameraProvider.getInstance(activity);
  future.addListener(()->{if(dialog!=current)return;try{
   provider=future.get();Preview view=new Preview.Builder().build();view.setSurfaceProvider(preview.getSurfaceProvider());
   ResolutionSelector resolution=new ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY).setResolutionStrategy(new ResolutionStrategy(new android.util.Size(1280,960),ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build();
   ImageAnalysis analysis=new ImageAnalysis.Builder().setResolutionSelector(resolution).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build();analysis.setAnalyzer(analyzer,this::analyze);
   provider.unbindAll();camera=provider.bindToLifecycle(activity,CameraSelector.DEFAULT_BACK_CAMERA,view,analysis);boundPreview=view;boundAnalysis=analysis;rotationChanged();
   camera.getCameraInfo().getZoomState().observe(activity,z->{if(dialog==current&&z.getMaxZoomRatio()>z.getMinZoomRatio())zoom.setProgress(Math.round(100*(z.getZoomRatio()-z.getMinZoomRatio())/(z.getMaxZoomRatio()-z.getMinZoomRatio())));});
  }catch(Exception failure){message("Caméra indisponible. Fermez le scanner pour saisir le code.",true);}},ContextCompat.getMainExecutor(activity));
 }
 private Button button(String text,Runnable action){Button button=new Button(activity);button.setText(text);button.setOnClickListener(v->action.run());return button;}
 private void configureDetector(){
  BarcodeScannerOptions.Builder options=new BarcodeScannerOptions.Builder();
  if(mode.equals("MATRIX"))options.setBarcodeFormats(Barcode.FORMAT_DATA_MATRIX);
  else if(mode.equals("MEDICINE"))options.setBarcodeFormats(Barcode.FORMAT_DATA_MATRIX,Barcode.FORMAT_EAN_13,Barcode.FORMAT_CODE_128);
  else if(mode.equals("ALL"))options.setBarcodeFormats(Barcode.FORMAT_DATA_MATRIX,Barcode.FORMAT_QR_CODE,Barcode.FORMAT_EAN_13,Barcode.FORMAT_EAN_8,Barcode.FORMAT_UPC_A,Barcode.FORMAT_UPC_E,Barcode.FORMAT_CODE_128,Barcode.FORMAT_CODE_39,Barcode.FORMAT_ITF);
  else options.setBarcodeFormats(Barcode.FORMAT_DATA_MATRIX,Barcode.FORMAT_EAN_13,Barcode.FORMAT_CODE_128,Barcode.FORMAT_QR_CODE);
  options.enableAllPotentialBarcodes();options.setZoomSuggestionOptions(new ZoomSuggestionOptions.Builder(ratio->{
   if(camera==null||dialog==null||waiting||SystemClock.elapsedRealtime()-lastZoom<700)return false;ZoomState state=camera.getCameraInfo().getZoomState().getValue();if(state==null)return false;
   float value=Math.max(state.getMinZoomRatio(),Math.min(ratio,Math.min(4f,state.getMaxZoomRatio())));if(Math.abs(value-state.getZoomRatio())<.05f)return false;lastZoom=SystemClock.elapsedRealtime();camera.getCameraControl().setZoomRatio(value);return true;
  }).setMaxSupportedZoomRatio(4f).build());
  BarcodeScanner previous=detector;detector=BarcodeScanning.getClient(options.build());if(previous!=null)ui.postDelayed(previous::close,1500);
 }
 @androidx.camera.core.ExperimentalGetImage private void analyze(ImageProxy frame){
  if(dialog==null||waiting||detector==null||!busy.compareAndSet(false,true)){frame.close();return;}
  long start=System.nanoTime();int generation=session;frames++;
  if(alternative&&SystemClock.elapsedRealtime()-lastFallback>700){lastFallback=SystemClock.elapsedRealtime();try{String raw=fallback.decodeFocused(luma(frame),frame.getWidth(),frame.getHeight());if(raw!=null){finishFrame(frame,start);candidate(raw,generation);return;}}catch(RuntimeException ignored){}}
  android.media.Image image=frame.getImage();if(image==null){finishFrame(frame,start);return;}
  BarcodeScanner current=detector;
  current.process(InputImage.fromMediaImage(image,frame.getImageInfo().getRotationDegrees())).addOnSuccessListener(analyzer,barcodes->{
   Barcode chosen=null;double best=Double.MAX_VALUE;for(Barcode barcode:barcodes){String raw=barcode.getRawValue();Rect bounds=barcode.getBoundingBox();if(raw==null||raw.trim().isEmpty()||raw.length()>4096)continue;double distance=bounds==null?0:Math.pow(bounds.centerX()-image.getWidth()/2d,2)+Math.pow(bounds.centerY()-image.getHeight()/2d,2);if(distance<best){chosen=barcode;best=distance;}}
   if(chosen!=null)candidate(chosen.getRawValue(),generation);
  }).addOnFailureListener(analyzer,failure->ui.post(()->message("Ajustez la distance, le zoom ou l’éclairage.",false))).addOnCompleteListener(analyzer,task->finishFrame(frame,start));
 }
 private byte[] luma(ImageProxy image){ImageProxy.PlaneProxy plane=image.getPlanes()[0];ByteBuffer buffer=plane.getBuffer().duplicate();int width=image.getWidth(),height=image.getHeight(),row=plane.getRowStride(),pixel=plane.getPixelStride(),base=buffer.position();if(fallbackBuffer==null||fallbackBuffer.length!=width*height)fallbackBuffer=new byte[width*height];for(int y=0;y<height;y++)for(int x=0;x<width;x++)fallbackBuffer[y*width+x]=buffer.get(base+y*row+x*pixel);return fallbackBuffer;}
 private void finishFrame(ImageProxy frame,long start){decodingNanos+=System.nanoTime()-start;frame.close();busy.set(false);}
 private void candidate(String raw,int generation){ui.post(()->{if(dialog==null||session!=generation||waiting||raw==null||raw.trim().isEmpty()||raw.equals(lastRejected)&&SystemClock.elapsedRealtime()<rejectUntil)return;waiting=true;pending=raw;int turn=++candidateVersion;message("Code lu, vérification du lot…",false);activity.web.evaluateJavascript("window.nativeBarcodeCandidate("+JSONObject.quote(raw)+")",null);ui.postDelayed(()->{if(waiting&&candidateVersion==turn)decision(false,"Vérification interrompue. Réessayez.");},3500);});}
 public void decision(boolean valid,String label){ui.post(()->{
  if(dialog==null||!waiting)return;candidateVersion++;
  if(!valid){lastRejected=pending;rejectUntil=SystemClock.elapsedRealtime()+2000;pending="";waiting=false;message(label,true);return;}
  accepted=true;reads++;guide.success=true;guide.invalidate();message(label,false);
  android.os.Vibrator vibrator=(android.os.Vibrator)activity.getSystemService(android.content.Context.VIBRATOR_SERVICE);if(vibrator!=null&&vibrator.hasVibrator())vibrator.vibrate(VibrationEffect.createOneShot(65,VibrationEffect.DEFAULT_AMPLITUDE));
  String raw=pending;ui.postDelayed(()->{if(dialog!=null)dialog.dismiss();activity.web.evaluateJavascript("window.nativeBarcodeResult("+JSONObject.quote(raw)+")",null);},180);
 });}
 private void message(String text,boolean error){if(status!=null){status.setText(text);status.setTextColor(error?0xfffca5a5:0xffe2e8f0);}}
 private void saveStats(){activity.getSharedPreferences("inventory-runtime",0).edit().putInt("scanner-frames",frames).putInt("scanner-reads",reads).putLong("scanner-average-ms",frames==0?0:decodingNanos/frames/1000000).putLong("scanner-duration-ms",System.currentTimeMillis()-opened).apply();}
 public void rotationChanged(){if(preview!=null&&preview.getDisplay()!=null){int rotation=preview.getDisplay().getRotation();if(boundPreview!=null)boundPreview.setTargetRotation(rotation);if(boundAnalysis!=null)boundAnalysis.setTargetRotation(rotation);}}
 public void dismiss(){if(dialog!=null)dialog.dismiss();}
 @Override public void close(){dismiss();analyzer.shutdown();}
 private final class Guide extends View {
  final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);boolean success;
  Guide(){super(activity);setContentDescription("Cadre de lecture au centre de l’image");}
  @Override protected void onDraw(Canvas canvas){float side=Math.min(getWidth(),getHeight())*.65f,left=(getWidth()-side)/2,top=(getHeight()-side)/2;paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(4);paint.setColor(success?0xff22c55e:0xff5eead4);canvas.drawRoundRect(left,top,left+side,top+side,18,18,paint);paint.setStyle(Paint.Style.FILL);canvas.drawCircle(getWidth()/2f,getHeight()/2f,3,paint);}
 }
}
