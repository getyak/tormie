# Seven-day record Trash Implementation Plan

**Goal:** Make note deletion immediately reversible and recoverable for seven days on Web, Mac and iOS/iPadOS.

**Architecture:** Extend the existing soft-delete contract with an owner-bound deletion ledger and exact-cycle restore. The service owns retention and synchronization; existing client hosts render shared browser Trash or native SwiftUI Trash.

**Tech Stack:** Existing Node/SQLite, ES modules, AppKit/WebKit host and SwiftUI.

**Spec:** [Seven-day record Trash](../specs/2026-11-11-record-trash-design.md).

## Global Constraints

- Seven days per deletion, six-second bottom Undo notification; English-first product copy.
- No confirmation for move to Trash; existing busy/version/account guards remain.
- Preserve original identity, versions and attachments during retention. No historical deletion backfill or bulk purge on deployment.
- Exact API paths, fields, scopes and retry rules are defined in the spec above and bind all tasks.
- Tests and demos use synthetic data; no provider dispatch, credentials or private content in Git/logs/screenshots.
- No unrelated refactor, new dependency, hosting change or paid CI.

## Review Focus

- An old Undo receipt must not restore a newly re-deleted original.
- Restoring a same-version record must defeat an earlier sync tombstone.
- Cleanup must preserve assets still referenced by another note or message.
- A delayed deletion/restore must not change a different workspace or overwrite a newer draft.
- Periodic cleanup and exactly-seven-day restoration must agree even when no client is open.

## Task 1: Service lifecycle and retention (primary agent)

**Files:** `server/store.mjs`, new focused service Trash module, `server/http.mjs`, `tests/server/record-trash.test.mjs`, HTTP regressions and `docs/api-v1.md`.

**Interfaces:** Produce the API contract in the spec, deletion ledger, `listTrashedRecords`, `restoreRecord`, periodic expiry worker and safe original cleanup. Retain old Delete compatibility.

- [x] Add failing synthetic lifecycle, deadline/cycle, owner, receipt, sync and cleanup tests.
- [x] Implement and verify ledger-backed deletion/restore, pagination and expiry.
- [x] Expose capabilities and routes with existing auth/scope guards; document the active API.

## Task 2: Shared browser and Mac delivery

**Files:** Own `apps/web/` production/browser tests and `apps/macos-prototype/` host, local-cache, UI and test files. Do not edit `server/`, `apps/ios/`, shared project decision docs or the service API document.

**Interfaces:** Consume Task 1's frozen API contract. Extend Mac account allowlist/proxy routes as needed. Mac ordinary Delete currently uses its own local route and `expectedVersion`/`receipt`; translate to the service contract while preserving stable retry ownership. The current automatic continuation fix must remain intact.

- [x] Read the spec and existing product/design/account boundaries; create a short report outside Git.
- [x] Add failing behavior tests for direct deletion, six-second bottom Undo, Trash Restore, failed/stale operations, owner switches and local examples.
- [x] Implement normal navigation to Trash on shared Web/Mac surfaces, no-confirm Delete and exact-cycle Undo/Restore. Preserve current drafts, selections, media and source boundaries. A shared browser Trash module is preferred over forks.
- [x] Reconcile restored same-version records in the Mac cache, clear local hidden/deleted markers only for authoritative restored data, and preserve local-only example Trash across restart. Cleanup local examples after seven days.
- [x] Package any new common assets through the existing Mac build and static-server allowlists. Run targeted browser/Mac tests. Do not run the full repository suite concurrently with other tasks or deploy/restart the user's apps.

## Task 3: Native SwiftUI delivery

**Files:** Own `apps/ios/` only, including service models/client, store policy/views/tests and test/build registration. Do not edit server or browser/Mac files.

**Interfaces:** Consume Task 1's API contract. Native currently lacks record Delete UI. Add it to the existing note action menu and Trash to normal navigation. Native service errors, generation/account ownership and local feed snapshots retain their existing contracts.

- [x] Read the spec and existing product/design/account boundaries; create a short report outside Git.
- [x] Add failing native tests for deletion receipt/Undo ownership, restore same-version sync, expiry, stale account and error retention.
- [x] Implement direct saved-note Delete, six-second bottom notification with Undo and accessible native Trash list/Restore. Preserve pending original captures and drafts; do not advertise success before acknowledgment.
- [x] Gate controls on actual `record_trash` capability; no fake local deletion against old services. Add stable request identities and exact `expected_deleted_at` restore validation.
- [x] Run relevant Swift assertions and simulator build, using existing shared build locks and `product-qa` only if actual account UI work is needed. Do not publish or replace the designated test installation without coordination. Do not run the full repository suite.

## Task 4: Integrated review and delivery (primary agent)

- [x] Review all task diffs and run independent whole-branch review against the spec; resolve material findings.
- [x] Run required repository checks and full tests once, plus combined native/simulator evidence.
- [x] Exercise the actual service with a few isolated synthetic test-account notes only after identity proof. Verify cleanup/restore and other-client synchronization without printing originals or credentials.
- [x] Prepare/install appropriate local Mac changes while preserving unrelated work, document actual release boundaries and report any remaining deployment/distribution gate honestly.

Actual implementation, environment-specific failures/rechecks and release boundaries are recorded in [the delivery record](../../record-trash-2026-11-11.md).
