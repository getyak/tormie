#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_EMOJI_BUILD="${1:-build}"
mkdir -p "$TORMIE_EMOJI_BUILD"
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/ChatEmojiTests.swift -o "$TORMIE_EMOJI_BUILD/chat-emoji-tests"
"$TORMIE_EMOJI_BUILD/chat-emoji-tests"
