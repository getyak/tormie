# Direct voice capture and record-sheet dismissal

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

**Goal:** Remove the extra recording entrance and keep a record editor's interactive dismissal continuous.

**Scope and design:** Keep native SwiftUI sheets and the existing account-owned original-audio store. The requested bottom microphone starts on touch-down; a short tap latches recording, a subsequent tap cancels. A hold of at least 0.28 seconds ends on release; upward travel of 48 pt cancels. Completion opens the existing explicit save/transcription review with the same recording. Canceled originals remain local but are excluded from active recovery; pending/linked recordings cannot be canceled. Preserve a stable control under the held finger, real microphone state, visible Finish/Cancel actions, and accessibility activation. No automatic model/ASR calls.

The alternative of auto-starting the existing sheet still changes surfaces during a held touch. The implementation therefore keeps capture inline until completion. Agent-selected release behavior was offered asynchronously; no response is required for independent debugging. Owner instructions authorize proceeding with reasonable defaults.

## Tasks

- [x] Reproduce editor closure using synthetic records and observe background-list geometry. Correct demonstrated keyboard/layout coupling while retaining native interactive dismissal, unsaved-change protection and active conversation keyboard avoidance.
- [x] Add failing gesture and canceled-draft recovery checks. Implement direct capture, permission/start invalidation, explicit cancel and stable inline controls. Reuse the original review for deliberate save/transcription.
- [x] Run native tests and simulator build; exercise tap/cancel, hold/release and sheet closure with synthetic data. Record actual evidence and remaining device limits.

## Review focus

Permission completion after release/cancel must not start a microphone. Repeated starts must not create overlapping recorders. Background/account change must stop and retain real audio. Cancel must not hide pending or linked saves. Holding a configurable microphone shortcut must not move or dismantle its control. Record browsing must retain its viewport while a sheet's keyboard closes; active chat must still avoid its own keyboard.

## Execution record

Implemented in the current checkout, preserving unrelated dirty work. Gesture/recovery regressions passed after observed failures. Independent read-only review returned the detail-sheet and moving-slot findings; both were fixed. The dock freeze has a RED-to-GREEN regression. Evidence and physical-device limits are recorded in `docs/native-direct-voice-2026-11-01.md`.
