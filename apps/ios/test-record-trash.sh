#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
TORMIE_TRASH_TMP="$(mktemp -d)"
trap 'rm -rf "$TORMIE_TRASH_TMP"' EXIT
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/RecordTrashTests.swift -o build/record-trash-tests
python3 Tests/record-trash-fixture.py "$TORMIE_TRASH_TMP" build/record-trash-tests
