#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
command -v xcodegen >/dev/null || { echo 'xcodegen is required to verify embedded extensions.' >&2; exit 1; }
python3 apps/ios/prepare-release.py
xcodegen generate --spec apps/ios/project.yml
xcodebuild -project apps/ios/Tormie.xcodeproj -scheme Tormie -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "${TORMIE_EXTENSION_BUILD_ROOT:-apps/ios/build/system-extensions}" \
  -jobs 1 CODE_SIGNING_ALLOWED=NO build
