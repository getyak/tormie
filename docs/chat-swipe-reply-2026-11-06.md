# Chat time reveal and swipe to Reply — November 6

Linear: GET-411. Implementation follows the [approved intent and design](superpowers/specs/2026-11-06-chat-swipe-reply-design.md).

The native conversation now extends its existing leftward timestamp pan into one progressive interaction. A short drag exposes time; continuing reveals Reply and a prepared state. A normal prepared release attaches an unsent quote once. Retreat, cancellation, inactive selection, row reuse and account changes clear the sequence. Pending local and streaming messages can expose available time or `Time unavailable`, but cannot Reply. Saved messages with missing time retain the shortcut.

The metadata rail is an overlay anchored near the initiating touch. It does not increase a short bubble's height, and remains near a visible portion of a tall bubble. Time precedes the Reply cue. Natural scaled timestamp and Reply widths determine each stage's revealed space, with a compact `HH:mm` time and clipping confined to that space. The row's original horizontal-content exclusion and page-priority rules remain; playback sliders/buttons and their child views own their touches, while ordinary bubble text still supports swiping. Rightward workspace paging is still available. Reduce Motion removes release bounce. Existing menu and accessibility actions remain.

Menu, accessibility and swipe now share an account-bound operation. At actual invocation it verifies the canonical current service origin and signed-in user against the originating owner, rejects in-progress activation, resolves the current saved message and reads the current draft, preserves typed whitespace and attachments, and retains the original-message identity and author. A later deliberate Reply to the same message refocuses the composer without nesting the quote; terminal-sequence consumption prevents duplicate invocation from one gesture. Quoting itself performs no send or model request.

The local audit runner now rejects unknown or prefixed `--only` selectors before acquiring a device or preparing a build. It also reads the actual xcresult summary before reporting a pass: selected runs must execute and pass every unique requested method with no skips, failures or expected failures; the complete run retains the existing four optional real-provider cases. Zero-test success exits are rejected.

## Checks actually performed by the implementation worker

All iOS-related commands ran through `dev-ios-session run`; storage resources/audit were checked first. The latest worker log is `host-origin-final.log` in the registered GET-411 artifact directory; unchanged gesture-source typechecking is recorded in the earlier `host-final.log`. They record:

- Core behavior: **83 checks, 0 failures**.
- Owner-bound Reply: **19 checks, 0 failures**, including a current-origin change with the same session/cached owner, invalid service address, canonical host spelling and activation suspension.
- Existing Markdown preservation: **26 checks, 0 failures**.
- UIKit gesture sources and delegate regression source: Simulator-SDK **typecheck passed**; no delegate execution is claimed from this command.
- Audit runner host regressions: **9 tests passed**, including invalid selectors, zero/incomplete/skipped selections and failure summaries.
- `git diff --check`: passed at worker handoff.

The new behavior was preceded by executable assertion failures: seven core failures, four initial owner-helper failures, two additional refocus/account-transition failures, three current-origin/activation failures, three invalid-selector failures and six result-summary failures. The origin regression changes the store's active address while keeping the caller owner, session user and cached state unchanged; merely passing a different owner was not evidence for this boundary. Missing-API compilation diagnostics were recorded separately and are not presented as behavioral red evidence.

## Native and delivery boundaries

Two UI methods were added: `test30ChatTimeThenFullReplyPreservesDraft` and `test31LongChatReplyWithLargeTextAndReducedMotion`. They exercise delivered short/full drags, repeated independent full gestures, exact saved-message selection, retained draft, existing menu, large text/Reduce Motion and no synthetic service/model dispatch. The complete harness now contains 36 methods, including its existing four optional provider cases. QA-only instrumentation records numeric travel, prepared state, phase, touch location and selected message ID/revision; it does not record message/draft text.

## Root-owned native acceptance

Final production Simulator app build passed. The actual UIKit suite first reproduced three failures in 22 checks for slider/button touch ownership; the single control-ancestor guard then produced **22 passed**. The original direction/RTL-policy checks remained intact.

- `reply-ui1`: 3 passed, 1 failed, 0 skipped. The draft test's setup assumed a trailing caret and retained an earlier synthetic tail; its exact-body assertion correctly failed. Retained mid-drag pictures also exposed clipped time text. Both issues were corrected before acceptance; this run is not a pass claim.
- `reply-ui2`: keyboard/history and both new Reply methods (03/30/31), **3 passed / 0 failed / 0 skipped**. Native Select All now establishes and restores the precise draft; the original exact-body, once-per-gesture, correct saved ID, focus and unchanged message/run/provider assertions remain.
- `reply-ui3`: methods 30/31, **2 passed / 0 failed / 0 skipped**. A 56 pt delivered short drag produces raw travel 46, fully reveals time, remains below Reply discovery at 64 and creates no quote. Normal and larger-text/Reduce Motion mid-drag pictures show complete HH:mm before Reply. Repeated full gestures prepare one unsent quote each and retain the exact body.
- `reply-ui3-navigation`: **1 passed / 0 failed / 0 skipped** for native horizontal navigation (02). It reuses the already compiled UI3 app/test bundle with `test-without-building`; all retained source and binary SHA-256 values are unchanged before/after. A fresh isolated synthetic fixture is used. Its embedded screenshot/event phase is UI3, with a separate result bundle and explicit build-reuse receipt. It is not another full build or a complete suite pass.
- `npm run check`, three shared-CI summary tests, the 83 core/19 owner-Reply/26 Markdown checks and nine audit-runner regressions passed. CI expects all 36 methods, at least 32 passes and only the four existing optional provider cases.

Evidence is retained at `/private/tmp/ai-test-GET-411-native-reply.1Fceso`, including original failures, source snapshots, result summaries, actual event timelines, pictures and the cached-navigation SHA receipt. These selected runs are not a complete integrated-CI pass. Current-head CI, merge and distribution remain separate gates.

Same-touch native out-and-back motion is not delivered by the existing public XCTest single-segment drag helper. Pure-policy reversal and cancellation are covered; actual same-touch native reversal remains a separate observation gate. Physical-device touch feel, VoiceOver, hardware haptics and TestFlight acceptance are not established by host checks or Simulator evidence. No experience score is claimed by the author.

The first bounded Simulator phase recorded three passes and one failure. The failure was an invalid test setup: caret-relative deletion left an earlier multiline draft tail; the corrected setup and cleanup use native Select All and assert the entire replacement body before the gesture. Its mid-drag screenshots also exposed clipped normal/large timestamps, prompting natural label measurement and explicit 24-hour formatting. A separate UIKit run recorded 22 cases with three intended failures for slider, slider-child and button-child ownership before adding the control gate. Final native execution and fresh screenshots of these corrections remain the parent's next verification step; previous screenshots and failures are retained.

Independent final source review reports zero unresolved confirmed P0/P1. The same fixed experience rubric assigns **96/100** to the tested synthetic Simulator paths: readable stages24/25, gesture outcomes23/25, exact quote/draft/no dispatch25/25, coexistence14/15 and larger text/Reduce Motion/menu/focus10/10. Deductions remain for icon-only discovery (1), missing actual same-touch reversal/system cancellation (2), and missing complete finger-driven nested-code/playback seeking coverage (1). UIKit ownership tests support those boundaries but do not replace full interactions. This is a bounded reviewer judgment, not a measured product-wide usability result.

## Integrated CI follow-up

The actual native CI job at `f462af5` [failed](https://github.com/getyak/tormie/actions/runs/42126082044/job/127604909923): 36 Phone cases produced 31 passes, four optional skips and one failure; Watch did not run. The large-text Reply case stopped during startup while waiting for the original first record fixture. An earlier capture can push that old fixture outside the realized List cells at accessibility text sizes. The QA-only correction lets this chat case require a loaded current record card and a settled Records page; other launches keep the first-fixture check. All Reply, exact saved-ID, draft and no-dispatch assertions remain.

The fresh `ci31-regression-ui2` phase then executed test27 followed by test31 against the same synthetic fixture: **2 passed, 0 skipped, 0 failed**, confirmed by xcresult (41.181 and 19.379 seconds respectively). The original failed CI evidence and both earlier attempts that stopped before Xcode remain retained. This selected Simulator regression does not complete the new head's gate: the full current-head Phone suite still requires all 36 cases, at least 32 passes and at most the four existing optional skips, followed by all four Watch cases. Actual current-head CI remains pending.

## Native selection setup follow-up

A native edit menu can represent a selected word: Cut and Copy are available while Select All is absent. The QA draft helper now uses a bounded caret recovery at one fixed physical window point, then requires the real Select All action before replacement or Delete. It checks the original UTF-8 bytes throughout menu recovery and verifies both the final String and its Data UTF-8 bytes. Ordinary selection preparation has one eight-second budget; the optional forced-word witness has its own bounded setup before the selection budget. Earlier selection failures remain retained.

The byte-identical helper was exercised in the separate Emoji `emoji-ui7` synthetic Simulator scope: cases 37/38/39 **3 passed, 0 skipped, 0 failed, 0 expected failures**. Case38 forced a partial 0:9 word selection, recovered the caret by tap/press at the same point, used native Select All and Delete, and passed the exact String/UTF-8 postcondition. This supports the shared setup helper, not a new execution of the Reply cases. The current-head Task3 gate remains pending: all 36 Phone cases, at least 32 passes with at most four optional skips, then all four Watch cases.
