# Native reading PR #50 reconciliation

Date: November 7, 2026, Asia/Singapore. Scope: source integration and local synthetic verification for [PR #50](https://github.com/getyak/tormie/pull/50). No private-service deployment or TestFlight publication is included.

## Value and conflict cause

The November 3 branch contains two commits based on `39ff98c`; main advanced by 30 commits to `12e31b8` before this reconciliation. Six files conflict: `LiveWorkspace.swift`, `RecordFeed.swift`, `ServiceClient.swift`, `WorkspaceStore.swift`, `Tests/RecordFeedTests.swift`, and `build.sh` under `apps/ios/`. Those files now also own offline original-media delivery, voice retries, full trailing Reference swipes, tag scopes, current source lists and retained reading actions.

Main already prepares flat record rows, so a second `items` collection and an old list replacement add no useful flattening. Bounded read-ahead and quiet pagination recovery still improve the current list. This reconciliation merges main into the existing PR branch without rewriting its history, retains those useful changes and preserves the current list composition.

## Final implementation

- Record HTTP pages contain 30 items. The feed builder prepares stable row positions on its actor. Visible rows near the last 30 cached records may request history while Records is active and unfiltered; existing downward-travel paging remains a fallback.
- One request owns the paging busy state. Repeated automatic attempts at the same failed cursor are suppressed; the footer offers explicit retry. A fully populated cache avoids redundant automatic pages. The footer uses a local page error instead of replacing readable records with a workspace error.
- Cancellation releases an attempt for future reading. Account activation and sign-out reset paging state. First-page refresh resets prior attempts and prevents concurrent history requests.
- A response must match its account, generation, request, query and cursor before merging, including after asynchronous feed preparation. A targeted regression reproduced stale history being merged before the old cursor check; moving the check ahead of the merge fixes that case. Failed local persistence restores the previous page cursor and keeps explicit retry visible even when the received rows fill the cache.
- Tag requests retain their exact tag parameter and server scope checks. Existing media playback/retry, original queues, focus preview, full Reference swipe and return controls remain on the mainline paths.

The branch's old coherent-presentation snapshot and UIKit viewport restoration are excluded. Their assumptions predate tag scopes and durable-media presentation. The old optimized runner requires pager and expansion instrumentation that current main no longer provides; shipping it would imply runnable acceptance that is not available. The historical design, plan and evidence record remain explicitly labeled historical. This PR does not claim to fix background-insertion viewport movement or establish current large-library frame performance.

## Verification

The targeted HTTP prefetch suite passed 15 checks, including cancellation, concurrent rows, explicit retry, tag-scope exclusion, first-page refresh exclusion, superseded cursors, failed local commits and account switching. Superseded-cursor and failed-storage regressions failed before their fixes and passed afterward.

The first full native run stopped at an existing synthetic saved-ASR fixture race: its readiness file could exist before its request identity was written. A controlled 50 ms write-publication delay reproduced the failure; writing a temporary file and publishing it with rename passed all 32 saved-voice retry checks under the same delay. This fixture-only correction is included; ASR production behavior is unchanged.

Web/server checks passed after installing the current lockfile dependencies in the stale November 3 worktree: 463 passed, one conditional private-service overlay check skipped. No dependency version changed. `npm run check` passed. The final native run compiled all 40 host test executables. Its last tag suite initially retained 60-item/two-page expectations. Those tests now require 30-item first pages and drain bounded cursors to completion; all 17 tag checks passed after rebuilding that executable. The complete original host-test and fixture command sequence was then replayed with fresh fixtures using the 40 just-compiled executables; every executable was checked against its Swift input timestamps before replay, and the replay exited zero. No test was omitted. This avoids another full compilation after a test-expectation-only edit. The final `npm run build:ios` arm64 Simulator build passed. `git diff origin/main --check` passed. Earlier November 3 counts are not reused as evidence for this tree.

## Boundaries

All verification uses synthetic local fixtures. Original record/media bytes, revisions, permissions, model/ASR dispatch and service data are not migrated or processed. Simulator compilation and host tests do not establish physical-device gestures, high-refresh frame delivery, VoiceOver speech, cold media arrival, current large-library viewport continuity or distributed availability.
