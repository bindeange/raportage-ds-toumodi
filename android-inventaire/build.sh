#!/usr/bin/env bash
set -euo pipefail
sdk="$ANDROID_HOME"
bt=$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
jar="$sdk/platforms/android-35/android.jar"
if [[ ! -f "$jar" ]]; then sdkmanager "platforms;android-35"; fi
tmp=$(mktemp -d)
out="$PWD/Inventaire-DS.apk"
cp inventaire/icon-192.png "$tmp/icon.png"
cp android-inventaire/Main.java "$tmp/"
mkdir "$tmp/assets"
cp inventaire/mobile.html "$tmp/assets/index.html"
cp inventaire/{xlsx.min.js,manifest.json} "$tmp/assets/"
cd "$tmp"
mkdir -p res/drawable-nodpi classes dex
mv icon.png res/drawable-nodpi/
cat > AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="ci.toumodi.inventaireds.v3" android:versionCode="3" android:versionName="3.0">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
<uses-permission android:name="android.permission.INTERNET"/>
<uses-permission android:name="android.permission.CAMERA"/>
<uses-feature android:name="android.hardware.camera" android:required="false"/>
<application android:label="Inventaire DS 3" android:usesCleartextTraffic="false" android:icon="@drawable/icon" android:allowBackup="false">
<activity android:name="ci.toumodi.inventaireds.Main" android:exported="true" android:configChanges="orientation|screenSize|keyboardHidden" android:theme="@android:style/Theme.Material.Light.NoActionBar">
<intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
</activity></application></manifest>
XML
"$bt/aapt2" compile --dir res -o res.zip
"$bt/aapt2" link -A assets -I "$jar" --manifest AndroidManifest.xml -o app.apk res.zip
javac -source 8 -target 8 -classpath "$jar" -d classes Main.java
"$bt/d8" --min-api 26 --lib "$jar" --output dex classes/ci/toumodi/inventaireds/*.class
zip -j app.apk dex/classes.dex
"$bt/zipalign" -f 4 app.apk aligned.apk
export PASS=$(openssl rand -hex 24)
keytool -genkeypair -keystore key.p12 -storepass:env PASS -alias inventaire -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Inventaire Toumodi"
"$bt/apksigner" sign --ks key.p12 --ks-pass env:PASS --out "$out" aligned.apk
"$bt/apksigner" verify --verbose "$out"
unzip -p "$out" assets/index.html | cmp - assets/index.html
unzip -p "$out" assets/xlsx.min.js | cmp - assets/xlsx.min.js
sha256sum "$out"
