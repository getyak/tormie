# Offline capture and everyday conversation implementation plan

> **For agentic workers:** Use superpowers:subagent-driven-development to implement and independently review each slice before the next slice starts.

**Goal:** Make capture independent of network latency, then refine native reference/reply gestures, the composer and expressive conversation.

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
- [ ] Commit, open the linked PR, pass current-head CI and merge.

## Task 2 — GET-410: Full-swipe Reference

**Files:** `LiveWorkspace.swift`, `RecordSwipePriority.swift`, `InteractionCore.swift`, gesture and interaction tests.

- [x] Research system `swipeActions` and pager priority.
- [x] Document native trailing full-swipe behavior and cancellation/accessibility boundaries.
- [x] Exercise real native gestures: reveal, reverse/cancel, full swipe, exact-version unsent reference and page navigation.
- [x] Independent review, relevant native checks, commit and PR.

## Task 3 — GET-411: Full-swipe Reply and quiet time

**Files:** `ChatMessageActions.swift`, `LiveWorkspace.swift`, shared gesture state if needed, native interaction tests.

- [x] Research and document progressive timestamp/reply presentation with clear release/cancel semantics.
- [x] Implement unsent quote reply while preserving code/table scrolling, selection and page gestures.
- [x] Verify repeated/reversed policy, long messages, timestamps and accessible menu alternatives; actual same-touch reversal/VoiceOver remain unverified.
- [x] Independent review, relevant native checks, commit and PR.

## Task 4 — GET-412: Typing and hold-to-talk composer

**Files:** `LiveChatComposer.swift`, shared capture controls/core and composer interaction tests as needed.

- [x] Research the supplied visual reference and existing native voice lifecycle.
- [x] Implement one coherent capsule: attachment entry, typing/hold hint, hold-to-talk and voice-to-send transition.
- [x] Verify local permission-attempt cancellation, release/cancel/lock, native newline, drafts, media and larger text; explicitly retain real permission/IME/hardware/provider/device limits.
- [x] Independent review and relevant native checks accepted (96/100 local scope); feature commit and linked PR prepared after the gates. Current-head CI/merge remain separate.

## Task 5 — GET-413: Emoji conversation and bounded Agent tools

**Files:** Native emoji/reaction entry, existing `server/reaction-tool.mjs`, `server/personality.mjs` and related contracts/tests, scoped MCP only if needed.

- [x] The owner selected Unicode emoji messages and message reactions; stickers are outside this request.
- [x] Research modern conversational expression and inspect existing service/tool capabilities before adding APIs.
- [ ] Implement the selected input and Agent behavior, preserving original text, causal scope and atomic reaction/reply outcomes.
- [ ] Run host/service checks and native flow tests; independently review and fix P0/P1; commit and PR.

## Final acceptance

- [ ] Review the combined diff and run the complete relevant native interaction journey on synthetic data.
- [ ] Record current revision, successful/failed checks, independent scoped experience assessment and remaining device/provider/deployment gates.
- [ ] Read back PR/Linear status, preserve unique evidence, and close only this task's exclusive resources.
