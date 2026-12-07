#!/usr/bin/env bash
# Builds the Android app (APK) without Gradle: aapt2 → javac → d8 → zipalign → apksigner.
#   ANDROID_SDK=/path/to/sdk  KEYSTORE=/path/to/rimjhim.keystore  KEYPASS=...  bash android/build.sh
# Needs the SDK packages "build-tools;35.0.0" and "platforms;android-34", Java 17+ and ImageMagick (convert).
# Keep the same keystore for every build: Android only installs an update signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_SDK:?set ANDROID_SDK}"; BT="$SDK/build-tools/35.0.0"; JAR="$SDK/platforms/android-34/android.jar"
KS="${KEYSTORE:?set KEYSTORE}"; KP="${KEYPASS:?set KEYPASS}"
OUT="${OUT:-build}"; rm -rf "$OUT"; mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" "$OUT/dex"
# Launcher icons for each screen density, from the web app's 512 px icon (ImageMagick).
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "$OUT/icons/mipmap-${d%%:*}"; convert ../public/icon-512.png -resize "${d##*:}x${d##*:}" "$OUT/icons/mipmap-${d%%:*}/ic_launcher.png"
done
"$BT/aapt2" compile --dir res -o "$OUT/res/values.zip"
"$BT/aapt2" compile --dir "$OUT/icons" -o "$OUT/res/icons.zip"
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -o "$OUT/unsigned.apk" --java "$OUT/gen" \
  "$OUT/res/values.zip" "$OUT/res/icons.zip" --min-sdk-version 24 --target-sdk-version 34
javac --release 8 -nowarn -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java')
"$BT/d8" --min-api 24 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/unsigned.apk" "$OUT/with-dex.apk"
(cd "$OUT/dex" && zip -q -j ../with-dex.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/with-dex.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$KP" --key-pass "pass:$KP" --out "$OUT/RimjhimCafe.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/RimjhimCafe.apk"
echo "Built $OUT/RimjhimCafe.apk"
