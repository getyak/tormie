# Notes Order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add end-to-end Newest first / Oldest first selection to the Notes title menu.

**Architecture:** Extend list scope through the existing service, feed, Mac cache and search transports. Keep local pins as the existing presentation priority and retain default cursor compatibility.

**Tech Stack:** Node 22, SQLite, browser modules, Playwright.

**Spec:** docs/superpowers/specs/2026-11-27-note-order.md

## Global Constraints

Only depend on date PR #189 (a83c5fd9); do not import #181. No schema, dependencies, model calls, native build, workflow changes or deployment. Preserve raw originals and account boundaries. Use synthetic tests and external-disk artifacts. Shared heavy-run resource gate is mandatory.

## Review Focus

- Duplicate capture timestamps must use a deterministic ID tie break across pages.
- Late requests from another order must not replace the selected scope.
- An oldest-first save beyond the loaded tail must not create a misleading page gap.
- Old services must not silently return newest data for oldest requests.
- Search clear/cancel must preserve date, order, draft and focus.

### Task 1: Service and feed scope

**Files:** server/store.mjs; apps/web/desktop-feed.mjs; tests/server/store.test.mjs; tests/web/desktop-feed.test.mjs.
**Interfaces:** Produce `sort=newest|oldest`, `sort_scope`, order-bound cursor; feed.open accepts sort and includes it in reads/cache.
- [ ] Add failing tests for multi-page tied dates, invalid/cross-order cursors, scope switch and oldest saves.
- [ ] Run focused node tests; expect assertions fail for missing sort.
- [ ] Implement ASC/> and DESC/< keysets and order-aware feed scope/comparison.
- [ ] Run focused node tests; expect pass. Commit service/feed contract.

### Task 2: Mac transports and title menu

**Files:** apps/web/desktop-notes.mjs; apps/web/desktop-application.css; apps/macos-prototype/{server.mjs,account-api.mjs,web/host-adapters.mjs,web/app.mjs,web/mac-note-search.mjs}; relevant Mac and browser tests; docs/api-v1.md; DESIGN.md.
**Interfaces:** Consume Task 1 sort scope; Mac page/search sort before slicing and echo scope; title menu updates selected order without clearing other scope.
- [ ] Add failing Mac cursor/cache and browser interaction tests for oldest/latest switching and clear/cancel continuity.
- [ ] Run focused tests; expect missing-order assertions fail.
- [ ] Implement sort propagation, cache pagination, menu choices and search continuity.
- [ ] Run focused tests; expect pass. Commit clients and docs.

### Task 3: Review and acceptance

- [ ] Run check, full test suite and targeted Mac HTTP/search/browser tests through shared resource gate; inspect screenshots and console output.
- [ ] Independently review exact base/head with Codex; fix P0/P1 and re-review substantive changes.
- [ ] Push independent branch and open a small PR stacked only on #189; include exact review and test evidence. Parent merges; do not deploy.
