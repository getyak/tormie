#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_VOICE_BUILD="${DEV_ARTIFACT_DIR:-$PWD/build}"
mkdir -p "$TORMIE_VOICE_BUILD"
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/SharedVoiceTests.swift -o "$TORMIE_VOICE_BUILD/shared-voice-tests"
python3 Tests/shared-voice-fixture.py "$TORMIE_VOICE_BUILD/shared-voice-tests"
