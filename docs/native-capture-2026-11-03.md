# Native fluid navigation and capture

Issue: GET-372. Baseline: `39ff98c` (Tormie 0.1.8 source). Status: implemented; final CI/UI acceptance pending.

## Behavior

- Records expose a floating up arrow after browsing beyond one effective viewport. Chronological chat exposes a down arrow after moving one viewport away from its latest message. Explicit return resumes following; reading history and returning from Records retain their positions.
- A UIKit horizontal pager keeps both SwiftUI surfaces mounted. Dragging moves native content without publishing per-frame SwiftUI selection. Button transitions take 360 ms with symmetric ease-in/out; an interrupted transition preserves its presentation offset. Both roots receive the original-presentation cancellation callback and text-size environment. Original text is not blurred or scaled through the transition.
- Finished inline audio, sheet audio and video diaries queue the preserved original directly. A five-second Undo receipt opens an independent editable draft, preserving a newer chat composer. Undone drafts live in the account journal and remain reachable from Unsent captures after restart. Video camera/system-library authorization remains platform controlled.
- Local media is journaled with an unarmed deadline before acceptance. Only then does the visible five-second window begin; commit gates block every delivery path during persistence. Interrupted activation re-arms safely after restart. No upload/model call occurs inside the Undo window. Failed delivery keeps original bytes and a frozen retry payload.
- Speech recognition produces partial captions using the device-only Apple Speech path. A single microphone stream writes the original AAC audio and optional recognition request. Finish allows up to 500 ms for final words, blocks a new recording, and validates the original ID. Unsupported language, denied permission or recognition failure retains original audio. The existing explicit shared-service transcription route remains available. Captions are generated on device; choosing Finish sends the original and transcript. Transcript edits remain derived and do not overwrite audio.
- Chat + expands Photos, Files and Text. The system picker remains available without library-wide access. Recent thumbnails require explicit read permission, respect limited access and fetch at most 12 image entries. Selection stages an original locally; Send is explicit. Preparation disables Send, supports cancellation and checks the current account before staging.

[Apple's device support contract](https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition) and [requiresOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition) inform the recognition boundary. No new API credential, provider, service deployment, account linking or TestFlight publication is introduced.

## Review and verification

Independent review corrected original-owner staging, shared-media retention, fresh record identity for corrected transcripts, draft rollback after storage failure, reply-intent recomputation, invalid resend sizes, interruption offset continuity, final speech drain and original-ID validation. A failed derivative preparation only reclaims copies proven unreferenced by both memory and actual journal readback.

Local evidence is in the registered `GET-372` artifact directory. Verification states are deliberately separate:

- Initial Simulator compile failed on two error-property shadowing diagnostics; corrected. The subsequent compile passed. A later compile detected source mutation during the build; that attempt is retained as failed. The next frozen-source Simulator build passed.
- Initial native regression run reproduced a Swift exclusivity crash while Undo assigned a value derived from the same observable state. Snapshotting the right-hand value fixed it. Subsequent full runs passed; the last completed local run includes 30 capture-delivery checks, including slow persistence, account changes, original-byte retention, frozen retries, corrected transcripts, rollback and invalid-size handling.
- `npm run check` passed. Full service/Web CI and the exact final native source checks remain separate.
- Local synthetic UI launch was refused because the Mac mini's incident-owned `.agent-pause` was active. The marker and shared Simulator are preserved. The PR adds a native UI workflow on an isolated macOS GitHub worker, reusing its existing iOS 26 Simulator. Its same-source host tests/build and 14 synthetic UI cases provide final CI evidence when completed.
- Microphone capture, speech language/model availability, real Photos permissions/limited library behavior, physical touch/frame pacing and accessibility speech are not proven by host tests or synthetic Simulator cases. GET-367 remains the physical-device follow-up.

The synthetic Undo UI case extends only its initial receipt to 30 seconds to avoid XCTest launch consuming the window; resend uses the real five-second window. It never opens a microphone, photo library, external ASR or model. CI artifacts exclude sign-in credentials and private records. No physical-device FPS or latency score is claimed.
