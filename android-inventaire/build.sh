#!/usr/bin/env bash
set -euo pipefail
sdk="$ANDROID_HOME"
bt=$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
jar="$sdk/platforms/android-35/android.jar"
if [[ ! -f "$jar" ]]; then sdkmanager "platforms;android-35"; fi
tmp=$(mktemp -d)
out="$PWD/Inventaire.apk"
cp inventaire/icon-192.png "$tmp/icon.png"
cd "$tmp"
mkdir -p res/drawable-nodpi classes dex
mv icon.png res/drawable-nodpi/
cat > AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="ci.toumodi.inventaire" android:versionCode="1" android:versionName="1.0">
<uses-sdk android:minSdkVersion="23" android:targetSdkVersion="35"/>
<application android:label="Inventaire" android:icon="@drawable/icon" android:allowBackup="false">
<activity android:name=".Main" android:exported="true" android:noHistory="true" android:theme="@android:style/Theme.NoDisplay">
<intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
</activity></application></manifest>
XML
cat > Main.java <<'JAVA'
package ci.toumodi.inventaire;
import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;
public final class Main extends Activity {
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://raportage-ds-toumodi.onrender.com/inventaire/")).addCategory(Intent.CATEGORY_BROWSABLE));
    } catch (ActivityNotFoundException ex) {
      Toast.makeText(this,"Installez un navigateur pour ouvrir Inventaire.",Toast.LENGTH_LONG).show();
    } finally { finish(); }
  }
}
JAVA
"$bt/aapt2" compile --dir res -o res.zip
"$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o app.apk res.zip
javac -source 8 -target 8 -classpath "$jar" -d classes Main.java
"$bt/d8" --min-api 23 --lib "$jar" --output dex classes/ci/toumodi/inventaire/Main.class
zip -j app.apk dex/classes.dex
"$bt/zipalign" -f 4 app.apk aligned.apk
export PASS=$(openssl rand -hex 24)
keytool -genkeypair -keystore key.p12 -storepass:env PASS -alias inventaire -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Inventaire Toumodi"
"$bt/apksigner" sign --ks key.p12 --ks-pass env:PASS --out "$out" aligned.apk
"$bt/apksigner" verify --verbose "$out"
sha256sum "$out"
