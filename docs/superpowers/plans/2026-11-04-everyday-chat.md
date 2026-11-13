# Everyday chat implementation plan

> **For agentic workers:** Implement in the current session; an independent agent reviews the completed branch.

**Goal:** Complete GET-389's five refinements with evidence-scoped acceptance.
**Architecture:** Extend existing SwiftUI Lists and Node/SQLite API; typed reactions are separate mutable metadata, never rewritten messages.
**Tech Stack:** SwiftUI/UIKit/Photos, Node SQLite, existing scoped MCP.
**Spec:** docs/superpowers/specs/2026-11-04-everyday-chat-design.md

## Global constraints
- Preserve originals, owner-bound drafts, exact sources and explicit model dispatch.
- Keep product copy English-first and semantic scaled typography.
- Honor host pause; no heavy work until resources and pause permit it.

## Review focus
- Account changes during photo/reaction requests must discard stale results.
- Slow/failed paging must keep the visible anchor and offer retry.
- Multi-selection must preserve conversation order and retain source inspection.
- Reaction retries must not duplicate provider calls; remove must remove future context.
- Horizontal time reveal must yield to vertical scroll and respect Reduce Motion.

### Task 1: Feed return
- [x] Test bounded paging policy and prepared flat row order.
- [x] Modify RecordFeed.swift, WorkspaceStore.swift and LiveWorkspace.swift: publish Records before hidden Markdown work, stable flat rows and travel-based pagination.
- [x] Run record/core regressions and preserve exact owner checks.

### Task 2: Reaction contract
- [x] Add tests/server/message-reactions.test.mjs for ownership, actors, idempotency, validation, sync and compiled context.
- [x] Extend server/store.mjs, http.mjs and context.mjs, scoped MCP and CLI client with setMessageReaction(user, id, emoji, actor).
- [x] Add ServiceMessage reaction metadata and native request/store methods; read back saved state, show failures without optimistic false success.

### Task 3: Calm conversation
- [x] Extend LiveCore.swift timeline grouping policy and native host tests.
- [x] Add ChatMessageActions.swift: context actions, reaction sheet and direction-aware timestamp reveal. Update LiveWorkspace.swift for grouped time and transient multi-select shelf.
- [x] Reduce default bubble type to scaled callout, preserve Markdown and exact source access.

### Task 4: Attachment and text entry
- [x] Reuse ChatAttachmentPicker in a bottom sheet for both plus paths, defer Photos/Files presentation until sheet dismissal.
- [x] Add direct Records keyboard action and retain visible chat input/Send.
- [ ] Check photo denial/limited access, cancellation, account switch and pending draft.

### Task 5: Verification and delivery
- [ ] Audit resources; run allowed focused host checks, npm check/test, native tests/build and synthetic UI checks when host pause permits.
- [x] Independent agent reviews final diff and evidence, scores each area without treating the >95 target as a result. Fix confirmed material findings.
- [ ] Commit and create linked PR. Merge only after latest applicable gates pass; issue remains In Progress if acceptance is incomplete. Read back issue and PR state.
