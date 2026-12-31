#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$#" -ne 1 ]; then
  echo 'Usage: ./apps/ios/test-keychain.sh <booted-simulator-UDID>' >&2
  exit 1
fi
TORMIE_KEYCHAIN_TMP="$(mktemp -d)"
python3 Tests/session-boundary-fixture.py "$TORMIE_KEYCHAIN_TMP/port" &
TORMIE_KEYCHAIN_FIXTURE_PID=$!
trap 'kill "$TORMIE_KEYCHAIN_FIXTURE_PID" 2>/dev/null || true; rm -rf "$TORMIE_KEYCHAIN_TMP"' EXIT INT TERM
TORMIE_KEYCHAIN_WAIT=0
while [ ! -s "$TORMIE_KEYCHAIN_TMP/port" ]; do
  TORMIE_KEYCHAIN_WAIT=$((TORMIE_KEYCHAIN_WAIT+1))
  if [ "$TORMIE_KEYCHAIN_WAIT" -gt 100 ]; then echo 'Keychain fixture readiness timed out.' >&2; exit 1; fi
  sleep 0.1
done
cat > "$TORMIE_KEYCHAIN_TMP/entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>TORMIETEST.com.tormie.qa.keychain-tests</string>
<key>com.apple.developer.team-identifier</key><string>TORMIETEST</string>
<key>keychain-access-groups</key><array><string>TORMIETEST.com.tormie.qa.keychain-tests</string></array>
</dict></plist>
PLIST
TORMIE_TEST_ARCH="${TORMIE_SIMULATOR_ARCH:-$(uname -m)}"
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "$TORMIE_TEST_ARCH-apple-ios26.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker "$TORMIE_KEYCHAIN_TMP/entitlements.plist" \
  InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift \
  SystemCaptureCore.swift SystemRecordingCore.swift RecordReminderCore.swift RecordReminders.swift \
  AgentSpaceCore.swift AgentGlance.swift RecordingActivity.swift AgentUpdates.swift \
  ../watch/WatchProtocol.swift ../watch/WatchCaptureJournal.swift ../watch/WatchMessages.swift Tests/KeychainTests.swift \
  -o "$TORMIE_KEYCHAIN_TMP/keychain-tests"
codesign --force --sign - "$TORMIE_KEYCHAIN_TMP/keychain-tests"
xcrun simctl spawn "$1" "$TORMIE_KEYCHAIN_TMP/keychain-tests" "http://127.0.0.1:$(cat "$TORMIE_KEYCHAIN_TMP/port")"
