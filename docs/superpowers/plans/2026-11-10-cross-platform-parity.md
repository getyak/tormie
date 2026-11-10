# Cross-platform Parity Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development for independent domains, then integrate and review the complete branch.

**Goal:** Align iOS, native macOS and Web sharing, everyday capabilities, identity and durable cross-device continuity.

**Architecture:** Preserve existing clients; share browser feature modules through a narrow account-scoped adapter in the Mac helper. Existing account API remains authoritative. Native local Pi capabilities remain available.

**Tech Stack:** SwiftUI/UIKit; AppKit/WKWebView; JavaScript ES modules; Node/SQLite; existing Playwright.

**Spec:** `docs/superpowers/specs/2026-11-10-cross-platform-parity-design.md`

## Global Constraints

English-first UI/documents. No new frameworks/hosts/paid CI. Origin/account UUID ownership on caches, callbacks and retries. Preserve exact originals and distinguish derived layers. No implicit AI from read/sync/import. Stable idempotency keys. Synthetic acceptance data only; Keychain credentials never logged. Shared interactive sessions retain existing 400-day/daily-renewal policy.

## Review Focus

- Account/origin change during upload, rendering, auth proof, recording or reply must reject stale results.
- Lost upload/save acknowledgment must reuse exact frozen originals and stable write identities.
- Offline app relaunch retains verified identity and drafts without accepting mismatched/expired authority.
- Shared chat and Agent settings must use the authoritative account API, separate from local Pi history.
- Long text, Unicode, media-only captures, narrow windows and denied permissions must preserve originals and reachable actions.

### Task 1: One share contract and common browser/Mac share studio

**Files:** `apps/web/share-core.mjs`, `apps/web/share-studio.mjs`, new shared sharing CSS and Mac sharing adapter, `apps/ios/ShareCardCore.swift`, share tests and synthetic contract fixture; native sharing bridge/build packaging where needed.

**Interfaces:** Retain `openShareStudio({document,isCurrent,onClose})` and `noteDocument`/`conversationDocument`. Add a host-export callback only if necessary; a Mac wrapper exports `createMacSharing({getIdentity,nativeRequest})` with `shareNote(record)` and `shareMessages(messages,selected)` and `dispose()`. Root integrates Mac app actions and routes, so do not edit Mac `web/app.mjs` or `server.mjs`.

- [x] Write behavioral tests for Mac-host export and the common style/format/exact-text/source-exclusion contract, observe failure, then implement shared studio/host adapter.
- [x] Confirm native iOS options/source selection match the contract; change only where inconsistent and run its core checks.
- [x] Run focused browser and share tests; provide integration notes and a report under `.local/parity/task-1-report.md`.

### Task 2: Long-lived identity, account API adapter and synchronized source fidelity

**Files:** `apps/macos-prototype/account-sync.mjs`, `service-transport.mjs`, `session-vault.mjs`, new `account-api.mjs`, focused tests; server/iOS/Web session fixes only where an actual drift is proven.

**Interfaces:** Preserve `AccountSync` public behavior. Export `handleAccountAPI({account,store,epoch,path,method,body,headers})` for a Mac `/api/shared/...` allowlisted adapter. Browser request paths are relative account API paths (no external URL, token or account override). Root wires `server.mjs`. Support JSON and bounded binary original uploads/downloads with account pinning, source/history, account chat, Agent space/task, reactions, password/onboarding contracts. Do not edit Mac `server.mjs`, `web/app.mjs`, or native `TormieMac.swift`.

- [x] Reproduce missing Mac renewal/offline restoration and write failing tests for expiry refresh, temporary loss, revocation, mismatch, logout races and exact metadata/version continuity.
- [x] Implement prompt owner-verified cache restore, daily-bounded renewal/persisted expiry and safe route allowlist. Preserve original metadata and existing independent outbox obligations.
- [x] Verify Web/iOS/server retention contracts and make only demonstrated fixes. Run focused tests and report actual boundaries under `.local/parity/task-2-report.md`.

### Task 3: Shared media capture, original retention and draft primitives

**Files:** new `apps/web/capture-media.mjs`, `apps/web/workspace-drafts.mjs`, optional shared media CSS and focused browser tests. Do not edit existing workspace or Mac app/server entry points.

**Interfaces:** Export `createCaptureMedia({request,getIdentity,onChange,onError,drafts})` with `mount(element)`, `attachments()`, `selectFiles(files)`, `startRecording({video=false})`, `stopRecording()`, `clear()`, `restore()`, `dispose()`; each attachment retains `{id,filename,mime,blob}`. `request(path,options)` accepts Blob body and stable `idempotencyKey`; transcription is explicit and returns derived text separately. Export an origin/account-pinned durable `WorkspaceDrafts` browser adapter with `read(key)`, `save(key,value)`, `remove(key)`; accept an injected host adapter for Mac durable helper storage. No original bytes in localStorage, logs or automatic model calls.

- [x] Write failing real browser/IndexedDB tests for retained original bytes, reload recovery, identity changes during permission/upload, denied permission and media-only drafts.
- [x] Implement reusable accessible media/voice/video capture controls, local retention, explicit transcription/retranscription helpers, configured live-caption path if available, and durable draft primitives.
- [x] Run scoped tests and report host wiring requirements under `.local/parity/task-3-report.md`.

### Task 4: Shared account workspace UI and missing everyday features

**Files:** new browser modules for account Chat, Agent space/tasks, originals/tags and account actions; Web/Mac integration entry points; narrow API/helper storage routes.

**Interfaces:** Both Web and Mac consume the same panels and injected `request`, `getIdentity`, draft and sharing/capture adapters. Existing API contracts and iOS request shapes are authoritative. Root owns integration edits in Mac `server.mjs`, `web/app.mjs`, Web `workspace.mjs` and layout navigation.

- [x] Add failing UI/service tests for account conversation history, quoted replies/reactions/selection, shared Agent configuration conflict/history, schedules and tag/original browsing.
- [x] Implement and integrate the same panels on Web/Mac; preserve existing note capture and local Agent discussions; wire media, sharing and account scope from Tasks 1–3.
- [x] Add durable unsent drafts, complete source versions, account linking/password and the existing onboarding guide. Implement truthful reminder/location behavior and necessary existing native hooks.

### Task 5: iOS contract alignment and cross-client continuity acceptance

**Files:** iOS integration only where shared data/behavior contracts require a change; server shared metadata as necessary; cross-client integration fixtures.

- [x] Run a shared synthetic account through capture/edit/reference/chat/Agent settings/task read-back on all adapters.
- [x] Verify long-lived session renewal, reconnect and explicit sign-out across clients; verify byte-exact originals, version/source identity and account separation.
- [x] Keep platform-only Share/Shortcuts/widgets/Watch entry points native, with documented browser/Mac equivalents or actual platform limits.

### Task 6: Integration review, complete verification and delivery

- [x] Run `npm run check`, `npm test`, complete Mac tests, Mac bundle build/signature and relevant iOS tests/simulator build.
- [x] Inspect synthetic Web/Mac UI in real browser/native windows, run a broad independent correctness/security review and fix findings.
- [ ] Maintain a capability/evidence matrix with explicit remaining gates. Commit reviewable changes, create the PR, and report distribution/service state separately from code validation.
