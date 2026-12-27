# TestFlight releases

## Version selection for internal updates

App Store Connect groups TestFlight builds by the displayed version (`CFBundleShortVersionString`) and records the build number (`CFBundleVersion`) separately. [Apple’s build metadata guide](https://developer.apple.com/help/app-store-connect/manage-builds/view-builds-and-metadata/) describes the version grouping. On November 20, 2026, the **1.0.0 (1034)** App Review candidate was available in Private Preview alongside **1.0.3 (1033)**. A tester reported seeing 1.0.3 without an update prompt. The candidate's higher build number left its displayed version below 1.0.3.

Before shipping an internal update to a new displayed version, read back the highest iOS version available to the existing internal group and the highest uploaded build number. Compare version components numerically, then select a higher displayed version and a fresh, higher build number. Repeat the checks immediately before upload. For this update, the two baselines are **1.0.3** and **1034**, so the internal release uses **1.0.4 (1035)**. Use the App Review version separately when preparing a formal review candidate.

After upload, verify the exact version and build in Private Preview, including `VALID` processing, `IN_BETA_TESTING` and the expected audience. TestFlight on a physical device is the place to confirm the update button or notification.

## 1.0.5 photo editing and sharing — November 20, 2026

The internal iPhone update **1.0.5 (1036)** uses merged source `d2a214de4a23b7845fb03c31710446d15133d804`, whose tree matches the passing service/Web and native PR checks. It keeps the writing toolbar clear of attached photos, makes loaded note previews available offline, and lets people share a text card while photos load. [Photo fixes and checks](https://github.com/getyak/tormie/pull/119).

App, Widget, Share and Watch were signed and independently verified at the same version and build number. Apple validation passed and the signed package was uploaded once to the existing automatic **Private Preview** group. [Release and distribution evidence](https://linear.app/getyak/issue/GET-587/publish-tormie-105-with-the-iphone-photo-fixes).

## 1.0.3 settings publication — November 16, 2026

The owner requested publication after the settings redesign in [PR #106](https://github.com/getyak/tormie/pull/106). The local signed binary uses merged source `93df7bc3c6e41ebfa69cf7260c5a329296a58b84`, whose tree matches the successful complete PR checks. At `2026-11-16T04:43:11.117Z`, independent Apple readback confirmed **1.0.3 (1033)** as `VALID`, `INTERNAL_ONLY`, an exact member of the existing automatic **Private Preview** group and `IN_BETA_TESTING`, with matching English notes.

App, Widget, Share and Watch signing/export and independent IPA validation passed; Apple validation and one upload returned zero errors. Original Keychain and device-session state were restored. The existing App Review selection remains unchanged. See [the complete settings publication record](ios-settings-testflight-2026-11-16.md) for source acceptance, package hash, testing notes and physical-device limits.

## Public production candidate — November 13, 2026

The new production release uses the hosted service at `https://api.tormie.com`. Legacy preview data remains separate. For a release candidate intended for formal App Review, explicitly export with `TORMIE_DISTRIBUTION=app-store`, test that eligible binary in the existing internal group, and select the same build for submission. The tag workflow below retains its internal-only default. Do not assume an older internal-only upload can be promoted, or that uploading establishes Apple approval. See [the production delivery record](production-delivery-2026-11-13.md) for the current evidence and gates.

Version **1.0.0 (1030)** was delivered locally, processed `VALID` with audience `APP_STORE_ELIGIBLE`, and reached `IN_BETA_TESTING` in the unchanged Private Preview group. The same binary was formally submitted on November 13 at 23:17 Singapore time; official readback is `WAITING_FOR_REVIEW` with automatic release after approval. It is free for 174 countries/regions outside mainland China. No release tag or hosted Actions run was used for this delivery. Local candidates consumed build numbers 1029 and 1030; subsequent release operators must choose a new increasing build number above 1030 rather than reusing them. Public approval and physical-device acceptance remain separate.

## Local native checks

GitHub-hosted macOS builds are paused. Record the exact reviewed commit and run the following checks in a clean, isolated worktree on the shared Mac before merge. Use the registered external artifact directory for both the worktree and test output. Install the locked dependencies, XcodeGen and the Playwright Chromium and WebKit browsers first. Verify the simulator inventory and session profiles before starting.

```bash
set -e
: "${DEV_ARTIFACT_DIR:?Set the managed artifact root}"
export TORMIE_QA_BUNDLE="com.tormie.qa.local$(date +%s)"
phone=$(dev-ios-session select)
reason="Tormie Watch interaction verification"
watch=$(dev-ios-session select --profile watch --reason "$reason")
for suite in contracts cross-client acceptance workspace; do
  dev-ios-session run --udid "$phone" --timeout 7200 -- bash scripts/ci/native-local.sh "$suite"
done
dev-ios-session run --profile watch --reason "$reason" --udid "$watch" --timeout 3600 -- bash scripts/ci/native-local.sh watch
```

Save the exit status, commit and test summaries for every suite. A fresh UI run resets only the designated synthetic QA app. Preserve failed artifacts and use a new output directory for a retry. The CLI candidate workflow retains Linux and Windows PR builds. Full CLI packaging also requires dedicated temporary local runners labelled `tormie-cli-release` for both Mac architectures on a trusted main or CLI release run. Missing Darwin builds block packaging.

## Manual Apple distribution

Pushing a tag no longer starts an upload. Use the signed local release path on the designated release Mac with the reviewed main commit, verified Apple credentials and matching provisioning profiles. Set `RELEASE_VERSION` and `RELEASE_BUILD` from the App Store Connect readback above. Run `python3 scripts/release/ios.py` to archive and export. Validate the IPA before upload and reconcile any interrupted upload with Apple before retrying.

The optional **Publish TestFlight** workflow requires an explicitly provisioned, isolated macOS 26 ARM64 runner labelled `tormie-apple-release`. Keep **publish** off for preflight. To upload an internal build, select an annotated version tag pointing into main history and turn **publish** on. Confirm the workflow run number plus `TORMIE_TESTFLIGHT_BUILD_OFFSET` (default 2000) is above every previous build. Never move released tags or register a signing Mac for pull requests.

## Optional workflow configuration

Create the `testflight-internal` Actions environment and allow only version tags. Restrict creation and updates of release tags to release maintainers. Store `TORMIE_DIST_CERT_BASE64`, `TORMIE_CERT_PASSWORD`, `TORMIE_PROFILE_BASE64`, `TORMIE_WIDGET_PROFILE_BASE64`, `TORMIE_SHARE_PROFILE_BASE64`, `TORMIE_WATCH_PROFILE_BASE64`, `ASC_KEY_BASE64`, `ASC_KEY_ID` and `ASC_ISSUER_ID` as environment secrets, then remove the repository-level copies. The tagging workflow verifies that the annotated tag points into canonical main history before the signing step. No signing material belongs in Git. Only the selected distribution identity is exported; unrelated identities are excluded. Jobs import it into a temporary keychain and remove the keychain, profile and API key on exit. The profile must be an App Store profile for `com.tormie.app` with Sign in with Apple enabled. Renew its certificate/profile before expiry and replace the corresponding secrets.

The runner uses macOS 26 and its supported Xcode, checks for iOS SDK 26 or newer, and generates the project from `apps/ios/project.yml`. XcodeGen is installed from Homebrew when absent. Run **Publish TestFlight → Run workflow** with **publish** off for an unsigned preflight. To retry an existing release, rerun its original tag job to keep the same build number.

## Release content and audience

`TormieReleaseApp.swift` opens the live workspace directly. The historical `Tormie.swift` demo entry point and its bundled photo/video/text fixtures are excluded from the release target. `prepare-release.py` packages the allowlisted brand artwork and native app icon. The archive is checked for its identity, version, signature and excluded prototype fixtures before export.

The manual Actions export is internal-TestFlight-only. The workflow requires the existing internal **Private Preview** group, checks that it has no public link and does not add testers. It does not submit an App Store release or request external beta review. Existing internal testers receive subsequent builds through their group. The app currently uses the approved private service; a connected private network is required. Uploading the app does not make that service public.

Edit `apps/ios/Release/WhatToTest.txt` before tagging to update the version's testing notes. The English beta introduction and feedback contact are configured in App Store Connect. Do not put account credentials or private records in review notes or screenshots. The privacy manifest describes the current implementation; it is separate from public App Store privacy disclosures.

## Verification

The workflow only succeeds after Apple reports valid processing, the internal group contains the build and its internal state is `IN_BETA_TESTING`. Automated distribution is distinct from physical-device acceptance: gestures, haptics, accessibility speech and native identity-provider completion still require device checks. An expired certificate, agreement, revoked API key or Apple outage can block later releases and must be corrected before retrying.

Private Preview must retain automatic distribution. Apple can finish binary processing before its group association is visible. The workflow polls both membership and installable state; it does not manually assign an automatic internal group (that request can return 422 while distribution catches up). A retry reuses an existing uploaded build.

## First verified release — October 30, 2026

Tag `v0.1.0` triggered the workflow without a manual build or upload. Cloud native checks passed (157 checks), the signed archive/export and upload succeeded, Apple processing reached `VALID`, and build `1001` reached `IN_BETA_TESTING` in Private Preview. The group contains one existing owner tester; the build audience is `INTERNAL_ONLY`, with no external beta review. The separate local source check and existing Node suite passed (211 checks). The App Store Connect interface also displayed **Testing**. No physical TestFlight installation is claimed.


## Reading refinement — October 30, 2026

`v0.1.1` / build `1002` is available to Private Preview. Its second workflow attempt resumed the existing valid upload after an automatic-group indexing delay; no duplicate binary was uploaded. The next tag uses a GET-only waiter for automatic internal distribution, rather than a manual internal-group assignment that can return 422. Three release-specific tests and a read-only check against the actual installable build passed.

## 0.1.2 preparation — October 31, 2026

The owner requested a new internal preview containing the [reading/conversation refinement](reading-conversation-2026-10-30.md) and [multimedia composer](conversation-composer-2026-10-31.md). Testing notes now cover double-tap editing, library scrolling, the capsule/glass header, Markdown, multilingual and large-text drafts, photo consent, voice/transcription separation and send recovery.

The new service/personality implementation must be deployed and verified before publishing the native version. Attachment controls require `/config.capabilities.chat_media`; photo understanding also requires `vision`. These fields are additive and the client hides unsupported controls. The acceptance records preserve the earlier local results; this preparation entry does not claim a 0.1.2 upload, valid Apple processing or Private Preview availability. Record those states only after the release workflow verifies them. Physical-device microphone/speaker, hardware keyboard/IME and native OAuth completion remain separate gates.

## 0.1.3 release candidate — October 31, 2026

Both attempts of the 0.1.2 workflow stopped in native verification before signing/upload. The existing tag is preserved. The chat fixture now explicitly closes its readiness file; chat/account-boundary waits allow a bounded 15 seconds, detect an exited child and report the failing stage. Native assertions and application behavior are unchanged. A Web authentication check now allows the finite welcome animation to have completed while its controls are inspected.

A separate actual native/HTTPS smoke exposed object-key-order-sensitive service receipts. New receipt hashes now sort object keys recursively while retaining array order and exact strings; legacy exact-payload receipt hashes remain accepted. Regression checks cover reordered nested objects, changed text/arrays and old receipts. This correction belongs to the private service and does not require a native protocol change. The subsequent 0.1.3 native attempt stopped before upload, as recorded below.

## 0.1.4 verified publication — October 31, 2026

The 0.1.3 tag also stopped before upload; its explicit diagnostic identified a live chat-fixture process that never published readiness. The shared synthetic HTTP transport now binds literal loopback directly, avoiding the standard server's hostname lookup. Three Python regressions and all three fixtures with a failing DNS lookup passed locally, alongside 232 Swift checks. Startup diagnostics remain test-only. No application code or request assertion was weakened.

The non-publishing [native verification run](https://github.com/getyak/tormie/actions/runs/41158254528) passed on the actual macOS 26 runner before another tag. The release-branch workflow uses read-only repository access and no signing secrets. The 0.1.2 and 0.1.3 tags remain untouched. Actual native HTTPS acceptance passes 11 checks, and the complete Node/Web/server suite passes 239 checks.

The [0.1.4 publishing run](https://github.com/getyak/tormie/actions/runs/41158445124) succeeded from source `f39dcc7793847c2f45dba0d9f0006590aca0362d`. The signed archive and export passed, build **1005** uploaded without errors, Apple processing reached `VALID`, and automatic Private Preview distribution reached `IN_BETA_TESTING` at 02:11 UTC on October 31. Testing notes identify 0.1.4. The existing internal audience and private-network service remain unchanged; no public link, external beta review or App Store submission was created.

Cloud verification passed 232 Swift checks, the three new Python transport checks and three distribution checks before signing. This release delivers the reading/expansion and double-tap edits, capsule/glass header, conversational personality, Markdown and recoverable multimedia composer. The companion/media/vision service update and canonical retry fix are active on the owner-private service. TestFlight installability is verified; physical installation, microphone/speaker, hardware keyboard/IME and native OAuth completion remain separate acceptance work.


## 0.1.5 native capture release candidate — November 1, 2026

The owner authorized an internal TestFlight release of direct recording and card-dismissal polish. The candidate starts from the exact 0.1.4/main tree and includes only the native capture/media dependencies, new original-audio controls, compact local-playback review, cancellation stabilization and editor keyboard isolation. Agent space, conversational onboarding, MCP/connection management, Web and server work from the local checkout are excluded. The Tormie header retains account-settings entry in this scoped candidate.

The native release reuses existing generic original-attachment APIs and does not require a service migration or deployment. Original recordings remain account scoped, are retained before review, and are never transcribed solely by releasing a held microphone. The test notes cover tap/cancel, hold/release, slide cancellation, larger text, local playback, interrupted saves and editor/keyboard dismissal. Camera/media capture dependencies retain their explicit review and recovery paths.

This entry records candidate scope only. Apple processing, build number and Private Preview availability must be recorded after the tag workflow verifies them. Physical installation, microphone/speaker, finger/haptic feel, VoiceOver speech and native OAuth remain separate acceptance work.

Pre-tag local acceptance for this isolated candidate: **293 Swift checks**, three Python fixture-server checks, three internal-distribution checks, the full Node/Web/server suite and the simulator build passed. This count intentionally differs from the 383-check full working tree, because unrelated Agent/onboarding/MCP implementations and their tests are excluded. A read-only review verified the preserved capture behaviors and confirmed that server/Web sources stay at the 0.1.4 baseline.


## 0.1.5 verified publication — November 1, 2026

The [0.1.5 publishing run](https://github.com/getyak/tormie/actions/runs/41261674779) succeeded from source `6f23ced9efbb15989b88ae94e9b0086fa6afff8d`. The signed archive/export passed and build **1006** uploaded without errors. Apple processing reached `VALID`, then the existing Private Preview group reached `IN_BETA_TESTING` at 01:39 UTC on November 1. The testing notes identify 0.1.5. No public link, audience expansion, external beta review, App Store submission or backend deployment was created.

The [pre-tag cloud native run](https://github.com/getyak/tormie/actions/runs/41261559492) passed on the isolated candidate before publication. Local acceptance passed 293 Swift checks, three Python fixture-server helper checks, three distribution checks, all 239 Node/Web/server tests, repository checks and the simulator build. Source review confirmed that Agent/onboarding/MCP and server/Web changes were excluded; the signed release includes only the native capture/media dependencies and the direct-recording/card-dismissal refinement. [PR #5](https://github.com/getyak/tormie/pull/5) retains the reviewable release diff.

TestFlight installability is verified. Physical installation, microphone/speaker, finger/haptic feel, VoiceOver speech and native OAuth remain separate acceptance work.

## 0.1.7 release candidate — November 2, 2026

The owner requested merging every open Tormie PR and publishing a new internal TestFlight. All ten existing PRs were already merged when checked; current main is `fc94141d09131f53e5dae2712800aeeb91480645`, with successful service/Web CI. The latest published tag is 0.1.6. This candidate starts from that current main and updates the testing notes for the native record-card timestamps from [PR #8](https://github.com/getyak/tormie/pull/8), while retaining account-isolation and recording-recovery checks.

The full capture date/time belongs inside each card, in the viewer's current time zone, without separate day headings. Original timestamps, ordering and exact-version references retain their existing behavior. The unified feedback pipeline from [PR #9](https://github.com/getyak/tormie/pull/9) and slow-sync responsiveness from [PR #10](https://github.com/getyak/tormie/pull/10) are Web/service source changes; this native publication does not claim new native feedback controls or a service deployment.

This entry records preparation only. Native verification, the simulator build, signed upload, Apple processing and Private Preview installability must be recorded from their actual results. Publication reuses the existing private service and internal audience, without adding testers, a public link, external beta review or an App Store submission. Physical installation and device acceptance remain separate.


## 0.1.8 local publication candidate — November 3, 2026

The owner authorized a local signed publication and an update of the existing private Mac mini service through its remote repository. The native candidate starts from merged main `7319ad66fa9dc6ca8e41a8086bb96efdec873458` (PR #13), including PR #12's native touch behavior. It delivers reading-chrome isolation, native paging/settling, reused account-bound API transport, the owned Agent configuration space and primary-conversation isolation. Updated English testing notes describe the scope and remaining device checks.

The existing App Store Connect account reports 0.1.7/build 1008 as its newest upload. The next tag-workflow sequence is 9, so this candidate reserves 0.1.8/build 1009 for the same internal-only pipeline. Existing local signing/profile and keychain-backed upload credentials are used without committing them. GitHub-hosted checks could not start because of the account's billing/spending restriction; the native source has completed local acceptance as recorded in [the fluidity report](native-fluidity-2026-11-03.md). Release verification and the signed archive/export run again locally before upload.

Publication remains limited to the existing Private Preview internal group and private-network service. Apple processing and installability must be recorded from their actual results. No public App Store submission, new tester, public link, DNS or email change is included. Physical-device acceptance remains open.


## 0.1.8 verified local publication — November 3, 2026

Tag `v0.1.8` identifies main `1305a6ed62588c1a3b7fdb40d67b2e44e96e2b9a` from [PR #14](https://github.com/getyak/tormie/pull/14), with the native implementation from PRs #12 and #13. The actual native/release subtree was verified equal to the locally archived source. A local Release archive and App Store Connect IPA export passed bundle/version, signature and excluded-prototype checks. The 10,988,788-byte IPA has SHA-256 `18bb07fb65e1a44ee927946523fc2bd111cb90f6eae09c23742a30a04109e82d`.

Local upload of **0.1.8 / build 1009** succeeded without errors at 01:34:27 UTC. Apple processing reached **VALID** and the existing automatic **Private Preview** internal group reached **IN_BETA_TESTING**. Readback confirmed group membership, internal-only audience, no public link and an exact match to the committed English testing notes. No tester was added, external beta review requested or App Store submission created.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41560401788) allocated sequence 9/build 1009 but could not start because of GitHub's account billing/spending restriction; its release job had no allocated runner and zero executed steps. Publication used the verified local signing/export/upload path and existing keychain-backed credentials instead. The tag was not moved, no status/protection/billing setting was altered, and a later workflow retry can resume this existing upload. This is not a successful hosted-workflow claim.

Repository checks, 358 Swift assertions, three Python fixture helper checks and three internal-distribution tests passed again before the local archive. The earlier simulator/functional UI evidence and cold timing outlier remain in [the fluidity report](native-fluidity-2026-11-03.md). Before the native upload, the private service was updated and the actual account-bound native transport decoded its live Agent/task/message responses; [the operation record](operations.md) documents the exact source overlay and existing test-suite limitations.

The build is installable in the existing internal group. Physical installation, finger feel, microphone/speaker, haptics, VoiceOver and native OAuth completion remain unverified. Connect to the approved private network before signing in.

## 0.1.9 recording update candidate — November 3, 2026

The owner requested another TestFlight update. The candidate starts from 0.1.8/main and includes the native recording panel, shared toolbar hold gesture, upward hands-free lock, reversible left-slide cancellation and expand-only card hold. Existing reading, Agent and account boundaries are preserved; unrelated work in the older checkout is excluded. English testing notes identify the new gestures. See [the scoped release record](native-recording-0.1.9.md).

Fresh local verification passed 362 Swift checks, three Python fixture helper checks, all 306 repository tests, three internal-distribution checks, repository checks, the simulator build and three functional simulator UI tests. A failing reading-header check caught and verified the correction of a modifier-order integration regression before publication. The final signed Release archive and internal-only IPA export for 0.1.9/build 1010 passed. This candidate entry does not claim upload, Apple processing or Private Preview availability.

## 0.1.9 verified local publication — November 3, 2026

Tag `v0.1.9` identifies source `7411d4921d2e5cb1993f098960476e580ccdc1e8` from [PR #16](https://github.com/getyak/tormie/pull/16), open at publication. The final signed archive/export passed identity, version, signature and excluded-prototype checks. The 11,034,659-byte IPA has SHA-256 `6984c4d2c3fc5954b8b0306df6ad732bb7f08e5d9e9da4dcc235d5995c4f1fbd`.

Local upload of **0.1.9 / build 1010** succeeded without errors at 04:13:18 UTC. Independent readback at 04:24:28 UTC confirmed Apple **VALID**, audience **INTERNAL_ONLY**, existing **Private Preview** membership and **IN_BETA_TESTING**. The English testing notes exactly match the committed version. Automatic distribution remains enabled with no public link, new testers, external review or App Store submission.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41576567910) allocated sequence 10/build 1010 but GitHub's payment/spending restriction prevented runner allocation and every job step. Local signing/export/upload supplied the verified publication. The tag remains unchanged; no billing, repository protection, audience or private-service setting was altered. This is not a successful hosted-workflow claim.

Fresh native checks, simulator compilation and all three functional UI tests passed after the final reading-header correction; the complete 306-test repository suite and release checks also passed. See [the release record](native-recording-0.1.9.md) for scope and evidence. The build is installable by existing internal testers; physical installation, audio quality, finger/haptic feel, VoiceOver, external keyboard and native OAuth remain separate acceptance work.

## 0.1.10 publication preparation — November 3, 2026

The owner explicitly requested publishing the GET-372 navigation/capture work in PR #18. Remote tag `v0.1.9` already exists for the separate recording-panel candidate, so this work prepares **0.1.10** without moving or reusing that tag. The release notes describe return controls, continuous paging, direct capture with Undo, derived live captions and quick photo selection. The reading-header modifier-order correction from the 0.1.9 candidate is also preserved.

This entry records preparation only. The latest implementation's prior native tests/build and final static review do not establish final-candidate acceptance or publication. On the owner's renewed request, both final-head GitHub jobs were retried once; both were rejected before runner allocation again because of recent account payment failures or insufficient spending allowance. The incident-owned local heavy-work pause remains active; the safe-cache dry run found no candidates, and routine/deep maintenance remained in its existing cooldown. No billing/protection setting, pause marker, tester audience or released tag was changed.

Signed archive/export, upload, Apple processing and Private Preview installability remain unperformed for 0.1.10. The existing local publication tooling and internal group remain the intended path once the final candidate can be verified. No App Store publication is claimed.

## 0.1.10 local release gate — November 3, 2026

After the preparation checkpoint above, the owner explicitly approved one serial
local acceptance and publication run while preserving the global host pause.
The frozen native source `a0670ca5dfb4c124d957981d34952e686d58f60d` passed all 14 optimized synthetic UI cases,
392 Swift checks, three fixture checks, five runner checks and three distribution
checks. The service/Web suite passed 305 tests, failed zero and skipped one
optional FFmpeg path-discovery check; repository static checks passed. First
failures, corrections, browser selection and device limits are recorded in
[the capture verification record](native-capture-2026-11-03.md).

GitHub billing still prevents hosted CI execution. The owner-approved passing
local checks are the publication basis; no hosted status or repository
protection is changed. A compatible Tormie profile uses an existing distribution
certificate with the previous entitlements. Signed upload, Apple processing and
internal-group availability will be recorded from their actual receipts.

## 0.1.10 verified Private Preview publication — November 3, 2026

[PR #18](https://github.com/getyak/tormie/pull/18) merged normally at
`fccf481c191d0d6c4941680a2f05face4586a827`. Immutable tag `v0.1.10` identifies
that source. Its iOS, release-tooling, service and Web trees match the locally
verified source `a0670ca5dfb4c124d957981d34952e686d58f60d`; the final difference
is verification documentation.

The local Release archive, signature validation, App Store Connect export and
upload succeeded for **0.1.10 / build 1011**. The IPA is 11,457,770 bytes with
SHA-256 `56b8ad5a3dccbfc0e18d88aa884ffb4ff06f73c459eedec0eeff484f95467b35`.
Bundle/version checks and excluded-prototype checks passed. The first signing
attempt was cancelled at a login-keychain prompt. The successful attempt reused
the exact existing team distribution identity in its CI signing keychain; the
original search list and locked state were restored without changing login ACLs.

Apple readback confirmed **VALID**, **INTERNAL_ONLY**, membership in the existing
automatic **Private Preview** group, and **IN_BETA_TESTING**. The committed English
testing notes match Apple's stored text. The post-upload distribution poll first
timed out on an Apple API request; independent readback and the resumed existing-
build verification then passed. This was not an additional upload. No tester,
public link, external beta review or App Store submission was added.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41657444145)
allocated sequence 11/build 1011 and later finished cancelled before runner
allocation (`runner_id=0`, zero executed steps). Other hosted checks were
rejected before runner allocation for billing.
This release used the owner's explicitly approved serial local acceptance basis;
no hosted success status, protection setting, billing configuration or old tag
was changed. The full local results and first failures remain in
[the capture verification record](native-capture-2026-11-03.md).

Installation and connected behavior still use the approved private network.
Physical microphone/ASR/Photos permission flows, VoiceOver speech, haptics and
device frame pacing remain separate acceptance under GET-367.

## 0.1.11 voice release gate — November 4, 2026

The owner requested merge and publication of GET-376. One serial local run retained the global pause and existing Simulator. Local verification passed 315 service/Web/tooling tests with one optional FFmpeg discovery-path skip, 432 Swift checks, three fixture checks, five audit-runner checks, three distribution checks, the complete Simulator build and all 14 optimized synthetic UI cases. First failures and corrections are retained in [the voice verification record](native-voice-refinement-2026-11-04.md). Independent review found no remaining actionable P0/P1/P2.

GitHub account billing/spending restrictions still prevent hosted checks from executing. These actual passing local checks and the owner's publication request are the release basis; no hosted success, protection/billing change or old-tag move is used. Version 0.1.11 targets only the existing Private Preview internal group. Signing/upload, Apple processing, group availability and the private-service activation will be recorded from their actual receipts.

## 0.1.11 verified Private Preview publication — November 4, 2026

[PR #20](https://github.com/getyak/tormie/pull/20) merged normally using the repository's supported squash method at `0a486d3dbcb3e852ed3baa5881acc87bfbd1df8d`. Immutable tag `v0.1.11` identifies that source. Its tree matches the reviewed PR head; production code matches the locally accepted native source `fc8157f`, with subsequent differences limited to acceptance documentation and the private-service overlay record.

The local Release archive, signature/bundle validation, internal App Store Connect export and upload succeeded for **0.1.11 / build 1012**. IPA size: 11,613,329 bytes; SHA-256 `c9d226cf7cbe6f5e7af9bf0c8aa74091e86bfef53d19ad174ad6f12fae361bbd`. The existing exact team distribution identity and compatible installed Tormie profile were reused. The prior keychain search list and locked state were restored; login ACLs were unchanged.

Apple independently reports **VALID**, **INTERNAL_ONLY**, membership in the existing automatic **Private Preview** group and **IN_BETA_TESTING**. The stored English testing notes match the committed 0.1.11 notes. The uploaded build was read back without another upload. No tester, public link, external beta review or App Store submission was added. This establishes internal-group availability, not a new physical-device installation.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41708580421) allocated sequence 12/build 1012 and was cancelled while queued, without a runner or executed steps, to avoid duplicate local/hosted publication. The final PR service/Web check [41708401436](https://github.com/getyak/tormie/actions/runs/41708401436) failed before runner allocation with GitHub's explicit billing/spending annotation. Publication uses the documented passing local basis; no hosted success, billing/protection setting change or old-tag movement is claimed.

The private service now runs the reviewed `20261104-voice-011-f89fdd6-overlay` over the prior resident release, with the previous release retained for rollback. Backup and independent copied restore checks passed before activation. Atomic current-link replacement and a targeted SIGTERM were followed by a different PID whose working directory matches the candidate. Existing capabilities and runtime environment were read back unchanged; Doubao live captions are available. Stable dependency roots and the prior resident release remain retained.

A dedicated assistant test session verified private-network HTTPS → WebSocket → real Doubao using only newly generated synthetic Chinese/English audio: 14 caption updates, both languages recognized with no language override. No record/history was read, written or submitted to a model; that smoke session was revoked. This is a bounded service/provider check, not microphone quality, broad ASR accuracy or latency evidence. Physical audio, hardware interruptions, VoiceOver speech, haptics and frame pacing remain under GET-367.

## 0.1.12 publication preparation — November 4, 2026

The owner requested synchronizing local source, merging all open PRs and publishing another internal preview, tracked in GET-384. Historical release PR #16 was reconciled against current main and merged as `7b23ff8`; its final diff adds only the missing 0.1.9 publication history. All runtime files retain their newer main implementations. PR #24 integrates GET-379 through GET-383: system capture entrances, original-only Share staging, deliberate background recording with Live Activities and private exact-version reminders. Updated English testing notes identify 0.1.12 and retain the voice and persistent-session checks.

Independent review found and verified corrections for a late recording completion clearing a replacement session, file-backed plain-text shares losing their bytes, escaped text producing unreadable frozen receipts, retained recording audio sessions and metadata exceeding the existing API budget. Original bytes and selected text remain separate. Oversize checkpoints leave the prior readable receipt intact. The review of the final fixes found no remaining actionable P0/P1/P2.

The complete service/Web/tooling suite passed **324 tests, zero failures and one optional FFmpeg path-discovery skip**. The first attempt reused a dependency installation missing `ws`; the matching existing installation was then reused. Two legacy offline fixtures were corrected to revoke the former account before automatic reconnection, retaining the original-byte, account-isolation and deduplication assertions. No Web runtime behavior was changed by that fixture correction.

Native acceptance passed **438 printed assertions**, three fixture helpers, four focused system host suites, five interaction-runner checks, two profile/export tests and three internal-distribution checks. The complete unsigned Simulator build includes the main app, Widget/Live Activity and Share targets. The separate actual Simulator Keychain check passed verified cold restoration, renewal, transient network recovery, identity drift and explicit logout. The optimized synthetic interaction run remains a separate gate.

The first interaction run passed 13 of 14 cases. Its recovered-voice case saved the complete caption and checksum-matching original, but a fixed synthetic capture date placed the record at position 112 outside the virtualized first page. The QA fixture now records its capture time once and preserves it through recovery. A subsequent run exposed a real historical-conversation jump: content-size changes were re-anchoring a partly visible message to its top. The client now preserves the native reading offset whenever bottom following is paused. The failed run was stopped after recording that defect; the harness also resets synthetic delay during teardown so a failed case cannot leave later cases artificially slow. The original viewport assertion remains unchanged.

Both targeted regressions then passed on `14d713e`: delayed updates preserve historical reading, and a recovered voice original retains its caption and playback after restart/send. The final complete interaction suite and incremental application/extension build run separately on the same runtime source before merge/publication.

A later complete run passed its first eleven cases, then stopped producing frames after the first interactive keyboard-dismissal swipe. The exact QA process stayed near 99% CPU; all 738 sampled main-thread stacks were inside SwiftUI graph/lazy-layout updates. The owned failed run and QA process were stopped without changing the shared Simulator. Conversation scrolling now dismisses the keyboard immediately instead of progressively resizing it during the drag. The original keyboard/draft, paused-history and Return to Latest gestures/assertions all passed on `78886fc`; the formerly hung case completed in 33.8 seconds. This is bounded Simulator evidence, not a general device-performance result or proof of a particular framework implementation defect.

The final full optimized run on `78886fc` passed **all 14 interaction cases with zero failures** in 378 seconds. Both the historical-reading regression and keyboard-dismissal/Return to Latest case passed again in that complete run, followed by rapid page reversal and recovered voice caption/send/playback. The final main-app/Widget/Share Simulator build also passed. Subsequent candidate differences are release evidence only; the signed publication must verify equality with this accepted runtime source.

The owner explicitly approved one serial local acceptance/publication run while preserving the incident-owned global pause and existing Primary iPhone. Hosted jobs still fail before execution because of GitHub account billing or runner capacity; these local results do not claim hosted success or change billing/protection settings. The current Apple readback reports 0.1.11/build 1012 as the newest upload. The next release is intended to use 0.1.12/build 1013, without moving any existing tag.

The owner confirmed the new capture App Group and its association with only the app, Widget and Share identifiers. Three active App Store profiles were generated, decoded and verified against their exact bundle/team, capture group and the existing distribution certificate; Apple sign-in remains enabled for the app. The matching encrypted repository release inputs were updated. No new certificate/private key was created. No new tag, signed archive/export, upload, Apple processing or 0.1.12 group availability is claimed by this preparation entry. The existing private service and internal audience remain the release boundary; physical system-surface acceptance is still separate.

## 0.1.12 verified Private Preview publication — November 4, 2026

[PR #24](https://github.com/getyak/tormie/pull/24) merged at `38988d227d4a296403bf9ad6b70e6a4982dd67cb`. Immutable tag `v0.1.12` identifies that source. Its complete tree matches reviewed head `7a86cf2`; its native, release, service, Web and test code matches accepted source `78886fc`. Historical publication PR #16 also merged, preserving the newer runtime code. The first-failure and final acceptance evidence above remains part of this release record.

The local Release archive and App Store Connect export succeeded for **0.1.12 / build 1013**. Archive signatures and the exported app, Widget/Live Activity and Share bundles were independently checked for their exact identifiers, version/build and capture-group provisioning. Prototype fixtures are excluded. The IPA is **12,507,723 bytes**, SHA-256 `7a73c04336d3dfbb7c15ed9207b83da0e0370f2d21f1c81dbd02196f6de88a27`. The existing distribution identity was reused; the prior keychain search list and locked state were restored and verified before uploading. Login ACLs were unchanged.

Upload completed without errors. Independent Apple readback at **03:00 UTC on November 4** confirmed **VALID**, **INTERNAL_ONLY**, membership in the existing automatic **Private Preview** group and **IN_BETA_TESTING**. The stored English testing notes exactly match the committed 0.1.12 notes. The upload was performed once; processing and group availability were checked separately. No tester, public link, external beta review or App Store submission was added.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41762811928) allocated sequence 13/build 1013 but failed before runner allocation with GitHub's billing/spending annotation; its release job executed zero steps. Publication used the owner's explicitly approved serial local acceptance, signing and upload path. No hosted success, billing/protection change or old-tag movement is claimed. The three verified profiles are also configured as encrypted release inputs for future hosted runs.

The complete service/Web/tooling suite passed 324 tests with zero failures and one optional FFmpeg discovery-path skip. Native verification includes 438 printed assertions, four system host suites, fixture/runner/signing/distribution checks and actual Simulator Keychain recovery. The final app/extension build and all 14 optimized synthetic interaction cases passed on the accepted runtime. This establishes source acceptance and internal TestFlight availability; it does not establish a physical-device installation, system discovery, notification delivery, background microphone behavior, accessibility speech or hardware frame pacing. Connect to the approved private network before signing in. The existing private service was not deployed by this publication.

## 0.1.13 publication preparation — November 4, 2026

The owner requested publication after merging the chat refinement. PR #27 is already merged at `1a91cc77d314d0630228cb2344ed4bd932f435da`, after voice/card PR #26 at `2da2cf1`. This candidate starts from that current main. English testing notes cover distinct chat bubbles, stable reply/keyboard/history behavior, native Markdown, explicit quote replies, focused voice choices and card actions. Existing system-capture, original-recovery and account boundaries remain part of the notes.

The combined source exposed leftover conflict markers and a missing function boundary in the optional interaction suite. Both sets of UI cases are retained. The real-reply observation now also instruments the merged native List's settlement callback, preserving the existing unique-response/native-viewport assertion. These are QA integration corrections; product runtime source remains equal to the merged main at this preparation checkpoint.

Hosted jobs still cannot start because of GitHub account billing/spending restrictions. As in the preceding documented local releases, the owner's publication request authorizes one serial local acceptance, signing and publication run while preserving the global host pause and existing Primary iPhone. It does not change hosted check results, billing, repository protections or existing tags. The complete merged-source checks, signed archive/upload and actual Apple processing/group readback must be recorded before claiming availability. Distribution remains limited to the existing automatic Private Preview internal group and approved private service, without new testers, public links, external review, service deployment or App Store submission.

### 0.1.13 merged-source acceptance

Actual combined-source compilation also exposed missing focused-record callbacks in LiveRecords. The PR26 focus, saved-transcription retry and shared-state arguments were restored, and the large workspace expression was split without changing modifier order. A completed host run reached every preceding group before the newly added saved-voice command failed to include ChatMarkdown; the dependency was corrected and that final group passed all 15 checks. Earlier groups and their source files remained unchanged. Together these runs cover every native host suite, including 25 Markdown, 6 timeline and 13 reply-handoff checks. First compiler failures and the corrected final-group result remain separate.

The first complete optimized UI run then exposed an outgoing focus overlay swallowing the next background tap and a history control that did not appear despite native distances above one viewport. The overlay now releases hit testing/accessibility immediately on close. The conversation reads its presentation flags in its owning body before deferred reader/inset construction. Diagnostic events confirmed that the failing history case was paused and over 2,100 points from the bottom with a 698-point viewport; the observation-dependency explanation is an evidence-supported inference, not a framework-wide conclusion. Temporary diagnostic state reads were removed before acceptance. Keyboard cases type and delete a real character, require visible software keys, use bounded physical drags to browse far enough back and explicitly verify keyboard disappearance. Distance thresholds and newest-message/native-bottom assertions were retained.

Clean accepted runtime source `2f9846513997f3581e53e7f4e2abc07aa625404c` passed the production Simulator app, app/Widget/Share build and actual Simulator Keychain recovery. The full optimized interaction run `release013f` executed 25 cases: **21 passed, 4 optional live-session cases skipped, 0 failures**, in 503.7 seconds. It covers both merged feature sets, paused history, repeated real software-keyboard dismissal, focus actions and request-correlated native bottom following. The four live cases require separately prepared credentials and were deliberately not replaced with a loopback claim. The earlier genuine provider/quote demonstrations remain revision-scoped evidence in the chat record.

The service/Web/tooling suite passed **324 tests, 0 failures and 1 optional FFmpeg path-discovery skip**. Repository checks, five runner tests, two signing/profile tests and three internal-distribution tests passed. An independent read-only review of the accepted integration found no remaining confirmed P0/P1 and no weakened relevant assertion. The global pause hash was preserved, and the borrowed Primary iPhone was left booted. Subsequent release-preparation differences are documentation only; signing must verify native/release/source equality with this accepted commit. Upload and Apple availability are still separate gates at this checkpoint.


## 0.1.13 verified Private Preview publication — November 4, 2026

[PR #28](https://github.com/getyak/tormie/pull/28) merged normally at `0857c4b86b9bd0d103ea23abc305d55e6b9658bf`. Immutable tag `v0.1.13` identifies that source. Its complete tree matches the reviewed preparation head; its executable native, release, service, Web and test sources match accepted runtime `2f9846513997f3581e53e7f4e2abc07aa625404c`. The preceding merge integration failures and their corrections are retained in the acceptance record above.

The local Release archive and internal App Store Connect export passed for **0.1.13 / build 1014**. The archive and exported main app, Widget and Share bundles were checked for their exact identifiers, version/build, signatures and capture App Group. Prototype fixtures are excluded. IPA size is **12,851,291 bytes**, SHA-256 `1b2ccce5725308ae1f8419f33251b94ae189042c097c5b98af0f6de2aa43a6dc`. The existing exact distribution identity and compatible profiles were reused. The original keychain search list and locked state were restored and verified; login ACLs were unchanged.

Upload completed once with no errors. Independent Apple readback at **15:37:18 UTC on November 4** confirmed **VALID**, **INTERNAL_ONLY**, membership in the existing automatic **Private Preview** group and **IN_BETA_TESTING**. The stored English testing notes exactly match the committed notes (SHA-256 `3543d4e539c445eb7884c7623130e104286a86413d89ffea4acfecdc64df4811`). The first processing query encountered a transient TLS connection reset; resumed verification read the existing uploaded build and did not upload again. No tester, public link, external beta review or App Store submission was added.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41857381082) allocated sequence 14/build 1014 and was cancelled while queued to prevent duplicate local/hosted publication. Readback confirmed no runner allocation and zero executed steps. Hosted billing/capacity restrictions remain; this release uses the owner's documented local acceptance/publication request, without changing check statuses, billing, protections or old tags. The incident-owned global pause and existing borrowed Simulator were preserved.

This delivers the merged chat bubbles/Markdown/quotes, focused voice/card interactions and verified integration corrections. It establishes internal TestFlight availability, not physical installation, microphone/ASR quality, haptics, VoiceOver speech or hardware frame pacing. The existing private service and internal audience remain unchanged; connect to the approved private network before signing in.


## 0.1.14 publication preparation — November 5, 2026

The owner requested merging GET-389 and publishing its internal TestFlight update after the implementation review. PR #30 supplies populated-entry/scrolling improvements, quiet bubbles and grouped/revealed time, held-message actions and selection, native attachment panels, durable attachment captions and a writing entry that survives dock collapse. The new server reaction contract and constrained Agent tool remain separate service source work; the current private service does not advertise message_reactions, so those native controls remain capability-gated until a separately authorized service deployment.

The renewed merge/publication request follows the existing documented one-run serial local acceptance/signing/publication path while retaining the incident-owned pause and the borrowed Primary iPhone. This is not hosted-CI success and changes no check status, protection, billing, service deployment or existing tag. The current Apple preflight reports 0.1.13/build 1014 as the newest build. Version 0.1.14/build 1015 is the next candidate; full native/release checks, signed source equality, upload, Apple processing and existing Private Preview group availability must be verified before publication is claimed.


### 0.1.14 accepted native source

[PR #30](https://github.com/getyak/tormie/pull/30) merged normally at `d36907b7a5aa8c7c9773b01d8ae2ea487233669d`. Its complete tree matches reviewed head `3926fbf`; executable sources match accepted runtime `5995c83160506ff3d184c3ab972642a20adf0fdf`. The first interaction failure and recovery-label correction are retained in [the everyday-chat record](everyday-chat-2026-11-04.md).

Final local acceptance passed **509 printed native host checks**, four named system host suites, the production main App/Widget/Share Simulator build and seven actual Simulator Keychain/session scenarios. The complete optimized Simulator rerun executed **26 cases: 22 passed, 4 optional real-session cases skipped, 0 failures**, in 525.551 seconds. The complete service/Web/tooling suite passed **335 tests with 1 optional FFmpeg discovery-path skip and 0 failures** (336 total); repository, runner, signing/profile and internal-distribution checks passed. Independent source and actual Simulator screenshot reviews found no remaining required correction. Hosted GitHub execution and ECC Tools scanning remain unavailable, and no successful hosted run or external audit is claimed.

This release preparation changes only testing notes and documentation relative to the merged accepted code. The existing App, Widget and Share profiles were validated for exact bundle/team, capture App Group and the existing distribution certificate. Signed archive/export, upload, Apple processing and Private Preview membership/installability remain separate next steps. Existing service capabilities, internal audience, pause marker and device state remain unchanged.


## 0.1.14 verified Private Preview publication — November 5, 2026

[Feature PR #30](https://github.com/getyak/tormie/pull/30) merged at `d36907b7a5aa8c7c9773b01d8ae2ea487233669d`. [Release preparation PR #32](https://github.com/getyak/tormie/pull/32) merged normally at `004c3064ebeaa09904d2af49aae5b25ea60c43a2`; immutable tag `v0.1.14` identifies that exact source. Its complete tree matches reviewed preparation head `9eb6b40`. Executable sources match accepted runtime `5995c83160506ff3d184c3ab972642a20adf0fdf`, with only testing notes and documentation changed afterward. The final local acceptance results and first interaction failure/correction are recorded above.

The local Release archive and internal App Store Connect export succeeded for **0.1.14 / build 1015**. The archived and exported App, Widget and Share bundles were independently checked for exact identifiers, version/build, distribution signatures, Apple sign-in and the capture App Group. Prototype fixtures are excluded. IPA size is **13,063,588 bytes**, SHA-256 `76a1191ac86a7016a9bc93196de350a3adaa9a79083436a409d90342a113ef7f`. The existing matching distribution identity and profiles were reused. An initial temporary signing helper passed the wrong `usePassword` flag and stopped at an unexpected system dialog before any archive started. That owned attempt was terminated, its original keychain state restored and verified, and the flag corrected against the installed SDK header. Independent review checked the correction. The successful run then restored and read back the original keychain search list and locked state; login ACLs were unchanged. Both attempt/restoration receipts are retained.

Upload succeeded once with no errors. Independent Apple readback at **17:51:36 UTC on November 4** confirmed **VALID**, **INTERNAL_ONLY**, membership in the existing automatic **Private Preview** group and **IN_BETA_TESTING**. The stored English testing notes exactly match the committed notes, SHA-256 `60a34e5c01321a9a59ee65f11cae07b44cb4f70ce14380421e9864406eb44221`. No tester, public link, external beta review or App Store submission was added.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41878795846) reserved sequence 15/build 1015. Cancellation was requested while queued; aggregate API status lagged the completed release job. Final readback confirms **cancelled**, no allocated runner and zero executed steps. Publication used the owner's documented serial local acceptance/signing/upload path, without claiming hosted success or changing billing, protections or existing tags. The incident-owned pause and borrowed Primary iPhone were preserved.

This establishes internal TestFlight availability for the quieter conversation, time reveal, held-message actions, native attachment panel, durable captions and writing entry. The private service was not deployed and still does not advertise `message_reactions`; native reaction controls remain capability-gated until the matching service is rolled out separately. Synthetic Simulator and source acceptance do not establish physical installation, hardware frame pacing, Photos-library permission behavior, VoiceOver speech or real-provider response quality. Connect to the approved private network before signing in.


## 0.1.15 photo access and sharing preparation — November 5, 2026

The owner explicitly selected verification and inclusion of [photo access PR #34](https://github.com/getyak/tormie/pull/34) (GET-393) and [composed sharing PR #35](https://github.com/getyak/tormie/pull/35) (GET-394) in the next internal TestFlight release. [GET-395](https://linear.app/getyak/issue/GET-395/publish-photo-access-and-beautiful-sharing-to-testflight) tracks the integrated release. Watch PR #31 is outside this candidate.

The isolated candidate starts from main `81030f3`, integrates photo-access head `189781e` and sharing head `831cfec`, and retains both decision entries after their documentation conflict. English testing notes now cover direct first-use Photos permission, denied/limited/full behavior, local card previews and full-text pagination, selected-message privacy, system sharing recovery and existing original export. There is no server API or private-service deployment change in these two PRs.

Initial integrated static checks and three selected-content/pagination host tests passed. Full service/Web tests, native host suites, the production App/Widget/Share Simulator build, focused Photos/sharing runtime acceptance, independent review, merge, signing, upload and Apple readback remain pending. The global incident pause remains active. Hosted Actions failures must not be reported as passing or silently bypassed; record the actual authorization and evidence before proceeding. This entry is preparation, not publication.


The integrated source review subsequently found and fixed a Web text-size/detail-toggle reflow race. Its real Chromium regression failed before the fix and passed afterward; independent patch review found no remaining confirmed P0/P1/P2. Five runner evidence/identity regressions, two signing-profile regressions and three internal-distribution checks passed. The integrated candidate is [draft PR #36](https://github.com/getyak/tormie/pull/36). Full native and service/Web acceptance and publication remain pending. The owner subsequently removed the global AGENTS.md pause-only-light-work restriction and supplied replacement instructions. Serial local acceptance continues under the existing release request, preserving the pause marker, resource floor and device serialization. Hosted checks and repository merge gates remain separate and must retain their actual states.


## Apple Watch candidate — November 5, 2026

GET-390 adds a single-target native Watch app (`com.tormie.app.watchkitapp`) to the iPhone release scheme. It is embedded in `Watch/TormieWatch.app` with a matching version/build and the exact iPhone companion identifier. Widget and Share extensions remain in `PlugIns`. The archive validator requires the exact Watch directory and rejects apps misplaced in `PlugIns`.

The Watch target uses its own App Store profile: `TORMIE_WATCH_PROFILE_PATH` locally or encrypted `TORMIE_WATCH_PROFILE_BASE64` in CI. The profile must match the existing team's exact distribution certificate. Unlike the iPhone capture extensions, Watch does not use the iPhone App Group or receive authentication credentials. Provisioning setup is complete locally and the dedicated Watch profile secret was synchronized to the existing hosted release workflow. This configuration does not establish that hosted verification or publication executed. No secret/profile belongs in Git.

Run `sh apps/watch/test.sh` and `sh apps/watch/check-types.sh` alongside the existing native verification. `sh apps/watch/render-gallery.sh <artifact>` produces explicitly labeled synthetic macOS layout previews; it is not Watch Simulator or device evidence. A real paired Watch/iPhone remains necessary for WatchConnectivity file/user-info acceptance.

This checkpoint does not claim an upload or choose a reserved release version/build. See [the Watch implementation record](apple-watch-2026-11-05.md). The incident-owned pause remains in place; the existing Private Preview audience and private service remain unchanged.

## Apple Watch local release gate — November 5, 2026

The owner explicitly authorized continuing full serial acceptance and publication to the existing internal group. The final local run passed 509 native host checks plus four system suites, 114 Watch assertions, seven Simulator Keychain scenarios, three profile tests, three distribution tests, five runner tests, static checks, device SDK types, the generic four-target device build and the production iPhone/Watch Simulator build. The repository suite passed 335 tests, skipped one optional path-discovery check and failed zero. Optimized iPhone UI passed 22 cases with four optional live-service skips; final Watch UI passed all four cases on Series 10 42mm/watchOS 26.5.

Actual Watch screenshots and strict frame assertions verified readable mixed-language captions, a stable Finish action, AX2 paused-text retry, offline recovery and complete connection guidance. Synthetic caption scenes test layout rather than provider or microphone behavior. First failures and corrections remain in [the Watch implementation record](apple-watch-2026-11-05.md). Independent final source and screenshot reviews found no remaining confirmed P0/P1/P2. All four exact App Store profiles use the existing team and distribution certificate.

The initial candidate was 0.1.15/build 1016, tag `v0.1.15` at `b65f764`. Its local archive/export and signature checks passed, but upload failed before a delivery receipt. Explicit Apple validation then returned **90680**, requiring the Watch app under `Watch/` instead of `PlugIns/`. The local embed/signature checks and initial review missed this distribution requirement. The project and archive validator are corrected; five signing/package tests now cover wrong directory, duplicate placement, companion, version and platform. Apple's [bundle structure documentation](https://developer.apple.com/documentation/bundleresources/placing-content-in-a-bundle) confirms the required directory.

The failed immutable tag is retained. The corrected candidate is 0.1.16, with a newly allocated workflow build number. Archive/export, Apple validation, upload and VALID/INTERNAL_ONLY/Private Preview/IN_BETA_TESTING must be verified again. Runtime Swift sources are unchanged by the packaging correction; the final Simulator UI evidence remains scoped to those identical files. Hosted billing failures remain distinct from passing local acceptance; no check status, billing, protection, private service or existing audience is changed. Physical Watch/iPhone installation, transport, audio, provider quality, mirrored notifications, haptics and battery remain device acceptance.


## GET-395 preserves the published Watch release

While local sharing/Photos acceptance was running, independent Apple preflight reported 0.1.16/build 1017 as the newest valid build. PR #31 records its Watch publication from immutable source `249fb85`. The next candidate therefore preserves that exact published Watch source and packaging instead of removing the Watch app in a newer iPhone upload. This does not introduce additional Watch feature changes. GET-395 integrates `v0.1.16`, retains both native build-file lists and both release histories, and updates the new testing notes to 0.1.17. The first iPhone UI round had two test-locator failures; its complete first evidence is retained. The final combined source must be reverified before signing/upload. Hosted CI and merge remain separate blocked states.


## 0.1.17 accepted combined candidate — November 5, 2026

[GET-395 / PR #36](https://github.com/getyak/tormie/pull/36) combines direct first-use Chat Photos permission (PR #34), composed note/message/conversation sharing (PR #35) and the unchanged Watch runtime and packaging already published as 0.1.16. Accepted executable source is `e9d6b138219bdcbf1240935aed702f5edb3d977d`. Independent integration review verified the published Watch runtime files, preserved Photos/sharing code and the build-file union; there is no new Watch feature change. The full service/Web suite passed **342 tests, one optional local FFmpeg conversion skip, zero failures**. Native host checks passed **509 printed checks plus named sharing/system suites**; Watch host checks passed **114 assertions**. iPhone/extension and Watch device-SDK types, the production four-target Simulator build and **seven Keychain/session scenarios** passed. Five runner regressions, five signing/package regressions, three internal-distribution tests and four local allocation/cleanup helper checks passed.

The final optimized iPhone Simulator run executed **29 cases: 25 passed, four optional real-service cases skipped, zero failures**, in 615.328 seconds. The earlier full round's two locator failures are retained separately: en-SG uses the curly-apostrophe “Don’t Allow”, and XCTest marked a format picker behind the fixed export footer as hittable. The test now identifies the Photos-specific request and scrolls the picker above the footer before tapping; product permission assertions were not removed. The focused combined-source rerun passed four cases before the complete green rerun.

The actual system activity received 1080×1080, 1080×1350 and 1080×1920 PNGs; cancellation removed all three corresponding generated directories and allowed retry. Production renderer acceptance produced 37 PNGs across 18 style/format layouts, preserved every UTF-16 text range and retained one-page short-note composition. Only explicitly synthetic content was used. Limited-photo selection, changing authorization in Settings, physical installation/audio/haptics/VoiceOver/frame pacing and paired-device Watch transport remain outside this evidence. The published Watch runtime remains identical; this session does not claim another Watch UI run.

The owner removed the global pause-only-light-work restriction. The incident marker, shared Primary iPhone and resource floor remain preserved; only completed task-owned rebuildable build data was reclaimed after saving evidence. GitHub's exact-head Web and native checks failed before execution for billing/spending limits. PR #36 and the original PRs remain unmerged; no status, protection or billing setting is altered. The owner-requested internal publication uses a fixed accepted candidate tag. Signing, Apple validation/upload, processing and Private Preview availability remain the next separate gates. No private-service deployment, new tester, public link, external beta review or App Store submission is included.


After signing and successful Apple archive validation, the English testing notes were condensed to the current Photos/sharing focus while retaining Watch and original/account checks. This is a testing-metadata-only follow-up; the immutable binary tag remains `v0.1.17` / `d604e10`. No executable source or signed byte changed. The exact committed metadata and its SHA-256 must be checked independently during the final Apple readback.


## 0.1.17 verified Private Preview publication — November 5, 2026

Immutable tag `v0.1.17` identifies signed binary source `d604e10a33ad3244a6414d957aea8c4db373d951`. Executable sources match accepted runtime `e9d6b138219bdcbf1240935aed702f5edb3d977d`; only release documentation followed before the tag. The English testing-metadata follow-up is `dba3c79d7aae63cc68591e5a1e3e252838dd3f78`, with notes SHA-256 `56cd7bd9d7c56891825edfa64fe8cb3bc9f335d9cc7dd4ec9c2d166e9020d3ee`. The signed archive/export passed for App, Widget, Share and Watch, using the existing exact distribution identity and profiles. All four bundles are **0.1.17 / 1018**, and Watch remains under `Watch/TormieWatch.app`. Independent actual-product review verified all eight archive/export executable hashes, system-library dependencies and exclusion of prototype/QA fixtures. IPA size is **15,560,559 bytes**, SHA-256 `adaaa443911555f82dfb30785d5fe5c9eff88b7886512ad5d79ff24989c88e18`. Original Keychain search list and locked state were restored; login ACLs were unchanged and the owned archive process group stopped.

Apple archive validation and the single upload returned zero errors. Separate Apple API readback at **2026-11-05T05:07:47.682Z** confirmed **VALID**, **INTERNAL_ONLY**, not expired, membership in the existing automatic **Private Preview** internal group and **IN_BETA_TESTING**. Stored English notes match the committed metadata exactly. The new preview includes direct Chat Photos permission and native composed sharing, and retains the already-published Watch app.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/41970051236) reserved sequence 18/build 1018 but failed with no allocated runner and zero executed steps. Publication used serial local acceptance, signing, Apple validation, upload and independent readback; no hosted success, check-status change or protection bypass is claimed. [PR #36](https://github.com/getyak/tormie/pull/36) is ready for review and remains unmerged because applicable hosted checks fail before execution for billing/spending limits. GET-395 and the related source issues remain In Progress with `need human` for that merge gate. No private-service deployment, new tester, public link, external review or App Store submission occurred. Physical-device acceptance and the explicit limits above remain separate from Apple installability.

## 0.1.16 Apple Watch verified Private Preview publication — November 5, 2026

Immutable tag `v0.1.16` identifies corrected source `249fb85a7f433373418bf83dc803c2e97304525f` from [PR #31](https://github.com/getyak/tormie/pull/31), still open at publication. Clean device and Simulator application products use `Watch/TormieWatch.app`, with only the two appex in `PlugIns`. Five signing/package tests passed, and the full repository suite was rerun with 335 passed, one optional skip and zero failures. Runtime Swift sources match the accepted four Watch UI and 22 iPhone UI cases described above.

Release archive/export, strict signatures, exact four-bundle identity/version/profile/entitlement checks, actual Keychain restoration and independent corrected-product review passed. The IPA is **15,455,649 bytes**, SHA-256 **`f0046c494ce5f0c15ffe5bd67a2674b9f7612e3ad32d5fd33bf8e14ee712d210`**. Apple server validation returned zero errors, resolving the earlier 90680 failure. One upload of **0.1.16 / build 1017** succeeded with zero errors. The failed 0.1.15 candidate/tag remains unchanged and is not counted as a published build.

Independent API readback at **03:43:40 UTC** confirmed **VALID**, **INTERNAL_ONLY**, automatic existing **Private Preview** membership and **IN_BETA_TESTING**. Apple's stored English notes exactly match the committed text. The [tag workflow](https://github.com/getyak/tormie/actions/runs/41962139016) allocated sequence 17/build 1017, then completed cancelled with no runner and zero executed steps. Hosted PR checks were rejected before execution for billing. No hosted status, repository protection, billing configuration, tester audience, public link, external review, App Store submission or private service was changed.

Existing internal testers can update the iPhone build and install its companion using the Watch app, then connect through Tormie Settings → Apple Watch. Actual paired-device transport, microphone/ASR quality, background/lock-screen behavior, mirrored notifications, haptics, VoiceOver speech and battery remain physical-device acceptance. Full evidence and first failures are in [the Watch implementation record](apple-watch-2026-11-05.md).


## 0.1.19 merged offline and chat release preparation — November 6, 2026

The owner requested TestFlight publication after the five feature PRs #39–#43 were merged. This candidate starts from main `2c68e6e3c10c3bdbaf72ae440314dc721a9a0da0`, tree `92ac6944c36350d63ec21023af25bc645423ab67`, which exactly matches accepted runtime head `7055232f78f5ffc6d3a85a1f2ef712bf64d1e705`. It includes local-first text/audio/video capture, native Notes Reference, chat time/Reply gestures, the held-voice chat capsule, Unicode Emoji and capability-gated reactions. The existing published Watch implementation remains included.

Accepted feature validation includes exact-head Check, all 13 native stages, Phone 44 unique cases (40 passed, the same four optional cases skipped, zero failures or expected failures), Watch 4/4 and independent source/interaction review. The earlier failures and frozen-M3 supplementary offline/Reply provenance remain explicit in the feature reports. This preparation changes only English testing notes and release documentation; executable sources and the existing private service remain unchanged.

[GET-424](https://linear.app/getyak/issue/GET-424/publish-the-merged-offline-capture-and-chat-improvements-to-testflight) tracks this publication. The new immutable tag and actual workflow-derived build number will be recorded after allocation. Existing matching signing identity/profiles and App Store Connect credentials are reused, with verified Keychain restoration. Signed archive/export, a single upload or existing-build resume, Apple processing and Private Preview installability remain separate pending gates. GitHub's hosted Actions budget block is not reported as successful hosted execution. No new tester, public link, external review, App Store submission, billing/permission change or private-service deployment is included.

## 0.1.19 verified Private Preview publication — November 6, 2026

[PR #44](https://github.com/getyak/tormie/pull/44) merged normally as `d261fd4cc7b0bbf787699efcc43263fd77d72099`; immutable annotated tag `v0.1.19` identifies that source and build **1020**. The accepted release tree matches reviewed preparation head `d2727d910fd82c126aa47cbc245dbf0440a73d6e`. The actual Check run `42205134071` attempt 2 completed 15 steps, and Native run `42205134088` attempt 4 completed all 13 stages. Phone acceptance passed 40 cases, with the same four optional skips and no failures; Watch passed all four cases. Earlier Native failures remain separately retained and tracked, rather than being reclassified as fixes because a later attempt passed.

The serial local signed archive/export and Apple validation passed for all four bundles. One binary upload succeeded: 15,946,567 bytes, SHA-256 `ede816548bf453babd16d12089742928142238e6dd3cd2336bbf277805e8f5d9`. Existing matching signing identity/profiles and the original Keychain state were retained. Independent Apple readback confirmed **VALID**, **INTERNAL_ONLY**, not expired, existing automatic **Private Preview** membership and **IN_BETA_TESTING**; English testing notes exactly matched the committed source. A fresh GET-only readback at 19:12 UTC on November 6 confirmed those same states. The tag workflow's hosted budget rejection had runner zero and no executed steps; it is not reported as a successful hosted publishing run.

This release includes the earlier everyday-chat refinement and merged offline capture, reference, Reply, typing/voice and expressive Emoji improvements. It does not itself deploy the private service or establish physical-device frame pacing, haptics, VoiceOver speech or provider quality. The separately verified subsequent service activation is recorded in [the backend delivery record](private-service-sessions-reactions-2026-11-07.md). Existing internal testers can update through TestFlight and use the approved private network; no new tester, public link, external beta review or App Store submission was created.

## 0.1.20 merge, service update and publication preparation — November 8, 2026

The owner requested merging PR #53, updating the Mac mini deployment and publishing a new internal TestFlight. The candidate includes leading Notes Reference with card-origin conversation paging, bounded record read-ahead/retry, tagged reading scopes, shared-text deduplication and the existing Watch app. The curated historical research archive remains documentation, not a runtime dependency or a new architecture selection.

Fresh Apple preflight reports 0.1.19/build 1020 as the newest upload and the existing Private Preview internal group. Version 0.1.20 is the next candidate; its build number will be bound to the actual immutable tag workflow allocation. Existing signing identity/profiles and App Store Connect credentials are reused without changing the audience or budget. Signed archive/export, validation/upload, processing and installability remain pending until separately verified.

The first follow-up complete service/Web suite on the Mac mini, at source `af0a774687a694a6d5e045355644738989c71d40`, executed 464 cases: 462 passed, zero failed and two explicit skips (local FFmpeg discovery and unavailable private-overlay source). This does not claim acceptance of a newly integrated resident overlay. The earlier overloaded-workstation timeouts and the deferred UI attempts remain preserved in the [gesture verification record](reference-paging-direction-2026-11-08.md).

The active service is a separately accepted resident overlay with login-recovery and tool-loop fixes. The deployment must retain those fixes while integrating missing canonical changes, verify exact source and private backup/restore, and preserve configuration, originals and the independent MCP service. Source synchronization alone is not live activation. Actual CI, native UI, service activation and Apple publication results will be recorded after execution. Hosted budget rejection is not reported as successful execution; no paid CI, public link, new tester, external beta review or App Store submission is authorized by this preparation.

The [248-file resident candidate](private-service-source-sync-2026-11-08.md) retains the accepted private behavior and integrates missing canonical source. After two independently reviewed tag-preservation/index fixes, its local host suite passed 274/275 with one optional FFmpeg skip, all 209 browser cases passed, and the synthetic old/new/old-write/new migration plus independent backup/key restore passed. These are source/staging checks; they do not yet establish live activation or Apple publication.

Dependency audit then identified the pre-existing Zod collection resource-exhaustion advisory. The existing MCP SDK explicitly supports the exact patched Zod 4.6.6 pin. Three boundary regressions first failed on the old dependency and passed on the new one. A fresh canonical installation passed 470/472 with two explicit skips and zero audit findings; the amended resident package repeated the 275 host, 209 browser and synthetic recovery checks successfully. Previous dependency/source evidence is retained. The new service dependency tree is isolated; old live dependencies remain available for rollback.

The first real temporary Check job reached dependency setup but its browser download connection closed and retries exhausted the existing job allowance. No code test pass is claimed for that cancelled attempt. Its runner, six route variables and local registration credentials were removed and read back. The next fresh job may use only the three exact browser revisions whose complete 708-entry source/destination inventory matches the previously pinned official-package provenance; no global cache or retired job is modified.

## 0.1.20 verified merged publication — November 8, 2026

[PR #53](https://github.com/getyak/tormie/pull/53) merged normally as `c28062fad4e0ca7af5a482ba89e87b4020ab5899`. Immutable annotated tag `v0.1.20` identifies that exact source and tree `83ea4d73f60f1a272aafb79dd0e433160a6aa272`, equal to accepted head `a78e568628c8cc9bc83c33a8bc2df34676fe57f7`. Notes cards now use rightward Reference in LTR; a closed card's leftward drag pages to AI. Reference retains exact-version unsent context and does not dispatch a message, provider or tool.

Actual [Check](https://github.com/getyak/tormie/actions/runs/42476945463/attempts/4) and [Native](https://github.com/getyak/tormie/actions/runs/42476945422/attempts/2) passed on reviewed temporary self-hosted runners. Check executed the canonical suite (470/472, two explicit skips), the exact resident host suite (274/275, one optional FFmpeg skip), all 209 browser cases and the synthetic migration/independent restore drill. Native completed all 13 stages: Phone 40 passed with four existing optional skips and zero failures; Watch 4/4 passed. Card-origin paging, Reference reveal/full/cancel/reverse, close-before-page, retained drafts and no-dispatch cases all completed. Earlier failed or interrupted attempts remain documented separately. Both temporary runners, their credentials/process groups and temporary repository variables were removed and verified.

The [tag workflow](https://github.com/getyak/tormie/actions/runs/42489937142) allocated sequence 21/build **1021**. Its queued hosted job was cancelled before runner allocation or any executed step, preserving the zero-cost local publication path and preventing a second upload. This is not a successful hosted release claim. No check result was fabricated; billing and repository protection were unchanged.

The serial local archive/export and independent inspection passed for App, Widget, Share and Watch: all four bundles are **0.1.20 / 1021**, with matching distribution profiles, signature, entitlements and device architectures; prototype fixtures are excluded. The IPA is **16,520,297 bytes**, SHA-256 **`9671ba3a18fba7936e3fd3addcec3506e2516af29c0997569f9d8225c31cb4ca`**. The original Keychain search list and locked state were restored; login ACLs remained unchanged and the owned archive process group stopped. Apple validation and the single binary upload returned zero errors.

Independent Apple readback at **2026-11-08T14:39:43.164Z** confirmed **VALID**, **INTERNAL_ONLY**, unexpired status, the existing automatic **Private Preview** group, exact build membership and **IN_BETA_TESTING**. English testing notes match the committed text. No tester, public link, external beta review or App Store submission was added.

Before publication, the [Mac mini resident update](private-service-source-sync-2026-11-08.md) became active with all 248 source files verified, the isolated patched dependency tree, unchanged configuration, healthy HTTP/HTTPS and preserved original records/revisions/media. A new standard-signed Simulator build from the merged source was prepared with its reviewed service origin and pinned native binding; fresh account-page verification, warm reuse and relaunch passed on the dedicated Agent QA device. This Debug Simulator build is source acceptance, separate from the signed device package. Boot-monitor behavior was not re-exercised by this publication. Physical TestFlight installation, finger feel, haptics, VoiceOver speech and native identity-provider completion remain unverified.


## 0.1.21 verified native writing publication — November 9, 2026 (Singapore)

[PR #55](https://github.com/getyak/tormie/pull/55) merged native search reachability, quiet Markdown cards, live/source writing, original image/file input, deliberate one-shot location and account-owned draft recovery. Immutable tag `v0.1.21` binds source `99c5c512f45a9e86728ef2343f6e07c0b93a95dd`. The [tag run](https://github.com/getyak/tormie/actions/runs/42500343337) allocated **1022**; its hosted job was cancelled before runner allocation/steps, and separately recorded Mac mini checks/signing/publication completed with the existing distribution identity. Hosted Check was budget-blocked; local evidence is not represented as green GitHub CI.

At **2026-11-08T16:44:11.725Z**, Apple's exact-build readback confirmed **0.1.21 (1022)** as `VALID`, `INTERNAL_ONLY`, in the existing automatic **Private Preview** group and `IN_BETA_TESTING`, with exact committed English notes. The single binary upload returned zero errors. Four signed bundles, excluded prototype resources and original keychain state were independently verified. The existing audience, private-network service and original data were preserved.

See [the writing delivery record](native-writing-2026-11-08.md) for exact test counts, retained complete-run failures and passing scoped rechecks, supported Markdown/input limits, Simulator identity/relaunch evidence and physical-device boundaries. No backend executable change, service restart, tester addition, public link, external beta review or App Store submission was introduced.

## 0.1.22 shared voice publication preparation — November 11, 2026

The owner explicitly requested direct publication of Web, the installed macOS preview and the private shared service, plus a new internal TestFlight build. The accepted [shared voice implementation](shared-voice-waveform-2026-11-11.md) provides text-first waveform playback, exact-original transcription jobs, shared processing state, version-preserving corrections and durable explicit post-transcription follow-ups. English testing notes now describe those flows across the existing clients.

Fresh GET-only Apple inspection at 05:47 UTC still reports 0.1.21 / 1022 as valid and installable in the existing automatic Private Preview group. Version 0.1.22 and build 1023 are provisional until the immutable tag's actual workflow allocation is verified. Existing App/Widget/Share/Watch profiles and distribution identity remain valid; no audience expansion, public link, external review or App Store submission is included.

The current Mac mini service is a separately maintained resident source with additional recovery behavior. Its complete source is being reconciled with the accepted runtime before activation, retaining private configuration, data, original files, rollback source and the independent MCP process. An earlier local QA bundle is not the installed Mac release: the installed preview's real Node/Pi runtime, secure helper and data bindings must be retained. Source checks, resident migration/backup and activation, actual three-client acceptance, signed archive/export, single upload, Apple processing and private installability remain separate gates. Final receipts will be recorded after execution; this preparation is not a publication claim.


## 0.1.22 verified shared voice publication — November 11, 2026

Immutable `v0.1.22` binds source `28cb5e50ddd05f8df5ed5135579ad01c76c8319c`; the [tag allocation](https://github.com/getyak/tormie/actions/runs/42976767712) assigned **1023**, with no hosted runner or executed step. The local App/Widget/Share/Watch archive, independent export inspection, Apple validation and single upload passed using the existing exact signing identity. Original keychain search/lock/file-mode state was restored. The IPA is 17,016,382 bytes, SHA-256 `da65fd70d6b389e0e72ba8aca8c7fc79300ac2cded4f242f1bc64546c37c13c1`.

At **2026-11-11T07:28:41.887Z**, independent Apple readback confirmed **0.1.22 (1023)** as `VALID`, `INTERNAL_ONLY`, unexpired and `IN_BETA_TESTING` in the existing automatic **Private Preview** group, with exact English testing notes and no public link. This supersedes the preparation-only status above; no external audience or App Store submission was introduced.

Web and the shared service are active with the reviewed retained resident behavior, original data/configuration and separate MCP process preserved. The existing Mac application was updated in place with its runtime, secure helper and data profile retained. Live synthetic recognition and the actual Web/Mac/Swift clients observed the same processing/completed job and caption-preserving native correction; actual waveforms, seek/playback, byte ranges and original versions passed. See [the publication record](shared-voice-publication-2026-11-11.md) for complete acceptance and recovery evidence, source-overlay binding, Simulator versus live-client scope and remaining physical-device checks.


## 0.1.24 reading typography — November 11, 2026

The owner requested publication and local application updates for compact reading and retained note paragraphs. Frozen source `314e1e027ab7747b06d60e795cef6e4c49b83c6e` preserves the already published 0.1.23 native/Watch graph apart from the reading changes, regression checks and English notes. Web styles and the installed Mac preview were updated separately with their existing runtime/data retained.

App, Widget, Share and Watch were signed, exported and independently inspected as **0.1.24 / 1025**. Apple validation and one upload succeeded. GET-only readback at **2026-11-11T15:39:19.009Z** confirmed `VALID`, `INTERNAL_ONLY`, existing automatic **Private Preview** membership and `IN_BETA_TESTING`, with exact English notes. The IPA is 17,240,973 bytes, SHA-256 `aa961c056f4888c0cedb8c936a8e31547627b5c0af1d1758231d78043515076c`. Existing signing/keychain state was restored. Publication used a host-global exclusive Apple-readback allocation and local immutable tag, without starting GitHub Actions or paid runners. No new tester, public link, external review or App Store submission occurred.

The full native host/build and Watch host/type checks passed. Current desktop checks passed 33 cases; Node decoder retries and earlier environment/test limits remain explicit in [the delivery record](reading-typography-2026-11-11.md). TestFlight installability is separate from physical-device installation and accessibility acceptance.


## 0.1.25 devices publication preparation — November 12, 2026

The owner authorized merging and publishing the shared device page across Web, Mac and iPhone. The candidate follows the now-merged source integration and adds interactive-session device metadata, activity-based presence, successful sign-in history and confirmed remote sign-out while retaining the current session. A release-gate regression also exposed an existing streaming-chat scroll race; the follow-position flag now updates synchronously so queued layout/resize work cannot override a deliberate scroll.

Apple GET-only preflight confirmed 0.1.24 / 1025 as the latest valid internal build and the existing automatic Private Preview group. Version 0.1.25 / 1026 is provisional until exclusive allocation and the final pre-upload check. Full native host checks, Watch host/type checks and the complete Simulator build passed on the Mac mini. The integrated Node/Web run reported 965 passed, three failed and nine optional skips; both voice cases passed with the configured decoder, and the scroll case passed after the correction. A complete corrected run is pending. No hosted-CI success or completed Apple publication is claimed by this preparation.

## 0.1.25 verified device management publication — November 12, 2026

[PR #61](https://github.com/getyak/tormie/pull/61) merged as `e832fdd35790f7c6ff38f487ec2b00bbb41794db`. Local immutable annotated tag `v0.1.25` identifies that exact source and **build 1026**. The host-wide exclusive publication lock and two exact-build absence checks reserved the next build after Apple's existing 1025; the tag was not pushed and no GitHub Actions runner was started. No hosted-CI success is claimed.

The complete final Node/Web suite passed **968 of 977 cases**, with **nine conditional skips and zero failures**. Repository checks, full native host checks, Watch host checks, Watch device-SDK type checking and the integrated iOS Simulator build passed. Earlier complete-run failures and scoped corrections remain in [the device delivery record](devices-2026-11-12.md).

The first local archive attempt stopped before upload because the copied XcodeGen binary lacked its platform-setting resources. The matching resources were installed and the next archive/export succeeded without changing the frozen application source. Both attempts restored the original Keychain search list, locked state and file mode; login ACLs were unchanged. Existing matching distribution identity and App/Widget/Share/Watch profiles were reused.

Independent exported-package inspection verified all four bundles as **0.1.25 / 1026**, with strict signatures, matching App Store profiles and entitlements, device architectures and excluded prototype fixtures. The IPA is **17,668,774 bytes**, SHA-256 **`fc29059b1d6dc19ef6a3ec17670f9442e2f5145497edb301a5b18afb97903774`**. Apple validation and one binary upload returned zero errors.

Independent Apple readback at **2026-11-12T03:11:28.448Z** confirmed **VALID**, **INTERNAL_ONLY**, unexpired status, exact membership in the existing automatic **Private Preview** group and **IN_BETA_TESTING**. English testing notes exactly match the committed text. The internal audience and private-network requirement remain unchanged; no tester, public link, external beta review or App Store submission was added.

Web and the private shared service are active with the retained resident behavior, verified backup/independent restore, preserved originals/configuration and unchanged independent MCP process. The installed Mac application's device assets and real runtime/secure helper were verified, and its native host is running. Live dedicated-account HTTPS checks passed device, presence, history and targeted sign-out without revoking existing other sessions. These results establish distribution and the stated service/client checks; physical iPhone installation, native device-page interaction, VoiceOver speech, finger/haptic feel and native provider completion remain unverified.

## 0.1.26 Mac Agent conversation publication preparation — November 12, 2026

The owner requested completing the update after the Mac Agent conversation implementation and actual Simulator acceptance. The candidate includes Pi/Codex discovery, native swipe switching with isolated drafts, honest offline states, shared replies and the reviewed capture/recovery/setup corrections. The private service and installed Mac helper are already active as recorded in [the feature delivery](mobile-local-agents-2026-11-12.md).

Fresh GET-only Apple preflight reports 0.1.25 / 1026 as the latest valid internal upload, with no 0.1.26 build and the existing automatic Private Preview group. Version 0.1.26 and build 1027 remain provisional until host-wide exclusive allocation and final absence checks. Publication uses the existing local Mac mini signing/export path and preserves Keychain state, the internal audience and the private-network requirement. No paid hosted runner, external beta review, new tester or App Store submission is included.


## 0.1.26 verified Mac Agent conversation publication — November 12, 2026

[PR #63](https://github.com/getyak/tormie/pull/63) merged as `460b36a8d2c2ecbf9e2ddd238319443782d1ee5c`. Its tree matches accepted candidate `6fac908507773403c3bd03782b1313c738bc4489`; local immutable `v0.1.26` identifies **0.1.26 / 1027**. No tag push, hosted runner or paid CI was started.

Local archive/export and independent App/Widget/Share/Watch inspection passed. Apple validation and one upload returned zero errors. GET-only readback at **2026-11-12T08:30:11.086Z** confirmed `VALID`, `INTERNAL_ONLY`, the existing automatic Private Preview group, exact English notes and `IN_BETA_TESTING`. The IPA is 17,771,284 bytes with SHA-256 `2c9fb7397e05e9a052a02734ef0c5e768c3a385b8281dba822305d1655771122`. Existing signing identity/profiles and original Keychain search/lock/file-mode state were retained, without changing login ACLs.

The final full Node/Web run passed 981 of 990 cases with nine conditional skips and zero failures; complete native host, Watch host/device-type, signing and distribution checks passed. Real Simulator fast-swipe/draft/offline acceptance and installed Mac Pi/Codex replies are verified. See [the complete publication record](mobile-agent-publication-2026-11-12.md) for first-run environment failures, source binding, Web delivery and preservation evidence. Physical iPhone acceptance remains separate.

## 0.1.27 verified Agent Space publication — November 12, 2026

[PR #65](https://github.com/getyak/tormie/pull/65) merged as `52527efbe3b9d04e2dfdfff1735bf088de5e29db`, binding the shared conversation, persistent Agent roster, acknowledged Mac settings and scoped note-analysis implementation. The signed artifact uses this exact source; later main changes have separate delivery records.

Local archive/export and independent App/Widget/Share/Watch inspection passed for **0.1.27 / 1028**. Apple validation and upload succeeded. GET-only readback at **2026-11-12T15:02:16.828Z** confirmed `VALID`, `INTERNAL_ONLY`, automatic **Private Preview** membership, matching English testing notes and `IN_BETA_TESTING`. A fresh GET-only recheck at **2026-11-13T04:45:46.657Z** confirmed the same installable build and notes. The IPA is 17,974,415 bytes, SHA-256 `bca560216c641fb1f81423d8d35244bd3727c6a37b17dc2b1c89d2e96a359bac`.

All four bundles and the sealed source/evidence manifest were verified. Original Keychain search list, lock state and file mode were restored, login ACLs were unchanged, and the publication lock was released. No tag, hosted CI, new tester, public link, external review or App Store submission was introduced.

The private service and installed Mac were updated separately with their existing data, runtime and recovery behavior retained. The actual Simulator roster passed ordinary and accessibility-large text, last-item reachability and independent body scrolling. Full repository checks passed 1062 cases with nine conditional skips and zero failures. Mac complete runs retained one failure out of 514; isolated and related rechecks passed, as detailed in [the acceptance record](agent-continuity-2026-11-12.md). Fresh native account-page identity revalidation and physical-iPhone acceptance remain unverified; installability is not a physical installation claim.
