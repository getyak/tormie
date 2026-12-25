#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift DeveloperAccessCore.swift Tests/DeveloperAccessTests.swift -o build/developer-access-tests
TORMIE_DEVELOPER_TMP=$(mktemp -d)
node Tests/developer-access-fixture.mjs "$TORMIE_DEVELOPER_TMP/session.json" > "$TORMIE_DEVELOPER_TMP/service.log" 2>&1 &
TORMIE_DEVELOPER_PID=$!
trap 'kill "$TORMIE_DEVELOPER_PID" 2>/dev/null || true; rm -rf "$TORMIE_DEVELOPER_TMP"' EXIT INT TERM
TORMIE_DEVELOPER_WAIT=0
while [ ! -s "$TORMIE_DEVELOPER_TMP/session.json" ]; do
  if ! kill -0 "$TORMIE_DEVELOPER_PID" 2>/dev/null; then
    echo 'Synthetic developer service did not start.' >&2
    cat "$TORMIE_DEVELOPER_TMP/service.log" >&2
    exit 1
  fi
  TORMIE_DEVELOPER_WAIT=$((TORMIE_DEVELOPER_WAIT+1))
  if [ "$TORMIE_DEVELOPER_WAIT" -gt 450 ]; then
    echo 'Synthetic developer service did not start within 45 seconds.' >&2
    cat "$TORMIE_DEVELOPER_TMP/service.log" >&2
    exit 1
  fi
  sleep 0.1
done
build/developer-access-tests "$TORMIE_DEVELOPER_TMP/session.json"
