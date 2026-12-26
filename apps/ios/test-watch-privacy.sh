#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift SystemCaptureCore.swift WatchPhoneStore.swift ../watch/WatchProtocol.swift ../watch/WatchMessages.swift ../watch/WatchCaptureJournal.swift Tests/WatchPermissionBindingTests.swift -o build/watch-permission-binding-tests
build/watch-permission-binding-tests
