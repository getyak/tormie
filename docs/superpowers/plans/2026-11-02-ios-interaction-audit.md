# iOS Interaction Audit and Improvement Plan

> **For agentic workers:** Use superpowers:subagent-driven-development for confirmed fixes. The main agent owns test design, baseline execution, diagnosis and acceptance retesting. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evaluate and improve six dimensions of Tormie's native interaction using reproducible evidence.

**Architecture:** Exercise the live SwiftUI/UIKit components in an isolated, optimized QA application. Separate the authorized assistant-account service check from deterministic synthetic-service experiments. Delegate bounded implementation only after the main agent reproduces and diagnoses a finding.

**Tech Stack:** SwiftUI/UIKit on iOS 26+, native host tests, XCTest UI automation, Instruments, an isolated synthetic HTTP service.

**Spec:** Owner's November 2 request; `docs/product.md`, `docs/decisions.md`, `DESIGN.md`, `docs/reading-conversation-2026-10-30.md`.

## Global Constraints

- Tormie is the current product name.
- Preserve original inputs. Do not replace raw records with transcripts, summaries or Memory.
- Routine testing uses the dedicated assistant test workspace and synthetic content.
- Different email addresses must not be linked or merged.
- Product-facing text and repository documents are English-first.
- Double tap opens editing; referencing does not send a message.
- Use the existing Primary iPhone device through `dev-ios-session`; do not erase or replace it.
- Run heavy work serially. Retain credentials, tokens and raw private records outside Git and diagnostics.
- Report host, simulator, live service and physical-device evidence separately. Simulator automation cannot establish physical haptic quality or ProMotion performance.

## Review Focus

1. A momentum-stopping tap must not edit or expand a record unintentionally.
2. Horizontal row actions and page navigation must preserve vertical scrolling and allow cancellation.
3. Keyboard/attachment/reference changes must not pull a reader away from historical messages.
4. Long Unicode text and delayed image previews must not change originals or repeatedly lay out the full paragraph during motion.
5. Reduced Motion, large text, canceled presses and disabled actions must retain understandable feedback without misleading success.

## Evidence and Decision Rules

- Record commit, app identity, build configuration, OS/device, data size and test conditions.
- Keep the first failing run. Classify harness mistakes, environmental contention and product failures separately.
- Repeat behavioral cases at least three times when practical; repeat timing samples in a consistent warm state. Cold launch is a separate sample.
- XCTest operation duration includes automation overhead and is not touch-to-photon latency. Do not label it as such.
- Prefer condition-based waits and frame/visibility assertions. Capture before/after screenshots containing synthetic content only.
- Rendering diagnostics use an optimized build and Instruments when available. Record trace limitations and host contention.
- A code pattern is a hypothesis until reproduced. Passing existing tests does not establish that an interaction feels correct.
- A fix requires a bounded hypothesis, regression evidence, an implementation brief, independent review and main-agent acceptance retest.

## 1. Touch Response and Tap Recognition

**Files:** `LiveRecordCard.swift`, `LiveWorkspace.swift`, `InteractionCore.swift`, native UI harness.

**Method:** Short and overflowing records; tap text, Show More, menu and an inert part of a card. Double tap to edit. Repeat after scrolling and with a canceled press. Inspect the actual event arbitration and capture measured state changes where instrumentation permits.

**Acceptance:** A button responds to its own action once; double tap opens one editor without an unintended expansion; stopping momentum does not edit. Press feedback appears without waiting for service work. No claim of sub-frame latency from XCTest timings.

- [x] Execute baseline and preserve evidence.
- [x] Identify whether delayed action is double-tap arbitration, layout or service work.
- [x] Delegate the confirmed button-boundary fix; retain the double-tap contract.
- [x] Repeat the same cases on the final build.

## 2. Interactive Horizontal Navigation

**Files:** `RecordSwipePriority.swift`, `InteractionCore.swift`, `LiveWorkspace.swift`, native UI harness.

**Method:** Slow/fast horizontal drags in both directions; small canceled drags; diagonal/vertical drags; start on text, image and blank space; reveal an action, close it, then navigate. Compare intermediate drag state and the settled destination, including immediate reverse navigation.

**Acceptance:** One gesture has one coherent owner; vertical reading remains native; a canceled drag stays on the original page; revealed row actions close predictably; both pages remain usable after repeated reversals. An end-only fallback must not cause duplicate navigation or a visible jump.

- [x] Execute baseline and classify page/row gesture ownership.
- [x] Reproduce any jump, failed cancellation or direction conflict.
- [x] Delegate the diagnosed ownership/state and observation-scope fixes.
- [x] Repeat navigation, row-action and vertical-scroll regressions.

## 3. Keyboard, Composer and Conversation Stability

**Files:** `LiveChatComposer.swift`, `LiveWorkspace.swift`, `InteractionCore.swift`, native UI harness.

**Method:** Focus/interactive dismissal; multiline draft growth; full draft editor; add/remove reference and image; send synthetic content; stream a synthetic reply. Repeat at the tail and while reading history; leave and return to the page and relaunch with a durable draft.

**Acceptance:** Input and primary actions remain reachable; the tail follows only when appropriate; historical reading retains its anchor; pending/durable messages do not duplicate or jump. The Records page does not resize behind an editor's keyboard. A failed request retains the original draft.

- [x] Execute baseline at tail and history positions.
- [x] Check draft preservation and keyboard isolation across navigation.
- [x] Assess viewport/composer findings; no production defect reproduced in inspected cases.
- [x] Repeat with delayed response and restored draft.

## 4. Long Record Expansion

**Files:** `LiveRecordCard.swift`, `RecordFeed.swift`, native UI harness.

**Method:** Short, 400-grapheme boundary, long Latin/CJK/emoji, trailing newlines, image+text and image-only records. Expand/collapse near the viewport edge and after momentum. Compare text, row geometry, scroll position and edit content; inspect layout work for a very long record.

**Acceptance:** Complete original remains available in the editor; collapsed preview is bounded; expansion does not animate full-text layout every frame. Image width remains stable. Abrupt geometry is a design candidate only if a safe bounded alternative is verified faster and clearer.

- [x] Execute Unicode/boundary and geometry baseline.
- [x] Distinguish deliberate no-animation behavior from a correctness/performance failure.
- [x] Retain the existing measured-height design; no expansion animation change justified.
- [x] Repeat at default and large text settings available in the QA host.

## 5. Motion and Meaningful Haptics

**Files:** `LiveWorkspace.swift`, `NativeCaptureControls.swift`, `NativeCaptureCore.swift`, `TormieCompanion.swift`.

**Method:** Rapid press/release/cancel, disabled actions, dock collapse/restore, panel open/close, record start/cancel/finish and cancellation-boundary tremor. Repeat with Reduced Motion. Review feedback triggers against actual committed state; simulator checks establish trigger semantics only.

**Acceptance:** No repeated vibration trigger on minor threshold tremor; success reflects completed work; canceled/disabled actions do not claim completion. Motion can be interrupted. Reduced Motion removes custom spatial interpolation while preserving feedback and reachability.

- [x] Execute gesture and state-transition baseline.
- [x] Audit meaningful trigger semantics and Reduced Motion behavior.
- [x] Repair direct-button feedback through Task 1; no additional motion/haptic change justified.
- [x] Repeat trigger and accessibility checks; leave physical haptics explicitly unverified.

## 6. Rendering and Responsiveness

**Files:** `RecordFeed.swift`, `LiveMedia.swift`, `AssistantMarkdown.swift`, `WorkspaceStore.swift`, native QA harness.

**Method:** Optimized app with small and large synthetic feeds; cold/warm image preview, rapid scroll, long expansion, keyboard change and growing reply. Capture SwiftUI/Time Profiler/Animation Hitches where the simulator supports them. Run host regressions separately and record host load.

**Acceptance:** No unbounded main-thread decode/layout work or stale asynchronous publication across identities; unchanged feeds reuse prepared data; UI remains operable during delayed sync. Quantitative claims name the instrument, sample and limitation; no invented FPS or percentile results.

- [x] Capture baseline and identify the specific expensive work, if present.
- [x] Run relevant native host regressions.
- [x] Retain the scoped CPU evidence; no source-level bottleneck established for a safe additional refactor.
- [x] Capture comparable final evidence and explain remaining limits.

## Delivery

- [x] Main agent writes the six-dimension evidence report and recommendations.
- [x] Sub-agents implement bounded confirmed issues; review each implementation.
- [x] Run required native checks and an optimized simulator build; run repository checks appropriate to tooling/docs changes.
- [x] Independent whole-branch review; resolve confirmed P0/P1 findings.
- [x] Open GET-366-linked PR #12 with merge conditional on applicable gates; subsequent delivery status is read from the PR.
- [ ] Read back the Linear status; do not claim TestFlight or physical-device acceptance.
- [ ] Remove task-created synthetic records/resources and retain unique evidence/recovery references before cleanup.

Local verification checkpoint: see `docs/ios-interaction-audit-2026-11-03.md`. Linear readback and resource closeout are performed after the final merge gate; they are not predeclared above.
