package ci.toumodi.inventaireds;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Uses the Android Keystore; credentials are excluded from Room and exports. */
public class SecretStore {
 private static final String ALIAS="inventaire-ds-device-v1";
 private final SharedPreferences preferences;
 SecretStore(Context context){preferences=context.getSharedPreferences("inventory-secrets",Context.MODE_PRIVATE);}
 private synchronized SecretKey key()throws Exception{
  KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
  if(store.containsAlias(ALIAS))return (SecretKey)store.getKey(ALIAS,null);
  KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
  generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
   .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
  return generator.generateKey();
 }
 public synchronized void put(String owner,String value)throws Exception{
  if(owner.length()>240||value.length()>32768)throw new IllegalArgumentException("Autorisation trop volumineuse.");
  Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key());
  String encoded=Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
  if(!preferences.edit().putString(owner,encoded).commit())throw new java.io.IOException("Autorisation non enregistrée.");
 }
 public synchronized String get(String owner)throws Exception{
  String value=preferences.getString(owner,null);if(value==null)return "";
  String[] parts=value.split(":",2);if(parts.length!=2)throw new java.io.IOException("Autorisation à renouveler.");
  Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
  return new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
 }
 public synchronized void remove(String owner){preferences.edit().remove(owner).commit();}
}
