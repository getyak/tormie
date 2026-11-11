# Quiet record replies implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement these tasks in this session.

**Goal:** Add the approved lightweight reply entrance to existing iOS record cards.

**Architecture:** The service supplies optional summaries with explicitly requested record pages and paginates saved primary-conversation replies for one record. SwiftUI presents them separately from originals, using the existing account cache, source sheet, Markdown renderer and conversation scroll target.

**Tech Stack:** Existing Node/SQLite service and SwiftUI/UIKit; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-11-record-replies-design.md`.

## Global constraints

- Cards show no extra words or reply text; keep the existing metadata row height.
- Only complete assistant replies with an explicit source in the existing primary conversation count.
- Opening and continuing never sends, starts AI, edits originals, or replaces a draft.
- Account/origin checks and exact-version sources remain authoritative.
- Native tests and Simulator build are required; server changes also require `npm run check` and `npm test`.

## Review focus

- Old replies outside the newest chat page remain reachable through pagination.
- Equal timestamps and duplicate source versions do not duplicate counts or skip replies.
- Read-only scope gaps, deleted originals, and foreign accounts reveal no reply metadata.
- An account change during a delayed response cannot publish or mark the old reply read.
- Source inspection and conversation continuation preserve current edits and unsent drafts.

### Task 1: Owned historical reply reads

**Files:** `server/record-replies.mjs`, `server/http.mjs`, `tests/server/record-replies.test.mjs`.

**Interfaces:** Optional `reply_summaries` on `GET /records?include_replies=true`; `GET /records/:id/replies?cursor=...` returns `{messages,next_cursor,conversation_id}`. Summaries contain `record_id,count,latest_message_id`.

- [x] Write failing HTTP regressions for historical summaries, pagination, duplicate references, complete/primary filtering, scopes and ownership; run and inspect the expected failures.
- [x] Implement bounded read-only queries and provenance filtering. Run focused tests until green.

### Task 2: Native presentation and owner-bound read state

**Files:** `apps/ios/RecordFeed.swift`, `ServiceClient.swift`, `LiveCore.swift`, `WorkspaceStore.swift`, `LiveRecordCard.swift`, `LiveWorkspace.swift`, `RecordReplyViews.swift`, build/project source lists, native reply tests and fixture.

**Interfaces:** `RecordReplySummary`; `RecordPage.replySummaries`; optional cached summaries and last displayed reply identities. Store methods load replies and continue to an owned saved message.

- [x] Write native cases for count/read derivation, legacy-safe optional data, source matching, receipt persistence, delayed owner changes and draft-preserving continuation. Missing behavior and the stale-summary regression were observed failing before their implementations/fixes.
- [x] Add optional models, page-summary ingestion and sync reconciliation without changing originals or record order.
- [x] Add icon-only entrance, optional count/unread dot, native sheet, versioned sources, retry and continuation.
- [x] Run native tests, server checks and the complete Simulator build. The UI test runner also builds. Record actual results and distribution boundaries in `docs/native-record-replies-2026-11-11.md`.
- [ ] Complete synthetic Simulator UI interaction after the runtime display/startup problem is resolved. Installation timed out after 45 seconds and the device had no default display port; this is an explicit remaining acceptance gate.
- [x] Review the full diff and address substantive findings. The implementation is ready for its local commit; no service deployment or Apple upload is included.
