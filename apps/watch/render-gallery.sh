#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
TORMIE_GALLERY_OUTPUT="${1:?Pass a registered artifact directory}"
mkdir -p "$TORMIE_GALLERY_OUTPUT"
xcrun swiftc -parse-as-library apps/ios/InterfaceLanguage.swift apps/ios/InterfaceCatalog.swift apps/ios/SystemCaptureCore.swift \
  apps/watch/WatchProtocol.swift apps/watch/WatchMessages.swift apps/watch/WatchComponents.swift \
  apps/watch/Gallery.swift -o "$TORMIE_GALLERY_OUTPUT/render-gallery"
"$TORMIE_GALLERY_OUTPUT/render-gallery" "$TORMIE_GALLERY_OUTPUT"
