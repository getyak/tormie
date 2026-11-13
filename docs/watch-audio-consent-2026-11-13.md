# Watch audio permission and pending-original boundaries

Status: implemented and verified in the final source, paired Simulator and signed replacement build 1030. The isolated implementation regressions below used synthetic content and did not operate the production API, old archive or live account. Subsequent root release acceptance is recorded separately below; physical-device acceptance and formal App Review remain separate states.

## Corrected behavior

Automatic phone-to-Watch connection now receives the current account’s verified audio permission combined with the configured live-caption capability (`WorkspaceStore.canUseLiveCaptions`). Missing or off permission defaults to false; pairing or reconnecting does not grant processing. The original-recording and transfer connection remains available independently.

`WorkspaceStore` synchronously notifies its bound Watch bridge when privacy is loaded/changed or configuration changes. The bridge removes stale subscriptions when replaced or invalidated, stops live captions immediately when permission becomes unknown/off, updates the persisted binding, and publishes the current context. It does not wait for a new Watch hello or a SwiftUI polling task. Live start, PCM frames and post-await transcription outcomes recheck current authority.

`WatchBinding` adds an optional `liveTextPolicyVersion`. A historical JSON binding without it remains valid for original ownership/intake, but its previous raw `liveTextAllowed: true` is not current processing authority. Phone approval never reuses that historical binding as a new verified grant. The existing known-binding list is retained so old recordings can still transfer to their own account.

Text authority requires the exact current binding, including its random ID and policy period, rather than only account/generation or a historical capture’s immutable `liveText` intent. Revocation and re-grant create different bindings. Historical and previously queued/transcribing originals therefore cannot regain automatic ASR or PCM authority after a new grant. Connecting under a new binding retires stale queued/transcribing derived-text states to off and emits updated receipts; ready derived content is not removed. A later explicit source-record transcription remains available through its ordinary separately authorized action.

On Watch, restored legacy true values do not create new PCM/live-text intention. Changing permission stops the preview while leaving original audio recording intact. The active-recording label and retry action use current exact-binding authority, so a frozen older capture cannot continue displaying Live text solely because its old manifest said true. Reconnect and retry paths use that same check.

Original capture fields, binding snapshots, raw audio and owner/account identities are not rewritten, reassigned or deleted by permission changes. Only the current binding and derived receipt/work state change. Cross-account original intake remains refused; returning owners retain their prior originals without automatic historical transcription.

If permission is revoked before a recording first reaches the phone, the first denied-text service receipt advances from revision 0 to 1. This supersedes the Watch's locally saved queued/revision-0 intent. Repeated sync retains that revision, and a later grant does not queue the old capture. The original binding snapshot and audio bytes remain unchanged on both devices.

## Regression and verification

Before implementation, the portable regression reproduced six failures: unknown/off automatic connection upgraded to true; reconnect upgraded off to true; a historical true binding was reused; a new same-account/generation binding allowed an old PCM start and frames; and an old original was automatically queued for transcription after re-grant.

Before the final first-sync receipt correction, the independent complete `bash apps/ios/test.sh` run passed, including the 17 real WorkspaceStore-to-inbox callback assertions. Its 213 native/watch source, script and fixture inputs were identical before and after execution, with aggregate SHA-256 `8089566a1550c3301fe527bebb750f5b8274edc01fed5a058ac6c3000ef7acd2`. The initial focused Watch run also passed 145 assertions (54 core, 49 phone intake, 24 relay, 18 privacy), and the complete iOS source typecheck passed against the iOS Simulator 26.4 SDK, including WatchPhoneBridge and SwiftUI integration.

Independent review then reproduced a separate first-sync receipt problem using real WatchJournal and WatchPhoneStore instances: revocation before initial sync produced off/revision 0, which could not replace the Watch's queued/revision 0. The added regression failed on the non-advancing receipt and the retained queued UI state. The final correction changes only `apps/ios/WatchPhoneStore.swift` and `apps/watch/Tests/WatchPrivacyTests.swift` relative to the complete host run above.

After that two-file correction:

- `bash apps/watch/test.sh`: 153 assertions passed (54 core, 49 phone intake, 24 relay, 26 privacy). The privacy cases explicitly omit the new field from historical JSON, preserve original bytes/manifests, cover offline legacy restoration, current-recording label eligibility, and separately cover a current-policy queued/transcribing capture retired by revocation and not revived by re-grant. The first-sync cases apply the actual denied receipt to the Watch journal and verify off state, duplicate-sync stability, no replay after re-grant, and byte preservation on both sides.
- `bash apps/ios/test-watch-privacy.sh`: all 17 assertions passed again through the real WorkspaceStore privacy/config callback and persisted WatchPhoneStore, including unknown/default-off, grant/revoke, capability removal/restoration, another account’s stale privacy, owner switching and same-grant reconnect. This script is included in the main `apps/ios/test.sh` suite.
- The affected PhoneStore, Watch protocol, message and journal modules typechecked against the iOS Simulator 26.4 SDK.
- `bash apps/watch/check-types.sh`: the complete Watch app typechecked against the watchOS 26.4 device SDK. This is compiler evidence, not physical-device execution.
- `git diff --check` passed.

The same 213 input paths remained identical throughout the final focused checks, with aggregate SHA-256 `1d0df77df373dab7925afa03eaaec72622019792fba9d20ef4d0a1d87e564438`. The earlier complete iOS host evidence is explicitly pre-receipt-correction; unrelated host modules were not recompiled again for this two-file delta. Private output receipts retain the per-file hashes and separate full/focused stages.

The root release operator subsequently signed and uploaded replacement build 1030. Apple reported `VALID` and `APP_STORE_ELIGIBLE`, the existing internal group reached `IN_BETA_TESTING`, and the formal version now selects 1030. Signed source correspondence and the current submission boundary are recorded in [production delivery](production-delivery-2026-11-13.md). Source/focused tests alone are not distribution evidence.

## Paired-Simulator release acceptance

The final source built successfully for iOS Simulator 26.4, including the main app, widget, Share extension and Watch companion. The dedicated test workspace was verified against the production service and the native account UI before operating its settings. A retained paired-Watch installation started with audio permission off and no live-text label. Allowing audio through the iPhone disclosure confirmation immediately displayed `Live text · Doubao` on Watch; revoking it removed the label. AI permission stayed off throughout. No microphone recording or provider processing was used for this check.

The final 416 × 496 Watch screenshot is a direct RGB JPEG from the verified off state. The dedicated phone and task-created Watch were shut down after acceptance. The task pair was then unpaired and its temporary Watch removed, restoring the phone's previous unpaired state without erasing phone data. This proves the tested Simulator permission transition; physical-device capture and end-to-end native identity-provider sign-in remain separate checks.
