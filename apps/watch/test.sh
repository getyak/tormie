#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
TORMIE_WATCH_TEST_OUT="${1:-apps/ios/build/watch-tests}"
mkdir -p "$TORMIE_WATCH_TEST_OUT"
xcrun swiftc apps/ios/SystemCaptureCore.swift apps/watch/WatchProtocol.swift apps/watch/WatchCaptureJournal.swift apps/watch/Tests/WatchCoreTests.swift -o "$TORMIE_WATCH_TEST_OUT/core"
"$TORMIE_WATCH_TEST_OUT/core"
xcrun swiftc apps/ios/InterfaceLanguage.swift apps/ios/InterfaceCatalog.swift apps/ios/SystemCaptureCore.swift apps/watch/WatchProtocol.swift apps/watch/WatchMessages.swift apps/watch/WatchCaptureJournal.swift apps/ios/WatchPhoneStore.swift apps/watch/Tests/WatchPhoneTests.swift -o "$TORMIE_WATCH_TEST_OUT/phone"
"$TORMIE_WATCH_TEST_OUT/phone"
xcrun swiftc apps/ios/SystemCaptureCore.swift apps/watch/WatchProtocol.swift apps/watch/WatchMessages.swift apps/watch/Tests/WatchRelayTests.swift -o "$TORMIE_WATCH_TEST_OUT/relay"
"$TORMIE_WATCH_TEST_OUT/relay"

xcrun swiftc apps/ios/InterfaceLanguage.swift apps/ios/InterfaceCatalog.swift apps/ios/SystemCaptureCore.swift apps/watch/WatchProtocol.swift apps/watch/WatchMessages.swift apps/watch/WatchCaptureJournal.swift apps/ios/WatchPhoneStore.swift apps/watch/Tests/WatchPrivacyTests.swift -o "$TORMIE_WATCH_TEST_OUT/privacy"
"$TORMIE_WATCH_TEST_OUT/privacy"
