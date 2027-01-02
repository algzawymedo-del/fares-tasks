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
cp "$APK" fares-tasks-3.0.apk

gh release delete v3.0.0 -y 2>/dev/null || true
gh release create v3.0.0 fares-tasks-3.0.apk \
  --title "فارس لا يهاب التجربة 3.0" \
  --notes "نسخة 3.0 — المنبه ومواقيت الصلاة والأذكار:

• المنبه: من جوه التطبيق (زرار الساعة فوق) تظبط الوقت وتختار الصوت — رنة الموبايل أو نغمة قوية — والمنبه بيتفتكر بعد ما تقفل التطبيق. في وقته الرنة بتشتغل في لوب والشاشة بتصحى لوحدها حتى لو التطبيق مقفول والموبايل مقفول. الصوت مش بيقف غير لما تدوس وتسجل صوتك ٣ ثواني؛ لو التسجيل ساكت الرنة ترجع تاني. فيه زرار «جرّب المنبه دلوقتي».

• مواقيت الصلاة: الخمس فروض للقاهرة محسوبة جوه التطبيق من غير نت (طريقة الهيئة المصرية العامة للمساحة)، وبيظهر إشعار نظام في وقت كل صلاة والتطبيق مقفول.

• أذكار الصباح والمساء: تنبيه في وقته (بعد الفجر وبعد العصر) بيفتح شاشة الأذكار.

أول مرة هتطلب منك صلاحيات: إشعارات، مايك، ومنبه دقيق — وافق عليهم من زرار «اسمح بالصلاحيات الناقصة» جوه شاشة المنبه. وشيل التطبيق من توفير البطارية عشان المنبه يرن في وقته. نفس مفتاح التوقيع بتاع 2.9 — حمّل fares-tasks-3.0.apk وثبّته فوق القديم من غير ما تمسح التطبيق."
echo "DONE"
