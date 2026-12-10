#!/bin/bash
# Installs the built .dmg and checks the app works: sealed, can start a terminal (workers are terminals), stays open.
# GitHub shows build logs only to signed-in users but error notes to everyone, so a failure puts its output in one.
LOG=/tmp/step.log
: > "$LOG"
fail() {
  note=$( { echo "$1"; tail -c 1500 "$LOG"; } | awk '{ gsub(/%/, "%25"); printf "%s%%0A", $0 }')
  cat "$LOG"
  echo "::error::$note"
  exit 1
}
mkdir -p /tmp/mnt /tmp/app
hdiutil attach dist/*.dmg -nobrowse -mountpoint /tmp/mnt > "$LOG" 2>&1 || fail "could not open the .dmg"
cp -R /tmp/mnt/Asterris.app /tmp/app/ > "$LOG" 2>&1 || fail "could not copy the app out of the .dmg"
hdiutil detach /tmp/mnt > "$LOG" 2>&1 || true
APP=/tmp/app/Asterris.app

codesign --verify --deep --strict --verbose=2 "$APP" > "$LOG" 2>&1 || fail "signature check failed"
echo "signature ok"

plutil -extract NSMicrophoneUsageDescription raw "$APP/Contents/Info.plist" > "$LOG" 2>&1 || fail "the microphone permission note is missing, so agents could not use voice typing"
echo "microphone note ok"

ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/Asterris" .github/smoke-pty.js "$APP" > "$LOG" 2>&1 || { find "$APP" \( -name spawn-helper -o -name pty.node \) -exec ls -l {} + >> "$LOG" 2>&1; fail "terminal check failed"; }
echo "terminal ok"

ASTERRIS_HOME="$(mktemp -d)" "$APP/Contents/MacOS/Asterris" > "$LOG" 2>&1 &
PID=$!
sleep 25
kill -0 $PID 2>/dev/null || fail "the app closed by itself"
echo "app still running after 25 s"
kill $PID
exit 0
