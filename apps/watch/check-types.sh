#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
TORMIE_WATCH_SDK="$(xcrun --sdk watchos --show-sdk-path)"
xcrun --sdk watchos swiftc -typecheck -parse-as-library -module-name TormieWatch \
  -target arm64-apple-watchos26.0 -sdk "$TORMIE_WATCH_SDK" \
  apps/ios/InterfaceLanguage.swift apps/ios/InterfaceCatalog.swift apps/ios/SystemCaptureCore.swift apps/ios/LiveCaptionCore.swift apps/ios/LiveCaptionAudio.swift \
  apps/watch/WatchProtocol.swift apps/watch/WatchMessages.swift apps/watch/WatchCaptureJournal.swift \
  apps/watch/WatchRecorder.swift apps/watch/WatchSession.swift apps/watch/WatchComponents.swift \
  apps/watch/WatchViews.swift apps/watch/WatchApp.swift
printf 'Complete Watch app types passed (device SDK; no hardware execution).\n'
