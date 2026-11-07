#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$#" -ne 1 ]; then
  echo 'Usage: ./apps/ios/test-gestures.sh <booted-simulator-UDID>' >&2
  exit 1
fi
TORMIE_GESTURE_TEST_DIR="$(mktemp -d)"
trap 'rm -rf "$TORMIE_GESTURE_TEST_DIR"' EXIT INT TERM
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "${TORMIE_SIMULATOR_ARCH:-$(uname -m)}-apple-ios26.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  InteractionCore.swift RecordSwipePriority.swift ChatMessagePan.swift Tests/SwipePriorityTests.swift \
  -o "$TORMIE_GESTURE_TEST_DIR/swipe-priority-tests"
codesign --force --sign - "$TORMIE_GESTURE_TEST_DIR/swipe-priority-tests"
xcrun simctl spawn "$1" "$TORMIE_GESTURE_TEST_DIR/swipe-priority-tests"
