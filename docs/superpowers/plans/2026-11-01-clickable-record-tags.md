# Clickable Record Tags Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development for independent client work and test-driven implementation. No commits or publication of unrelated dirty work.

**Goal:** Click a record tag to browse its complete owned scope in a lightweight Records view.

**Architecture:** Shared tag parsing and an account-owned derived index feed precise hierarchical server filtering. Web and SwiftUI preserve the reading surface and add accessible inline links and an explicit filter state.

**Tech Stack:** Existing Node/SQLite, plain Web JavaScript/CSS, SwiftUI. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-01-clickable-record-tags-design.md`

## Global Constraints

Preserve raw text/HTML and immutable revisions. English-first product copy. Use synthetic verification data only. Keep current dirty work intact and work in the suitable current checkout. No service activation, private archive import, Git publication or TestFlight upload.

## Review Focus

- Parent filters include slash descendants and never similarly named siblings, including `%` and `_`.
- Legacy edit payloads cannot retain deleted inline tags; metadata-only labels survive text edits.
- Cursor pages and search intersect the server tag scope without duplicates or hidden matches.
- Account switches and delayed responses cannot repopulate another filter/account; offline caches never claim full results.
- Inline clicks and keyboard activation cannot trigger enclosing card gestures or lose source text.

### Task 1: Shared parser, storage index and API (root)

**Files:** create `server/tags.mjs`, `tests/server/tags.test.mjs`; modify `server/store.mjs`, `server/http.mjs`, related API tests.

**Interfaces:** export `normalizeTag(value)`, `tagSpans(text,catalog=[])`, `extractTags(text,catalog=[])`; add Store tag index maintenance, `listTags(user)`, and `listRecords(user,{tag,...existing})`.

- [x] Write behavior tests for boundaries, create/edit/source preservation, old database backfill, exact hierarchy, account isolation, search and pagination; run them failing.
- [x] Implement the focused module/index/API and run the targeted tests green.

### Task 2: Web inline tags and lightweight scope (Web agent)

**Files:** `apps/web/workspace.mjs`, `apps/web/workspace-cards.mjs`, `design/workspace-cards.css`, `apps/web/sw.js` if needed; synthetic Web helpers and `tests/web/tag-navigation.test.cjs`.

**Consumes:** existing record `tags`, server `GET /records?tag=...` with existing search/paging response. `GET /tags` is optional.

- [x] Write browser behavior tests and observe missing-filter failure.
- [x] Implement keyboard-accessible links, scope/clear state and safe request handling without changing original content.
- [x] Verify click/gesture arbitration, search, long paths/narrow layout and account reset in Chromium and WebKit.

### Task 3: Native inline tags and lightweight scope (iOS agent)

**Files:** new tag core/tests if needed; `LiveRecordCard.swift`, `LiveWorkspace.swift`, `LiveSheets.swift`, `WorkspaceStore.swift`, `ServiceClient.swift`, native build/test file lists.

**Consumes:** same tag-scoped server API. Native inline span rules mirror the shared contract.

- [x] Write Foundation/store tests for tag boundaries, visibility, request races and account reset and observe failures.
- [x] Implement attributed tag links and a filtered result snapshot independent of accumulated cache. Label cached-only results.
- [x] Verify native tests and simulator build; collect synthetic simulator proof when available.

### Task 4: Integration, review and documentation (root)

**Files:** `docs/api-v1.md`, `docs/decisions.md`, feature delivery record, this plan.

- [x] Run `npm run check` and `npm test`, native tests and simulator build; inspect failures and distinguish baseline issues.
- [x] Review focused changes independently, fix material findings with regressions, inspect synthetic Web/native artifacts.
- [x] Record actual checks, local/deployed boundaries and remaining limits. Do not claim deployment.

## Completion record

Implemented locally on November 1. Full Node/browser/service/tooling suite351/351, source/document checks and whitespace checks passed. Native413/413 Swift plus3/3 Python helper checks and final simulator build passed. Chromium targeted36/36 and WebKit tags14/14 passed. Real isolated local-API browser verification and the simulator's initial tag click used synthetic data only. Final native layout/accessibility visual recheck was blocked by the host lock screen; an earlier screenshot is not final layout proof. Known pre-existing WebKit resize/navigation failure is recorded in the delivery note. No private archive import, deployment, commit or distribution was performed.
