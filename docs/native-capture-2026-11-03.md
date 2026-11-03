# Native fluid navigation and capture

Issue: GET-372. Baseline: `39ff98c` (Tormie 0.1.8 source), then integrated upstream `74f2e13` (recording module and card hold). Status: implemented in merged PR #18, locally verified and published as 0.1.10 (1011) to the existing Private Preview group.

## Behavior

- Records expose a floating up arrow after browsing beyond one effective viewport. Chronological chat exposes a down arrow after moving one viewport away from its latest message. Explicit return resumes following; reading history and returning from Records retain their positions.
- A UIKit horizontal pager keeps both SwiftUI surfaces mounted. Dragging moves native content without publishing per-frame SwiftUI selection. Button transitions take 360 ms with symmetric ease-in/out; an interrupted transition preserves its presentation offset. Both roots receive the original-presentation cancellation callback and text-size environment. Original text is not blurred or scaled through the transition.
- Finished inline audio, sheet audio and video diaries queue the preserved original directly. A five-second Undo receipt opens an independent editable draft, preserving a newer chat composer. Undone drafts live in the account journal and remain reachable from Unsent captures after restart. Video camera/system-library authorization remains platform controlled.
- Local media is journaled with an unarmed deadline before acceptance. Only then does the visible five-second window begin; commit gates block every delivery path during persistence. Interrupted activation re-arms safely after restart. No upload/model call occurs inside the Undo window. Failed delivery keeps original bytes and a frozen retry payload.
- Speech recognition produces partial captions using the device-only Apple Speech path. A single microphone stream writes the original AAC audio and optional recognition request. Finish allows up to 500 ms for final words, blocks a new recording, and validates the original ID. Unsupported language, denied permission or recognition failure retains original audio. The existing explicit shared-service transcription route remains available. Captions are generated on device; choosing Finish sends the original and transcript. Transcript edits remain derived and do not overwrite audio.
- Chat + expands Photos, Files and Text. The system picker remains available without library-wide access. Recent thumbnails require explicit read permission, respect limited access and fetch at most 12 image entries. Selection stages an original locally; Send is explicit. Preparation disables Send, supports cancellation and checks the current account before staging.

[Apple's device support contract](https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition) and [requiresOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition) inform the recognition boundary. No new API credential, external ASR provider, service deployment or account linking is introduced. Private TestFlight publication is tracked separately below.

## Review and verification

Independent review corrected original-owner staging, shared-media retention, fresh record identity for corrected transcripts, draft rollback after storage failure, reply-intent recomputation, invalid resend sizes, interruption offset continuity, final speech drain and original-ID validation. A failed derivative preparation only reclaims copies proven unreferenced by both memory and actual journal readback.

Local evidence is in the registered `GET-372` artifact directory. Verification states are deliberately separate:

- Initial Simulator compile failed on two error-property shadowing diagnostics; corrected. The subsequent compile passed. A later compile detected source mutation during the build; that attempt is retained as failed. The next frozen-source Simulator build passed.
- Initial native regression run reproduced a Swift exclusivity crash while Undo assigned a value derived from the same observable state. Snapshotting the right-hand value fixed it. Subsequent full runs passed; the last completed local run includes 30 capture-delivery checks, including slow persistence, account changes, original-byte retention, frozen retries, corrected transcripts, rollback and invalid-size handling.
- `npm run check` passed. Full service/Web CI and the exact final native source checks remain separate.
- Local synthetic UI launch was refused because the Mac mini's incident-owned `.agent-pause` was active. The marker and shared Simulator are preserved. The PR adds a native UI workflow on an isolated macOS GitHub worker, reusing its existing iOS 26 Simulator. Its same-source host tests/build and 14 synthetic UI cases remain unrun: GitHub refused both this macOS job and the service/Web job before runner allocation. Annotations explicitly report recent account payment failures or a spending limit that needs to be increased. Run IDs: `41603891056` and `41603890993`; both have `runner_id=0` and no steps. No retry, self-hosted bypass or merge substitutes for this gate.
- Microphone capture, speech language/model availability, real Photos permissions/limited library behavior, physical touch/frame pacing and accessibility speech are not proven by host tests or synthetic Simulator cases. GET-367 remains the physical-device follow-up.

The synthetic Undo UI case extends only its initial receipt to 30 seconds to avoid XCTest launch consuming the window; resend uses the real five-second window. It never opens a microphone, photo library, external ASR or model. CI artifacts exclude sign-in credentials and private records. No physical-device FPS or latency score is claimed.


Final integration readback: incoming hold-to-record, hands-free lock, left-cancel,
recording panel and card-hold expansion are preserved. The shared audio stream
provides actual PCM RMS metering. Releasing while microphone startup is pending
cancels that start, and repeated Finish during speech finalization is ignored.
A second independent review found no unresolved P0/P1. Final integrated source
received syntax/static checks only; the last local build and full test results
precede the upstream integration and final copy-cleanup changes. They do not
prove the final PR head. The issue remains In Progress with `need human` until
GitHub Actions billing/allowance is restored and final checks actually run.

## Direct-publication follow-up

The owner subsequently authorized direct publication. The two final-head CI jobs
were retried once and again stopped before runner allocation for billing/spending
restrictions. The existing safe cache scan found no candidates; maintenance
cooldowns and the incident-owned pause were preserved. Version 0.1.10 testing
notes are prepared because the remote 0.1.9 tag already exists. This is release
preparation, not a successful merge, signed build, upload or installability claim.
The known reading-header modifier-order correction from the 0.1.9 candidate is
carried forward so recording state cannot expose a hidden header to hit testing.

## Owner-approved local acceptance

The owner explicitly approved one serial local acceptance/publication run on
November 3, preserving the incident-owned global pause and shared services.
Integrated native host suites (392 reported Swift checks), the Simulator build,
three distribution checks and five audit-runner regressions passed locally.
GitHub billing remains a hosted-CI failure; no success status is fabricated.

The first full synthetic UI run completed 14 cases with three failures.
Focused diagnosis and subsequent corrections are retained separately:

- Scope card holds to reading content, preserving explicit Collapse/menu touch
  tracking. Repeated hold, explicit expand/collapse and double-tap editing pass.
- Give floating/composer icons explicit touch shapes, isolate page/tray
  accessibility containers and remove hidden return buttons from the tree.
- Records use a fixed top anchor with ScrollViewReader; ScrollPosition edge
  requests did not move the native List. Return restores the reading controls
  and original header spacing. Both return arrows and the Photos/Files/Text
  tray pass the focused interaction check.
- The last-draft library closes only after its editor closes successfully; a
  transient zero count during persistence cannot dismiss the sending editor.
  Libraries with other drafts retain their own Undo shelf. Restart/edit/resend/
  Undo passes using the actual five-second resend window.

The complete final-source UI run, service/Web suite and signed release are the
remaining delivery gates. Earlier preparation-only statements above describe
their original evidence states, not the current authorization.

The first final-source full run passed 13 of 14 cases. The added latest-message
assertion incorrectly assumed seed message 99 was still newest after earlier
cases appended replies. The corrected check appends a uniquely named synthetic
latest message before launch and asserts that exact message is reachable after
return; it retains the arrow, history, keyboard and attachment assertions. No
product source changed for this fixture correction.

The next full run exposed an intermittent history-arrival precondition: two
fixed swipes could leave the only historical text outside the test's central
reading region while the streamed reply grew. The audit now performs at most
six real swipes to establish an actually visible historical anchor, then keeps
the same delayed-update position assertion and timeout. Failure to reach history
still fails the case. This is a bounded fixture/navigation correction; the native
product source remains unchanged from 9234174.

## Final local acceptance

The frozen source `a0670ca5dfb4c124d957981d34952e686d58f60d` passed the complete optimized 14-case synthetic UI
suite in a single run after the documented product and fixture corrections.
Native implementation files remain equal to reviewed 9234174; final testing
notes are included in the frozen source. The
final integrated native run passed 392 Swift checks and three Python fixture
checks; five runner checks and three internal-distribution checks also passed.
`npm run check` passed. The serial service/Web run passed 305 of 306 tests with
zero failures and one optional FFmpeg path-discovery skip. It reused installed
Playwright Chromium 1248 through its documented Chromium channel; an external
preload only selected that binary and changed no test assertion.

The one-run owner exception kept the incident-owned pause and resident services
in place. Hosted CI billing failures remain failures, separate from this local
release basis. The same-team Tormie App Store profile was prepared for the
existing distribution certificate with entitlements identical to the previous
profile. No certificate/key, role, account or tester audience was expanded.
Physical microphone/ASR/Photos permissions, VoiceOver speech and touch/frame
pacing remain device acceptance work under GET-367.

Publication readback confirmed 0.1.10 (1011), Apple VALID/INTERNAL_ONLY and
Private Preview IN_BETA_TESTING. The initial signing prompt and post-upload API
readback timeout are retained as separate attempts; recovery used the existing
matching signing identity and resumed the existing build without another upload.
See [the verified publication record](testflight.md). Device acceptance remains
separate from these source, Simulator and distribution results.
