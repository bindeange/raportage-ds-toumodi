package ci.toumodi.inventaireds;

import android.app.*;
import android.content.*;
import android.hardware.biometrics.BiometricPrompt;
import android.os.*;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;

/** Optional device credential / biometric lock; background delivery remains independent. */
public final class AppLock implements AutoCloseable {
 private final Main activity;
 private final KeyguardManager keyguard;
 private final android.content.SharedPreferences preferences;
 private final Handler handler=new Handler(Looper.getMainLooper());
 private long lastTouch=SystemClock.elapsedRealtime();
 private Dialog cover;
 private boolean authenticating;
 private CancellationSignal cancellation;
 private final Runnable check=new Runnable(){public void run(){if(timeout()>0&&cover==null&&SystemClock.elapsedRealtime()-lastTouch>=timeout())lock();handler.postDelayed(this,15000);}};
 AppLock(Main activity){this.activity=activity;keyguard=(KeyguardManager)activity.getSystemService(Context.KEYGUARD_SERVICE);preferences=activity.getSharedPreferences("inventory-runtime",0);handler.postDelayed(check,15000);}
 private long timeout(){return preferences.getInt("lock-seconds",0)*1000L;}
 public JSONObject settings()throws Exception{return new JSONObject().put("seconds",preferences.getInt("lock-seconds",0)).put("available",keyguard!=null&&keyguard.isDeviceSecure());}
 public void setTimeout(int seconds){if(seconds!=0&&seconds!=60&&seconds!=300&&seconds!=900)throw new IllegalArgumentException("Délai de verrouillage invalide.");if(seconds>0&&(keyguard==null||!keyguard.isDeviceSecure()))throw new IllegalArgumentException("Activez d’abord un code ou une empreinte dans les réglages Android.");preferences.edit().putInt("lock-seconds",seconds).commit();activity.runOnUiThread(()->{touch();if(seconds>0)lock();});}
 public void touch(){if(cover==null)lastTouch=SystemClock.elapsedRealtime();}
 public void pause(){if(authenticating)return;preferences.edit().putLong("background-at",System.currentTimeMillis()).apply();if(timeout()>0)activity.web.setVisibility(View.INVISIBLE);}
 public void resume(){if(authenticating)return;long since=preferences.getLong("background-at",0);if(timeout()>0&&since>0&&System.currentTimeMillis()-since>=timeout())lock();else if(cover==null){activity.web.setVisibility(View.VISIBLE);touch();}}
 public void lock(){
  if(keyguard==null||!keyguard.isDeviceSecure()){activity.note("Configurez le verrouillage Android pour protéger l’application.");return;}
  activity.web.setVisibility(View.INVISIBLE);
  if(cover==null){cover=new Dialog(activity,android.R.style.Theme_Material_Light_NoActionBar_Fullscreen);cover.setCancelable(false);LinearLayout panel=new LinearLayout(activity);panel.setOrientation(1);panel.setGravity(Gravity.CENTER);panel.setPadding(30,30,30,30);TextView title=new TextView(activity);title.setText("Inventaire DS verrouillé");title.setTextSize(23);panel.addView(title);TextView hint=new TextView(activity);hint.setText("Vos comptages sont conservés. Déverrouillez avec votre empreinte ou le code Android.");hint.setPadding(0,20,0,20);panel.addView(hint);Button unlock=new Button(activity);unlock.setText("Déverrouiller");unlock.setOnClickListener(v->authenticate());panel.addView(unlock);cover.setContentView(panel);cover.show();}
  authenticate();
 }
 private void authenticate(){
  if(authenticating)return;authenticating=true;
  if(Build.VERSION.SDK_INT>=28){
   BiometricPrompt.Builder builder=new BiometricPrompt.Builder(activity).setTitle("Déverrouiller Inventaire DS").setSubtitle("Vos inventaires restent sur cet appareil");
   if(Build.VERSION.SDK_INT>=30)builder.setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG|android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
   else builder.setNegativeButton("Code Android",activity.getMainExecutor(),(d,i)->{authenticating=false;credential();});
   cancellation=new CancellationSignal();builder.build().authenticate(cancellation,activity.getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){unlock();}
    @Override public void onAuthenticationError(int code,CharSequence message){authenticating=false;if(code==BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS||code==BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE||code==BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT)credential();}
   });
  }else{authenticating=false;credential();}
 }
 private void credential(){if(authenticating)return;Intent intent=keyguard.createConfirmDeviceCredentialIntent("Inventaire DS","Déverrouiller vos inventaires");if(intent==null){authenticating=false;return;}authenticating=true;activity.startActivityForResult(intent,77);}
 public boolean result(int code,int result){if(code!=77)return false;authenticating=false;if(result==Activity.RESULT_OK)unlock();return true;}
 private void unlock(){authenticating=false;lastTouch=SystemClock.elapsedRealtime();preferences.edit().remove("background-at").apply();if(cover!=null){cover.dismiss();cover=null;}activity.web.setVisibility(View.VISIBLE);}
 @Override public void close(){handler.removeCallbacks(check);if(cancellation!=null)cancellation.cancel();if(cover!=null)cover.dismiss();}
}
