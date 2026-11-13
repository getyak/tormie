# Configurable capture and direct voice entry

Delivery: [GET-396](https://linear.app/getyak/issue/GET-396/make-capture-buttons-configurable-and-start-voice-shortcuts-instantly), [PR #37](https://github.com/getyak/tormie/pull/37). Runtime source `56ce646653a37a727d195b3dbc68caf176cccf4f`, based on main `7409d8173f0e03bff611682fd2937ddf956cdb90`. Later evidence-only commits do not change this runtime.

## Implemented behavior

- The idle Records dock contains the three configured actions. Existing `write,voice,add` defaults and custom orders are retained. The extra floating keyboard button is removed, including during reading collapse; writing remains available in the workspace menu.
- Settings previews the three positions and offers direct action selection. Selecting an action already in another position swaps it, retaining unique choices.
- Text entry opens an editor with a quiet placeholder, viewport-based writing space, scrolling attachments/errors, a compact attachment menu and a clear Save action. Closing retains the existing owner-bound text draft.
- The workspace voice menu starts the foreground recorder directly. Explicit system voice routes start once when the scene is active, with a microphone permission request if needed. Existing-session links and the recording banner remain inspection actions. The existing background recording App Intent already starts directly and retains that behavior.
- Pending starts belong to their presenting request. Close/background cancels preparation, duplicate taps cannot overlap starts, and permission completion cannot revive a closed request. Once recording has started, closing its presentation does not stop audio. Account changes, explicit finish and audio interruptions retain their existing controls and original recovery.

## Verification

- Complete `apps/ios/test.sh`: passed on the runtime above. The first attempt lacked worktree dependencies and stopped at live-caption fixture readiness; reproducing it identified missing `jose`. The passing rerun reused the existing dependency installation only after verifying identical lock files.
- `apps/ios/test-system-capture.sh`: passed, including foreground/one-shot new-recording entry, existing-session inspection, active/preparing/finishing states, and saved-draft exclusion.
- Independent review: fixed a queued-start cancellation race, editor overflow and the remaining two-tap voice menu. Follow-up review also identified cancellation after recording had started; the final fix preserves active audio while cancelling only pending preparation. Final static review found no remaining important issue.
- Added `test23CaptureButtonsAndTextDraft` for the exact idle dock, closing/reopening a text draft, saving, customizing a position and the menu fallback. It has not been executed on Simulator.

- Final runtime application, system app layer, Widget/Live Activity and Share extension type checks: passed. Native UI test source type checking with the platform XCTest Swift overlay: passed. Type checking is not an application build or UI acceptance.

## Open gates

GitHub [native run 41982179614](https://github.com/getyak/tormie/actions/runs/41982179614) and [service/Web run 41982179665](https://github.com/getyak/tormie/actions/runs/41982179665) failed before jobs started. Both check annotations state that account payments failed or the spending limit needs to increase. These are infrastructure failures, not failed source assertions. No runner policy or billing settings were changed.

The existing host pause marker remains present. Heavy Simulator build and interaction acceptance are pending; no pause exception was invented. PR #37 stays draft and GET-396 stays In Progress with `need human`. Physical-device microphone permission, actual Shortcuts/Control Center entry, background/lock-screen behavior, VoiceOver and TestFlight distribution are unverified for this revision. No service deployment, provider call or release is part of this delivery.
