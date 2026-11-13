# Native chat refinement — November 4, 2026

Status: PR #27 is merged. The combined native implementation and integration corrections are available in internal TestFlight **0.1.13 / 1014**, independently verified as VALID and IN_BETA_TESTING in Private Preview. The G/H score below remains scoped to its inspected source; the final merged-source acceptance and publication are recorded in [the release record](testflight.md). No physical-device or service-deployment acceptance is claimed.

## Resulting behavior

Sent messages use pale sage right-aligned bubbles; Tormie replies use white bordered bubbles with consistent authorship. Opaque reading edges behind the header and composer prevent underlying text from showing through the controls. The empty state stays brief, and the separate Latest shelf appears only while browsing sufficiently far back in a nonempty conversation.

Pending and acknowledged sends share a normalized timeline identity. A responding reply and its completed message retain the same row, position and `AssistantMarkdown` view path. Concurrent replies remain beside the message that started them. Reply completion waits for authoritative message content before removing the partial. Sync pages and Refresh reconcile both active runs and interrupted partials before admitting a completed message, including when message and terminal-run events occupy different pages. Account-generation checks prevent a delayed request from using the next account's run IDs. Watching starts before an acknowledgment disk checkpoint can block it.

A failed final fetch retains readable partial content and exposes Check reply. A terminal model failure remains visible even if no partial text arrived. Edit message text restores only the original text into the composer, preserving a newer draft; it does not resend or copy media/source attachments.

Quote reply adds a removable excerpt above the composer. Both compact and expanded editors edit only the typed body. The visible quotation and conversation-local original link travel as ordinary Markdown through existing durable drafts and message APIs; selection never sends. Quotes are limited to 600 Unicode characters, with an explicit ellipsis, and never mutate the original. Previews omit Markdown control symbols. Opening a saved quote scrolls to its loaded message or opens its retained excerpt with an honest availability label.

Parsed Markdown is cached within bounded process memory. Network messages, incremental replies and the most recent 60 cached assistant messages are prepared off the UI actor before presentation. Incremental parsing keeps the previous structured document instead of flashing raw Markdown. Headings, inline code, task states, nested lists, quotes, horizontal rules, code copying and horizontally aligned table columns remain native. Small list markers, code labels, timestamps and the input placeholder use readable muted colors. Headings and table headers expose accessibility header traits. No remote image or HTML execution is added.

The conversation uses a native List and a small UIKit scroll observer without replacing its delegate. Geometry observations are coalesced; SwiftUI does not observe every drag frame. Genuine pan gestures pause following and dismiss the keyboard. Bottom corrections use the actual native viewport/insets only when following is permitted, are merged into one pending task, and are cancelled on history interaction, navigation or disappearance. Source navigation and initial fallback use ScrollViewReader. KVO, gesture targets and pending idle work are disconnected when the conversation disappears. The pager no longer forces both hosted pages through synchronous layout on every height change. These remedies were inspected in Simulator recordings; they are not hardware frame-pacing measurements.

## Local verification

- `npm run check`: passed.
- The complete package test suite, run with `--test-concurrency=1`: 324 passed, 1 skipped, 0 failed. This uses the same test paths as `npm test` while limiting shared-host load.
- Full native host suite: passed, including 25 Markdown, 6 timeline and 13 reply-handoff regressions. Handoff coverage includes split sync pages, interrupted recovery through Sync/Refresh, final-fetch HTTP 503, account switches during delayed fetches, blocked acknowledgment disk writes and retained model failure.
- Five lightweight interaction-runner regressions, Python compilation and `git diff --check`: passed.
- Production Simulator app and extensions build: passed on the final H product sources. The separate QA app was optimized Release (`-O`).
- G UI batch: four tests passed with zero failures — delayed-arrival history, real Markdown sending and quoted follow-up, keyboard checks, large text/reduced motion.
- H UI supplement: three tests passed with zero failures — five actual software-keyboard input/open/drag-dismiss cycles, large text/reduced motion with the real software keyboard, and opening a saved quote to its original code/list content. Screenshots use one screen capture shared with the test attachment. Keyboard presence also requires an onscreen frame and a hittable Return key.

The initial G keyboard-cycle accessibility check passed even though its recorded cycle screenshots did not show a software keyboard. That evidence was rejected for keyboard animation grading. H types and removes a temporary character in every cycle and provides fresh video and screenshots; G is retained for the genuine send/quote/history cases.

## Real sending example

The dedicated assistant test account was verified before creating separate labeled synthetic conversations. In G, the native composer typed and sent a request for a small Markdown specimen through the real HTTPS shared service and its existing configured model. Its actual response contains H1/H2/H3, bold/italic/strikeout, an HTTPS link, inline code, nested bullets, a numbered list, checked/unchecked tasks, a blockquote, a rule, fenced Swift, a three-column/two-row table, Chinese and emoji. The UI reached the third table column by horizontal dragging.

The same native conversation then quoted the exact newly completed assistant message and sent a synthetic follow-up. The service receipt confirms two user messages and two actual assistant responses, with the saved quote pointing to that original reply. Removing a quote preserved the typed body; the expanded editor showed the editable body without an internal link. H reused these saved messages without new provider calls. No saved-record sources were supplied to the model.

Earlier rounds are retained, including a real `provider_incomplete` failure in D and a blank-viewport/quote failure before the native List correction. A successful later sample does not establish provider reliability. A separate earlier API-only request took 10 ms to acknowledge and 3,041 ms to complete; those timings are neither native touch latency nor a distribution of model performance.

Evidence is retained outside Git under the GET-387 visualization artifact, including the exact synthetic prompt/replies, G/H recordings, phase source snapshots and diff hashes, screenshots and logs. G/H metadata identifies the checked source base and uncommitted diff rather than attributing these results to an earlier clean commit. Temporary real authentication was revoked, confirmed by a null session user and protected-route HTTP 401, and removed from the artifact. The retained evidence was checked for that credential. Labeled synthetic demo conversations remain available as the requested example.

## Independent review and remaining gates

An independent agent reviewed successive implementations and found reply handoff, account-generation and recovery races; these informed the regressions above. Its code review found no remaining confirmed P0/P1. A second independent reviewer directly inspected G/H screenshots, sampled both actual videos and reviewed the final scroll/failure additions. Its fixed-rubric result is **97/100 for the inspected Simulator cases**: visual hierarchy 24.5/25, Markdown 24.5/25, input/motion 24/25, and quoting/accessibility 24/25. All categories exceed 23 and no blocking defect was reproduced, so these cases clear the requested experience threshold.

The retained report records the deductions: fading reading edges, limited persistent wide-table scroll indication, a brief composer/keyboard separation during the injected large-text/reduced-motion transition (resolved near 48 seconds of H), a heading-heavy quote excerpt and the shorter large-text placeholder. No missing physical-device evidence was converted into score. The rejected G keyboard-cycle evidence was excluded; H supplies the visible software keyboard evidence.

The global host pause remains present. The owner explicitly authorized this task's serial Simulator acceptance; each run acquired the existing Primary iPhone session and left the borrowed device booted. Other tasks' processes, services and device ownership were preserved. Reduced motion and larger text were injected only into the QA host.

At the original scoring handoff, GitHub billing/spending restrictions prevented hosted checks and blocked merge/issue closure. The owner subsequently requested publication after merge. PR #27 was already merged; [PR #28](https://github.com/getyak/tormie/pull/28) corrected and validated the combined source before normal merge and local publication. Final acceptance ran 25 optimized UI cases (21 passed, 4 optional live-session cases skipped, zero failures), the app/extensions build and actual Simulator Keychain checks. The explicit local release basis and unchanged hosted limitations are recorded in [the release record](testflight.md), linked to [GET-387](https://linear.app/getyak/issue/GET-387/make-chat-feel-fluid-with-clear-bubbles-and-readable-markdown).

Physical-device finger feel, haptics, VoiceOver speech and hardware frame pacing remain unverified. The score applies to the inspected Simulator cases and code review, not these untested surfaces. The private service was not deployed by this release. Physical-device acceptance remains separate from internal TestFlight availability.
