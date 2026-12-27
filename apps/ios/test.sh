#!/bin/sh
set -eu
cd "$(dirname "$0")"
# Actual Web/Mac/iOS adapters against one disposable Node/SQLite service.
if [ "${1:-}" = "--cross-client-parity" ]; then
  cd ../..
  exec node --test tests/integration/native-client-parity.test.mjs
fi
mkdir -p build

compile_workspace_store_test() {
  # Parse the shared workspace sources once per executable. This keeps the
  # same unoptimized host tests as the storage and capture suites.
  xcrun swiftc -whole-module-optimization InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift \
    MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift \
    RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift "$@"
}

test_account_deletion() (
  deletion_test="${DEV_ARTIFACT_DIR:-build}/account-deletion-store-tests"
  compile_workspace_store_test DeviceAccountStores.swift \
    SystemCaptureCore.swift SystemRecordingCore.swift RecordReminderCore.swift AgentSpaceCore.swift \
    WatchPhoneStore.swift ../watch/WatchProtocol.swift ../watch/WatchMessages.swift ../watch/WatchCaptureJournal.swift \
    Tests/AccountDeletionStoreTests.swift -o "$deletion_test"
  fixture_root="$(mktemp -d)"
  python3 Tests/account-deletion-fixture.py "$fixture_root/port" &
  fixture_pid=$!
  trap 'kill "$fixture_pid" 2>/dev/null || true; wait "$fixture_pid" 2>/dev/null || true; rm -rf "$fixture_root"' EXIT
  trap 'exit 1' INT TERM
  attempts=0
  while [ ! -s "$fixture_root/port" ]; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 50 ] || ! kill -0 "$fixture_pid" 2>/dev/null; then
      echo 'Account deletion fixture did not start' >&2
      exit 1
    fi
    sleep 0.1
  done
  "$deletion_test" "http://127.0.0.1:$(cat "$fixture_root/port")"
)
if [ "${1:-}" = "--account-deletion" ]; then
  test_account_deletion
  exit
fi

test_storage() (
  binary="${DEV_ARTIFACT_DIR:-build}/storage-reliability"
  compile_workspace_store_test Tests/StorageReliabilityTests.swift -o "$binary"
  "$binary"
)
if [ "${1:-}" = "--storage" ]; then
  test_storage
  exit
fi

# The Eval runner owns the isolated output directory and loopback fixture.
case "${1:-}" in
  --eval-chat|--eval-capture)
    case "$1" in
      --eval-chat) suite=ChatSendTests ;;
      --eval-capture) suite=CaptureDeliveryTests ;;
    esac
    compile_workspace_store_test "Tests/$suite.swift" -o "${DEV_ARTIFACT_DIR:?}/$suite"
    "$DEV_ARTIFACT_DIR/$suite" "http://127.0.0.1:${2:?}"
    exit ;;
  --eval-preview)
    xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift -whole-module-optimization LiveCore.swift ChatMedia.swift ServiceClient.swift MediaPreviewCore.swift \
      Tests/MediaPreviewTests.swift -o "${DEV_ARTIFACT_DIR:?}/previews"
    "$DEV_ARTIFACT_DIR/previews"
    exit ;;
esac

test_storage
python3 Tests/reliability_eval_tests.py
bash test-capabilities.sh
bash test-devices.sh
bash test-developer.sh
bash test-watch-privacy.sh
bash test-record-trash.sh
bash test-shared-voice.sh
bash test-observation.sh
python3 Tests/fixture_server_tests.py
bash test-offline.sh
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift Tests/CoreTests.swift -o build/core-tests
build/core-tests
compile_workspace_store_test Tests/ChatReplyTests.swift -o build/chat-reply-tests
build/chat-reply-tests
test_account_deletion

# Shared Agent routing, frozen retries and isolated draft/controller state.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/AgentConversationCoreTests.swift -o build/agent-conversation-core-tests
build/agent-conversation-core-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift -D AGENT_SPACE_DIRECTORY LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift Tests/AgentConversationCoreTests.swift -o build/agent-space-directory-tests
build/agent-space-directory-tests
compile_workspace_store_test Tests/AgentConversationStoreTests.swift -o build/agent-conversation-store-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift AgentSpaceCore.swift AgentSpaceModel.swift Tests/AgentContinuityStoreTests.swift -o build/agent-continuity-store-tests
build/agent-continuity-store-tests
build/agent-conversation-store-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift Tests/ReadingChromeTests.swift -o build/reading-chrome-tests
build/reading-chrome-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/LiveCoreTests.swift -o build/live-core-tests
build/live-core-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ChatTimelineTests.swift -o build/chat-timeline-tests
build/chat-timeline-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift ShareCardCore.swift Tests/ShareCardTests.swift -o build/share-card-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/NativeLinkTests.swift -o build/native-link-tests
build/native-link-tests
build/share-card-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ServiceTests.swift -o build/service-tests
TORMIE_TEST_TMP="$(mktemp -d)"
python3 Tests/service-fixture.py "$TORMIE_TEST_TMP/port" &
TORMIE_FIXTURE_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_TEST_WAIT=0
while [ ! -s "$TORMIE_TEST_TMP/port" ]; do
  TORMIE_TEST_WAIT=$((TORMIE_TEST_WAIT+1))
  if [ "$TORMIE_TEST_WAIT" -gt 30 ]; then echo 'Native HTTP fixture did not start' >&2; exit 1; fi
  sleep 0.1
done
build/service-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

compile_workspace_store_test Tests/SyncTests.swift -o build/sync-tests
build/sync-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

compile_workspace_store_test Tests/RecordPrefetchTests.swift -o build/record-prefetch-tests
build/record-prefetch-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

# Revoked identities hide cached content without deleting owner-bound originals.
TORMIE_SESSION_PORT="$TORMIE_TEST_TMP/session-port"
python3 Tests/session-boundary-fixture.py "$TORMIE_SESSION_PORT" &
TORMIE_SESSION_PID=$!
TORMIE_SESSION_WAIT=0
while [ ! -s "$TORMIE_SESSION_PORT" ]; do
 TORMIE_SESSION_WAIT=$((TORMIE_SESSION_WAIT+1))
 if [ "$TORMIE_SESSION_WAIT" -gt 100 ]; then kill "$TORMIE_SESSION_PID"; echo 'Session fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
compile_workspace_store_test Tests/SessionBoundaryTests.swift -o build/session-boundary-tests
build/session-boundary-tests "http://127.0.0.1:$(cat "$TORMIE_SESSION_PORT")"
kill "$TORMIE_SESSION_PID"


compile_workspace_store_test Tests/EditTests.swift -o build/edit-tests
build/edit-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AudioDraftStore.swift Tests/AudioDraftTests.swift -o build/audio-draft-tests
build/audio-draft-tests

# Bounded, owner-scoped image previews use only generated in-memory fixtures.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift MediaPreviewCore.swift Tests/MediaPreviewTests.swift -o build/media-preview-tests
build/media-preview-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordTags.swift RecordFeed.swift Tests/RecordFeedTests.swift -o build/record-feed-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordSearch.swift Tests/RecordSearchTests.swift -o build/record-search-tests
build/record-search-tests
build/record-feed-tests

compile_workspace_store_test Tests/RecordReplyTests.swift -o build/record-reply-tests
build/record-reply-tests

# Native Markdown structure and safe links, without remote media or models.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift ChatMarkdown.swift Tests/ChatMarkdownTests.swift -o build/chat-markdown-tests
build/chat-markdown-tests

TORMIE_REPLY_PORT="$TORMIE_TEST_TMP/reply-port"
python3 Tests/reply-handoff-fixture.py "$TORMIE_REPLY_PORT" &
TORMIE_REPLY_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_REPLY_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_REPLY_WAIT=0
while [ ! -s "$TORMIE_REPLY_PORT" ]; do
 TORMIE_REPLY_WAIT=$((TORMIE_REPLY_WAIT+1))
 if [ "$TORMIE_REPLY_WAIT" -gt 100 ]; then echo 'Reply fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
compile_workspace_store_test Tests/ReplyHandoffTests.swift -o build/reply-handoff-tests
build/reply-handoff-tests "http://127.0.0.1:$(cat "$TORMIE_REPLY_PORT")"
kill "$TORMIE_REPLY_PID"

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ChatMediaTests.swift -o build/chat-media-tests
build/chat-media-tests

TORMIE_CHAT_PORT="$TORMIE_TEST_TMP/chat-port"
python3 Tests/chat-service-fixture.py "$TORMIE_CHAT_PORT" &
TORMIE_CHAT_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_CHAT_WAIT=0
while [ ! -s "$TORMIE_CHAT_PORT" ]; do
 if ! kill -0 "$TORMIE_CHAT_PID" 2>/dev/null; then
  echo 'Chat send HTTP fixture stopped before publishing its port.' >&2
  exit 1
 fi
 TORMIE_CHAT_WAIT=$((TORMIE_CHAT_WAIT+1))
 if [ "$TORMIE_CHAT_WAIT" -gt 150 ]; then
  echo 'Chat send HTTP fixture did not start within the 15-second readiness budget.' >&2
  exit 1
 fi
 sleep 0.1
done
compile_workspace_store_test Tests/ChatSendTests.swift -o build/chat-send-tests
build/chat-send-tests "http://127.0.0.1:$(cat "$TORMIE_CHAT_PORT")"

# New voice sends hand off before provider work, with one owned original.
TORMIE_VOICE_PORT="$TORMIE_TEST_TMP/voice-port"
python3 Tests/chat-service-fixture.py "$TORMIE_VOICE_PORT" &
TORMIE_VOICE_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "${TORMIE_VOICE_PID:-}" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_VOICE_WAIT=0
while [ ! -s "$TORMIE_VOICE_PORT" ]; do
 TORMIE_VOICE_WAIT=$((TORMIE_VOICE_WAIT+1))
 if [ "$TORMIE_VOICE_WAIT" -gt 150 ]; then echo 'Voice fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
compile_workspace_store_test Tests/VoiceFlowTests.swift -o build/voice-flow-tests
build/voice-flow-tests "http://127.0.0.1:$(cat "$TORMIE_VOICE_PORT")"
kill "$TORMIE_VOICE_PID"

# Durable Undo uses its own synthetic service so lost-ack fixtures remain independent.
TORMIE_UNDO_PORT="$TORMIE_TEST_TMP/undo-port"
python3 Tests/chat-service-fixture.py "$TORMIE_UNDO_PORT" &
TORMIE_UNDO_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "${TORMIE_UNDO_PID:-}" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_UNDO_WAIT=0
while [ ! -s "$TORMIE_UNDO_PORT" ]; do
 TORMIE_UNDO_WAIT=$((TORMIE_UNDO_WAIT+1))
 if [ "$TORMIE_UNDO_WAIT" -gt 150 ]; then kill "$TORMIE_UNDO_PID"; echo 'Undo fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
compile_workspace_store_test Tests/CaptureDeliveryTests.swift -o build/capture-delivery-tests
build/capture-delivery-tests "http://127.0.0.1:$(cat "$TORMIE_UNDO_PORT")"
kill "$TORMIE_UNDO_PID"


TORMIE_BOUNDARY_DIR="$TORMIE_TEST_TMP/boundary"
mkdir -p "$TORMIE_BOUNDARY_DIR"
python3 Tests/chat-boundary-fixture.py "$TORMIE_BOUNDARY_DIR" &
TORMIE_BOUNDARY_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_BOUNDARY_WAIT=0
while [ ! -s "$TORMIE_BOUNDARY_DIR/port" ]; do
 if ! kill -0 "$TORMIE_BOUNDARY_PID" 2>/dev/null; then
  echo 'Chat account-boundary HTTP fixture stopped before publishing its port.' >&2
  exit 1
 fi
 TORMIE_BOUNDARY_WAIT=$((TORMIE_BOUNDARY_WAIT+1))
 if [ "$TORMIE_BOUNDARY_WAIT" -gt 150 ]; then
  echo 'Chat account-boundary HTTP fixture did not start within the 15-second readiness budget.' >&2
  exit 1
 fi
 sleep 0.1
done
compile_workspace_store_test Tests/ChatBoundaryTests.swift -o build/chat-boundary-tests
build/chat-boundary-tests "http://127.0.0.1:$(cat "$TORMIE_BOUNDARY_DIR/port")" "$TORMIE_BOUNDARY_DIR"

# Bounded PCM and mixed-language preview, without microphone or provider calls.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCaptionCore.swift Tests/LiveCaptionTests.swift -o build/live-caption-tests
build/live-caption-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCaptionCore.swift LiveCaptionAudio.swift Tests/LiveCaptionAudioTests.swift -o build/live-caption-audio-tests
build/live-caption-audio-tests
TORMIE_LIVE_DIR="$(mktemp -d "$TORMIE_TEST_TMP/live-caption.XXXXXX")"
TORMIE_LIVE_AUTH="$TORMIE_LIVE_DIR/auth.json"
node Tests/live-caption-fixture.mjs "$TORMIE_LIVE_AUTH" > "$TORMIE_LIVE_DIR/fixture.log" 2>&1 &
TORMIE_LIVE_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "${TORMIE_LIVE_PID:-}" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_LIVE_WAIT=0
while [ ! -s "$TORMIE_LIVE_AUTH" ]; do
 TORMIE_LIVE_WAIT=$((TORMIE_LIVE_WAIT+1))
 if ! kill -0 "$TORMIE_LIVE_PID" 2>/dev/null || [ "$TORMIE_LIVE_WAIT" -gt 100 ]; then echo 'Live caption fixture readiness failed.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift LiveCaptionCore.swift Tests/LiveCaptionIntegrationTests.swift -o build/live-caption-integration-tests
build/live-caption-integration-tests "$TORMIE_LIVE_AUTH"
kill "$TORMIE_LIVE_PID"
wait "$TORMIE_LIVE_PID" || true
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM

# Direct capture gestures, fitted media and recoverable native video dependencies.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift Tests/NativeCaptureTests.swift -o build/native-capture-tests
build/native-capture-tests
bash test-composer.sh
bash test-emoji.sh
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/VideoDiaryTests.swift -o build/video-diary-tests
build/video-diary-tests
compile_workspace_store_test Tests/VideoDiarySendTests.swift -o build/video-diary-send-tests
build/video-diary-send-tests "http://127.0.0.1:$(cat "$TORMIE_CHAT_PORT")"

# Account/agent-scoped space drafts and deterministic write replay.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift Tests/AgentSpaceTests.swift -o build/agent-space-tests
build/agent-space-tests

# Native Agent model against the actual disposable local service; synthetic only.
TORMIE_AGENT_PORT="$TORMIE_TEST_TMP/agent-port"
node Tests/agent-space-fixture.mjs "$TORMIE_AGENT_PORT" > "$TORMIE_TEST_TMP/agent-fixture.log" 2>&1 &
TORMIE_AGENT_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_AGENT_WAIT=0
while [ ! -s "$TORMIE_AGENT_PORT" ]; do
 if ! kill -0 "$TORMIE_AGENT_PID" 2>/dev/null; then echo 'Agent fixture stopped before readiness.' >&2; exit 1; fi
 TORMIE_AGENT_WAIT=$((TORMIE_AGENT_WAIT+1))
 if [ "$TORMIE_AGENT_WAIT" -gt 150 ]; then echo 'Agent fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift AgentSpaceModel.swift Tests/AgentSpaceModelTests.swift -o build/agent-space-model-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift AgentSpaceModel.swift Tests/RemoteAgentSpaceTests.swift -o build/remote-agent-space-tests
build/remote-agent-space-tests
build/agent-space-model-tests "http://127.0.0.1:$(cat "$TORMIE_AGENT_PORT")"

# Credential-free system capture, real filesystem boundaries.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift SystemCaptureCore.swift Tests/SystemCaptureTests.swift -o build/system-capture-tests
build/system-capture-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift SystemCaptureCore.swift SystemRecordingCore.swift Tests/SystemRecordingTests.swift -o build/system-recording-tests
build/system-recording-tests

xcrun swiftc SystemCaptureCore.swift AgentGlance.swift Tests/AgentGlanceTests.swift -o "build/agent-glance-tests"
"build/agent-glance-tests"

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift SystemCaptureCore.swift RecordReminderCore.swift Tests/RecordReminderTests.swift -o build/record-reminder-tests
build/record-reminder-tests

xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift NativeCaptureCore.swift LiveCaptionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/SystemCaptureServiceTests.swift -o build/system-capture-service-tests
build/system-capture-service-tests

# Shared exact-version saved-ASR retry ownership; loopback synthetic responses.
compile_workspace_store_test Tests/SavedVoiceRetryTests.swift -o build/saved-voice-retry-tests
python3 Tests/saved-voice-fixture.py "$TORMIE_TEST_TMP/saved-voice" build/saved-voice-retry-tests

# Conversational entry policy and credential-separated MCP wire contracts.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift ConversationOnboarding.swift AgentConnectionsCore.swift Tests/OnboardingTests.swift -o build/onboarding-tests
build/onboarding-tests

# Actual account progress and remote MCP discovery against disposable local servers.
TORMIE_ONBOARDING_PORT="$TORMIE_TEST_TMP/onboarding-port"
NODE_TEST_CONTEXT=tormie-native node Tests/onboarding-fixture.mjs "$TORMIE_ONBOARDING_PORT" --discussion > "$TORMIE_TEST_TMP/onboarding-fixture.log" 2>&1 &
TORMIE_ONBOARDING_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_ONBOARDING_WAIT=0
while [ ! -s "$TORMIE_ONBOARDING_PORT" ]; do
 if ! kill -0 "$TORMIE_ONBOARDING_PID" 2>/dev/null; then echo 'Onboarding fixture stopped before readiness.' >&2; exit 1; fi
 TORMIE_ONBOARDING_WAIT=$((TORMIE_ONBOARDING_WAIT+1))
 if [ "$TORMIE_ONBOARDING_WAIT" -gt 150 ]; then echo 'Onboarding fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift ConversationOnboarding.swift AgentConnectionsCore.swift AgentConnectionsModel.swift Tests/OnboardingServiceTests.swift -o build/onboarding-service-tests
build/onboarding-service-tests "http://127.0.0.1:$(cat "$TORMIE_ONBOARDING_PORT")"
build/record-reply-tests "http://127.0.0.1:$(cat "$TORMIE_ONBOARDING_PORT")"

# Exact chat consent, legacy decoding and managed preset wire contracts.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift Tests/ChatToolsTests.swift -o build/chat-tools-tests
build/chat-tools-tests

# Temporary setup proposals, exact catalog validation and additive access.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift CapabilityCore.swift SetupAssistantCore.swift SetupAssistantModel.swift Tests/SetupAssistantTests.swift -o build/setup-assistant-tests
build/setup-assistant-tests

# Native Connect Apps discovery and safe custom endpoint input.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift ConnectAppsCore.swift Tests/ConnectAppsTests.swift -o build/connect-apps-tests
build/connect-apps-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift Tests/ConnectURLTests.swift -o build/connect-url-tests
build/connect-url-tests
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift AgentConnectionsModel.swift Tests/ConnectAppsLifecycleTests.swift -o build/connect-lifecycle-tests
TORMIE_CONNECT_APPS_PORT="$TORMIE_TEST_TMP/connect-apps-port"
python3 Tests/connect-apps-fixture.py "$TORMIE_CONNECT_APPS_PORT" > "$TORMIE_TEST_TMP/connect-apps-fixture.log" 2>&1 &
TORMIE_CONNECT_APPS_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" "$TORMIE_CONNECT_APPS_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_CONNECT_APPS_WAIT=0
while [ ! -s "$TORMIE_CONNECT_APPS_PORT" ]; do
 if ! kill -0 "$TORMIE_CONNECT_APPS_PID" 2>/dev/null; then
  echo 'Connect Apps fixture stopped before readiness.' >&2
  cat "$TORMIE_TEST_TMP/connect-apps-fixture.log" >&2
  exit 1
 fi
 TORMIE_CONNECT_APPS_WAIT=$((TORMIE_CONNECT_APPS_WAIT+1))
 if [ "$TORMIE_CONNECT_APPS_WAIT" -gt 150 ]; then
  echo 'Connect Apps fixture readiness timed out.' >&2
  cat "$TORMIE_TEST_TMP/connect-apps-fixture.log" >&2
  exit 1
 fi
 sleep 0.1
done
build/connect-lifecycle-tests "http://127.0.0.1:$(cat "$TORMIE_CONNECT_APPS_PORT")"
kill "$TORMIE_CONNECT_APPS_PID" 2>/dev/null || true
wait "$TORMIE_CONNECT_APPS_PID" 2>/dev/null || true
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM

# Actual native chat -> discovery -> consent -> local MCP result, with no real provider.
TORMIE_TOOLS_PORT="$TORMIE_TEST_TMP/chat-tools-port"
NODE_TEST_CONTEXT=tormie-native node Tests/chat-tools-fixture.mjs "$TORMIE_TOOLS_PORT" > "$TORMIE_TEST_TMP/chat-tools-fixture.log" 2>&1 &
TORMIE_TOOLS_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" "$TORMIE_TOOLS_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_TOOLS_WAIT=0
while [ ! -s "$TORMIE_TOOLS_PORT" ]; do
 if ! kill -0 "$TORMIE_TOOLS_PID" 2>/dev/null; then echo 'Chat MCP fixture stopped before readiness.' >&2; exit 1; fi
 TORMIE_TOOLS_WAIT=$((TORMIE_TOOLS_WAIT+1))
 if [ "$TORMIE_TOOLS_WAIT" -gt 150 ]; then echo 'Chat MCP fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift WorkspaceStore.swift WorkspaceCleanup.swift ConversationOnboarding.swift AgentConnectionsCore.swift AgentConnectionsModel.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/ChatToolsServiceTests.swift -o build/chat-tools-service-tests
build/chat-tools-service-tests "http://127.0.0.1:$(cat "$TORMIE_TOOLS_PORT")"

# Clickable tags and account-owned filtered pages against an isolated synthetic service.
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift RecordTags.swift Tests/RecordTagsTests.swift -o build/record-tag-tests
build/record-tag-tests
TORMIE_TAG_FIXTURE="$TORMIE_TEST_TMP/record-tags.json"
node Tests/record-tags-fixture.mjs "$TORMIE_TAG_FIXTURE" > "$TORMIE_TEST_TMP/record-tags.log" 2>&1 &
TORMIE_TAG_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" "$TORMIE_TOOLS_PID" "$TORMIE_TAG_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_TAG_WAIT=0
while [ ! -s "$TORMIE_TAG_FIXTURE" ]; do
 if ! kill -0 "$TORMIE_TAG_PID" 2>/dev/null; then echo 'Record tag fixture stopped before readiness.' >&2; exit 1; fi
 TORMIE_TAG_WAIT=$((TORMIE_TAG_WAIT+1))
 if [ "$TORMIE_TAG_WAIT" -gt 150 ]; then echo 'Record tag fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift Tests/RecordTagScopeTests.swift -o build/record-tag-scope-tests
build/record-tag-scope-tests "$TORMIE_TAG_FIXTURE"
