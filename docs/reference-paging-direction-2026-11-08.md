# Reference and paging direction — November 8, 2026

Status: source correction with native host, UIKit delegate and production Simulator build verification. Actual gesture UI acceptance is deferred on the overloaded local host. Supersedes the trailing-Reference direction in [the November 6 record](native-reference-2026-11-06.md); that record's test counts remain historical.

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
- Focused synthetic UI: **zero cases executed**. The first QA build failed in the existing generator as described below. The corrected second QA build was deliberately interrupted before UI execution after the host reported a load average near 498 and roughly 23 GiB of swap use. No gesture UI pass is claimed.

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

## Evidence boundaries

Local checks use synthetic-only services and isolated QA namespaces. The shared-Mac coordination utilities documented by the older audit are absent on this workstation; local native commands ran serially. No pause marker was present. The local booted iPhone 17 Pro Simulator used iOS 26.4. Actual touch acceptance still needs the five selected methods on an available host: `test02HorizontalNavigation`, `test09CancelledRowReveal`, `test11CloseRowBeforePaging`, `test28PartialNativeReferenceStaysUnsent` and `test29FullNativeReferenceOncePreservesDraft`. Source snapshots, metadata and first failures remain outside Git. Physical-device feel/haptics, VoiceOver speech, actual RTL native rendering, service deployment and TestFlight distribution remain separate.
