# Native Reference Implementation Plan

> **For agentic workers:** Execute this bounded slice in the existing assigned worktree. Root owns review, Simulator control, CI and commit; do not delegate or commit from this worker.

**Goal:** Expose Reference with a native trailing partial swipe and invoke it once with a native full swipe.

**Architecture:** Keep SwiftUI List swipe actions and the existing exact-version store reference path. Reverse the direction-only UIKit observer, mirror it with the SwiftUI layout environment, and retain dynamic pager failure relationships.

**Tech Stack:** SwiftUI, UIKit, Swift host checks, XCTest UI harness.

**Spec:** `docs/superpowers/specs/2026-11-06-native-reference-design.md`.

## Global Constraints

- Preserve task 1's durable capture, per-capture feedback and recovery changes.
- No service/provider/send side effect from Reference; preserve typed draft and exact cited version.
- No custom row translation or full-swipe threshold; no permanent pager-to-cell failure requirements.
- Worker runs only light host checks through `dev-ios-session`; root owns Simulator and full native checks.

## Review Focus

- Reversed/short gesture cancels without creating unsent context.
- Revealed rows close without changing page, including RTL direction.
- Paging from non-card space moves before release and settles/cancels correctly.
- A full swipe selects once, preserves the draft/source and does not send or start AI.
- Recycled cells, media buttons, double tap, held-card actions and accessible alternatives retain their existing behavior.

### Task 1: Native gesture policy and Reference delivery

**Files:** `InteractionCore.swift`, `RecordSwipePriority.swift`, `LiveWorkspace.swift`, `Tests/CoreTests.swift`, `Tests/SwipePriorityTests.swift` under `apps/ios/`.

**Interfaces:** `RecordSwipeDirection.prioritizesRow(x:y:revealed:rightToLeft:) -> Bool`; `SwipePriorityView.configure(recordID:isActive:rightToLeft:onHold:)`; existing `WorkspaceStore.referenceRecord(_:)` remains unchanged.

- [x] Write direction tests for LTR/RTL opening, revealed closing, vertical/diagonal/nonfinite rejection, and resampling without manufactured reveal state. Update UIKit delegate checks.
- [x] Run `dev-ios-session run -- <light swiftc/core command>` and retain the expected direction failures (59 checks / 4 expected failures; RTL cases added before production).
- [x] Change native action to trailing/full swipe; pass environment direction into the UIKit gate; retain actual reveal snapshot and dynamic lifecycle behavior.
- [x] Rerun light core checks (62 checks / 0 failures).
- [x] Root completed native gesture checks, the full host suite, production Simulator build and independent review; actual results are recorded in the delivery document.

### Task 2: Native interaction regression and handoff

**Files:** `apps/ios/Tests/InteractionAudit/{UITests.swift,run.py,service.mjs}`, `docs/native-reference-2026-11-06.md`, `.superpowers/sdd/2026-11-06-offline-and-chat/task-2-report.md`.

- [x] Move existing paging drags to card-free origins while preserving movement/cancellation/destination assertions.
- [x] Add partial reveal, full swipe once, reversed and short cancellation UI cases; prepare exact unsent source/version, retained typed draft and unchanged message/run/provider count assertions using synthetic-only QA helpers.
- [x] Preserve long-press, double-tap, media and attachment/return-to-latest cases. Tell root the UI case count for CI summary ownership (34 total; +2).
- [x] Run syntax/diff checks; document actual red/green results and remaining Simulator/device/provider/distribution boundaries.
- [x] Root completed native UI acceptance, recorded failures and fixes, passed reviewed CI, merged PR #40 at `9f77f9aab7e67bbb83dc0670b8e7f0377829e8f5` and read back GET-410 Done. Actual RTL rendering and physical/VoiceOver evidence remain separate.
