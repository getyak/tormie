#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$#" -ne 1 ]; then
  echo 'Usage: ./apps/ios/test-gateway.sh <service-origin>' >&2
  echo 'Creates one isolated synthetic account and synthetic records.' >&2
  exit 1
fi
mkdir -p build
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/GatewaySmoke.swift -o build/gateway-smoke
TORMIE_API_SMOKE_URL="$1" build/gateway-smoke
