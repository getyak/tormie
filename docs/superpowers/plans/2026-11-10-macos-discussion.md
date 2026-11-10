# Resizable Notes and Focused Discussion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Let the owner resize notes and AI freely and read a calmer, complete conversation.

**Architecture:** A focused layout controller owns geometry and transient drag lifecycle. Existing app actions retain source and account ownership; presentation changes are scoped to the discussion.

**Tech Stack:** Existing ES modules, CSS, native WKWebView, Node test runner and Playwright.

**Spec:** docs/superpowers/specs/2026-11-10-macos-discussion-design.md

## Global Constraints

- Split workspace threshold 680px; minimum notes 320px, discussion 300px; divider 8px; default discussion ratio 0.44.
- Persist only ratio in `tormie.macos.discussion.v1`. Never send model/tool work through geometry or source inspection.
- Preserve native editor nodes, account boundaries, exact source versions and visible tool consent.
- Use synthetic acceptance data and English product copy.

## Review Focus

- Pointer cancellation and owner replacement during drag cannot strand selection or stale geometry.
- Repeated width transitions and background state refresh preserve independent drafts and focus.
- Older-source and multiple-Agent conversations retain exact source identity and isolated follow-up drafts.
- Pending consent, failed runs and verified artifacts remain discoverable despite visual reduction.
- Extreme width, long content, keyboard-only and short windows retain reachable close/send/source controls.

### Task 1: Resize the notes/discussion workspace

**Files:** Create `apps/macos-prototype/web/discussion-layout.mjs`, `discussion-layout.css`; modify `app.mjs`, `index.html`, `server.mjs`; test `apps/macos-prototype/tests/discussion-ui.test.mjs`.

**Interfaces:** Produces `createDiscussionLayout({getIdentity,onClose})` with `attach(workspace), reset(), dispose()`. Uses direct children `[data-discussion-resize]`, `[data-discussion-scrim]`, `.records-pane`, `.inspector`; publishes `data-discussion-mode`, `data-discussion-dragging` and resize-end event. App consumes drag state to defer same-owner render.

- [x] Write browser tests for default ratio, actual pointer/keyboard resize, persisted ratio, Escape/pointercancel, native reply retention under SSE and narrow overlay close; owner transition restores body selection.
- [x] Run `node --test --test-concurrency=1 apps/macos-prototype/tests/discussion-ui.test.mjs`; expect failure because separator absent.
- [x] Implement layout controller, scoped CSS and app lifecycle integration, preserving mounted inputs during geometry.
- [x] Run the same tests; expect PASS in Chromium and WebKit.
- [x] Commit scoped implementation and tests.

### Task 2: Focus the conversation and deliver

**Files:** Modify `app.mjs`; create `discussion-ui.css`; extend `discussion-ui.test.mjs`; evidence `docs/macos-discussion-2026-11-10.md`.

**Interfaces:** Consumes Task 1 geometry. Existing action names, thread originalText/recordVersion and run approval/artifact data remain authoritative. Header owns Agent and exact source, Details owns setup/activity/receipts.

- [x] Add tests for complete long replies, one identity/source presentation, visible pending consent/errors/artifacts, per-thread follow-up preservation and legacy send guard.
- [x] Run targeted tests; expect failures for old truncation and lost follow-up.
- [x] Implement scoped hierarchy and styling; preserve explicit actions and version boundaries.
- [x] Run targeted and complete Mac tests, `npm run check`, `npm test`; expect green suites.
- [x] Inspect synthetic screenshots at split, resized, narrow and short dimensions; verify native UI with synthetic data. Commit.
- [x] Obtain one fresh final review, apply confirmed important fixes in one TDD pass, run affected suites.
- [x] Back up and update the actual local App resources while preserving runtime and secure helper, verify login identity/sync, update the existing draft PR and delivery record.
