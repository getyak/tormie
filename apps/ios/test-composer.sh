#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_COMPOSER_BUILD="${1:-build}"
mkdir -p "$TORMIE_COMPOSER_BUILD"
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/ChatComposerTests.swift -o "$TORMIE_COMPOSER_BUILD/chat-composer-tests"
"$TORMIE_COMPOSER_BUILD/chat-composer-tests"
