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
- [ ] Write failing tests for aggregate ownership/trash/empty and calendar formatting/visibility/invalid data.
- [ ] Run focused Node tests and confirm failure.
- [ ] Implement the aggregate endpoint and validated formatter; run tests to pass.

### Task 2: Browser and Mac studio
Files: apps/web/share-studio.mjs, browser-desktop-entry.mjs, browser-workspace-host.mjs, workspace.mjs, apps/macos-prototype/web/sharing.mjs, shared-workspace-host.mjs, tests/web/sharing.test.cjs.
Consumes the Task 1 endpoint and formatter. Produces theme footer, independent persisted information controls and retryable statistics snapshot.
- [ ] Add browser regression for totals beyond loaded page, theme switching, information toggles, preference restore and stale response disposal; run to confirm failure.
- [ ] Implement using existing owner-bound transports and Canvas; verify focused browser suite with synthetic screenshots.

### Task 3: Native parity and integration
Files: apps/ios/ServiceClient.swift, ShareCardCore.swift, ShareCardStudio.swift, ShareCardRenderer.swift, Tests/ShareCardTests.swift.
Consumes Task 1 response. Produces native metadata snapshot and equivalent footer/options.
- [ ] Add native calendar/format/visibility checks.
- [ ] Implement model, load/retry, account-scoped preferences and renderer.
- [ ] Run npm run check and npm test; run native test/build in CI. Inspect complete diff, create PR, wait for checks, fix material findings, merge and verify merged state.
