# macOS card actions implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Make every Mac card ellipsis a complete real action menu and update the locally running application.
**Architecture:** Existing shared account modules plus a small Mac menu controller, account-owned local presentation state and real native record windows. No new framework or data service.
**Tech Stack:** ES modules, AppKit/WKWebView, existing Node/SQLite account API.
**Spec:** docs/superpowers/specs/2026-11-10-macos-card-menu-design.md

## Global constraints

Preserve exact originals/versions and account+generation isolation. No automatic provider/AI calls. Pin is local; annotations are separate synchronized records. Keep credentials/private content outside Git. English UI. $0 hosted CI. Owner authorized local restart and confirmed no unsaved draft.

## Review focus

Late account changes cannot retarget a menu/native window; old versions must not become new originals; pin sorting must agree with paging; deleting a newer or pending original must fail; every visible action needs a real result, including actual native windows and local bundle installation.

### Task 1: Card state, source API and safe deletion
**Files:** new apps/macos-prototype/card-state.mjs; local-store.mjs; server.mjs; narrow server/http.mjs/store.mjs optional delete version guard; focused helper/service tests.
**Interfaces:** GET /api/records/:id/card?version=N -> {record,latestVersion,pinned}; PUT /api/records/:id/pin {pinned,expectedVersion} -> {state,pinned}; GET /api/records/:id/related?version=N -> {records,method:'tags-and-words',cached:true}; DELETE /api/records/:id {expectedVersion,receipt} -> {state,deleted:true}. Each source must be exact, 404 if unavailable. Snapshot record objects expose local pinned boolean, ordering agrees across all reads. Static files owned by Task3: /record-window.html, /record-window.mjs, /record-window.css, /card-menu.mjs, /card-menu.css.
- [ ] Reproduce missing behavior, implement bounded account-owned operations, pass focused real-helper tests and report.

### Task 2: Native record windows and deep links
**Files:** TormieMac.swift, new RecordWindows.swift, build.sh, native validation tests.
**Interfaces:** nativeRequest('openRecordWindow',{recordID,version,floating}); nativeRequest('setRecordFloating',{floating}) for its own record window; nativeRequest('closeRecordWindow',{}). Child document URL /record-window.html?record=<uuid>&version=N&workspace=<key>&epoch=N&native=1. Use the main websiteDataStore; messages reply to their originating webview; only the main webview may change native workspace authority. Record windows close on owner/generation replacement. Deep links tormie://record/<uuid>?version=N are strictly parsed, queued until helper/workspace ready and open only under current account.
- [ ] Add failing validation/lifecycle cases, implement real AppKit windows, compile/test and report.

### Task 3: Menu, record document and common actions
**Files:** new web/card-menu.mjs/css and record-window.html/mjs/css; main app.mjs/icons.mjs/index.html; common capture/desktop/records minimal options for annotation, edit and reminder focus; browser/native integration tests.
- [ ] Build accessible anchored menu with grouped actual actions, metadata and real More submenu; preserve selection/drafts and current owner.
- [ ] Wire authoritative edit/reference/reminder, separate annotation capture, bounded related notes, link/copy/Markdown export and deletion confirmation.
- [ ] Implement exact-version standalone record document and native bridge calls; verify browser layouts and adversarial transitions.

### Task 4: Review, verification and local delivery
- [ ] Independent whole-change review and corrections; npm check/test, full Mac tests, native bundle/signature and real synthetic native window acceptance.
- [ ] Back up and atomically update the running local bundle, preserving runtime.json/data/Keychain; reopen and verify current sources and test identity without private data operations.
- [ ] Commit/push PR #57 updates and report actual completed capabilities and remaining boundaries.
