#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/SharedVoiceTests.swift -o build/shared-voice-tests
python3 Tests/shared-voice-fixture.py build/shared-voice-tests
