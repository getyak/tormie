# Focused voice capture and record actions

GET-386 is implemented in [PR #26](https://github.com/getyak/tormie/pull/26). Serial local acceptance passed on source `24f97804bc4cd699dced4508d383821a05714d05`. Hosted CI remains blocked by the GitHub account billing/spending gate. No merge, service activation or TestFlight publication is claimed.

## Behavior

The bottom dock and both voice sheets share one native Liquid Glass recorder with an opaque reduced-transparency fallback. A tapered history of measured microphone power, a quiet timer and visible live words provide feedback. Send and Cancel stay outside scrolling content and stack at accessibility text sizes. New live-text preferences default on; explicit opt-out remains respected. The control identifies Doubao streaming. Recognition keeps the existing bilingual model. Retrying live text preserves words from the previous stream; original audio remains independent of live text and final transcription.

Saved cards and conversation audio attachments show recognized text above a compact player with seeking, duration, loading and error states. There is no Transcript heading or disclosure. Original/version inspection retains provenance. Saved transcription retries share progress, failure and a stable request identity across row and focused views, scoped to the account and exact source version. Unavailable transcription also produces a visible retry state without issuing an HTTP request. Late replies after account changes are rejected.

Holding the card, including its timestamp or padding, lifts it over the workspace; the ellipsis opens the same surface. Full text scrolls independently of Share, Copy, Edit, Reference and Original actions, with no Show More inside the focused card. Background input and accessibility are suspended. Close, outside tap and accessibility escape dismiss it; identity, navigation and scene changes release focus. Workspace-owned system sharing retains an exported audio file until the activity controller finishes or cancels, then cleans it. Opening system choices does not send a message.

## Interaction fixes found during acceptance

The original SwiftUI priority hold could interpret a short tap as a hold when touch-up delivery was delayed, and could cancel a page drag. A cell-owned UIKit long-press recognizer now coordinates with the existing row bridge, rejects list dragging/deceleration and revealed swipe actions, and detaches on reuse. Existing taps, double taps, row actions and direct controls retain their routing.

Full acceptance also reproduced intermittent conversation layout stalls on keyboard changes and Return to latest. Same-case CPU samples showed SwiftUI transaction flushing and lazy-stack placement; removing repeated viewport requests alone did not resolve every case. Conversation messages now use independent native List rows with stable IDs, explicit button styles and the existing Reader-based history/follow policy. One-shot sentinel positioning replaces the persistent scroll target, and the hidden page no longer requests initial bottom convergence. Native rows retain virtualization.

Bottom corrections coalesce after real content/viewport updates and cancel on contact, deactivation or changed interaction revision. Content corrections retain their obligation when cached geometry still describes old rows; viewport-only requests keep their gap check. A request-unique synthetic completion and subsequent native viewport probes verify the new reply, without confusing an older response or pre-send geometry. The latest row’s measured height also requests a guarded correction after native row measurement. Targeted history, repeated-keyboard and fresh-reply checks passed on `24f9780`.

## Verification

The owner explicitly authorized this serial local build/Simulator exception while retaining the incident-owned global pause. Its SHA-256 before and after each batch is recorded. The existing Primary iPhone was borrowed and is left running. All service data, media, live words and recorder meter presentation fixtures are synthetic. The recorder fixture opens no microphone or ASR connection.

Final local source: `24f97804bc4cd699dced4508d383821a05714d05`.

- `npm run check`: passed.
- Full `bash apps/ios/test.sh`: passed, including 50 interaction-core, 16 live-caption, 7 caption-audio, 3 live-caption protocol and 15 saved-voice retry checks. The protocol/retry fixtures use loopback services, without a real provider.
- `bash apps/ios/build.sh`: passed for the iOS Simulator application.
- `bash apps/ios/verify-extensions.sh`: passed for the embedded application, Share extension and Widgets.
- Optimized Release Simulator interaction suite, phase `acceptance-o`: **21 passed, 0 failures**, including long holds, metadata holds, full/Unicode/100,000+ character text, system sharing, independent actions, tap/double-tap/button routing, paging/swipe cancellation, accessibility size/reduced motion, synthetic light/dark recorder, recovered audio playback, repeated keyboard dismissal, paused historical reading and request-correlated reply following. The native conversation viewport is measured after that unique reply completes.
- Audit-runner boundary tests: 5 passed. They cover preserving the pause, reserving failed evidence phases, source-revision isolation and exact process ownership.
- Independent source review led to fixes for retry ownership, live-text continuation, exported-audio lifetime and test correlation. The latest reviewed production and QA changes have no confirmed P0/P1/P2 finding.

Unique logs, screenshots, source snapshots, CPU samples, failed attempts and xcresults are retained in the task evidence archive. Early full-suite failures remain separate from later passing targeted checks; no failed phase is overwritten. The acceptance-b sample was taken after a later test launched and is not evidence of its original hang. The acceptance-e keyboard and acceptance-h repeated-keyboard samples target their actual failing cases. The unsuccessful scrolling-i/j and native-rows-l attempts are retained, including the measured post-reply gap before its correction; acceptance-k also retains the later intermittent gap that led to observing actual row height.

Physical microphone/ASR quality, device touch feel, VoiceOver, haptics and frame pacing remain unverified. Simulator and loopback evidence do not establish those properties or service deployment readiness.

## Hosted gate and delivery

For source `24f9780`, [service/Web CI](https://github.com/getyak/tormie/actions/runs/41799417833) and [native interaction CI](https://github.com/getyak/tormie/actions/runs/41799418266) were rejected before executing their jobs. The annotations report failed recent account payments or a spending limit that needs increasing. Billing, branch protection and check status were not changed.

GET-386 remains In Progress with need human for that external gate. Latest applicable hosted checks must pass before merging; local acceptance does not replace them. No private account, resident service, DNS, distribution or TestFlight action was performed.

## Design references

- [Design choices and boundaries](superpowers/specs/2026-11-04-voice-focus-design.md)
- [Implementation plan](superpowers/plans/2026-11-04-voice-focus.md)
- Apple API reference: [ScrollViewReader](https://developer.apple.com/documentation/swiftui/scrollviewreader), [List](https://developer.apple.com/documentation/swiftui/list).
- Apple guidance: [custom Liquid Glass](https://developer.apple.com/documentation/SwiftUI/Applying-Liquid-Glass-to-custom-views), [context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus).
