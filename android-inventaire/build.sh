#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
node scripts/build-mobile.cjs --check
./gradlew --no-daemon :android-inventaire:assembleRelease
candidate="$root/android-inventaire/build/outputs/apk/release/android-inventaire-release-unsigned.apk"
target="$root/Inventaire-DS-5.5.3-unsigned.apk"
cp "$candidate" "$target"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -n "$sdk" ]]; then
 bt=$(find -L "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
 cp "$bt/lib/apksigner.jar" "$root/apksigner.jar"
 if [[ -n ${INVENTAIRE_KEYSTORE:-} ]]; then
  : "${INVENTAIRE_KS_PASSWORD:?Mot de passe du keystore requis}"
  target="$root/Inventaire-DS-5.5.3.apk"
  "$bt/apksigner" sign --ks "$INVENTAIRE_KEYSTORE" --ks-key-alias inventaire --ks-pass env:INVENTAIRE_KS_PASSWORD --out "$target" "$candidate"
  "$bt/apksigner" verify --verbose --print-certs "$target"
 fi
fi
unzip -p "$target" assets/index.html | cmp - inventaire/mobile.html
unzip -p "$target" assets/collaboratif.js | cmp - inventaire/collaboratif.js
sha256sum "$target"
