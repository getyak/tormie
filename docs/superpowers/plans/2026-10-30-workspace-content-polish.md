# Content-first Workspace Implementation Plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Track each task below; do not commit unrelated foundation work.

**Goal:** Deliver the owner's content-first Web workspace, with functional view control and clear actions, sources and recovery.

**Architecture:** Preserve the existing shared-service client and API. Implement independent presentation/interaction areas with narrow ownership, then integrate and review the whole workspace.

**Tech Stack:** Existing browser JavaScript modules, CSS, Node test runner and Playwright. No new dependencies.

**Spec:** `docs/research/2026-10-30-workspace-surface-audit.md` and the owner's approved conversation/layout direction.

## Global Constraints

- English-first product and repository copy; current name Tormie.
- Preserve originals, exact reference versions, transcripts and AI authorship.
- Referencing and layout changes never send messages or invoke models.
- Use synthetic data only in verification; do not access private imported records.
- Preserve unrelated dirty work. Work on `codex/workspace-content-polish-20261030` in the suitable current checkout because the running application is uncommitted foundation work.
- No provider, DNS, deployment or native changes.

## Review Focus

- Switching between desktop and small windows must preserve unsent drafts and useful focus.
- Long originals, multiple references and long filenames must not push controls offscreen.
- Source navigation must open the cited version, even after edits.
- Empty/loading/offline/AI-unavailable states must not claim an unsaved operation succeeded.
- IME composition, keyboard-only operation and reduced motion must remain usable.

## Tasks

### Task 1: Workspace view control and responsive layout

**Files:** `apps/web/workspace.mjs` (shell and view functions only), new `apps/web/workspace-layout.mjs`, new `design/workspace-layout.css`, new `tests/web/layout-polish.test.cjs`.

**Interfaces:** Keep `toggleConversation(open)` callable by reference actions. Layout controller exposes explicit records/split/chat selection and a browse-records event. Preserve existing composer IDs and DOM nodes.

- [x] Add behavioral browser checks for initial records view, adjacent reference, explicit chat focus, resize and draft preservation; observe missing behavior.
- [x] Implement layout controller and scoped styles; provide mouse, click and keyboard resizing controls.
- [x] Run focused checks and report exact results. Do not stage or commit existing untracked foundation files.

### Task 2: Records, original detail and source presentation

**Files:** `apps/web/workspace.mjs` (`renderRecords`, `openOriginal`, `referenceRecord`, `renderContexts`, `renderMessages` and their local helpers only), new `design/workspace-records.css`, new `tests/web/records-polish.test.cjs`.

**Interfaces:** Keep `data-original`, `data-reference`, `data-source-record` and exact-version behavior. Add a `tormie:browse-records` event for the conversation empty-state action. Call `toggleConversation(true)` only for explicit reference intent.

- [x] Add meaningful checks for inline timestamps/local-date grouping, long original access, attachment-only records, full unsent quote retention and exact-version source opening; observe missing behavior.
- [x] Remove the time rail and redundant default metadata, improve long/media records, compact references and add clear full-source access.
- [x] Run focused checks and report exact results. Use targeted patches so Task 1's shell is never overwritten.

### Task 3: Composer feedback, attachments and voice affordances

**Files:** New `apps/web/workspace-composer.mjs`, new `design/workspace-composer.css`, new `tests/web/composer-polish.test.cjs`.

**Interfaces:** `mountComposerControls({ state, getVoiceBlob, getRecorder, getSelectedMedia })` binds the existing composer IDs, returns `update()` and `dispose()`. It observes normal content input plus explicit root calls after media/save transitions. It does not save, send or dispatch a provider itself.

- [x] Add checks for empty/filled Save and Send, capability-aware AI preference, recording/transcription disabled states and synthetic file selection.
- [x] Add readable labels, shortcut hints and compact accurate feedback; root integration owns existing saving functions.
- [x] Run focused checks and report exact results.

### Task 4: Integration, recovery and final verification

**Files:** `apps/web/workspace.mjs` outside the ranges owned above, `apps/web/index.html`, `DESIGN.md`, Web README and this audit/plan.

- [x] Connect the layout/composer modules and new styles without altering storage or dispatch contracts.
- [x] Add clear-search, local retry and honest import-instructions/account disclosure behavior.
- [x] Run `npm run check`, `npm test`, targeted WebKit checks, and whitespace checks.
- [x] Inspect synthetic screenshots at 320/390, around the layout breakpoint, and 1440/1920; verify long and error states.
- [x] Obtain independent code/design review, address findings and record verification and remaining limits.
