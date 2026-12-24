#!/usr/bin/env bash
set -euo pipefail
sdk="$ANDROID_HOME"
bt=$(find -L "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
jar="$sdk/platforms/android-35/android.jar"
if [[ ! -f "$jar" ]]; then sdkmanager "platforms;android-35"; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
root="$PWD"
out="$root/Inventaire-DS-4.8.apk"
cp inventaire/icon-192.png "$tmp/icon.png"
cp android-inventaire/{Main,LocalCount,ScanDecoder}.java "$tmp/"
mkdir "$tmp/assets"
cp inventaire/mobile.html "$tmp/assets/index.html"
cp inventaire/{xlsx.min.js,manifest.json,collaboratif.js} "$tmp/assets/"
cp android-inventaire/ZXing-{LICENSE,NOTICE}.txt "$tmp/assets/"
cd "$tmp"
# ZXing Core, version fixée : lecture native hors connexion.
url="https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar"
curl --fail --silent --show-error --location --retry 2 "$url" -o zxing.jar
checksum=$(curl --fail --silent --show-error --location --retry 2 "$url.sha1")
printf "%s  zxing.jar\n" "$checksum" | sha1sum -c -
mkdir -p res/drawable-nodpi classes dex
mv icon.png res/drawable-nodpi/
cat > AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="ci.toumodi.inventaireds.unified" android:versionCode="12" android:versionName="4.8">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
<uses-permission android:name="android.permission.INTERNET"/>
<uses-permission android:name="android.permission.CAMERA"/>
<uses-feature android:name="android.hardware.camera" android:required="false"/>
<application android:label="Inventaire DS 4.8" android:usesCleartextTraffic="false" android:icon="@drawable/icon" android:allowBackup="false">
<activity android:name="ci.toumodi.inventaireds.Main" android:exported="true" android:windowSoftInputMode="adjustResize" android:screenOrientation="portrait" android:configChanges="orientation|screenSize|keyboardHidden" android:theme="@android:style/Theme.Material.Light.NoActionBar">
<intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
</activity></application></manifest>
XML
if [[ ${INVENTAIRE_PILOT:-0} == 1 ]]; then
 sed -i 's/ci.toumodi.inventaireds.unified"/ci.toumodi.inventaireds.v4.pilot"/;s/Inventaire DS 4.8"/Inventaire DS Pilote"/' AndroidManifest.xml
fi
"$bt/aapt2" compile --dir res -o res.zip
"$bt/aapt2" link -A assets -I "$jar" --manifest AndroidManifest.xml -o app.apk res.zip
javac -source 8 -target 8 -classpath "$jar:$tmp/zxing.jar" -d classes Main.java LocalCount.java ScanDecoder.java
"$bt/d8" --min-api 26 --lib "$jar" --output dex classes/ci/toumodi/inventaireds/*.class zxing.jar
zip -j app.apk dex/classes.dex
"$bt/zipalign" -f 4 app.apk aligned.apk
# CI produit un APK candidat non signé. La signature de distribution est une étape
# séparée, avec le même keystore privé pour chaque version de ce package.
if [[ -n ${INVENTAIRE_KEYSTORE:-} ]]; then
 : "${INVENTAIRE_KS_PASSWORD:?Mot de passe du keystore requis}"
 "$bt/apksigner" sign --ks "$INVENTAIRE_KEYSTORE" --ks-key-alias inventaire --ks-pass env:INVENTAIRE_KS_PASSWORD --out "$out" aligned.apk
 "$bt/apksigner" verify --verbose --print-certs "$out"
else
 out="$root/Inventaire-DS-4.8-unsigned.apk"
 cp aligned.apk "$out"
 cp "$bt/lib/apksigner.jar" "$root/apksigner.jar"
fi
unzip -p "$out" assets/index.html | cmp - assets/index.html
unzip -p "$out" assets/xlsx.min.js | cmp - assets/xlsx.min.js
unzip -p "$out" assets/collaboratif.js | cmp - assets/collaboratif.js
sha256sum "$out"


