# Native interaction audit

Status: main-agent audit started November 2 and continued November 3, 2026. Source changes and final acceptance are tracked by GET-366. This is not a TestFlight or physical-device acceptance record.

## Scope and method

The main agent designed and executed the [six-dimension plan](superpowers/plans/2026-11-02-ios-interaction-audit.md), investigated failures and retained the original runs. Implementation agents received only bounded, diagnosed fixes; separate read-only agents reviewed them. Main-agent retesting is the acceptance gate.

Baseline source: `fc94141`. The optimized QA app uses the real SwiftUI/UIKit workspace components with separate identity `com.tormie.qa.get366`. Its loopback service contains 5,001 explicitly synthetic records, 100 generated messages and a generated 3840×2160 image. A loopback-only synthetic provider exercises real message/run polling without a remote model or ASR call. Long Latin, CJK, emoji and a very large original are retained in the fixture; collapsed presentation stays bounded.

Authorized assistant-account email login and identity readback succeeded against the actual shared service. Only identity/count metadata was retained. Existing account content was not copied into fixtures, screenshots or provider requests; no existing live record was edited. All runtime screenshots and writes below use the isolated synthetic service.

## Findings and changes

### 1. Touch response

The card-level exclusive double/single tap recognizer intercepted Show More/Collapse. Warm observations routed explicit button taps through single-tap recognition approximately 352–354 ms after the application received touch-up; cold observations were slower. The button's pressed-state callback did not fire.

The exclusive recognizer now belongs to the original text. Expansion buttons, menus and image controls remain independent sibling controls. Six observed direct-button actions in the first repaired build took 0.7–1.2 ms after delivered touch-up, and button pressed state was observed. Text single tap still waits for the double-tap window; double tap opens the editor. These observations measure application event-to-action timing with QA instrumentation, not touch-to-photon latency or physical haptics.

### 2. Horizontal navigation and row actions

The row gate computed and discarded its direction-policy result, accepted every horizontal drag and forced the page pan to fail. A measured baseline left drag left native pager x at zero during 36 in-drag samples and navigated only after release. The gate now returns the actual direction decision and removes the end-only navigation callback. Native paging owns movement, cancellation and settlement.

An additional close-then-page regression found predicted row reveal state could remain stale when UIKit consumed a close outside the row observer. The next left drag was incorrectly treated as another close. The fix reads UIKit's public actual swiped state for each new touch. It retains closing priority for that touch without predicting the following gesture's state. Shared predicted-owner/reset bookkeeping is removed.

### 3. Keyboard, drafts and conversation position

The baseline and first repaired-build checks passed multiline input, reachable Send, interactive keyboard dismissal, full draft editing and relaunch restoration. A generated streaming reply plus 1.5-second delayed sync preserved an historical-message anchor within the test's eight-point tolerance. No keyboard/following-policy production change was justified by those results.

### 4. Long records

Explicit expansion/collapse, text double-tap editing, mixed-script previews, scrolling and xxxLarge presentation were exercised. Native host checks cover grapheme-bounded previews, original whitespace, timestamp/time-zone behavior and exact originals. Keep the existing single measured height update: adding a spring across every frame of full text layout would undo the bounded-layout design without evidence of a benefit.

### 5. Motion and haptics

Reduced Motion branches, repeated presentation/dismissal and enabled-button press routing were exercised. The host capture-policy checks cover tap/hold/release/cancel and the cancellation return band. The harness never starts the microphone. These checks establish control/trigger semantics only; actual vibration strength, finger feel and VoiceOver speech remain unverified.

### 6. Rendering and responsiveness

The optimized synthetic workload includes repeated deep forward/reverse scrolling, page transitions, cold/warm image presentation, growing replies and large text. A 15-second macOS CPU sample captured only the QA application's Simulator process successfully; its reported peak footprint was 238.8 MB. The sample includes SwiftUI/AttributeGraph update and layout work. This is a bounded sample, not a long-running memory-leak or battery claim, and it does not establish a source-level cause for every cold transition delay.

SwiftUI and Hitches Instruments explicitly refused Simulator recording. The broader Time Profiler attempt did not produce a usable trace. Neither is reported as successful profiling. The scoped CPU sample and QA event/pager observations remain the available evidence; physical-device frame/hitch and ProMotion acceptance are open.

## Test infrastructure and first failures

The optional [reproducible harness](../apps/ios/Tests/InteractionAudit/README.md) keeps source snapshots, session material, screenshots, event JSONL, CPU samples and xcresult bundles in a registered artifact directory outside Git. It selects the existing device and runs through `dev-ios-session`; builds and tests are serialized.

The first native baseline passed 319 Swift checks and three Python fixture checks. The first immediate expansion-label assertion failed; condition-based waiting showed the action was delayed rather than permanently unavailable. The explicit-button routing regression then failed on baseline and passed on repaired source.

Early composer assertions used identifiers overwritten by the outer SwiftUI page identifier. Inspecting the real accessibility tree established the correct labels, after which keyboard/draft and round-trip cases passed. A short-drag test accidentally specified fling velocity; the low-speed cancellation case is distinct. XCTest also reused an earlier loaded runner bundle; subsequent runs reinstall only this harness's runner and print their phase identity. These harness failures and reruns are separate from product failures.

## Final gate

Final native/UI check counts, independent review, PR, merge and remaining runtime gates are recorded when their exact runs complete. Pending work is not a passing result.

## Remaining acceptance

- Actual physical finger/haptic quality, VoiceOver speech, ProMotion frame delivery and physical-device Instruments traces.
- Hardware keyboard/IME, interrupted physical microphone paths and accessibility sizes beyond the inspected xxxLarge state.
- Sustained memory/battery measurements and attribution of every cold transition stall.
- TestFlight publication/installation and a deployed service revision. This task changes native source and test tooling; a source merge is not a new installed build.
