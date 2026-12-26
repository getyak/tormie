#!/bin/sh
# Parser-only by default. A private, synthetic fixture directory enables the
# real QR, pinning, manual exchange, original readback and logout checks.
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc -whole-module-optimization LiveCore.swift ChatMedia.swift ServiceClient.swift \
  Tests/PhoneConnectionTests.swift -o build/phone-tests
exec build/phone-tests "$@"
