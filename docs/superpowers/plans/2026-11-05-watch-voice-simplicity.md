# Seamless Watch and voice retranscription implementation plan

> **For agentic workers:** Implement in this session with superpowers:executing-plans. Use one independent reviewer after the complete change, as required by AGENTS.md.

**Goal:** Remove Watch setup friction and allow deliberate retranscription from iOS voice cards.

**Architecture:** Retain the existing native clients, WatchConnectivity journal/receipts and exact-version transcript endpoint. Automatic phone approval and truthful connection state replace manual configuration; focused record actions reuse shared transcription state.

**Tech stack:** Swift, SwiftUI, WatchConnectivity, existing synthetic Swift host and Simulator UI harnesses.

**Spec:** `docs/superpowers/specs/2026-11-05-watch-voice-simplicity-design.md`

## Global constraints

- Preserve original audio, existing written captions, derived versions and owner boundaries.
- Default processing applies to new Watch recordings only; recovered/historical audio stays explicit.
- Use English product copy, synthetic tests, the existing device pool and serial resource-aware verification.
- Do not publish or bypass dependent PR/CI gates.

## Review focus

- Pairing/installation changes must recover without requiring app reinstall or manual account setup.
- A disconnected Watch must not appear online; its valid offline original capture must remain usable.
- Account switches must not transfer retained originals or accept stale replies.
- Successful prior transcription and failed retranscription must keep original/old text inspectable.
- Rapid retries, stale versions and missing service capabilities must not dispatch overlapping or unauthorized requests.

### Task 1: Automatic Watch connection and default text

**Files:** `apps/ios/WatchPhoneStore.swift`, `WatchPhoneBridge.swift`, `WatchSettings.swift`; `apps/watch/WatchSession.swift`, `WatchComponents.swift`, `Info.plist`; `apps/watch/Tests/WatchPhoneTests.swift`.

**Interfaces:** `WatchPhoneStore.connect(context:paired:installed:) throws -> WatchBinding?`; a derived `WatchPhoneConnectionState` for settings; existing Watch binding/messages remain wire-compatible.

- [x] Add failing behavioral tests for paired/installed automatic approval, old false-default migration, stable renewal, expired/account boundaries and connection status.
- [x] Observe the expected failures with the focused native host executable.
- [x] Implement automatic approval, lifecycle refresh and status/recovery UI; remove the configuration toggle and obsolete manual setup copy.
- [x] Run Watch host tests and native type checks. Update setup docs and test guidance to describe the new default.

### Task 2: Voice retranscription from long-press

**Files:** `apps/ios/LiveRecordCard.swift`, `WorkspaceStore.swift`, `RecordFeed.swift`; `apps/ios/Tests/SavedVoiceRetryTests.swift`, `saved-voice-fixture.py`, `InteractionAudit/UITests.swift`.

**Interfaces:** Existing `transcribeSavedVoice(_:requestID:) async -> Bool`, `voiceTextState(for:)`, and a `ServiceRecord.canTranscribeOriginalAudio` predicate for supported cards.

- [x] Add regression assertions for successful derived text retranscription, failure retention, a new version's distinct request identity, stale/written-caption rejection and overlapping taps.
- [x] Observe failing assertions before implementation.
- [x] Add contextual long-press and accessibility actions, shared progress/failure feedback, and current-version validation.
- [x] Run the focused retry fixture and author UI checks for audio versus ordinary text actions. Host, QA-host and UI-test source types pass; UI execution is pending.

### Task 3: Delivery

- [ ] Run the applicable serial native suites and Simulator build; record exact checks, skips and blocked boundaries.
- [x] Obtain independent source review, fix confirmed findings and rerun affected checks.
- [ ] Commit and push, create a linked PR stacked on PR #36, then read back PR/checks and Linear status.
- [ ] Close GET-397 only after applicable CI, merge and acceptance gates pass; otherwise retain In Progress with the precise blocker.

## Execution ledger

- Ruling: the standing instruction to make routine choices autonomously supplies the execution method; implement inline, with one required independent review. No additional design/permission round is needed.
- Task 1: 127 Watch host assertions passed. Runtime iPhone/system/extension/Watch types passed.
- Task 2: the stale-card regression failed before implementation. Independent review exposed cross-version busy-state and newer-detail issues; both regressions failed before fixes. Final loopback fixture: 32 checks passed.
- UI execution and full native build/suite remain gated by the incident-owned resource pause. No pause exception is inferred from prior tasks and no shared device is reset or stopped.
- Independent final review: no remaining actionable P0/P1/P2. All claims above retain their synthetic/source-only boundaries.
