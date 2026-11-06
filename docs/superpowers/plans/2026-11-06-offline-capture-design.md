# Offline Capture Implementation Plan

> **For agentic workers:** Implement this scoped plan task-by-task under the main agent's coordination. Use independent review before commit.

**Goal:** Return a reliable local receipt for text, voice and video immediately after durable storage, then recover delivery independently of input and pull refresh.

**Architecture:** Extend the existing owner-scoped atomic outbox and serial drain. Keep immutable media, request IDs and frozen request bodies; preserve chat ordering.

**Tech Stack:** SwiftUI/UIKit, Foundation actors and URLSession; existing Node/SQLite service.

**Spec:** `docs/superpowers/specs/2026-11-06-offline-capture-design.md`

## Global Constraints

- Original bytes and source versions stay separate from transcripts and AI interpretations.
- No new dependency, provider, database, cloud operation or private-account test.
- Reuse managed test artifacts and serial device sessions; no release claim without evidence.

## Review Focus

- Delayed disk writes must not permit an early network send or a false saved receipt.
- An account change during a suspended save must preserve the new account's composer.
- Frozen requests and pending originals survive lost acknowledgements and local checkpoint errors.
- Permanent per-item rejection may not hide global outages or reorder dependent chat messages.
- Offline first refresh must recover automatically without user retry while foregrounded.

### Task 1: Pin the local receipt and delivery boundaries

**Files:** `apps/ios/Tests/OfflineCaptureTests.swift`, `Tests/offline-capture-fixture.py`, `test-offline.sh`, `test.sh`.

- [x] Add an isolated synthetic fixture that can hold an acknowledgement, reject media and fail pull independently.
- [x] Add meaningful tests for local handoff, stalled disk, storage failure, newer typing, media persistence and serial recovery.
- [x] Run `dev-ios-session run -- bash apps/ios/test-offline.sh` against baseline and retain the failing evidence.

### Task 2: Repair local commit and retry

**Files:** `WorkspaceStore.swift`, `LiveCore.swift`, `ServiceClient.swift`, `LiveWorkspace.swift`.

- [x] Protect text journals until durable commit; return before HTTP and preserve owner/newer input.
- [x] Retain HTTP status for bounded permanent-item decisions; preserve request bodies before any send.
- [x] Start retry after initial refresh failure and flush independently from pull. Keep global-failure and chat FIFO behavior.
- [x] Expose accurate local saving/sync state and pending original playback.
- [x] Add account-switch and ordering assertions; pass the focused suite, native host tests and production Simulator build serially. The delivery record distinguishes 78 offline checks and the actual selected UI journey.

### Task 3: Review and deliver

- [x] Complete independent P0/P1 review, fixes and relevant retest; no confirmed unresolved P0/P1 at delivery.
- [x] Record actual boundaries, commit, link GET-334 and merge PR #39 after reviewed CI; read back Done.
- [x] Record the later OFF-02 supplement: real service unreachability, four native originals, playable local media across relaunch, exact reconnect synchronization and no duplication on frozen 0fa/M3-equivalent QA. See [delivery](../../offline-capture-2026-11-06.md); this does not claim a Task4/5-head rerun.
