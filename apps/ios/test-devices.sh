#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/DeviceSessionTests.swift -o build/device-session-tests
TORMIE_DEVICES_TMP=$(mktemp -d)
node Tests/device-sessions-fixture.mjs "$TORMIE_DEVICES_TMP/session.json" > "$TORMIE_DEVICES_TMP/service.log" 2>&1 &
TORMIE_DEVICES_PID=$!
trap 'kill "$TORMIE_DEVICES_PID" 2>/dev/null || true; rm -rf "$TORMIE_DEVICES_TMP"' EXIT INT TERM
TORMIE_DEVICES_WAIT=0
while [ ! -s "$TORMIE_DEVICES_TMP/session.json" ]; do
  if ! kill -0 "$TORMIE_DEVICES_PID" 2>/dev/null; then
    echo 'Synthetic devices service did not start.' >&2
    cat "$TORMIE_DEVICES_TMP/service.log" >&2
    exit 1
  fi
  TORMIE_DEVICES_WAIT=$((TORMIE_DEVICES_WAIT+1))
  if [ "$TORMIE_DEVICES_WAIT" -gt 450 ]; then
    echo 'Synthetic devices service did not start within 45 seconds.' >&2
    cat "$TORMIE_DEVICES_TMP/service.log" >&2
    exit 1
  fi
  sleep 0.1
done
build/device-session-tests "$TORMIE_DEVICES_TMP/session.json"
