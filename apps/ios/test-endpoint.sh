#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ProductionEndpointTests.swift -o build/production-endpoint-tests
build/production-endpoint-tests
