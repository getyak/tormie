#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
TORMIE_WATCH_TEST_OUT="${1:-apps/ios/build/watch-tests}"
mkdir -p "$TORMIE_WATCH_TEST_OUT"
xcrun swiftc apps/ios/SystemCaptureCore.swift apps/watch/WatchProtocol.swift apps/watch/WatchCaptureJournal.swift apps/watch/Tests/WatchCoreTests.swift -o "$TORMIE_WATCH_TEST_OUT/core"
"$TORMIE_WATCH_TEST_OUT/core"
