#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
TORMIE_OFFLINE_BUILD="${DEV_ARTIFACT_DIR:-$PWD/build}"
mkdir -p "$TORMIE_OFFLINE_BUILD"
TORMIE_OFFLINE_TMP="$(mktemp -d)"
python3 Tests/offline-capture-fixture.py "$TORMIE_OFFLINE_TMP/port" &
TORMIE_OFFLINE_PID=$!
trap 'kill "$TORMIE_OFFLINE_PID" 2>/dev/null || true; rm -rf "$TORMIE_OFFLINE_TMP"' EXIT INT TERM
for attempt in {1..100}; do
  [ -s "$TORMIE_OFFLINE_TMP/port" ] && break
  kill -0 "$TORMIE_OFFLINE_PID" 2>/dev/null || { echo 'Offline fixture stopped before readiness.' >&2; exit 1; }
  sleep 0.1
done
[ -s "$TORMIE_OFFLINE_TMP/port" ] || { echo 'Offline fixture readiness timed out.' >&2; exit 1; }
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/OfflineCaptureTests.swift -o "$TORMIE_OFFLINE_BUILD/offline-capture-tests"
"$TORMIE_OFFLINE_BUILD/offline-capture-tests" "http://127.0.0.1:$(cat "$TORMIE_OFFLINE_TMP/port")"
