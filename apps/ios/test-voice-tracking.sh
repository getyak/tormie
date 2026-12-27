#!/bin/sh
set -eu
cd "$(dirname "$0")"
[ "$#" -eq 1 ] || { echo 'Usage: test-voice-tracking.sh <booted-simulator-UDID>' >&2; exit 1; }
TORMIE_VOICE_TRACKING_DIR="$(mktemp -d)"
trap 'rm -rf "$TORMIE_VOICE_TRACKING_DIR"' EXIT INT TERM
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "${TORMIE_SIMULATOR_ARCH:-$(uname -m)}-apple-ios26.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift VoiceTrackingButton.swift Tests/VoiceTrackingTests.swift \
  -o "$TORMIE_VOICE_TRACKING_DIR/voice-tracking-tests"
codesign --force --sign - "$TORMIE_VOICE_TRACKING_DIR/voice-tracking-tests"
xcrun simctl spawn "$1" "$TORMIE_VOICE_TRACKING_DIR/voice-tracking-tests"
