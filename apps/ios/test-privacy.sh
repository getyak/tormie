#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/PrivacyTests.swift -o build/privacy-tests
TORMIE_PRIVACY_TMP=$(mktemp -d)
node Tests/device-sessions-fixture.mjs "$TORMIE_PRIVACY_TMP/session.json" > "$TORMIE_PRIVACY_TMP/service.log" 2>&1 &
TORMIE_PRIVACY_PID=$!
trap 'kill "$TORMIE_PRIVACY_PID" 2>/dev/null || true; rm -rf "$TORMIE_PRIVACY_TMP"' EXIT INT TERM
TORMIE_PRIVACY_WAIT=0
while [ ! -s "$TORMIE_PRIVACY_TMP/session.json" ]; do
  if ! kill -0 "$TORMIE_PRIVACY_PID" 2>/dev/null; then echo 'Synthetic privacy service did not start.' >&2; exit 1; fi
  TORMIE_PRIVACY_WAIT=$((TORMIE_PRIVACY_WAIT+1))
  if [ "$TORMIE_PRIVACY_WAIT" -gt 100 ]; then echo 'Synthetic privacy service readiness timed out.' >&2; exit 1; fi
  sleep 0.1
done
build/privacy-tests "$TORMIE_PRIVACY_TMP/session.json"
