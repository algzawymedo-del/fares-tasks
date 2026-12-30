#!/usr/bin/env bash
set -euo pipefail
cd "$GITHUB_WORKSPACE"

GRADLE_DIR=/tmp/gradle-8.7
if [ ! -x "$GRADLE_DIR/bin/gradle" ]; then
  curl -sSL -o /tmp/gradle.zip https://services.gradle.org/distributions/gradle-8.7-bin.zip
  unzip -q /tmp/gradle.zip -d /tmp
fi
GRADLE="$GRADLE_DIR/bin/gradle"
"$GRADLE" --version

export ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
echo "ANDROID_HOME=$ANDROID_HOME"
ls "$ANDROID_HOME/platforms" || true

SDKM="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [ -x "$SDKM" ]; then
  yes | "$SDKM" --licenses > /dev/null 2>&1 || true
  "$SDKM" "platforms;android-34" "build-tools;34.0.0" > /dev/null 2>&1 || true
fi


# ---- stable signing keystore (from repo secret SIGNING_JSON) ----
if [ -n "${SIGNING_JSON:-}" ]; then
  printf '%s' "$SIGNING_JSON" > /tmp/signing.json
  python3 - <<'PYKS'
import json, base64
d = json.load(open('/tmp/signing.json'))
open('fares-release.jks','wb').write(base64.b64decode(d['b64']))
with open('keystore.properties','w') as f:
    f.write("storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n" % (
        d['storeFile'], d['storePassword'], d['keyAlias'], d['keyPassword']))
print('keystore ready')
PYKS
else
  echo "WARNING: SIGNING_JSON is empty - APK will be signed with a throwaway debug key"
fi

"$GRADLE" :app:assembleDebug --no-daemon --stacktrace

APK=app/build/outputs/apk/debug/app-debug.apk
ls -la "$APK"
cp "$APK" fares-tasks-1.7.apk

gh release delete v1.7.0 -y 2>/dev/null || true
gh release create v1.7.0 fares-tasks-1.7.apk \
  --title "فارس لا يهاب التجربة 1.7" \
  --notes "نسخة 1.7: شاشة البداية بتنتقل لوحدها للمهام بعد ثانية ونص من غير دوس، وصوت الترحيب وصوت «أنت شطبت» بيشتغلوا من غير لمسة. حمّل fares-tasks-1.7.apk وثبّته فوق 1.6 من غير ما تمسح التطبيق."
echo "DONE"
