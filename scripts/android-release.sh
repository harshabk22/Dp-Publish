#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: ./scripts/android-release.sh https://your-deployed-url [--install]" >&2
  exit 1
fi

SERVER_URL="${1%/}"
INSTALL_FLAG="${2:-}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
JDK21_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"

if [[ ! "$SERVER_URL" =~ ^https:// ]]; then
  echo "Error: Release server URL must start with https:// (got: $SERVER_URL)" >&2
  exit 1
fi

if [[ -d "$JDK21_HOME" ]]; then
  export JAVA_HOME="$JDK21_HOME"
fi

if [[ ! -f "$ANDROID_DIR/keystore.properties" && -z "${MESSMATE_KEYSTORE_FILE:-}" ]]; then
  echo "Error: Release signing keystore missing. Create android/keystore.properties first." >&2
  exit 1
fi

echo "==> Building signed Release APK pointing to $SERVER_URL ..."
cd "$ANDROID_DIR"
./gradlew assembleRelease "-PMESSMATE_SERVER_URL=$SERVER_URL"

APK_PATH="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
if [[ ! -f "$APK_PATH" ]]; then
  echo "Error: Expected release APK not found at $APK_PATH" >&2
  exit 1
fi
echo "==> Signed Release APK built: $APK_PATH"

if [[ "$INSTALL_FLAG" == "--install" ]] && command -v adb >/dev/null 2>&1; then
  SERIAL="$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')"
  if [[ -n "$SERIAL" ]]; then
    echo "==> Installing Release APK onto connected device $SERIAL..."
    adb -s "$SERIAL" install -r "$APK_PATH"
    adb -s "$SERIAL" shell am start -n com.messmate.app/.MainActivity
  else
    echo "Warning: --install requested, but no USB ADB device in 'device' state." >&2
  fi
fi
