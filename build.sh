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

# نسخة release موقّعة (ولو حصلت مشكلة، debug موقّع بنفس المفتاح)
"$GRADLE" :app:assembleRelease --no-daemon --stacktrace

APK=app/build/outputs/apk/release/app-release.apk
if [ ! -f "$APK" ]; then
  echo "release apk missing - falling back to debug build"
  "$GRADLE" :app:assembleDebug --no-daemon --stacktrace
  APK=app/build/outputs/apk/debug/app-debug.apk
fi
ls -la "$APK"
cp "$APK" fares-tasks-3.5.apk

gh release delete v3.5.0 -y 2>/dev/null || true
gh release create v3.5.0 fares-tasks-3.5.apk \
  --title "فارس لا يهاب التجربة 3.5" \
  --notes "نسخة 3.5 — صوت إشعار الصلاة بقى صوتك:

• إشعار الصلاة بقى بصوت مقطع «قوم صلي يابني قبل ميصلوا عليك» اللي اخترته (١٢.٦ ثانية، مقصوص من غير صمت وبنهاية fade).
• قناة إشعارات صلاة بإصدار جديد عشان النظام ياخد الصوت الجديد، والقنوات القديمة اتشالت.
• إشعار في وقت كل صلاة، والتطبيق مقفول والشاشة مقفولة، وشبكة أمان بتعيد الجدولة كل ربع ساعة وتطلّع أي تنبيه فات في آخر ٢٥ دقيقة.
• صوت إشعار المهام لسه مقطع «قم فإن الله لا يرضى بأن تحيا ذليلا».
• في شاشة المنبه: «أقرب تنبيه» + «جرّب إشعار الصلاة» + «جرّب إشعار المهمة».

لو الموبايل على صامت أو «لا تقاطع» مش هيطلع صوت — ده إعداد النظام.

نفس مفتاح التوقيع — حمّل fares-tasks-3.5.apk وثبّته فوق القديم من غير ما تمسح التطبيق."
echo "DONE"
