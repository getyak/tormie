# Native capture detail polish

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

**Goal:** Make direct recording and its stopped, unsent original feel like one short, clear flow. Preserve the owner's confirmed hold/release, tap/cancel and explicit-save semantics.

**Design:** Use the existing native tracking button and account-owned audio store. A held finger gets a release hint; a latched recording gets a tap-cancel hint. Apply a 16 pt return band to cancellation so boundary jitter cannot oscillate between outcomes. Start/cancel-arm feedback follows actual state. On completion show a short native review with local playback, one primary Save original action and a separately named transcription action. Recovery/history stays available without occupying the default review. Keep native editor dismissal and its already verified keyboard isolation.

## Tasks

- [x] Add and observe failing checks for hold recognition, release reset and cancellation boundary jitter. Implement the gesture feedback without delaying recorder start or moving its control.
- [x] Make the completed-original review compact, playable and accessible; retain explicit save/transcription, owner checks, pending retry and close recovery. Check small screens, expanded type and failures.
- [x] Build and run an isolated synthetic simulator host, repeat card dismissal and the capture loop, run native checks and repository checks, obtain a focused read-only review and record remaining device limits.

No service, deployment, private-record fixture or publication work is included. Continue in the suitable current checkout and preserve unrelated dirty work.

## Execution record

Completed in the existing checkout. Hold and cancel-band regressions were RED-to-GREEN. The separate reviewer found no blocking correctness issue; its local-retention copy suggestion was incorporated. Native checks, full simulator build and synthetic UI acceptance are recorded in `docs/native-capture-polish-2026-11-01.md`. Haptic and physical-device claims remain explicitly unverified.
