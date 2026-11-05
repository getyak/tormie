# Apple Watch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an internal TestFlight build containing native Watch voice capture, durable offline originals, optional live text and user-requested reminders.

**Architecture:** A Foundation/CryptoKit protocol and durable journal define account-bound capture and receipt contracts. The Watch records locally and opportunistically transfers originals to an authenticated iPhone bridge, which reuses the existing system outbox and reminder coordinator. A bounded, explicitly enabled PCM relay uses the existing Doubao WebSocket through iPhone; loss of reachability pauses derived text without stopping audio.

**Tech Stack:** Swift/SwiftUI/Observation, AVAudioEngine, WatchConnectivity, UserNotifications, existing Node service, XcodeGen, existing internal TestFlight tooling.

**Spec:** [Approved design](../specs/2026-11-05-apple-watch-design.md), including the owner's follow-up selection of live text and the existing Private Preview channel.

## Global Constraints

- Original audio first; derived text never replaces it or sends a conversation message.
- Tap Record, tap Finish; no routine countdown/review/Undo wait. Maximum five minutes.
- Seven-day offline binding; never age-delete pending originals; no cross-account upload or preview.
- One scheduling authority on iPhone; notifications have generic copy and exact-version actions.
- Default cloud text consent is off until explicitly enabled for future recordings, naming Doubao.
- watchOS 26.0 and iOS 26.0; native system typography and SF Symbols; no custom icon font.
- Keep the incident-owned resource pause. Light code/host checks first; serialize native verification under the device/session guard. Do not terminate shared services or modify billing/protection.
- Existing Private Preview internal group only; verify Apple VALID and IN_BETA_TESTING. No public link, testers, external beta or App Store submission.

## Review Focus

- Logout/account switch during receive/caption/reminder awaits: revalidate generation; old originals remain owned and recoverable.
- Duplicate/out-of-order transfer or receipt after process death: stable capture identity, hash checking and monotonic delivery state.
- Audio interruption/finalization failure: keep bytes; no success receipt or overwritten recovery slot.
- iPhone background suspension/disconnection during live text: bounded queues/timeouts, quiet pause and uninterrupted original recording.
- Unicode/large text/late caption routes: whole graphemes, stable footer, no preview leakage or active-recording navigation replacement.

## File map

- `apps/watch/WatchProtocol.swift`: validated bindings, manifests, wire requests, receipts, reminder snapshots and caption display policy.
- `apps/watch/WatchCaptureJournal.swift`: protected atomic original/journal persistence, recovery, receipt transitions and acknowledged cache cleanup.
- `apps/watch/WatchRecorder.swift`: one microphone, local original, measured level, bounded PCM feed, interruption/finalization and five-minute lifecycle.
- `apps/watch/WatchSession.swift`: WatchConnectivity ownership, original transfer, caption relay, reminder requests and route priority.
- `apps/watch/WatchViews.swift`, `WatchApp.swift`, `Info.plist`: minimal capture/Recents/detail/consent/reminder UI and notification entry.
- `apps/ios/WatchPhoneBridge.swift`, `WatchPhoneStore.swift`, `WatchSettings.swift`: explicit owner approval, synchronous receive obligation, authenticated drain/receipts, caption relay and contextual settings.
- Existing iOS workspace/delegate/system journal/reminders/project/release scripts: narrow integration only.
- `apps/watch/Tests/`, `apps/watch/test.sh`: real file/state/protocol tests; UI/build checks separate.

### Task 1: Durable owner-bound core

**Interfaces:** `WatchBinding`, `WatchCaptureManifest`, `WatchReceipt`, `WatchJournal(root:)`; `begin(binding:liveText:)`, `finish(id:duration:)`, `recover()`, `apply(receipt:)`, `pending(binding:)`, `audioURL(_:)`.

- [x] Write failing host tests for offline begin/finish/relaunch, stable hash/UUID, wrong binding, lease expiry, corrupted/symlink input, non-monotonic receipts, unacknowledged cleanup and Unicode preview tails.
- [x] Run with `dev-ios-session run -- sh apps/watch/test.sh <registered-artifact>` and observe the missing implementation failure.
- [x] Implement protocol/journal with atomic commit, bounded reads and safe recovery. No model/network calls in the journal.
- [x] Re-run core tests and commit independently.

### Task 2: iPhone approval and delivery

**Interfaces:** `WatchPhoneBridge.shared.bind(_:)`, `connect()`, `invalidate()`, `receive(_:)`; `WatchPhoneStore` persists known owner approvals and receive obligations. Current `SystemCaptureContext` must match before and after awaits.

- [x] Add failing tests proving a synchronous secure copy survives callback return and restart; unknown/wrong-owner binding never enters the system outbox; duplicates compare bytes; old generations cannot execute reminders.
- [x] Implement explicit Connect Watch approval and minimal context publication without copying session credentials. Preserve old-owner receive obligations without exposing them to the next account.
- [x] Stage approved audio in `SystemCaptureJournal` with `watch` provenance; phone receipt follows durable staging; service receipt follows journal acknowledgment. Reconcile on launch/resume.
- [x] Bind at app startup/resume/identity change and invalidate at logout. Add settings and host tests, then commit.

### Task 3: Watch recorder and minimal native UI

**Interfaces:** `WatchRecorder` owns one session; `WatchSession` supplies binding/transport and receipts; `WatchViews` reads explicit observable state.

- [ ] Add failing state tests: repeated Record stays on the current session; new routes defer; interruption preserves a partial original; failed local save blocks replacement; five-minute limit finalizes exactly once.
- [x] Implement AVAudioEngine using the existing original-first `VoiceAudioSink`, measured level and independent 16 kHz PCM queue. Start audio before optional network work.
- [x] Implement black/sage native SwiftUI screens with semantic fonts, stable Finish/Record again actions, accessible names, AOD privacy and reduced motion. Recents exposes actual scope and local playback.
- [x] Add a watchOS application target embedded in iPhone with correct companion ID, microphone/background configuration, icon and release metadata.
- [x] Run host tests, generic Watch/iPhone compilation and native UI checks at available supported sizes; record any runtime/device gate explicitly. Commit.

### Task 4: Live words and derived transcription

**Interfaces:** owner/session/sequence-bound `WatchCaptionPacket`; `WatchPhoneBridge` owns the existing `LiveCaptionSession`; Watch `WatchSession` serializes at most one in-flight 200 ms PCM packet and drops preview safely on backlog.

- [ ] Add failing tests for late/foreign session packets, disabled consent, ordering, bounded bytes, caption tail graphemes and preserved prefix across explicit retries.
- [x] Start relay only for the current explicitly enabled recording. Validate the approved owner and active generation before every packet and callback; never send historical/recovered audio automatically.
- [x] Reuse `ServiceClient.liveCaptionSocket` with a distinct controller identity. On timeout, iPhone expiration, route interruption or network error, cancel the preview and leave original recording intact.
- [x] Show live words in the available height (three/two/one lines with semantic fonts) and quiet Connecting/Listening/Paused/Finishing states without jumping controls. After original delivery, optional final transcription uses that capture's snapshotted consent and returns separate derived text/status.
- [ ] Run protocol/audio/provider-fixture tests and a bounded real synthetic provider check if configured. Commit.

### Task 5: Requested reminders

**Interfaces:** `WatchReminderRequest` carries opaque reminder ID, owner binding, revision and request ID; phone returns exact-version `WatchReminderSnapshot` only after authentication. `RecordReminders` remains the scheduling authority.

- [ ] Add failing tests for stale generation, wrong version/account, repeated completion/snooze, offline no-success acknowledgment and active capture deferral.
- [x] Register the existing notification category on Watch, use generic notification presentation, and route taps to a deferred owner-bound request.
- [x] Fetch exact selected version through the current phone client; show unavailable/connect-iPhone states truthfully. Reuse phone snooze/complete and acknowledge only after persistence.
- [ ] Run reminder host tests and real notification delivery/actions where devices permit; do not duplicate Watch-local scheduling. Commit.

### Task 6: Review, acceptance and actual TestFlight

- [x] Run `npm run check`, `npm test`, existing native suites, Watch suites, signing/profile tests, optimized simulator UI and generic device builds serially. Preserve red runs and corrections.
- [x] Request one independent whole-branch review for account, original durability, caption lifecycle, reminder routing and release packaging; fix confirmed P0/P1 with regression evidence.
- [x] Update testing notes, privacy and delivery docs with actual evidence and remaining physical gates. Inspect final native screenshots for font corruption, clipping and state layout.
- [x] Verify current signing identities/profiles and add only the Watch bundle/profile required by this app; validate all embedded IDs/versions/profiles in archive/export.
- [x] Allocate the next unused version/build after App Store Connect readback. Publish the frozen verified candidate through the existing local/tag pipeline without moving released tags.
- [x] Read back Apple processing, internal audience, Private Preview membership and IN_BETA_TESTING. Only then report TestFlight availability. Hosted CI billing and physical installation remain distinct.
- [ ] Merge only when current applicable repository gates are satisfied; keep issue in progress/need human for a genuine unresolved gate. Save evidence and reclaim only this task's reconstructable products.

## Execution record

Owner already approved implementation, full testing and internal TestFlight publication. Execute inline without another plan-approval loop. The second follow-up explicitly prioritizes recording-time live text, superseding the design's deferred-live-text scope. The initial machine had no attached physical devices and only an iOS Simulator runtime. Apple's watchOS 26.5 runtime is now installed and verified; paired-device acceptance remains separate.

### Implementation checkpoint

Frozen executable source `f23c1c46` is pushed to PR #31, integrated with main `81030f3d`. Host regression: 114 assertions; final Watch device-SDK and iPhone system/extension type checks passed and logs are saved outside Git. Signing-profile (3), distribution (3), static checks and XcodeGen generation passed. Independent review and the final scoped source readback found no remaining P0/P1/P2.

The same-team Watch identifier/profile and dedicated hosted profile secret are configured. This initial checkpoint preceded linked builds and runtime acceptance; the owner subsequently authorized continuing the full serial local release run without further resource-pause questions.

### Final local acceptance

The full native host suite passed 509 printed checks plus four system suites; Watch host regression passed 114 assertions. The repository suite passed 335, skipped one optional path-discovery check and failed zero. Optimized iPhone UI: 22 passed, four optional live-service skips, zero failures. Simulator Keychain: seven scenarios passed. Final Watch UI: four passed on Series 10 42mm/watchOS 26.5, including AX2 text and strict visibility/frame checks. Final Watch device SDK, iPhone/system extension type checks, generic device build, four-target production Simulator build, three profile tests, three distribution tests, five runner tests and static checks passed.

Initial existence-only Watch assertions missed clipped text; real screenshots and stronger geometry assertions reproduced and verified the bounded-layout correction. Watch runtime asset compilation and cross-platform SDK override failures were corrected and preserved. Independent final source/screenshot reviews found no remaining confirmed P0/P1/P2. See [the implementation record](../../apple-watch-2026-11-05.md). Unchecked mixed host/hardware/provider steps retain their unperformed portions; signed archive, upload and Apple availability are the next distinct gates.

### Distribution correction

The first signed candidate 0.1.15/1016 passed local signatures/archive/export but Apple validation returned 90680: the Watch app must be in `Watch/`, not `PlugIns/`. Initial review missed this distribution requirement and its earlier packaging approval is withdrawn. XcodeGen and archive validation now require the correct directory; regression tests reject the old directory, duplicate placement and wrong companion/version/platform. The old tag remains immutable. Corrected 0.1.16 requires fresh source review, packaging builds, signed export and Apple validation/publication readback; runtime Swift files remain identical to the accepted UI runs.

### Verified internal publication

Corrected source `249fb85a7f433373418bf83dc803c2e97304525f`, immutable `v0.1.16`, build 1017 passed clean device/Simulator product checks, five signing/package regressions, a full repository rerun (335 pass/one optional skip/zero failures), signed archive/export and independent actual-product review. Apple server validation and one corrected-build upload succeeded with zero errors. Separate API readback at 03:43:40 UTC confirmed VALID / INTERNAL_ONLY / Private Preview / IN_BETA_TESTING and exact testing notes. Keychain state was restored. Original 0.1.15 failure evidence and tag remain preserved.

At the publication checkpoint, PR #31 remained open and GET-390 remained in progress/need human because GitHub billing prevented applicable hosted checks from starting; no merge gate was bypassed. Subsequent CI/merge status is recorded in that PR and issue. Physical paired-device and provider acceptance remains explicitly unperformed. Unique evidence, signed products and dSYMs are saved outside Git; completed reconstructable build products were reclaimed, the isolated iPhone QA app/service was removed, and the borrowed Primary iPhone was left booted.

### CI continuation

The owner requested continuing delivery after internal publication. The ordinary hosted route is preserved; [temporary, reviewed one-job runners](../../temporary-ci-runner.md) provide an opt-in path to execute actual CI on the shared Mac. A repository-external pre-job policy binds the exact source/base, PR, workflow, run ID and attempt. Native work stays within guarded serial device sessions, and complete UI summaries reject empty or skipped mandatory runs. This changes test/CI tooling only, with no runtime Swift or released tag change. Real execution, conclusions and cleanup must be read from GitHub before reporting this merge gate resolved.
