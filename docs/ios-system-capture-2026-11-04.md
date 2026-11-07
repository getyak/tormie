# iOS system capture implementation

Date: November 4, 2026, Asia/Shanghai. Implementation issues: GET-380, GET-381, GET-382 and GET-383; research/design: GET-379. This record describes branch source and bounded verification, not a merged release or TestFlight availability.

## Implemented source

| Surface | Behavior |
| --- | --- |
| App Shortcuts / Siri | Capture Text saves a durable original locally; Open Capture navigates; Start Voice Recording is the dedicated authenticated microphone action. |
| Home/Lock Screen widgets and controls | Static, private-content-free capture entrances. Voice control can invoke the recording action; ordinary voice links open its screen without starting audio. |
| Home Screen quick actions | Write, voice and search enter the authenticated router. Original editor state remains separate from an existing Records or Conversation composer. |
| Quick editor | Text and selected originals, truthful local receipt and deferred authenticated delivery. An unsaved capture requires deliberate discard before closing. |
| Share extension | Preview/edit incoming text, source URLs and original files; preserve supplied text separately; acknowledge only after the complete local journal is readable. No crawling, upload or model/ASR work occurs in the extension. |
| Continuous recording | Available through the dedicated system action and Record With Screen Locked in the app menu/settings. Actual original AAC audio, screen-lock/background capability, one-hour initial limit, session-specific finish, Live Activity, interruption recovery and local original preview. |
| Local reminders | Remind Me on an original chooses an exact version and instant; contextual notification permission, generic previews, authenticated Snooze/Mark Reviewed, a reminder list and exact-version reopening. |

The ordinary in-app hold/composer recorder retains the GET-376 voice flow. Latest main `426a632` was integrated, including GET-376 bilingual captions/no creation wait, the separate 0.1.11 publication record and GET-378 persistent sessions. This change does not replace that provider integration or migrate its media history. A shared microphone gate prevents the system recorder, in-app voice and video camera from intentionally starting over each other. Continuous system capture is original-only and has no automatic recognition/provider call.

## Data and lifecycle

`SystemCaptureCore.swift` owns a credential-free App Group journal. The active context contains the canonical account/service identity and generation, not a bearer token. Account data and staged originals use Complete file protection; an opaque generation marker uses protection available after the first device unlock so background recording can observe revocation without reading private account data while locked. The owner publication persists until sign-out, an account/origin change or observed authentication revocation; it is not an expiring server session. Main-app authentication still owns upload access.

Capture writes are atomic and coordinated across processes. Original file copying is streamed and bounded, with byte/hash checks. The initial budget is 20 files, 25 MiB total and 256 KB text. A receipt retains supplied text/URLs separately, stable record identity, per-file upload checkpoints and the frozen original request. Service acknowledgement precedes reclamation of the staging copy. The private recording journal retains original audio after staging and interruptions.

Cold navigation stores only the intended mode/session and the existing account generation until authenticated restoration. It never contains note text, credentials or a write/model request. Generic voice URLs and Open Capture remain open-only; stale recording URLs never restart a microphone. Account invalidation clears pending routing and notification access. Existing unsaved composers are not overwritten by a new entrance.

Live Activity data contains only an opaque recording ID, phase and timing. It has compact, minimal, expanded and Lock Screen layouts. Actual audio readiness precedes Recording; one Finish & Save action ends audio and preserves the original. A bounded heartbeat marks old projections stale after process failure. Calls, audio reset, route loss and a dismissed required activity stop audio and keep a recoverable draft. The recording interface can close without ending an already-active session; closing while permission/startup is pending cancels that start.

Reminders store an account/version pointer, not a quote. Notification payloads contain only routing IDs and generation metadata; title/body remain generic. UTC calendar components preserve a one-time reminder's instant across timezone changes. Foreground delivery uses a quiet in-app entrance. Completion removes only the reminder. Logout cancels its pending/delivered notifications and pauses unresolved reminders; editing/deleting original records never creates or sends a conversation message.

## Packaging and distribution

The XcodeGen project embeds `com.tormie.app.widgets` and `com.tormie.app.share` with the `group.com.tormie.capture` App Group. The app declares background audio and Live Activities. No APNs entitlement/key, public deployment, provider credential or Apple account setting was changed.

The release script now validates a matching App Store profile for each bundle, the capture group and common distribution certificate. It exports per-target profile mappings and checks the expected embedded extensions. Existing installed profiles are preserved. Local release inputs are `TORMIE_PROFILE_PATH`, `TORMIE_WIDGET_PROFILE_PATH` and `TORMIE_SHARE_PROFILE_PATH`; CI uses their corresponding `*_BASE64` secrets. The old app-only profile does not establish new extension signing readiness. The App Group, identifiers and matching profiles must be provisioned/verified before a new signed release.

`apps/ios/verify-extensions.sh` performs the complete extension-aware unsigned Simulator build. Native CI includes this gate. No release tag, signing operation, upload or distribution was performed here.

## Verification

The focused commands are:

```sh
dev-ios-session run -- bash apps/ios/test-system-capture.sh <registered-artifact-path>/system-tests
dev-ios-session run -- bash apps/ios/check-system-types.sh
python3 scripts/release/test_ios_signing.py
npm run check
git diff --check
```

Four focused native host suites cover journal revocation, account/generation isolation, retry identity, frozen replay, original bytes and budgets, source provenance, cold-route buffering, recording finish identity/recovery, reminder pointers/time and service DTO compatibility for exact-version assets. Their file-protection test makes the private account file unavailable while leaving the opaque marker readable; it does not simulate real-device encryption. Two release-host tests cover profile ownership/group rejection and export mappings.

The iOS source-type check covers the new app services/forms against the real domain models, widget/Live Activity extension and Share extension. It is not a complete application build, signing check, app launch, notification delivery or physical microphone test. Initial runs found and corrected a missing ActivityContent argument and unsupported NavigationLink initializer usage.

Independent review found three source-level P1s: lock-screen heartbeat reading Complete-protected account metadata, dropped cold-start URLs, and generic voice navigation starting audio. The changes use the opaque marker, generation-bound deferred navigation and exclusively explicit recording actions respectively. A follow-up found stale notification snapshots racing installation. Reconciliation now checks a mutation revision before applying snapshots and refuses to change an in-flight install; both interleavings have focused host cases. Final follow-up review and exact-head CI results belong in the PR handoff.

The incident-owned host pause and already-booted shared iPhone were preserved. No Simulator was booted, erased, installed into, launched or shut down by these focused checks. The full native suite, full app/extension build, synthetic interaction suite, full service/Web suite and physical/system-surface acceptance remain required gates. No private record, real account login, original archive, model or ASR call was used.

## Follow-ups and limits

### Owner-requested publication follow-up

GET-384 adds a fresh independent release review and local acceptance under the owner's explicit serial-work exception. Recording completion now clears shared state only while its ID/account/phase still own that completion; audio deactivation precedes microphone-lease release. Share item-provider file URLs are copied before their callback expires, including plain-text file representations. Journal writes and reads use the same bounded encoded budget, and metadata is checked against the actual API limit before local acknowledgement. Regressions cover a replacement recording, file-byte retention, maximum escaped-text frozen replay, metadata rejection and a failed checkpoint retaining its prior readable receipt.

The full app/Widget/Share Simulator build, complete native host suite, four system suites and actual Simulator Keychain checks have passed. The service/Web/tooling suite has 324 passes, zero failures and one optional FFmpeg discovery-path skip. All 14 optimized synthetic interaction cases passed on `78886fc` after preserving and correcting the initial failures. The owner confirmed the capture group and all three matching App Store profiles, which were generated and verified using the existing distribution certificate. Version **0.1.12 / 1013** has since completed signed publication and independent Apple readback: VALID, INTERNAL_ONLY and IN_BETA_TESTING in the existing Private Preview group. These results supersede the earlier unperformed local gates above; physical system-surface evidence remains separate. See [the publication record](testflight.md).

- Validate hardware/OS discovery, Action button/Siri cold invocation, actual background recording and file protection, repeated interruptions, activity dismissal, accessibility speech, notification actions and Focus/Summary on devices.
- Integration preserved the merged GET-376 and GET-378 behavior. Their existing publication/service/device evidence does not establish acceptance of these new integrations.
- Broader AppEntity/private Spotlight indexing, independent Watch capture, camera extensions, remote result/APNs notifications and optional ambient prompts remain later slices. No inactive reminder campaign is enabled.
- The implementation is delivered as one integration PR with small feature commits because routing, microphone ownership and embedded signing share one acceptance boundary. Each of the four implementation issues links that PR and retains its own acceptance state.
