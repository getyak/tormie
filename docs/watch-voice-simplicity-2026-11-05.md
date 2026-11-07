# Seamless Watch and voice retranscription — GET-397

Status: implementation on `codex/get-397-seamless-watch-voice-retry`; not a published client update. Builds already distributed as 0.1.16/0.1.17 retain their original manual Watch settings until a new release.

## Behavior

The verified signed-in iPhone automatically authorizes the paired, installed Watch app and renews its owner-bound seven-day offline lease. Watch activation, installation changes and reconnection refresh the connection without a separate account setup button. Settings distinguish pairing, installation, activation, app reachability and recoverable errors. A recovery action retries context delivery and pending receipts; lack of interactive reachability does not prevent background original transfer.

New Watch recordings enable live Doubao words and final transcription by default. The setting is explanatory rather than a toggle. Original audio remains separate and can still be captured without a reachable phone/service. Existing capture manifests preserve their own intent; recovered/historical originals never inherit the new default. Sign-out still closes the account connection, and another account cannot claim retained originals.

iOS audio records with no text or an existing derived transcript offer Transcribe / Transcribe again in the held-card actions. Shared progress disables duplicate taps; a failed attempt keeps previous text and the original playable. Each successful result creates a new version through the existing API. Original written captions, missing audio and stale card versions are rejected before ASR dispatch.

## Verification

- Watch host suites: 127 assertions passed (54 journal/core, 49 phone intake/automatic setup, 24 relay/commands). New cases exercise pairing/install prerequisites, old disabled-default migration, stable approvals, expiration and truthful connection states.
- Saved voice retry host fixture: 32 checks passed. Existing derived text can be transcribed again, failed work retains original/text/version, another tap cannot overlap across presentations or versions, a new version gets a new request identity, and stale/written-caption calls do not reach the service. A verified current detail snapshot can lead the feed without disabling transcription. The stale-card, cross-version and newer-detail regressions were each observed failing before their fixes.
- These checks use synthetic temporary data and loopback HTTP, no private workspace, real microphone or provider.
- New Simulator UI checks exercise a long-pressed voice card, shared progress/failure and retry, plus suppression for ordinary text/original written captions. The scene is explicitly presentation-only and does not establish ASR behavior.
- Complete iPhone runtime source types passed against the Simulator SDK. System app, Widgets/Live Activity and Share extension types passed. The complete Watch app passed device-SDK type checking. The synthetic interaction QA host and iPhone UI-test sources also passed type checking; none of these checks builds or executes an app.
- Five interaction-runner unit tests, `npm run check`, Python fixture compilation, Watch plist validation and `git diff --check` passed.
- Independent source review identified two P2 issues: busy state scoped only to one version and a cache-only guard rejecting a newer inspected detail. Both were reproduced, fixed and re-reviewed. The final review found no remaining actionable P0/P1/P2; this is source review, not runtime acceptance.

The full native host suite, Simulator app build and UI execution remain pending: the incident-owned `~/.agent-pause` still prohibits new heavy work. No marker is removed, no occupied device/session is interrupted and no exception is invented. A first type-check attempt also timed out waiting for the shared iOS lock; the later serial run passed. Real paired-device transport, microphone/ASR quality and notifications remain separate acceptance.

## Delivery boundaries

The isolated branch began at freshly fetched main `81030f3` and fast-forwarded the required published 0.1.17 baseline `ac674aa` from PR #36. Its task PR is stacked on that branch to keep the review focused. Dependent mainline merge, applicable hosted CI and a new TestFlight publication remain distinct gates. GET-397 stays In Progress until acceptance is complete.

## Owner-requested merge and publication

The owner subsequently requested merging and publishing this work. PR #38 now targets main and integrates current main `213a092` (the Watch foundation and configurable capture/direct voice entry). It retains the already published sharing/photo baseline from PR #36. A normal merge commit will retain the dependency ancestry rather than dropping those capabilities.

The authorized serial local acceptance path preserves the global pause and shared services. Real GitHub Actions jobs use the existing temporary one-job runner route pinned to the exact private PR, head/base and run IDs. The guard now accepts the positive PR number from its private policy instead of hardcoding PR31, and native validation requires the complete integrated 31-case iPhone suite (27 mandatory, four optional live-service cases) plus all four Watch cases. The task-specific authorization reason is explicit transient route state, removed after the jobs. Passing local commands alone does not satisfy CI; actual job steps/conclusions and cleanup must be read back before merge. Signing, Apple upload, processing and existing Private Preview installability remain subsequent gates.
