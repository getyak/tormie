# Native Reference — November 6, 2026

Historical verification record. The owner superseded the trailing direction on November 8; see [the leading-Reference correction](reference-paging-direction-2026-11-08.md). Counts below describe the original trailing implementation, not acceptance of the later correction.

Tracking: GET-410. Implementation, bounded local acceptance and reviewed PR CI completed. [PR #40](https://github.com/getyak/tormie/pull/40) merged as `9f77f9aab7e67bbb83dc0670b8e7f0377829e8f5`, with tested head `12ef495825db6007e2256851a3a0c83441b609e0`; GET-410 was read back Done. Deployment and distribution remain separate.

## Implemented behavior

- Notes rows use SwiftUI `.swipeActions(edge: .trailing, allowsFullSwipe: true)` with one non-destructive Reference action. UIKit owns reveal, full-swipe thresholds, reversal, animation and invocation.
- The direction observer prioritizes leftward horizontal card motion in LTR and rightward motion in RTL. Revealed rows retain either horizontal direction for native close/continuation. Each new touch reads actual native swipe state, rather than predicting it from an earlier direction.
- Closed rows restrict observer hit testing to the visible card bounds. List gutters remain available for native interactive paging. Weak references, dynamic per-attempt failure requirements and detach-on-reuse remain in place.
- The existing `WorkspaceStore.referenceRecord` preserves exact-version unsent context and typed text. No send, model/provider request or record mutation is added. Held-card/menu and named accessibility actions remain.
- The obsolete stateful direction helper, which inferred reveal from velocity and had no production callers, is removed. Production uses the pure policy with actual native state.

## Worker verification

Light host checks ran through `dev-ios-session`, respecting the shared machine lock. The first 30-second lock attempt timed out without compiling and is not feature-red evidence. The next attempt obtained the lock and produced **59 checks / 4 expected failures** for the old LTR direction and resampling assertions. After the direction/configuration change and RTL cases, the same core runner produced **62 checks / 0 failures**.

Synthetic evidence, including `core-red.log` and `core-green.log`, is retained in registered owner-private artifacts outside Git; no local account or artifact path is required to interpret this delivery record.

`git diff --check`, Python compilation of the audit generator and Node syntax validation of the synthetic fixture pass. A light Swift `-frontend -parse` check of the six changed Swift source/test files also passes through the shared iOS session; it is syntax validation, not an iOS type check/build. The subsequent root-owned checks below supersede the worker handoff status.

## Native regression coverage prepared

- Existing test 02 retains its before-release native pager movement assertion and final destination/canceled-transition checks, with card-free paging origins.
- Existing tests 09/11 exercise a short canceled trailing reveal and a revealed row's reverse close, with no reference invocation. Tests 12/13 retain return-to-latest, attachment and rapid-reversal checks, and add gutter paging/cancellation after cell recycling.
- New test 28 checks a partial native reveal, then explicit Reference; no reference event occurs before the tap, and the exact original/version remains inspectable as unsent context.
- New test 29 performs two separate full native swipes. Each must produce exactly one local selection, preserve a typed draft and reopen the same exact source. Synthetic service message/run/provider counts must remain unchanged.
- QA-only generator instrumentation records reference identity/version/revision without original or draft text. The isolated synthetic service exposes bounded read-only reference counters/source data for these assertions. Release service/client sources gain no telemetry.

The Task2 source snapshot contains 34 cases (32 existing plus two new); its four existing optional real-chat cases remain opt-in. Its reviewed CI gate required all 34 results, at least 30 passes, zero failures and no new optional skips. Later feature snapshots have their own larger required suites.

## Root-owned native acceptance

- Complete native host suite: **613 printed checks across 27 numbered groups, plus four named system/provenance suites**, all passed.
- Native UIKit delegate direction/reconfiguration suite: **9 passed**, including RTL policy. Production Simulator app build passed.
- `notes-ui1`: existing cases 02/09/11/12/13, **5 passed / 0 failed / 0 skipped**. Real pre-release pager movement, cancellation, reverse close, gutter paging and return-to-latest/attachment navigation remain asserted.
- `notes-ui2`: new cases 28/29, **2 passed / 0 failed / 0 skipped**. Partial reveal alone does not reference; tapping or each of two full swipes selects once, retains exact source/version and typed text, and leaves message/run/provider counts unchanged.
- `notes-ui3`: strengthened case 29, **1 passed / 0 failed / 0 skipped**. After each Source Done it additionally waits up to eight seconds for the exact draft and all three composer controls to be hittable, with Send enabled, before retaining the screenshots. No production change was needed for this capture-readiness check.
- The initial run supplied incorrect selectors for the two new cases, which therefore did not execute until `notes-ui2`. These are separate selected runs, not a single complete-suite pass. Case durations include setup, automation and source inspection; they are not latency measurements.
- `notes-ui5` against committed source `fb9b9a8558765b7ef0cd511db5c0744b23e8f077`: existing held-card/double-tap and image/reference controls (01/10), **2 passed / 0 failed / 0 skipped**. The preceding `notes-ui4` had malformed selectors and executed zero cases; it is retained but grants no pass credit. The full evidence now covers nine unique UI methods across separate selected runs.
- `npm run check` and the three CI-summary tests passed. The later reviewed [Check attempt 2](https://github.com/getyak/tormie/actions/runs/42110931466/attempts/2) and [Native attempt 2](https://github.com/getyak/tormie/actions/runs/42110931551/attempts/2) passed at the tested head before PR #40 merged. Earlier failed/default attempts remain distinct.

Evidence is retained outside Git in the registered artifacts, including summaries, source snapshots, events, build logs and screenshots. The first screenshot discrepancy is retained as evidence rather than overwritten.

Independent experience review assigns **97/100** to these tested LTR Simulator paths, using the original rubric: unsent/exact source and retained draft 35/35, partial/full/cancel behavior 25/25, paging coexistence 18/20 and visible readiness 19/20. The remaining deductions are narrow gutter discoverability (2) and the low-emphasis Reference label (1). This is a bounded reviewer judgment, not a measured population usability score or an overall physical-device/product score.

## Remaining evidence boundaries

These synthetic LTR iPhone 17 Pro / iOS 26.5 Simulator checks do not prove physical-device feel/haptics, VoiceOver rotor behavior, actual RTL native rendering, continuous same-touch out-and-back or edge-exit cancellation, broad speed/angle variation, small-screen/iPad/Dynamic Type behavior or long-duration cell-reuse stress. Dedicated media and held-card cases require their own current results. Real provider/service changes, deployment, TestFlight and physical-device acceptance are outside this slice.
