# Mac Inline Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Edit an original in its own card while the top capture remains reachable during browsing.
**Architecture:** Retained native-textarea card editor, existing expected-version Mac edit API and canonical draft store, independent pinned capture/list scrollports.
**Tech Stack:** Existing JavaScript/CSS, native AppKit/WKWebView shell, Node local helper.
**Spec:** docs/superpowers/specs/2026-11-10-macos-inline-edit-design.md

## Global Constraints

- Preserve originals, immutable versions, exact source relationships and explicit save/Agent authority.
- Editors and callbacks are scoped to workspace and generation; no old-owner focus or content survives a boundary.
- Capture is intrinsically sized within an available-window viewport (normal maximum60%, reading minimum96px), not a fixed editor height.
- UI/docs English-first; synthetic tests only; preserve existing login/runtime/secure helper during local update.

## Review Focus

- Same text on two different cards must not reuse the wrong editor or version.
- Typing/IME/undo during a slow save or background update must survive.
- A conflict, pending edit or removed original must not silently overwrite or discard text.
- Draft restore/save/remove after an account change must not leak or resurrect another owner's editor.
- Long capture plus inline edit in a small window must keep tools and independent scrolling reachable.

### Task1: Retained inline editor and canonical edit drafts

Files: new web/inline-card-editor.mjs, web/app.mjs, web/shared-workspace-host.mjs, server static map; tests/inline-card-ui.test.mjs, tests/helpers/mac-surface.mjs.
- [x] Add failing actual-entry tests for double-click/context menu inline editing, native text preservation/undo, save/cancel/conflict/late save and boundaries.
- [x] Implement retained per-card textarea/controller and shared draft facade using account-record-edit keys/value shape. Route existing Edit actions to the card, keep sources and feedback intact.
- [x] Run focused Chromium/WebKit tests and commit.

### Task2: Pinned capture and quiet card styling

Files: new web/inline-card.css, web/fluid-writing.css, web/capture-layout.mjs, web/index.html, web/app.mjs; existing real-app UI tests.
- [x] Add failing tests for always-visible capture while notes scroll, quiet header/search and long writing viewport.
- [x] Implement independently scrolling note list and capture viewport, embedded editor boundaries/actions, reading anchors and Quick note.
- [x] Run focused growth/selection/scroll/navigation tests in both engines, inspect synthetic wide/narrow/long/edit screenshots and commit.

### Task3: Verify, review and update local app

- [x] Run repository check/npm suite and complete Mac tests; fresh whole-change review with one scoped fix pass if needed.
- [x] Update existing local app after review, preserving runtime/helper/data/login, verify served sources and sync.
- [x] Record actual evidence/limits in English, push same branch and update PR57. No merge/deployment/distribution.
