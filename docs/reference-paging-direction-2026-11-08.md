# Reference and paging direction — November 8, 2026

Status: merged after complete native/Phone/Watch acceptance on the managed Mac mini and published as internal TestFlight 0.1.20 / 1021. Earlier preparation failures and interruptions remain historical evidence below. Supersedes the trailing-Reference direction in [the November 6 record](native-reference-2026-11-06.md); that record's test counts remain historical.

## Cause and correction

The workspace places Notes before the conversation in its native horizontal pager. In the English/Chinese LTR layout, a leftward drag advances to the conversation. The November 6 change also assigned leftward card drags to a native trailing Reference action, with a row-priority gate that deliberately made the pager wait. Navigation therefore depended on narrow card-free gutters or explicit controls.

The owner requested rightward Reference. Notes now uses `.swipeActions(edge: .leading, allowsFullSwipe: true)` and the UIKit row gate uses the matching direction. A closed card's leftward drag can page interactively; a rightward partial drag reveals Reference and a full native swipe invokes it once. An already revealed row retains both horizontal directions for native continuation/close; a separate leftward gesture can then page.

The change retains semantic leading in RTL, menu/held-card/accessibility actions, exact-version unsent reference context, typed drafts and original bytes. Referencing does not send a message, start AI or request a provider. Chat's time/Reply gesture and return-to-Notes direction are unchanged.

## Verification

- Red: the updated native core direction cases produced **83 checks / 5 expected failures** on the unchanged production policy.
- Green: the corrected direction policy produced **83 checks / 0 failures**.
- Complete native host suite passed, including **960 printed checks across 37 numbered summaries**, plus the fixture/share checks outside those totals.
- UIKit delegate/control-ownership suite: **22 passed**. This includes the matching LTR/RTL row directions and unchanged chat control/scroll ownership.
- Production Simulator app build passed on the local Xcode 26.4 toolchain.
- Initial-workstation focused synthetic UI: **zero cases executed**. The first QA build failed in the existing generator as described below. The corrected second QA build was deliberately interrupted before UI execution after the host reported a load average near 498 and roughly 23 GiB of swap use. That initial attempt grants no gesture UI pass.

UI coverage keeps actual movement before release and final page/cancellation assertions. It adds card-origin paging alongside gutters and changes Reference reveal/full/cancel/reverse gestures to match the leading action. Existing exact source, retained draft and unchanged message/run/provider assertions remain.

The first QA build failed before executing any UI case: the existing generator inserted `QAMetrics.mark` directly before a same-line card tap body without a statement separator. The production app build had passed. A new synthetic generation/Swift-parser regression first reproduced that exact syntax failure, then passed after adding the separator. All **10 harness host tests** passed. Both the failed first phase and the resource-cancelled corrected phase are preserved outside Git. Only this invocation's QA build was interrupted; its own synthetic service was then cleaned up.

## Web/tooling evidence

`npm run check` passed. The first full `npm test -- --test-concurrency=1` run had **464 tests: 462 passed, 1 failed, 1 skipped**. Its unchanged `user_context_mismatch` browser case timed out waiting for Refresh; an independent isolated retry passed 1/1.

The full retry had **457 passed, 6 failed, 1 skipped**. All six failures were browser timeouts in unchanged Web/server paths:

| File under `tests/web/` | Failed scenario |
| --- | --- |
| `demo-refinement.test.cjs` | Undo/save recovery: click on the interpretation control |
| `onboarding.test.cjs` | Synthetic MCP connection: waiting for the tool result |
| `polish-integration.test.cjs` | Waiting for the record retry control |
| `prototype.test.cjs` | Reloading the page after preserving original whitespace/versions |
| `service.test.cjs` | Waiting for the full-note control |
| `service.test.cjs` | Three-second foreground peer-sync arrival |

The logs establish timeouts, not their cause. The later resource snapshot confirms a heavily overloaded host, but does not prove the cause of individual failures or dismiss MCP or sync behavior. No Web/server production code or test deadline was changed. The overall Web suite is not claimed green.

## Follow-up on the Mac mini

The unchanged executable source at `af0a774` passed the complete service/Web suite on the Mac mini: 464 tests, 462 passed and two explicit skips (local FFmpeg and unavailable private source), with no failures. This is a later successful run, not a reclassification of the earlier timeouts.

The first five-case native UI selection built and executed: cases 09, 11, 28 and 29 passed, preserving partial cancellation, close-before-page, exact unsent sources, repeated full Reference and drafts/no-dispatch assertions. Case 02 failed on its first card drag: recorded delivery began and cancelled at the same point, with no gate decision or pager travel. Its test helper now resolves the same card geometry into app-root coordinates before pressing; points, velocity, normal touch-up, pre-release movement and final-page assertions are unchanged.

The focused coordinate retry delivered the first drag normally, recorded intermediate pager movement before release and completed two forward/back cycles. It did not complete as a passing test: a separate `simctl` process explicitly requested shutdown of the selected Simulator, followed by SIGTERM of the test runner and QA app. Captured CoreSimulator/session diagnostics identify the shutdown request; its ultimate caller remains unknown. Neither timeout allowances nor production gesture recognition were changed for this interruption. A fresh complete native CI run remains required before release acceptance.

## Evidence boundaries

Checks use synthetic-only services and isolated QA namespaces. The original workstation lacked the shared-Mac coordination utilities; its native commands ran serially, no pause marker was present and its local iPhone 17 Pro Simulator used iOS 26.4. Follow-up Mac mini checks use the existing session guard and Primary iPhone. Four selected methods completed successfully there; case 02 completion and the full native release suite remain separate gates. Source snapshots, metadata and first failures remain outside Git. Physical-device feel/haptics, VoiceOver speech, actual RTL native rendering, service deployment and TestFlight distribution remain separate.

## Final merged acceptance

[Native attempt 2](https://github.com/getyak/tormie/actions/runs/42476945422/attempts/2) on accepted head `a78e568628c8cc9bc83c33a8bc2df34676fe57f7` completed all 13 native stages. Phone passed **40** cases with the same **four optional skips**, zero failures and no expected failures; Watch passed **4/4**. Case 02 completed in 46.395 seconds, including actual card-origin movement before release and final page assertions. Cases 09, 10, 11, 28 and 29 also passed. The earlier cancelled run remains an interruption, rather than being reclassified as a pass.

[Check attempt 4](https://github.com/getyak/tormie/actions/runs/42476945463/attempts/4) executed and passed the canonical suite (470/472, two explicit skips), exact resident host suite (274/275, one optional FFmpeg skip), all 209 browser cases and synthetic migration/recovery checks. These fresh full results supersede the pending release gates above while retaining the original failures and timeouts as historical evidence.

[PR #53](https://github.com/getyak/tormie/pull/53) merged as `c28062fad4e0ca7af5a482ba89e87b4020ab5899` with the identical accepted tree. Mac mini service activation and the signed **0.1.20 / 1021** internal TestFlight publication are independently verified in [the release record](testflight.md). A new merged-source Simulator build also passed fresh server/native identity, warm session reuse and relaunch. Physical-device touch/haptics, VoiceOver speech and actual RTL rendering remain separate acceptance work.
