#!/usr/bin/env bash
# Laeuft auf gpu-server-1 im entpackten Quellstand (von release.sh per git archive geliefert).
# Baut Web-Bundle und APK aus DEMSELBEN Commit: APP_COMMIT geht in vite (Footer/Info/OTA-Vergleich)
# und als -PappCommit in versionName.
#   build_apk_remote.sh <commit> <versionCode> [label]
set -euo pipefail
COMMIT="${1:?commit fehlt}"
VCODE="${2:?versionCode fehlt}"
LABEL="${3:-$COMMIT}"   # versionName = 1.2-<LABEL>; Vorgabe der Commit-Hash
cd "$(dirname "$0")/.."

export JAVA_HOME="${JAVA_HOME:-$HOME/jdk/jdk-21.0.13.1+2}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$HOME/.local/bin:$JAVA_HOME/bin:$PATH"
echo "sdk.dir=$ANDROID_HOME" > android/local.properties

npm ci --no-audit --no-fund
APP_COMMIT="$COMMIT" npx vite build
test "$(python3 -c 'import json;print(json.load(open("dist/version.json"))["commit"])')" = "$COMMIT"
npx cap sync android
(cd android && ./gradlew --no-daemon assembleDebug -PappCommit="$COMMIT" -PappLabel="$LABEL" -PappVersionCode="$VCODE" ${ATW_GRADLE_EXTRA:-})   # Daniels Fassung: ATW_GRADLE_EXTRA=-PatwVariante=daniel
cp android/app/build/outputs/apk/debug/app-debug.apk "agentterminals-launcher-$COMMIT.apk"
echo "APK_OK agentterminals-launcher-$COMMIT.apk"
