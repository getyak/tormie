# Native chat refinement — November 4, 2026

Status: implementation and targeted host regressions. Native rendered acceptance and an independent score above 96 are pending; no distribution or device acceptance is claimed.

## Resulting behavior

Sent messages use pale sage right-aligned bubbles; Tormie replies use white bordered bubbles with consistent authorship. Pending and acknowledged sends share a normalized timeline identity. A responding reply and its completed message retain the same row, position and `AssistantMarkdown` view path. Concurrent replies remain beside the message that started them.

Reply completion waits for authoritative message content before removing the partial. A failed final fetch retains readable content and exposes Check reply. Sync pages and Refresh reconcile both active runs and interrupted partials before admitting a completed message, including when message and terminal-run events occupy different pages.

Quote reply adds a removable excerpt above the composer. Both compact and expanded editors edit only the typed body. The visible quotation and conversation-local original link travel as ordinary Markdown through existing durable drafts and message APIs; selection never sends. Quotes are limited to 600 Unicode characters, with an explicit ellipsis, and never mutate the original. Opening an older quote scrolls to its loaded message or opens its retained excerpt with an honest availability label.

Parsed Markdown is cached within bounded process memory. Network messages, incremental replies and the most recent 60 cached assistant messages are prepared off the UI actor before presentation. Incremental parsing keeps the previous structured document instead of flashing raw Markdown. Headings, task states, nested lists, quotes, horizontal rules, code copying and a shared horizontal table viewport remain native. No remote image or HTML execution is added.

The conversation uses native bottom anchoring while following, interactive keyboard dismissal, and explicit history pause. It no longer queues a separate scroll correction for each keyboard/content-height frame. The pager no longer forces both hosted pages through synchronous layout on every height change. These are code-level remedies; their real motion benefit requires the rendered checks below. See Apple's [scroll-anchor API](https://developer.apple.com/documentation/swiftui/view/defaultscrollanchor(_:for:)) and [SwiftUI performance guidance](https://developer.apple.com/documentation/Xcode/understanding-and-improving-swiftui-performance).

## Evidence obtained

- `npm run check`: passed.
- All modified Swift files: frontend syntax parsing passed through the existing Primary iPhone session guard; no simulator app was launched by these checks.
- Targeted host tests: 23 Markdown checks, 6 timeline checks and 11 reply-handoff checks, all passed. The handoff fixture exercises split sync pages, interrupted partial recovery through Sync and Refresh, and an actual send/watch cycle whose final fetch returns HTTP 503, an account switch during a delayed final fetch, and a blocked acknowledgment disk checkpoint.
- Python fixture compilation, shell syntax and `git diff --check`: passed.
- GitHub service/Web and native interaction jobs for the implementation commit were refused before execution because account payments or the configured spending limit require attention. Neither job ran tests; this is not CI acceptance. See the [service/Web run](https://github.com/getyak/tormie/actions/runs/41793008588) and [native run](https://github.com/getyak/tormie/actions/runs/41793008649).
- One real API send from the verified assistant test account into a separate labeled synthetic conversation reached the existing configured provider. Acknowledgment was 10 ms; completion was 3,041 ms in this single sample. The 1,036-character reply includes headings, emphasis, a safe link, inline/fenced code, ordered/nested/task lists, a quote, a rule, a three-column table and Chinese/emoji. No saved-record sources were supplied. This was an API send, not an in-app send or frame-performance measurement.
- Exact synthetic prompt, response, timing and host logs are retained outside Git in the registered GET-387 artifact directory. Authentication remained in process memory, and the temporary session was logged out. The labeled demo conversation is retained as the requested real sending example.

## Independent review and remaining gates

An independent agent reviewed successive implementations and found reply handoff, account-generation and recovery races; these informed the regressions above. Its final code review found no remaining confirmed P0/P1. This is not rendered acceptance. The agreed rubric assigns 25 points each to visual hierarchy, Markdown typography, input/motion and quoting/accessibility. Missing evidence is unscored. A result above 96 also requires at least 23 points in every category and no reproducible blocking defect.

The host resource pause remains present. Another task's simulator ownership was respected; lightweight host checks used the serialized session only after it became available. New native screenshots, input/keyboard/reply recordings, cold long-history scrolling, large-text/reduced-motion checks, UI type compilation and applicable remote gates remain to be recorded. Initial rendering outside the warmed/cache-resident range can still require a cold parse; its cost is not yet profiled. Physical-device touch feel, VoiceOver and hardware frame pacing are separate gates.

No final experience score is assigned, and the owner's target is not yet accepted. Merge and issue closure must wait for applicable gates and the missing acceptance evidence. Private-service deployment and TestFlight publication are separate operations.
