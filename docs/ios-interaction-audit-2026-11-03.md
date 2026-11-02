# Native interaction audit

Status: main-agent source and Simulator acceptance completed November 3, 2026, after starting November 2. Delivery is tracked by [GET-366](https://linear.app/getyak/issue/GET-366/improve-ios-touch-response-and-interaction-smoothness) and [PR #12](https://github.com/getyak/tormie/pull/12). This is not a TestFlight or physical-device acceptance record.

## Scope and method

The main agent designed and executed the [six-dimension plan](superpowers/plans/2026-11-02-ios-interaction-audit.md), investigated failures and retained the original runs. Implementation agents received only bounded, diagnosed fixes; separate read-only agents reviewed them. Main-agent retesting is the acceptance gate.

Baseline source: `fc94141`. The optimized QA app uses the real SwiftUI/UIKit workspace components with separate identity `com.tormie.qa.get366`. Its loopback service contains 5,001 explicitly synthetic records, 100 generated messages and a generated 3840×2160 image. A loopback-only synthetic provider exercises real message/run polling without a remote model or ASR call. Long Latin, CJK, emoji and a very large original are retained in the fixture; collapsed presentation stays bounded.

Authorized assistant-account email login and identity readback succeeded against the actual shared service. Only identity/count metadata was retained. Existing account content was not copied into fixtures, screenshots or provider requests; no existing live record was edited. All runtime screenshots and writes below use the isolated synthetic service.

## Findings and changes

### 1. Touch response

The card-level exclusive double/single tap recognizer intercepted Show More/Collapse. Warm observations routed explicit button taps through single-tap recognition approximately 352–354 ms after the application received touch-up; cold observations were slower. The button's pressed-state callback did not fire.

The exclusive recognizer now belongs to the original text. Expansion buttons, menus and image controls remain independent sibling controls. The latest six direct-button samples took 0.64–1.14 ms after delivered touch-up, with pressed state observed. Four warm baseline button samples were 352.6–353.6 ms; the first two were 746.5 and 1216.6 ms. Text single tap still waits for the double-tap window; double tap opens the editor. These observations measure application event-to-action timing with QA instrumentation, not touch-to-photon latency or physical haptics.

### 2. Horizontal navigation and row actions

The row gate computed and discarded its direction-policy result, accepted every horizontal drag and forced the page pan to fail. A measured baseline left drag left native pager x at zero during 36 in-drag samples and navigated only after release. The gate now returns the actual direction decision and removes the end-only navigation callback. Native paging owns movement, cancellation and settlement.

An additional close-then-page regression found predicted row reveal state could remain stale when UIKit consumed a close outside the row observer. The next left drag was incorrectly treated as another close. Reading actual state alone was insufficient when the touch never reached the observer. The final gate observes the corresponding List scroll view and accepts only touches inside its bound row, then snapshots UIKit's [actual swiped state](https://developer.apple.com/documentation/uikit/uicellconfigurationstate-swift.struct/isswiped) for that touch. Shared predicted-owner/reset bookkeeping is removed. The final close-then-page case passed.

The strengthened during-drag regression fails on `fc94141` and passes on the final source. The final first-drag capture contained six frame observations, one with an intermediate x=3.33 points before touch-up. That proves the pager entered native tracking before release; sparse callbacks do not establish smooth hardware frame delivery.

### 3. Keyboard, drafts and conversation position

The baseline and first repaired-build checks passed multiline input, reachable Send, interactive keyboard dismissal, full draft editing and relaunch restoration. A generated streaming reply plus 1.5-second delayed sync preserved an historical-message anchor within the test's eight-point tolerance. No keyboard/following-policy production change was justified by those results.

### 4. Long records

Explicit expansion/collapse, text double-tap editing, mixed-script previews, scrolling and xxxLarge presentation were exercised. Native host checks cover grapheme-bounded previews, original whitespace, timestamp/time-zone behavior and exact originals. Keep the existing single measured height update: adding a spring across every frame of full text layout would undo the bounded-layout design without evidence of a benefit.

### 5. Motion and haptics

Reduced Motion branches, repeated presentation/dismissal and enabled-button press routing were exercised. The host capture-policy checks cover tap/hold/release/cancel and the cancellation return band. The harness never starts the microphone. These checks establish control/trigger semantics only; actual vibration strength, finger feel and VoiceOver speech remain unverified.

### 6. Rendering and responsiveness

The optimized synthetic workload includes repeated deep forward/reverse scrolling, page transitions, cold/warm image presentation, growing replies and large text. A 15-second macOS CPU sample captured only the QA application's Simulator process successfully at source `8bb8c29`; its reported peak footprint was 238.8M. The sample includes SwiftUI/AttributeGraph update and layout work. It predates the final row-observation refinement, is not a final-build or long-running memory-leak/battery measurement, and does not establish a source-level cause for every cold transition delay.

SwiftUI and Hitches Instruments explicitly refused Simulator recording. The broader Time Profiler attempt did not produce a usable trace. Neither is reported as successful profiling. The scoped CPU sample and QA event/pager observations remain the available evidence; physical-device frame/hitch and ProMotion acceptance are open.

## Test infrastructure and first failures

The optional [reproducible harness](../apps/ios/Tests/InteractionAudit/README.md) keeps source snapshots, session material, screenshots, event JSONL, CPU samples and xcresult bundles in a registered artifact directory outside Git. It selects the existing device and runs through `dev-ios-session`; builds and tests are serialized.

The first native baseline passed 319 Swift checks and three Python fixture checks. The first immediate expansion-label assertion failed; condition-based waiting showed the action was delayed rather than permanently unavailable. The explicit-button routing regression then failed on baseline and passed on repaired source.

Early composer assertions used identifiers overwritten by the outer SwiftUI page identifier. Inspecting the real accessibility tree established the correct labels, after which keyboard/draft and round-trip cases passed. A short-drag test accidentally specified fling velocity; the low-speed cancellation case is distinct. XCTest also reused an earlier loaded runner bundle; subsequent runs reinstall only this harness's runner and print their phase identity. A host-runner test first failed on macOS `/var` versus `/private/var` normalization; the corrected canonical-path assertion passed. These harness failures and reruns are separate from product failures.

Whole-branch review identified three QA issues: broad Instruments process selection, possible same-phase evidence overwrite and an insufficient release-only navigation oracle. The fixes attach only to the verified QA executable, reserve phases before any preparation/write and assert an intermediate pager offset before touch-up. Scoped re-review found no remaining actionable source issue.

Repository CI also exposed Web navigation races. The first consumed-media-state fix passed its deterministic duplicate-notification regression, but a later documentation-only CI run reproduced two real viewport cases. Event capture showed that a trusted resize round trip can be coalesced back to the original dimensions; it must still close a drawer opened earlier. Separately, the navigation test helper sometimes saw a stale desktop sidebar and never performed the intended compact Open action. The final production fix compares native event creation time with the last explicit open intent; the helper uses the CSS-visible compact toggle and its expanded state. Afterward, the complete layout/card files passed 14/14 and two bounded 12-iteration real-viewport experiments reported no failures. The earlier green run is retained as a single result, not proof that the first fix was complete. This is a separate CI repair, not an iOS performance measurement.

## Final gate

| Gate | Observed result |
| --- | --- |
| Latest optimized UI acceptance | 11/11 passed, phase `verified`, source snapshot `971edce` on the existing iPhone 17 Pro / iOS 26.5 Simulator |
| Button interaction regression | Baseline red; latest source green, with event routing/timing observations above |
| In-drag pagination regression | Baseline `fc94141` red; latest source green |
| Native host checks | 319 Swift checks and three fixture-server Python checks passed in the final run |
| Standard Simulator build | `npm run build:ios` passed (arm64) |
| Release-distribution policy | 3/3 host tests passed; no upload was performed |
| QA host evidence/process boundaries | 3/3 passed after the canonical-path test correction |
| Local Web layout/card regression files | 14/14 passed using the already-cached full Chromium 1248; two real-viewport experiments completed 12 iterations each without failure; no browser download |
| Repository checks | `npm run check`, syntax and diff checks passed |
| Historical full Web/service CI at `a93a99d` | 289 tests: 288 passed, one skipped, zero failed; subsequent `e0d2478` failed two viewport cases, both retained and investigated; post-fix merge gating is recorded in the PR |
| Independent reviews | Three implementation reviews plus whole-branch review and scoped fix re-review; all actionable findings addressed |

Subsequent Web-only CI repairs and acceptance-report edits do not change the tested Swift components. Latest merge/CI status is available in [PR #12](https://github.com/getyak/tormie/pull/12). A later passing CI is not used to erase an earlier failure.

## Remaining acceptance

- Actual physical finger/haptic quality, VoiceOver speech, ProMotion frame delivery and physical-device Instruments traces.
- Hardware keyboard/IME, interrupted physical microphone paths and accessibility sizes beyond the inspected xxxLarge state.
- Image-only and exact 400-grapheme-boundary visual cases, fully expanded very-large-original timing and every Reduced Motion transition; host invariants and mixed-image UI checks do not replace those specific runtime cases.
- Sustained memory/battery measurements and attribution of every cold transition stall.
- TestFlight publication/installation and a deployed service revision. This task changes native source and test tooling; a source merge is not a new installed build.
