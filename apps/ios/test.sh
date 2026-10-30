#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc InteractionCore.swift Tests/CoreTests.swift -o build/core-tests
build/core-tests

xcrun swiftc LiveCore.swift ServiceClient.swift Tests/LiveCoreTests.swift -o build/live-core-tests
build/live-core-tests

xcrun swiftc LiveCore.swift ServiceClient.swift Tests/ServiceTests.swift -o build/service-tests
TORMIE_TEST_TMP="$(mktemp -d)"
python3 Tests/service-fixture.py "$TORMIE_TEST_TMP/port" &
TORMIE_FIXTURE_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_TEST_WAIT=0
while [ ! -s "$TORMIE_TEST_TMP/port" ]; do
  TORMIE_TEST_WAIT=$((TORMIE_TEST_WAIT+1))
  if [ "$TORMIE_TEST_WAIT" -gt 30 ]; then echo 'Native HTTP fixture did not start' >&2; exit 1; fi
  sleep 0.1
done
build/service-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

xcrun swiftc InteractionCore.swift LiveCore.swift ServiceClient.swift RecordFeed.swift SecureSession.swift WorkspaceStore.swift SyncDrain.swift AudioDraftStore.swift Tests/SyncTests.swift -o build/sync-tests
build/sync-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

xcrun swiftc LiveCore.swift ServiceClient.swift AudioDraftStore.swift Tests/AudioDraftTests.swift -o build/audio-draft-tests
build/audio-draft-tests

# Bounded, owner-scoped image previews use only generated in-memory fixtures.
xcrun swiftc LiveCore.swift ServiceClient.swift MediaPreviewCore.swift Tests/MediaPreviewTests.swift -o build/media-preview-tests
build/media-preview-tests

xcrun swiftc LiveCore.swift ServiceClient.swift RecordFeed.swift Tests/RecordFeedTests.swift -o build/record-feed-tests
build/record-feed-tests
