# Native trailing Reference

Historical direction design. The owner superseded the trailing-action choice on November 8 with [leading Reference and card-origin conversation paging](2026-11-08-reference-paging-direction-design.md). The original task's tradeoffs and verification plan below remain dated evidence.

Status: GET-410 implementation design, November 6, 2026. The task brief supplies the native trailing/full-swipe direction. The implementation details below are builder decisions; verification is recorded separately.

## Intent and boundaries

On Notes, a partial right-to-left swipe exposes Reference. Continuing a full native swipe invokes Reference once and opens the conversation with an unsent exact-version source. The existing `WorkspaceStore.referenceRecord` remains the only reference operation: preserve typed text, reuse the first context for the same cited version, and never fabricate a message, queue a send or start AI.

Keep original records, versions, media and task 1's local-save/recovery/feedback semantics unchanged. This is an iOS gesture change, with no service, provider, Web or distribution behavior change. A successful host check is not gesture acceptance.

## Approaches and choice

1. **Native trailing action, full swipe enabled — selected by the task brief.** SwiftUI owns reveal, threshold, reversal, animation and invocation. The existing direction observer only delays the pager for a matching row gesture. This fits native cancellation/accessibility and avoids another distance/state implementation.
2. **Retain leading, tap-only Reference.** It leaves leftward card drags available to page, but cannot provide the requested trailing full swipe.
3. **Translate the row and invoke a custom threshold.** It could reserve arbitrary distances for paging, but duplicates UIKit recognition, cancellation and accessibility, and is explicitly outside the task.

## Gesture ownership and paging tradeoff

Use `.swipeActions(edge: .trailing, allowsFullSwipe: true)` with one non-destructive Reference button. It calls the existing `onReference`, whose workspace route calls `store.referenceRecord` and changes page. Do not add a pan-end action, prediction of the full-swipe threshold, artificial haptics or a second invocation path.

For an unrevealed LTR row, deliberate leftward horizontal motion belongs to the native row action. In RTL it is rightward, matching SwiftUI's `layoutDirection` environment and semantic trailing edge. Propagate that environment to the UIKit direction observer. A revealed row retains either horizontal direction, allowing native close or continued reveal; snapshot actual `cell.configurationState.isSwiped` on every new touch. Do not infer reveal from a previous velocity decision.

The existing 1.5 horizontal-to-vertical ratio remains. Vertical, diagonal, stationary and nonfinite samples cannot claim row priority. The observer does not move content or choose whether a native action commits. It recognizes simultaneously with native row gestures and never with the pager. The pager's failure relationship stays dynamic through `shouldBeRequiredToFailBy`, limited to an active touched row, using weak cell/list/pager references and detaching on reuse/disappearance. Do not add persistent `require(toFail:)` links.

**Tradeoff:** a leftward drag beginning on an LTR card now deliberately references rather than pages. Horizontal paging remains available from non-card regions (the side gutters/top list spacer), menu/header navigation and conversation; it retains real UIKit movement before release, cancellation and rapid reversal. Tests must move paging origins, not weaken movement or destination assertions. Swiping an already revealed row closed must leave Notes selected before a separate gutter page gesture.

## Other entry points and boundary cases

- Keep the ellipsis/held-card Reference action and named VoiceOver action. No swipe is required to reference.
- Short/reversed drags cancel or close without a selection; a full swipe commits once. An intentional later reference of the same version can select again while retaining its original context.
- Preserve double-tap editing, full-text long press, image/audio buttons, vertical reading and return-to-latest navigation. Touches outside a card must not wait for its observer.
- A row moving offscreen/recycling must detach observers and must not leave failure relationships on the pager.
- Layout direction is semantic trailing. Physical right-to-left motion is the LTR interaction; RTL mirrors the action instead of hard-coding a contradictory edge. The workspace's two-page order is unchanged.

## Verification strategy

First change the pure direction tests to left-opening/right-yielding and both revealed directions, plus invalid/diagonal inputs and RTL. Run red before production changes. Update the UIKit delegate test so its wiring cannot silently invert the policy. Add UI coverage for partial reveal/button invocation, full swipe once, reversed/short cancellation, exact source, retained draft and unchanged service message/run/provider counts. QA-only source instrumentation counts reference selections without logging original text.

Keep existing tests 02/09/11/12/13 strong: card-free paging origins, native intermediate movement assertion, canceled transition, closed row and final page assertions. Root owns actual Simulator interaction, UIKit delegate execution, full native checks, independent review and CI. VoiceOver rotor/device feel and TestFlight remain separate evidence.

## First-party sources

- [SwiftUI swipeActions](https://developer.apple.com/documentation/swiftui/view/swipeactions(edge:allowsfullswipe:content:)): full swipe performs the first action; edge is semantic and defaults to trailing. Read November 6 via Apple's documentation JSON after the HTML/Markdown reader could not render the body.
- [UIKit dynamic gesture failure](https://developer.apple.com/documentation/uikit/uigesturerecognizerdelegate/gesturerecognizer(_:shouldberequiredtofailby:)): requirements are evaluated lazily for each attempt, including across view hierarchies.
- [SwiftUI LayoutDirection](https://developer.apple.com/documentation/swiftui/layoutdirection): environment direction follows locale or an explicit override and supports mirrored layout.
- [SwiftUI named accessibility actions](https://developer.apple.com/documentation/swiftui/view/accessibilityaction(named:_:)): preserve an explicitly named alternative to the touch gesture.
