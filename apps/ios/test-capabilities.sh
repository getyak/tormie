#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
TORMIE_CAPABILITY_TMP=$(mktemp -d "${TMPDIR:-/tmp}/tormie-capability-native.XXXXXX")
NODE_TEST_CONTEXT=tormie-native node Tests/onboarding-fixture.mjs "$TORMIE_CAPABILITY_TMP/port" > "$TORMIE_CAPABILITY_TMP/fixture.log" 2>&1 &
TORMIE_CAPABILITY_PID=$!
trap 'kill "$TORMIE_CAPABILITY_PID" 2>/dev/null || true; rm -rf "$TORMIE_CAPABILITY_TMP"' EXIT INT TERM
TORMIE_CAPABILITY_WAIT=0
while [ ! -s "$TORMIE_CAPABILITY_TMP/port" ]; do
 if ! kill -0 "$TORMIE_CAPABILITY_PID" 2>/dev/null; then cat "$TORMIE_CAPABILITY_TMP/fixture.log"; exit 1; fi
 TORMIE_CAPABILITY_WAIT=$((TORMIE_CAPABILITY_WAIT+1))
 if [ "$TORMIE_CAPABILITY_WAIT" -gt 450 ]; then
  echo 'Synthetic capability fixture did not start within 45 seconds.' >&2
  cat "$TORMIE_CAPABILITY_TMP/fixture.log" >&2
  exit 1
 fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift AgentConnectionsModel.swift CapabilityCore.swift SetupAssistantCore.swift CapabilitySetupModel.swift Tests/CapabilitySetupTests.swift -o build/capability-setup-tests
build/capability-setup-tests "http://127.0.0.1:$(cat "$TORMIE_CAPABILITY_TMP/port")"
