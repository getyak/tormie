# Offline capture implementation and verification

Tracking: GET-334. Base: `8635fc2b60e920a96d6bf32ef2553d3bdc260a12`. Implementation, local native acceptance and reviewed PR CI are complete. PR [#39](https://github.com/getyak/tormie/pull/39) was squash-merged as `5c5e3699a34ddfb16b28bcb5689ba04aafe3e4b8`; its tree matches the tested head `41907299ad202fac4889f03f48a176279435e57e`. Service deployment and distribution are separate states.

## Local acceptance

The final native host run passed **605 printed checks across 27 counted groups**, including **78 offline-capture checks**, plus four named system-capture/recording/reminder/provenance suites. The production Simulator app built successfully. Seven runner-boundary tests and three CI-summary tests passed; repository checks passed.

The optimized Primary iPhone UI phase `offline-ui5` passed its one focused end-to-end case with zero failures or skips. It held actual record HTTP requests before service commit, saved two originals through the native editor, required editor dismissal and a usable next-capture control, and checked that committed cards stopped displaying local saving. Both exact pending IDs survived app termination/reopen; releasing the gate produced exactly two distinct server originals with the submitted text. Three synthetic screenshots retain the held, reopened and synced states. Remote-commit/lost-acknowledgement recovery is separately exercised by the host HTTP fixture; it is not inferred from the UI gate.

The baseline service/Web/tooling suite passed 342 tests with one optional skip (343 total). Those production sources are unchanged by this native slice. This baseline is separate from a later current-head remote CI result.

Independent review found no remaining confirmed P0/P1 and assessed the **tested Simulator/host experience at 96/100**. Deductions concern repeated/inconsistent status wording and the cards changing order when they enter the synced feed. Physical touch/haptics, real audio/video playback and provider quality are outside that score.

## Resulting behavior

Text capture now returns after durable account-scoped local storage and schedules delivery separately. A concurrent flush cannot send an uncommitted text capture. Late callbacks preserve newer text and stop at an account change. Pending text, audio and video remain visible; audio retains its existing local player and video gains a local playback sheet. Pending states distinguish local saving, waiting, active delivery and a permanent rejection that needs attention.

An initial offline refresh still starts foreground retry, and outbound saves can proceed when the change feed is unavailable. A global network failure, HTTP 429 or 5xx stops that pass. A known independent record validation failure is durably blocked and can be retried explicitly without preventing other captures from syncing. Chat always keeps its own FIFO order.

Every record/message HTTP send checkpoints its frozen request beforehand, including when an earlier failed write left that body only in memory. A failed local acknowledgement checkpoint restores the in-memory obligation. Exact request IDs and payloads survive lost acknowledgements and timezone changes. Original media are not removed on error.

Legacy saved-audio/video recovery buttons use the same durable handoff, preserving their existing capture ID, asset and frozen request body. They no longer wait for direct confirmation requests. An existing pending recording does not acquire new transcription consent.

Brief AI feedback also belongs to each capture. New captures persist their choice before asynchronous local work; delivery uses that stored choice. Changing the default affects future captures and preserves earlier queued choices, matching Web behavior. Older queues and recovered originals without an explicit stored choice default to no automatic feedback. Enabling replies for a new record cannot authorize processing an older offline original.

## Files

- `apps/ios/WorkspaceStore.swift`: local text handoff, owner guards, foreground recovery, permanent-item state/retry, immutable checkpointing and acknowledgement rollback.
- `apps/ios/LiveCore.swift`: backwards-readable optional `QueuedCapture.syncBlocked` and `askFeedback` metadata.
- `apps/ios/ServiceClient.swift`: bounded HTTP status/message error for distinguishing individual validation failures from global failures.
- `apps/ios/LiveWorkspace.swift`: accurate pending receipts, explicit retry, original text and local video playback.
- `apps/ios/LiveSheets.swift`, `apps/ios/VideoDiaryCapture.swift`: adoption of old pending media into the outbox, preserving prior processing intent.
- `apps/ios/Tests/OfflineCaptureTests.swift`, `offline-capture-fixture.py`, `test-offline.sh`, `test.sh`: isolated synthetic regression suite and runner.

The coordinator separately owns the InteractionAudit UI/fixture and CI summary changes in this branch; they are not evidence from this implementation worker.

## Evidence available at handoff

1. Baseline focused run: 22 checks, 11 failures, demonstrating awaited HTTP receipts, false early save status, premature HTTP before disk commit, overwritten newer typing, media blocking independent saves, pull-dependent writes and missing recovery after first refresh failure. Coordinator evidence: `offline-red.log`.
2. Initial implementation focused run: 30 checks, zero failures. This predates the later durable-blocking, legacy-media adoption and checkpoint fixes and does not validate those later changes.
3. Additional checkpoint red run: three expected failures were observed, then the record/message acknowledgement rollback exposed a Swift exclusivity crash. The coordinator retained `offline-checkpoint-red.log`. Rollback now computes its insertion index before mutating state; dedicated held-ack storage-failure cases cover both record and message branches.
4. The first permanent-failure retry test mixed another case's upload count and used a different restored media directory. It was corrected to reuse the original media store and inspect each selected HTTP idempotency key. A later native fixture was corrected to return submitted IDs, and the slow-ack race now holds the acknowledgement after the required pre-send checkpoint. Existing identity, source and ordering assertions remain intact.
5. Screenshot review found a stale local-saving label. Two observation regressions failed before making the committing sets observable; the final UI case requires that label to clear after a local commit. A separate feedback-intent red run failed nine of 78 checks before the per-capture consent fix. The final local results are recorded above; prior failures remain in the owner-private evidence.

Run the focused suite from the managed worktree with `dev-ios-session run -- bash apps/ios/test-offline.sh`. `npm run test:ios` includes it. The synthetic HTTP fixture uses literal loopback, random temporary storage and synthetic originals; it does not record a microphone/camera, invoke a model/provider or use a private account.

## Acceptance boundaries

The change covers durable foreground outbox recovery, not an authenticated system background transfer coordinator. Apple cancels background transfers after an explicit force quit; this implementation promises retained originals and retry on return, not guaranteed uploads while force quit.

Host assertions are not physical-device evidence. Actual airplane-mode capture, playable real audio/video, lock/background/termination timing, microphone/camera permissions, accessibility, hardware feel and any experience score require their own observed evidence. No deployment, TestFlight publication, public production readiness or real-provider acceptance is claimed here. Existing Web offline support was not expanded by this native change.

Design and first-party research links: [offline capture design](superpowers/specs/2026-11-06-offline-capture-design.md). Implementation steps: [plan](superpowers/plans/2026-11-06-offline-capture-design.md).

## PR CI acceptance

The actual GitHub Actions runs for the reviewed head passed: [service/Web attempt 5](https://github.com/getyak/tormie/actions/runs/42076231884/attempts/5) and [native attempt 2](https://github.com/getyak/tormie/actions/runs/42076231897/attempts/2). The native run recorded 32 phone cases (28 passed, four existing optional skips, zero failures), all four Watch cases passed, and the extension build, Keychain and host checks passed. Hosted-only steps were deliberately skipped by the reviewed local runner route. Both ephemeral runner registrations, temporary routing variables and credential files were read back as absent after cleanup.

These are actual macOS runner and Simulator results. Earlier budget, download and checkout failures remain separate failed attempts. The post-merge default hosted push workflow was budget-blocked; this does not turn it green or imply Ubuntu, real-provider, physical-device or TestFlight acceptance.
