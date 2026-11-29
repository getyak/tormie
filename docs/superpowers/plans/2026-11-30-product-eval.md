# Product Eval Implementation Plan

> Execute in the order shown. Add or extend a regression at each case's normal product entry point, run it on the current behavior, fix any regression it exposes, and record fresh evidence before claiming the case passed.

**Goal** — Implement and verify every described Product Eval in [the Notion specification](https://traveling-thistle-a0c.notion.site/Product-eval-408a444a6c008170a5c2e687e342f66f).

**Architecture** — Extend the account-bound SwiftUI outbox and the shared Web/macOS Notes UI. Verify retrieval and Agent actions through the existing HTTP, evidence, review and tool boundaries.

**Test data** — Use synthetic originals and fixtures. For account-backed acceptance, use the designated QA identity and verify ownership before creating records or starting processing.

The source lists 21 scenarios. It has no criteria for numbers 6, 8 or 18. The case numbers below track the source's explicit numbered rows.

| Case | Acceptance observation | Existing test entry |
| --- | --- | --- |
| 1 | Write, edit, view and share one offline text card, relaunch and sync the same ID with retained versions. | Native offline capture and Interaction Audit |
| 2 | Record and replay audio offline, then check automatic upload, transcription and preserved original bytes. | Native offline capture and shared voice |
| 3 | Write with multiple photos, preview, remove a photo, share, relaunch and sync remaining originals. | Native offline capture and photo Interaction Audit |
| 4 | Ten mixed captures from iOS arrive in already-open Mac and Web without refreshing, with matching metadata and originals. | Native capture plus independent browser and Mac readers |
| 5 | Repeat a write and lose its acknowledgement, then count one record, each attachment once and one separately authorized AI dispatch. | Native capture outbox and service receipts |
| 7 | Offline copy, image export and share sheet work. An online-only public link visibly reports unavailability. | Native and desktop offline sharing |
| 9 | Command+K works across primary Mac and Web screens, focuses one search field and supports typing, deletion and Escape. | Shared desktop workspace browser tests |
| 10 | Query, tag and date constrain the standard card list. Editing, sharing and media actions remain usable, and clearing restores the list. | Shared Notes search browser tests |
| 11 | Run AI analysis from Notes search in a side pane. Keep list scrolling, filters and sorting across pane close. | Shared Notes search browser tests |
| 12 | Deliver one creation event three times and count one durable Agent outcome and one authorized execution. | Service Agent event/run tests |
| 13 | Treat instruction-like original text, image contents and transcripts as data. Check that unapproved tool calls and transfers stay at zero. | Service Agent and tool authorization tests |
| 14 | Pin card ID, version, original text, transcript and image in the actual insight request. Check the response against that evidence. | Service card discussion, client presentation and multimodal tests |
| 15 | Start A then B, finish B then A and confirm both results and citations stay in their own card contexts. | Card discussion service and client concurrency tests |
| 16 | Compare the complete fuzzy match set for case variants of a synthetic term with a known oracle across pages. | Record retrieval and Notes pagination |
| 17 | Analyze 120 matches from a 20-card view. Verify coverage and facts on cards 21, 60 and 120. | Notes and Agent retrieval integration |
| 19 | Measure bounded calls and input sizes for 2,000 records, oversized originals, long history, large tool results and partial batch failure. | Agent harness integration and retrieval budgets |
| 20 | Verify the empty personal result, grounded public-web fallback and visible attribution for both. | Agent retrieval and web search |
| 21 | Verify three dated decisions against the exact source wording and corresponding record versions. | Agent citation semantic fixture and browser reads |
| 22 | Verify citation IDs under reordering, filtering, pagination and refresh. Check desktop hover/click and iOS preview return position. | Citation runtime and cross-platform presentation |
| 23 | Swipe to quote a card on iOS. Verify its context alongside authorized current-day records and workspace instructions in the actual request. | Native reference Interaction Audit and service Agent context |
| 24 | Draft a note through Agent review, edit, cancel or confirm, then retry and count durable writes. | Conversation tool review and idempotency tests |

## Case 1 implementation

- [x] Reproduce the missing local editing path in the existing host test and native card menu.
- [x] Keep original creation bytes stable. Persist explicit edits as ordered, account-owned revisions with independent idempotency keys.
- [x] Reuse the record editor and local Share Studio. Show the last saved local text across a relaunch.
- [x] Verify actual server revisions after recovery, including a committed PATCH whose response was lost.
- [x] Run the focused native UI case with the disposable service closing API connections, including the system share sheet.

Case 1 passed the isolated HTTP and Simulator acceptance. The frozen baseline
reproduced six offline editing failures. The candidate passed all 136 native
offline capture checks, the optimized Simulator UI case with interrupted API
connections, repository checks, and all 24 service HTTP tests. The Simulator
case observed the original and edited versions under the same record ID after
reconnection. Product QA sign-in against the registered old service returned a
connection error; account-backed acceptance is pending.
