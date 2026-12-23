#!/bin/bash
set -eu
root="$PWD"
bt="$ANDROID_BT"
jar="$ANDROID_JAR"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{assets,res/drawable-nodpi,classes,dex}
cp inventaire/caisse.html "$tmp/assets/"
cp inventaire/icon-192.png "$tmp/res/drawable-nodpi/icon.png"
cd "$tmp"
"$bt/aapt2" compile --dir res -o res.zip
"$bt/aapt2" link -A assets -I "$jar" --manifest "$root/android-caisse/AndroidManifest.xml" -o app.apk res.zip
javac -encoding UTF-8 -source 8 -target 8 -classpath "$jar" -d classes "$root/android-caisse/Caisse.java"
"$bt/d8" --min-api 26 --lib "$jar" --output dex classes/ci/toumodi/caisseds/*.class
zip -j app.apk dex/classes.dex
"$bt/zipalign" -f 4 app.apk aligned.apk
out="$root/inventaire/telechargements/Caisse-DS-1.0.apk"
"$bt/apksigner" sign --v4-signing-enabled false --ks "$CAISSE_KEYSTORE" --ks-pass env:CAISSE_PASSWORD --out "$out" aligned.apk
"$bt/apksigner" verify --verbose "$out"
unzip -p "$out" assets/caisse.html | cmp - assets/caisse.html
