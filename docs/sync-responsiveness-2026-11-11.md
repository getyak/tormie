# Sync responsiveness investigation

Date: November 11, 2026, Asia/Singapore. Status: candidate client fixes; this document does not claim a released iOS build or physical-device frame-rate acceptance.

## Scope and identity

The designated assistant account was verified against both the pinned service and the native account screen. A fresh aggregate-only API read counted 5,041 records. The investigation did not export notes, log original content, change account ownership, or request model/transcription work. Regression fixtures contain synthetic originals only.

Three requests for a one-record page took 339.5, 140.0 and 130.2 ms over the real HTTPS connection. These are individual observations, including transport overhead, not percentiles or rendering measurements. Network latency must not block typing or page animation.

## Confirmed causes and candidate fixes

### macOS

The native shell embeds a local Web client backed by the prototype's Node process. Its account poll previously sorted the entire record collection and synchronously serialized, replaced and hashed the entire workspace JSON even when the server returned no changes. Each warm poll also sent three workspace notifications. The server publication callback performed an additional save for account notifications that had already been committed. New captures passed through additional unconditional publications and saves.

The candidate skips warm empty cursor polls, publishes status only when it changes, and separates account notification from persistence. New captures retain one original/outbox commit before any Agent admission. Actual remote changes, conflict drafts and original request identities still persist. Account capability refresh has an independent owner-bound callback, preserving its freshness without using record broadcasts as a timer.

The macOS source lives on `codex/macos-sync-performance-20261111` (commit `1305374`), based on the existing local macOS prototype branch. It is intentionally separate from the iOS change. The editor also restores DOM selection only when it previously held focus; restoring an inactive editor range could steal focus from a reading region or result dialog during background updates. The Chromium and WebKit reading/focus regressions pass with that fix.

### iOS

`WorkspaceStore.state` combined records, messages, queues, the sync cursor and the writing draft inside one observed value. Reading `state.identity` or a computed collection subscribed views to the entire value. A cursor checkpoint, draft update, or incoming record could therefore invalidate the owner-scoped root, both pager hosts and unrelated reading collections. Filtering the primary conversation was also repeated during collection reads.

The candidate keeps the durable snapshot outside UI observation and publishes independent identity, records, primary-conversation messages, pending captures, pending messages and recovered drafts only when their values change. UI identity readers use that narrow identity projection. Message edits, reactions and conversation identity remain part of equality; disk schema and cursor commit ordering remain unchanged.

Eight synthetic Observation checks cover cursor commits, owner-root invalidation, draft typing, independent note/message changes, in-place message editing, primary conversation filtering and owner removal. Before the fix, four of the initial five collection checks failed. The added root and edit cases also pass on the candidate.

The follow-up also found avoidable work in the composer render path. Emoji button eligibility encoded the full source/media snapshot and hashed the session on every evaluation. Eligibility now uses the existing owner/activation checks without serialization. The exact byte-bound context is still prepared and revalidated for an explicit Emoji action, and changes invalidate an open palette. Routine UIKit input-tree inspection is limited to the opt-in QA metadata label; insertion still reads the current native selection and rejects marked text synchronously.

`bash apps/ios/test-composer-cost.sh --full-context` and `bash apps/ios/test-composer-cost.sh` compare 80 evaluations with a synthetic approximately 208 KB source and 26 KB draft. The full context measured p50 0.3865 ms / p95 0.8406 ms; eligibility measured p50 0.0025 ms / p95 0.0028 ms. Six checks compare eligibility with the full context across owner, activation, saving and media-preparation boundaries. This is a local computation benchmark, not a typing-latency or frame-rate result.

### First-navigation investigation

The earlier Agent-space entrance failure was traced to iOS's delayed **Save Password?** sheet, owned by `com.apple.SafariViewService`. A screenshot showed Agent space already presented behind it; an accessibility point lookup identified the separate system window. The app-only accessibility hierarchy had omitted that window. The runner now dismisses only this known synthetic credential offer and retains failures for unexpected alerts. The previous app, before the follow-up composer changes, passed all three functional flows after this harness correction.

The composer test also used an obsolete inline attachment toggle and assumed tapping a re-entered native field moved the caret to the end. It now exercises the actual **Add to message** sheet, requires the software keyboard before input or a subsequent paging action, inserts an Emoji, and checks the same exact draft across three page round trips. Known synthetic credential and Photos-denial prompts have explicit handlers; unexpected alerts fail instead of silently using XCTest's default dismissal. A text or page mismatch retains a screenshot and accessibility tree instead of being hidden by a retry.

Further runs exposed a real delay even with keyboard readiness: the immediate text value contained only `Sy`, the failure screenshot showed the first letter, and the later hierarchy contained the complete draft. A five-second sample of the exact synthetic app during first typing included `LiveRecordRow.body` in 908 of 3,999 main-thread stack observations while Conversation was visible. The neighboring record list was still doing substantial row-construction work. Removing its redundant per-row `.id(item.id)` leaves `ForEach` as the stable record-identity source. With that one additional change, the same five-second capture contained the row body in 4 of 3,995 observations, and all three strict functional flows passed. This is consistent with Apple's [List identity and on-demand row guidance](https://developer.apple.com/videos/play/wwdc2023/10160/); the exact redundant-ID effect is supported by this local before/after experiment, not asserted as an API guarantee.

The stack frequencies are not exclusive CPU percentages, frame times or a physical-device benchmark. Both apps used the same Debug whole-module build configuration on a host under substantial memory pressure. Earlier runs also lost an immediate swipe while the keyboard was beginning to open; the final functional flow checks keyboard readiness rather than classifying that transitional swipe as ordinary navigation. Rapid keyboard-transition gestures and Chinese marked-text input remain physical-device acceptance work.

### Real-service synthetic image acceptance

After a fresh server and native-account identity check, two independent native Swift-client sessions exercised the pinned test workspace over HTTPS. Four synthetic originals were retained for a later device pass: a 32×16 PNG, a 4032×3024 JPEG (14,584,640 bytes), a 3024×4032 HEIC and a 6000×4000 rotated JPEG. All originals downloaded in the second session with exact SHA-256 matches. Stable-ID upload/capture retries reused the original assets and record receipts. Downsampled viewing copies stayed within 1200 pixels, including portrait orientation. A four-attachment message retried with one stable message ID; all four originals and the message appeared in the peer changefeed. No model or transcription was requested. The runner requested logout for both temporary sessions at completion.

This pass used the actual native `ServiceClient`, upload, frozen request, preview decoder and changefeed code on macOS. It does not verify an iPhone photo picker, iOS memory pressure, simulator image rendering or cross-device foreground/background behavior. In particular, record cards currently choose the original asset and their automatic preview reader has an 8 MiB ceiling; the test's large original was validated through its explicit bounded viewing copy, not through that record-card path. Include that path in image acceptance before publication rather than treating transport success as complete photo UX acceptance.

## Reproducible macOS measurement

`node apps/macos-prototype/tests/measure-idle-sync.mjs [baseline-macos-prototype-directory]` runs 30 warm polls with 5,000 synthetic records and a 5,026,025-byte workspace cache. It never connects to an account or provider.

| Measure | Baseline | Candidate |
| --- | ---: | ---: |
| AccountSync cache writes | 30 | 0 |
| Workspace notifications | 90 | 0 |
| Local poll CPU/I/O p50 | 173.088 ms | 0.005 ms |
| Local poll CPU/I/O p95 | 540.558 ms | 1.197 ms |

The timing run occurred under substantial host load. It excludes the network, server publication callback and WebView rendering. The deterministic write/notification counts are the main evidence; the timings must not be presented as an App frame-rate gain.

## Repeatable acceptance

The existing disposable 5,000-note simulator fixture disables AI and uses a separate bundle/account. It deliberately skips its synthetic account's first-use guide through the actual API: imports do not count as a first interactive capture or automatically dismiss that guide. The runner handles both direct email forms and provider-enabled sign-in, and pregrants Photos permission only to its separate fixture bundle to keep system prompts outside the measured flows. First-permission acceptance remains separate.

The UI runner includes repeated Records → Conversation navigation, typing in the populated workspace, Emoji insertion, attachment presentation and draft retention across page round trips. Its name includes “DuringSync,” but the fixture does not guarantee that network catch-up is still in flight at the exact typing instant. Observation regressions separately exercise incoming-record and cursor invalidation deterministically. `TORMIE_UI_APP` selects an already-built `com.tormie.prototype` app for comparable runs; `--composer` selects the focused flow, and `TORMIE_UI_DERIVED_DATA` reuses an optional test build cache. The runner rejects the ordinary account app bundle.

Use separate passes for initial catch-up, warm idle, remote insertion while reading, typing while receiving changes, image-heavy capture, slow/offline transport, lost acknowledgement, reconnect and account replacement. Preserve exact original IDs/bytes, durable cursor ordering, drafts, selection and reading anchors. Functional completion alone is not a hitch measurement.

For a physical-device acceptance pass, use a Release build and Instruments' SwiftUI, Time Profiler and animation-hitch views on each focused interaction. Inspect main-thread stalls and image decoding separately from network time. Apple's [responsiveness guidance](https://developer.apple.com/documentation/xcode/improving-app-responsiveness) describes interaction and frame budgets; its [SwiftUI performance guide](https://developer.apple.com/documentation/xcode/understanding-and-improving-swiftui-performance) describes update causes and long body calculations. Set an explicit regression baseline from those runs before claiming a frame-rate improvement.

## Verification record

| Check | Observed result |
| --- | --- |
| Main candidate repository check | Passed |
| Main Node/server/Web/tooling suite on the isolated iOS branch | 471 passed, 1 skipped, 0 failed |
| Full native suite on the earlier Observation candidate | Completed through its final tag-scope tests, 0 failures; follow-up targeted checks are listed below |
| Native Observation regression | 8 passed |
| iOS simulator compilation | Follow-up candidate passed locally, Debug with whole-module compilation; earlier Observation candidate also built on Mac mini |
| macOS prototype suite | 167 passed, 0 failed, including Chromium/WebKit |
| macOS repository check | Passed |
| Synthetic fixture tests | 3 passed |
| Follow-up native Emoji / composer / Observation checks | 107 / 87 / 8 passed |
| Fast Emoji eligibility/context boundaries | 6 passed |
| 5,000-note simulator reading and interactive paging | Passed (38.352 s for the functional test, not an interaction latency) |
| Simulator Agent-space entrance and account settings | Passed (76.791 s for the full functional test) |
| Simulator typing / Emoji / attachment / three draft-preserving round trips | Passed (68.420 s for the full functional test) |
| Fresh standalone repeat of the same composer flow | Passed (70.678 s); no keystroke or page assertion retry |
| Real HTTPS native-client synthetic image pass | 4 originals hash-verified; stable retries, bounded viewing copies, four-attachment message and peer changefeed passed |
| Frame-rate / animation-hitch performance pass | Not accepted; Debug simulator sampling is not a Release device frame-rate result |

The earlier failures remain in the evidence archive. The follow-up full functional result is `lazy-rows-full-ui.log` with its `InteractionUI.xcresult`; the paired first-input samples are `input-sample.txt` and `lazy-rows-input-sample.txt`. Selected logs, synthetic screenshots and the credential-free image summary are retained outside Git under the task's local evidence directory. These results resolve the demonstrated eager-row work and establish functional completion of the tested simulator flows; they do not establish that all iOS jank is resolved.

Browser-only checks do not establish native macOS window or physical iPhone performance. No physical iPhone was detected on either Mac, and the owner said they cannot connect one at present. Physical-device image-heavy sync, large-original card previews, foreground/background recovery, weak-network responsiveness and Release frame traces remain acceptance gates. The owner's instruction is to publish only after those tests pass. Neither candidate branch has been distributed to the installed user apps; no release tag/upload or shared-service deployment was made as part of this investigation.
