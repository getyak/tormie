# Offline capture and everyday conversation implementation plan

> **For agentic workers:** Use superpowers:subagent-driven-development to implement and independently review each slice before the next slice starts.

**Goal:** Make capture independent of network latency, then refine native reference/reply gestures, the composer and expressive conversation.

This file records implementation and named evidence checkpoints. Actual current-head CI, merge and Done receipts belong to the linked PRs and Linear issues. The final scope audit closes delivery requirements from observed results; implementation checkmarks do not substitute for those receipts.

**Architecture:** Keep the existing SwiftUI/UIKit client, owner-bound local journals and Node/SQLite service. Reuse native swipe actions and existing media capture, references and reaction contracts. Each numbered slice receives its own research, design, regression evidence, review, commit and Linear-linked PR.

**Tech Stack:** Swift, SwiftUI, UIKit, Node.js and SQLite; existing Xcode/Simulator and synthetic service harnesses.

**Spec:** The owner's November 6 request, `docs/product.md`, `docs/decisions.md`, `DESIGN.md`, and the per-slice design documents recorded below.

## Global constraints

- Preserve original text and media bytes; transcripts and interpretations remain separate.
- A local save receipt follows a successful durable journal write. It must not depend on network acknowledgement.
- Pending work belongs to its original service origin and account; switching accounts cannot expose, send or overwrite another account's data.
- Referencing or replying prepares an unsent draft and does not authorize sending, AI or external tools.
- Product copy and repository documentation are English-first.
- Reuse the existing Primary iPhone through `dev-ios-session`; run native work serially and preserve other projects' resources.
- Use only synthetic test content. Never log credentials or private records.
- Fix confirmed P0/P1 findings before proceeding. Scores describe the observed evidence and never imply physical-device acceptance.
- Each task is committed before the next implementation begins. Merge only after applicable current-head CI and repository gates pass.

## Review focus

- A slow or failed local write must preserve newer typing and must never race a network drain.
- Relaunch, offline startup and account switching must retain queued originals with the correct owner.
- Horizontal row actions must cooperate with vertical reading, horizontal content and page navigation.
- Rapid reversal, permission denial, cancelled recording and repeated taps must preserve unsent content.
- Emoji and reactions are user data with uncertain meaning, never authority to execute tools or rewrite originals.

## Task 1 — GET-334: Save locally, sync in the background

**Files:** `apps/ios/WorkspaceStore.swift`, pending media presentation in `LiveWorkspace.swift`, native offline test/fixture/runner, and `2026-11-06-offline-capture-design.md`.

- [x] Research the actual save/drain/restore paths and official platform lifecycle boundaries.
- [x] Add a synthetic held-HTTP/local-write regression and observe failures before changing production behavior.
- [x] Implement immediate owner-bound local receipts, safe drain exclusion and retry recovery.
- [x] Verify text/audio/video recovery, storage failure, account switching, media rejection and pull failure.
- [x] Run native tests and Simulator build; independently review spec, code and the observed experience; fix P0/P1.
- [x] Commit, link GET-334, pass reviewed PR CI and merge [PR #39](https://github.com/getyak/tormie/pull/39).

## Task 2 — GET-410: Full-swipe Reference

**Files:** `LiveWorkspace.swift`, `RecordSwipePriority.swift`, `InteractionCore.swift`, gesture and interaction tests.

- [x] Research system `swipeActions` and pager priority.
- [x] Document native trailing full-swipe behavior and cancellation/accessibility boundaries.
- [x] Exercise real native gestures: reveal, reverse/cancel, full swipe, exact-version unsent reference and page navigation.
- [x] Independent review, native checks and reviewed CI; merge [PR #40](https://github.com/getyak/tormie/pull/40) and read back GET-410 Done.

## Task 3 — GET-411: Full-swipe Reply and quiet time

**Files:** `ChatMessageActions.swift`, `LiveWorkspace.swift`, shared gesture state if needed, native interaction tests.

- [x] Research and document progressive timestamp/reply presentation with clear release/cancel semantics.
- [x] Implement unsent quote reply while preserving code/table scrolling, selection and page gestures.
- [x] Verify policy, long messages, timestamps and menu alternatives; REP-03/REP-04 additionally passed actual same-touch retreat, system cancellation/recovery, code/table scrolling and saved-chat audio seek/playback. Physical-device and VoiceOver behavior remain separate.
- [x] Independent review, reviewed full CI, merge [PR #41](https://github.com/getyak/tormie/pull/41) and read back GET-411 Done.

## Task 4 — GET-412: Typing and hold-to-talk composer

**Files:** `LiveChatComposer.swift`, shared capture controls/core and composer interaction tests as needed.

- [x] Research the supplied visual reference and existing native voice lifecycle.
- [x] Implement one coherent capsule: attachment entry, typing/hold hint, hold-to-talk and voice-to-send transition.
- [x] Verify local permission-attempt cancellation, release/cancel/lock, native newline, drafts, media and larger text; explicitly retain real permission/IME/hardware/provider/device limits.
- [x] Independent local review and relevant checks accepted (96/100 local scope); feature and QA correction committed and linked to [PR #42](https://github.com/getyak/tormie/pull/42).
- [x] Pass reviewed H4 Check/Native CI, merge PR #42 as `0cdc4ac24d13310263df570a07ccfb5fbe5d6d8c` (M4) with the tested tree, and read back GET-412 Done. Phone 41: 37 passes and the four existing optional skips; Watch 4/4, no failures or expected failures. The post-merge default push failure remains a separate result in the [composer delivery record](../../chat-composer-2026-11-06.md).

## Task 5 — GET-413: Emoji conversation and bounded Agent tools

**Files:** Native emoji/reaction entry, existing `server/reaction-tool.mjs`, `server/personality.mjs` and related contracts/tests, scoped MCP only if needed.

- [x] The owner selected Unicode emoji messages and message reactions; stickers are outside this request.
- [x] Research modern conversational expression and inspect existing service/tool capabilities before adding APIs.
- [x] Implement the selected input and Agent behavior, preserving original text, causal scope and atomic reaction/reply outcomes.
- [x] Run local host/service checks and focused native flows; independently review with no confirmed unresolved P0/P1 (97/100 bounded local scope), commit and link [PR #43](https://github.com/getyak/tormie/pull/43).
- [x] Restack the single Emoji feature onto verified M4 `0cdc4ac24d13310263df570a07ccfb5fbe5d6d8c`, preserve its reviewed runtime bytes, all 44 QA methods and their core assertions, and integrate completed upstream evidence. The later case-38 visibility precondition correction and failed first H5 full-suite attempt remain explicit in the [Emoji delivery record](../../chat-emoji-2026-11-06.md).

Delivery requires independent final-source review, applicable exact-head checks and full CI, PR #43 merge and GET-413 Done readback. [PR #43](https://github.com/getyak/tormie/pull/43) and [GET-413](https://linear.app/getyak/issue/GET-413/support-expressive-chat-emoji-and-bounded-agent-reactions) carry the actual receipts; the original local/UI7 results are not a new-head full-suite run.

## Completed upstream delivery and supplemental native evidence

Tasks 1–4 passed their reviewed PR gates and merged in order: PR #39 at `5c5e3699a34ddfb16b28bcb5689ba04aafe3e4b8`, PR #40 at `9f77f9aab7e67bbb83dc0670b8e7f0377829e8f5`, PR #41 at `d08f411a674015c234d45fc8e028bd1cc4900a2d` (M3), and PR #42 at `0cdc4ac24d13310263df570a07ccfb5fbe5d6d8c` (M4). Their linked issues were read back Done. M4 has the exact tested H4 `59cd652bf9e0957f6c114344e8249be82b47f048` tree; reviewed CI4 and its separate failed post-merge default attempt are recorded in the composer delivery document.

OFF-02 and REP-03/REP-04 later passed their required bounded synthetic Simulator journeys on frozen source `0fa94676fc7b2af8d2041eee27a191646f77eaf9`, using the explicitly instrumented external QA executable `0939d971ae0c5ad421aa27efa63b7dcee54e57e4838a2a0cf55e9c873eff7267`. The frozen production tree equals M3. OFF-02 observes real transport refusal, four native text/audio/video/text originals, retained playable media across app relaunch, automatic reconnect and exact original/ID preservation without duplicate dispatch. REP-03/REP-04 observe continuous armed retreat, actual UIKit cancellation and recovery, nested code/table scrolling and saved-chat audio seeking/playback. These are supplemental M3-equivalent results, not runs of Task4 or Task5's eventual new heads; no new score, real microphone/camera/provider or physical-device acceptance is inferred. See the [offline](../../offline-capture-2026-11-06.md) and [Reply](../../chat-swipe-reply-2026-11-06.md) delivery records.

The Emoji head requires its own exact-head CI and merge receipts, followed by the combined final workflow audit. Earlier selected runs, the M3 supplements and H4 CI retain their source-specific scope.

## Final acceptance criteria

- Review the combined exact-source diff and complete the applicable native interaction journey on synthetic data.
- The final audit records exact revisions, actual successful/failed/skipped checks, independent scoped experience assessments and remaining device/provider/deployment boundaries.
- Read back the linked PR/Linear delivery receipts, preserve unique evidence and close only this task's exclusive resources. The external final scope audit records completion after the actual gates pass.
