# Shared Desktop Web Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan manually, with one fresh final review after all tasks.

**Goal:** Web uses the canonical shared account/data service and shares the accepted Mac desktop presentation and interaction implementations.
**Architecture:** Keep authoritative service APIs, Web cookie/outbox transport and Mac Keychain/Pi transport. Extract/consume shared desktop view and geometry modules rather than duplicating state owners. Normal local Web startup hands off to the canonical shared HTTPS origin; explicit isolated-service mode remains for tests/development. Stage a frontend-only private-service overlay without backend/data replacement.
**Tech Stack:** Existing Node, framework-free ES modules/CSS, Playwright, AppKit/WKWebView and unchanged SwiftUI API client.
**Spec:** docs/superpowers/specs/2026-11-11-shared-desktop-web-design.md

## Global Constraints
- Preserve originals, immutable versions, derived layers, explicit AI/tool consent, account boundaries and durable drafts.
- Product copy/documents English-first; no credentials, private content or account administration links in Git/logs/screenshots.
- Existing isolated parity worktree; draft PR 57; no merge, paid CI, public exposure or Apple release.
- Shared UI changes must preserve Mac behavior and Web outbox/recovery; platform system facilities stay behind their existing host boundaries.

## Review Focus
- A default startup/reload must not silently create another account namespace or lose browser session continuity.
- Replacing account, source/version or query during delayed work must not apply stale data, callbacks or writes.
- Long writing/IME and unsent edits must survive resizing, synchronization, tag scopes and navigation.
- Older service capabilities and offline/recovery obligations must stay honest and reachable.
- A private frontend activation must preserve resident backend/config/data, validate its baseline and remain reversible.

### Task 1: Canonical Web launch
- [ ] RED tests for fixed shared-origin navigation, no independent DB creation by default and explicit local-service opt-in.
- [ ] Implement shared entry/default launcher while preserving synthetic createPreviewServer fixtures and authoritative public-url service launch.
- [ ] Verify tests and document the entry distinction.

### Task 2: Shared desktop presentation and geometry
- [ ] Map/extract canonical shared view components and public asset registry; Web/Mac consume identical modules/CSS.
- [ ] Wire Web sidebar/capture/cards/column geometry to shared contracts while retaining mounted transport-owned nodes.
- [ ] RED→GREEN desktop/narrow, keyboard/focus/IME and actual resource equality checks; preserve existing navigation/recovery capabilities.

### Task 3: Shared in-place writing and tag behavior
- [ ] Reuse the Mac inline editor and tag directory with Web account-owned draft/service bindings.
- [ ] Verify exact-version save/conflict, old/source inspection, authoritative tags/pagination/search, clear/read return and browser reload ownership.
- [ ] Verify cross-client original/version/attachment visibility and session renewal, run all required suites.

### Task 4: Review and private/local delivery
- [ ] One fresh final whole-change review. Fix important findings in one RED→GREEN pass; green full suites.
- [ ] Stage a frontend-only overlay from the actual resident release, preserving backend/config/data and baseline hashes. Verify synthetic stage, activate reversibly within authorized private service scope, verify source hashes and canonical identity/session metadata.
- [ ] Refresh changed local Mac resources preserving runtime/secure helper/data; restart default local Web entry and retain the visible canonical workspace tab.
- [ ] Record evidence/limits and update draft PR. Keep unrelated worktrees and data intact.
