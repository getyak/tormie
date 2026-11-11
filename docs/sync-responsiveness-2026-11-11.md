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

The UI runner now also includes checks for repeated Records → Conversation navigation, typing during catch-up, attachment expansion and draft retention across page round trips. These are acceptance gates, not an assertion that every flow passed. `TORMIE_UI_APP` can select an already-built `com.tormie.prototype` app for comparable runs. The runner rejects the ordinary account app bundle.

Use separate passes for initial catch-up, warm idle, remote insertion while reading, typing while receiving changes, image-heavy capture, slow/offline transport, lost acknowledgement, reconnect and account replacement. Preserve exact original IDs/bytes, durable cursor ordering, drafts, selection and reading anchors. Functional completion alone is not a hitch measurement.

For a physical-device acceptance pass, use a Release build and Instruments' SwiftUI, Time Profiler and animation-hitch views on each focused interaction. Inspect main-thread stalls and image decoding separately from network time. Apple's [responsiveness guidance](https://developer.apple.com/documentation/xcode/improving-app-responsiveness) describes interaction and frame budgets; its [SwiftUI performance guide](https://developer.apple.com/documentation/xcode/understanding-and-improving-swiftui-performance) describes update causes and long body calculations. Set an explicit regression baseline from those runs before claiming a frame-rate improvement.

## Verification record

| Check | Observed result |
| --- | --- |
| Main candidate repository check | Passed |
| Main Node/server/Web/tooling suite | 481 passed, 1 skipped, 0 failed |
| Native suite, including the new Observation checks | Completed through its final tag-scope tests, 0 failures |
| Native Observation regression | 8 passed |
| iOS simulator compilation | Passed locally and on Mac mini, Debug with whole-module compilation |
| macOS prototype suite | 167 passed, 0 failed, including Chromium/WebKit |
| macOS repository check | Passed |
| Synthetic fixture tests | 3 passed |
| 5,000-note simulator reading and interactive paging | Passed (38.334 s for the functional test, not an interaction latency) |
| Simulator Agent-space entrance after loading | Failed: the floating title existed but did not present its sheet; an attempted tap had no computed hit point |
| New simulator paging/composer flow | Failed before reaching typing: first transition to Conversation was not confirmed |
| Frame-rate / animation-hitch performance pass | Not accepted; functional entrance failures prevent treating a timing run as valid |

The named UI results are from `run.bnT7WD/InteractionUI.xcresult`. Earlier runs also exposed obsolete fixture login assumptions, an active first-use guide and a system Photos prompt; those preconditions were corrected separately. A later attempt to require a hittable header at startup still failed and was not kept as a substitute for the actual navigation checks. The initial entrance problem remains unresolved: do not describe this investigation as resolving all iOS jank. Compare the same focused flow on the affected physical build and inspect UI hit testing, initial layout and main-thread traces before another UI change.

Browser-only checks do not establish native macOS window or physical iPhone performance. Physical-device image-heavy sync, weak-network responsiveness and release-frame traces remain acceptance gates. Neither candidate branch has been distributed to the installed user apps, and the shared service was not deployed as part of this investigation.
