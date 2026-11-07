#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p build
python3 Tests/fixture_server_tests.py
xcrun swiftc InteractionCore.swift Tests/CoreTests.swift -o build/core-tests
build/core-tests

xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/LiveCoreTests.swift -o build/live-core-tests
build/live-core-tests

xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ServiceTests.swift -o build/service-tests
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

xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift Tests/SyncTests.swift -o build/sync-tests
build/sync-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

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
xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift Tests/SessionBoundaryTests.swift -o build/session-boundary-tests
build/session-boundary-tests "http://127.0.0.1:$(cat "$TORMIE_SESSION_PORT")"
kill "$TORMIE_SESSION_PID"

xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift Tests/EditTests.swift -o build/edit-tests
build/edit-tests "http://127.0.0.1:$(cat "$TORMIE_TEST_TMP/port")"

xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift AudioDraftStore.swift Tests/AudioDraftTests.swift -o build/audio-draft-tests
build/audio-draft-tests

# Bounded, owner-scoped image previews use only generated in-memory fixtures.
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift MediaPreviewCore.swift Tests/MediaPreviewTests.swift -o build/media-preview-tests
build/media-preview-tests

xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift Tests/RecordFeedTests.swift -o build/record-feed-tests
build/record-feed-tests

# Native Markdown structure and safe links, without remote media or models.
xcrun swiftc ChatMarkdown.swift Tests/ChatMarkdownTests.swift -o build/chat-markdown-tests
build/chat-markdown-tests

xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift Tests/ChatMediaTests.swift -o build/chat-media-tests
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
xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift Tests/ChatSendTests.swift -o build/chat-send-tests
build/chat-send-tests "http://127.0.0.1:$(cat "$TORMIE_CHAT_PORT")"

xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/VideoDiarySendTests.swift -o build/video-diary-send-tests
build/video-diary-send-tests "http://127.0.0.1:$(cat "$TORMIE_CHAT_PORT")"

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
xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift SyncDrain.swift AudioDraftStore.swift Tests/ChatBoundaryTests.swift -o build/chat-boundary-tests
build/chat-boundary-tests "http://127.0.0.1:$(cat "$TORMIE_BOUNDARY_DIR/port")" "$TORMIE_BOUNDARY_DIR"

# Owner-configured shortcuts, fitted media, and recoverable original video.
xcrun swiftc NativeCaptureCore.swift Tests/NativeCaptureTests.swift -o build/native-capture-tests
build/native-capture-tests
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/VideoDiaryTests.swift -o build/video-diary-tests
build/video-diary-tests

# Account/agent-scoped space drafts and deterministic write replay.
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift Tests/AgentSpaceTests.swift -o build/agent-space-tests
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
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift AgentSpaceCore.swift AgentSpaceModel.swift Tests/AgentSpaceModelTests.swift -o build/agent-space-model-tests
build/agent-space-model-tests "http://127.0.0.1:$(cat "$TORMIE_AGENT_PORT")"

# Conversational entry policy and credential-separated MCP wire contracts.
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift ConversationOnboarding.swift AgentConnectionsCore.swift Tests/OnboardingTests.swift -o build/onboarding-tests
build/onboarding-tests

# Actual account progress and remote MCP discovery against disposable local servers.
TORMIE_ONBOARDING_PORT="$TORMIE_TEST_TMP/onboarding-port"
NODE_TEST_CONTEXT=tormie-native node Tests/onboarding-fixture.mjs "$TORMIE_ONBOARDING_PORT" > "$TORMIE_TEST_TMP/onboarding-fixture.log" 2>&1 &
TORMIE_ONBOARDING_PID=$!
trap 'kill "$TORMIE_FIXTURE_PID" "$TORMIE_CHAT_PID" "$TORMIE_BOUNDARY_PID" "$TORMIE_AGENT_PID" "$TORMIE_ONBOARDING_PID" 2>/dev/null || true; rm -rf "$TORMIE_TEST_TMP"' EXIT INT TERM
TORMIE_ONBOARDING_WAIT=0
while [ ! -s "$TORMIE_ONBOARDING_PORT" ]; do
 if ! kill -0 "$TORMIE_ONBOARDING_PID" 2>/dev/null; then echo 'Onboarding fixture stopped before readiness.' >&2; exit 1; fi
 TORMIE_ONBOARDING_WAIT=$((TORMIE_ONBOARDING_WAIT+1))
 if [ "$TORMIE_ONBOARDING_WAIT" -gt 150 ]; then echo 'Onboarding fixture readiness timed out.' >&2; exit 1; fi
 sleep 0.1
done
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift ConversationOnboarding.swift AgentConnectionsCore.swift AgentConnectionsModel.swift Tests/OnboardingServiceTests.swift -o build/onboarding-service-tests
build/onboarding-service-tests "http://127.0.0.1:$(cat "$TORMIE_ONBOARDING_PORT")"

# Exact chat consent, legacy decoding and managed preset wire contracts.
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift AgentConnectionsCore.swift Tests/ChatToolsTests.swift -o build/chat-tools-tests
build/chat-tools-tests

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
xcrun swiftc InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift MediaPreviewCore.swift SecureSession.swift WorkspaceStore.swift ConversationOnboarding.swift AgentConnectionsCore.swift AgentConnectionsModel.swift SyncDrain.swift AudioDraftStore.swift Tests/ChatToolsServiceTests.swift -o build/chat-tools-service-tests
build/chat-tools-service-tests "http://127.0.0.1:$(cat "$TORMIE_TOOLS_PORT")"

# Clickable tags and account-owned filtered pages against an isolated synthetic service.
xcrun swiftc RecordTags.swift Tests/RecordTagsTests.swift -o build/record-tag-tests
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
xcrun swiftc LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift RecordTags.swift RecordTagScope.swift Tests/RecordTagScopeTests.swift -o build/record-tag-scope-tests
build/record-tag-scope-tests "$TORMIE_TAG_FIXTURE"
