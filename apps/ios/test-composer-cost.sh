#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
flags=()
if [[ "${1:-}" != --full-context ]]; then flags+=(-D FAST_COMPOSER_ELIGIBILITY); fi
xcrun swiftc -O -whole-module-optimization "${flags[@]}" InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift WorkspaceCleanup.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift Tests/ComposerCostTests.swift -o build/composer-cost-tests
build/composer-cost-tests
