# Share Note Journey Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task.

**Goal:** Show configurable, theme-aware cumulative note and day metadata on share cards.
**Architecture:** Metadata-only server aggregate, validated share-session snapshot, shared theme footer composition and equivalent SwiftUI options/rendering.
**Tech Stack:** Node/SQLite, Canvas, SwiftUI/UIKit.
**Spec:** docs/superpowers/specs/2026-11-22-share-note-journey-design.md

## Global Constraints
English product copy. Preserve originals. Account-scoped metadata/preferences. No inferred totals, email display, streaks or deployment.

## Review Focus
Empty/future/invalid timestamps; DST calendar dates; late account responses; all visibility combinations and long text; stale/offline service retry.

### Task 1: Authoritative statistics and core formatting
Files: server/store.mjs, server/http.mjs, apps/web/share-core.mjs, tests/server/http.test.mjs, tests/tooling/sharing.test.mjs.
Produces GET /records/share-stats: {total, first_captured_at, as_of}; shareJourney(stats, options) -> string.
- [x] Write failing tests for aggregate ownership/trash/empty and calendar formatting/visibility/invalid data.
- [x] Run focused Node tests and confirm failure.
- [x] Implement the aggregate endpoint and validated formatter; run tests to pass.

### Task 2: Browser and Mac studio
Files: apps/web/share-studio.mjs, browser-desktop-entry.mjs, browser-workspace-host.mjs, workspace.mjs, apps/macos-prototype/web/sharing.mjs, shared-workspace-host.mjs, tests/web/sharing.test.cjs.
Consumes the Task 1 endpoint and formatter. Produces theme footer, independent persisted information controls and retryable statistics snapshot.
- [x] Add browser regression for totals beyond loaded page, theme switching, information toggles, preference restore and stale response disposal; run to confirm failure.
- [x] Implement using existing owner-bound transports and Canvas; verify focused browser suite with synthetic screenshots.

### Task 3: Native parity and integration
Files: apps/ios/ServiceClient.swift, ShareCardCore.swift, ShareCardStudio.swift, ShareCardRenderer.swift, Tests/ShareCardTests.swift.
Consumes Task 1 response. Produces native metadata snapshot and equivalent footer/options.
- [x] Add native calendar/format/visibility checks.
- [x] Implement model, load/retry, account-scoped preferences and renderer.
- [x] Run npm run check and npm test; inspect complete diff, fix material review findings and create PR.
- [ ] Run native test/build in CI, wait for checks, merge and verify merged state.

## Verification and remaining blocker

PR: https://github.com/getyak/tormie/pull/130

`npm run check` passed. The full local suite passed 1,644 tests with two skips and zero failures (`umask 0022; PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm test -- --test-timeout=120000`). WebKit dependencies were staged in the local browser runtime because system installation requires unavailable root access; real WebKit startup/rendering and the focused sharing flows passed. The environment flag skips only the host dependency probe. Chromium/Mac sharing suites passed 25 tests; focused WebKit sharing passed two. Server/core tests passed 33, including calendar DST, endpoint authority and all footer visibility combinations. Eight synthetic theme images and a 390px viewport were inspected.

Independent review identified and resolved a delayed-statistics multi-page export race and missing account preference ownership in native conversation/library entrances. The export regression failed before the fix and passed after it.

Both GitHub jobs were prevented from starting by the repository Actions budget. This Linux workspace has no Xcode or configured Mac connection. Native compilation, native tests and simulator verification remain unexecuted; PR merge is blocked on that evidence. No deployment, release or manually fabricated CI conclusion was made.
