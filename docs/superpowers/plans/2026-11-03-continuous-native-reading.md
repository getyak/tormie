# Continuous native reading implementation plan

> Historical November 3 branch record. The November 7 reconciliation retains bounded paging and its host tests but excludes the old viewport/presentation implementation and its obsolete performance runner. Earlier acceptance below applies only to that historical source, not current mainline or this PR's final tree. See [current reconciliation](../../native-reading-pr50-2026-11-07.md).


> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Keep native reading and paging continuous at large record counts with thirty-record data prefetch.
**Architecture:** Prepare flat stable-ID feed items on the existing actor; keep native List/pager. Add a bounded, owner-safe data prefetch policy and validate state continuity using actual native components with synthetic data.
**Tech Stack:** Existing SwiftUI/UIKit, Swift concurrency, local Python HTTP fixtures; no new dependency.
**Spec:** docs/superpowers/specs/2026-11-03-continuous-native-reading-design.md

## Global Constraints

Thirty is the data page/prefetch batch, not a view window. Keep originals, account boundaries, gestures, drafts, timestamp placement and visual design. No service/publication changes or private-record testing.

## Review Focus

- A sync-filled cache must not repeatedly download pages it already contains.
- Automatic page failures must not retry forever or hide cached content.
- Late results and cursor/request state must not cross account/session changes.
- Prepend/append and page return must preserve stable reading/expansion state.
- Speculative media work must not queue ahead of visible thumbnails.

### Task 1: Constant-count record list

Files: apps/ios/RecordFeed.swift, LiveWorkspace.swift, Tests/RecordFeedTests.swift; a scoped optimized native regression under Tests.
Consumes: existing actor-built snapshots. Produces: RecordFeedSnapshot.items and identity/index lookup, precomputed off the UI actor.
- [x] Add flat order/date-boundary/original preservation assertions and observe failure.
- [x] Precompute flat items and replace nested row generation without adding day headers.
- [x] Run record-feed tests and the actual optimized 60/5,000/15,000 component counter regression; require fewer than 100 card bodies per page change.

### Task 2: Thirty-record quiet prefetch

Files: ServiceClient.swift, WorkspaceStore.swift, RecordFeed.swift, LiveWorkspace.swift, Tests/ServiceTests.swift, Tests/SyncTests.swift and synthetic HTTP fixture as necessary.
Consumes: snapshot indices. Produces: thirty-record page requests and prefetchRecords(near:) with owner/cursor dedupe and explicit-retry recovery.
- [x] Add failing tests for the thirty limit, boundary decision, complete-cache skip, duplicate triggers, inactive navigation and failure retry behavior.
- [x] Implement minimum owner-safe bounded prefetch, keep existing content on automatic failure and retain explicit load/retry.
- [x] Run native host suite and inspect all output.

### Task 3: Continuity and acceptance

Files: scoped native regression host/runner, native continuity tests, documentation; adjust production only for reproduced continuity failures.
Consumes: Tasks 1–2. Produces: retained runtime evidence and an accurate delivery report.
- [x] Exercise multi-day large feeds, same-frame data updates, expanded card state, chat draft and navigation return; fix only reproduced failures.
- [x] Check existing image preparation priority; add opportunistic bounded work only with regressions proving it does not block visible work.
- [x] Run full native suite, arm64 simulator build and six UIKit delegate checks. Run appropriate repository/tooling checks for any new runner.
- [x] Obtain independent whole-branch review, resolve material findings and preserve evidence and limitations in docs/native-continuity-2026-11-03.md.

No push, merge, deployment or TestFlight publication is included. Local implementation is delivered in the reused isolated checkout.
