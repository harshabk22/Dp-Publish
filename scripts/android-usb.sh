#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
PORT="${PORT:-3000}"
export PORT
JDK21_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
SERVER_LOG="/tmp/messmate-usb-server.log"

if [[ -d "$JDK21_HOME" ]]; then
  export JAVA_HOME="$JDK21_HOME"
fi

if ! command -v adb >/dev/null 2>&1; then
  echo "Error: adb not found in PATH." >&2
  exit 1
fi

echo "==> Checking USB debugging device..."
ADB_DEVICES_OUT="$(adb devices)"
if [[ -n "${ANDROID_SERIAL:-}" ]]; then
  if ! echo "$ADB_DEVICES_OUT" | awk 'NR>1 && $2=="device" {print $1}' | grep -Fxq "$ANDROID_SERIAL"; then
    echo "Error: Configured ANDROID_SERIAL ($ANDROID_SERIAL) is not connected in 'device' state." >&2
    exit 1
  fi
  DEVICE_SERIAL="$ANDROID_SERIAL"
else
  DEVICE_SERIAL="$(echo "$ADB_DEVICES_OUT" | awk 'NR>1 && $2=="device" {print $1; exit}')"
fi

if [[ -z "$DEVICE_SERIAL" ]]; then
  if echo "$ADB_DEVICES_OUT" | awk 'NR>1 && $2=="unauthorized" {found=1} END {exit !found}'; then
    echo "Error: Android device is unauthorized. Unlock phone and accept the 'Allow USB debugging' prompt." >&2
  else
    echo "Error: No Android device detected via USB. Enable Developer options -> USB debugging and plug in your phone." >&2
  fi
  exit 1
fi
export ANDROID_SERIAL="$DEVICE_SERIAL"
echo "    Connected device: $DEVICE_SERIAL"

cd "$ROOT_DIR"
if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
  echo "==> Installing Node dependencies..."
  npm install
fi

is_messmate_healthy() {
  local body
  body="$(curl -fsS "http://127.0.0.1:${PORT}/health" 2>/dev/null || true)"
  [[ "$body" == *'"service":"messmate-web"'* ]]
}

if ! is_messmate_healthy; then
  echo "==> Starting MessMate server on port ${PORT} (logs: ${SERVER_LOG})..."
  nohup npm run dev >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 30); do
    if is_messmate_healthy; then
      break
    fi
    if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
      echo "Error: MessMate server exited early. Check ${SERVER_LOG}." >&2
      exit 1
    fi
    sleep 0.5
  done
  if ! is_messmate_healthy; then
    echo "Error: MessMate server failed to respond on port ${PORT}. Check ${SERVER_LOG}." >&2
    kill "$SERVER_PID" >/dev/null 2>&1 || true
    exit 1
  fi
else
  echo "==> MessMate server already running on port ${PORT}."
fi

echo "==> Forwarding USB tunnel: adb -s $DEVICE_SERIAL reverse tcp:${PORT} tcp:${PORT}"
adb -s "$DEVICE_SERIAL" reverse "tcp:${PORT}" "tcp:${PORT}"

echo "==> Building and installing debug APK..."
cd "$ANDROID_DIR"
ANDROID_SERIAL="$DEVICE_SERIAL" ./gradlew installDebug "-PMESSMATE_SERVER_URL=http://localhost:${PORT}"

echo "==> Launching MessMate on $DEVICE_SERIAL..."
adb -s "$DEVICE_SERIAL" shell am start -n com.messmate.app/.MainActivity

echo ""
echo "Ready! Tips for comfortable USB debugging:"
echo "  - Inspect WebView console/network in Chrome: chrome://inspect/#devices"
echo "  - Stream native Android logs: adb -s $DEVICE_SERIAL logcat -s AndroidRuntime:E chromium:I"
echo "  - Server log: $SERVER_LOG"
