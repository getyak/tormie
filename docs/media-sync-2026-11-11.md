# Text, image and voice synchronization

Date: November 11, 2026. Scope: the existing private shared service, shipping Web source, installed Mac preview and dedicated iOS QA Simulator. This is not physical-device or Apple distribution acceptance.

## Observed behavior and corrections

Real sends used only newly generated synthetic text, a labeled 640 × 640 PNG and synthesized speech. Identity metadata was checked against the dedicated assistant test account before writing. Imported history was not included in artifacts or sent for AI interpretation, image understanding or transcription.

The shared desktop conversation originally loaded peer messages only on opening or manual Refresh. It now quietly inspects the visible latest page approximately every 1.6 seconds. Historical pages remain in place; polling does not send or retry messages. Unchanged message elements remain attached, preserving audio playback, expanded originals, selection, unsent writing and the reading anchor. The main Web conversation also retains unchanged message elements when peers arrive. A late read cannot replace a newly acknowledged local send.

The Mac page's response policy previously blocked Blob images and audio even though the owned original bytes had downloaded correctly. It now permits local Blob images and media while retaining same-origin scripts, connections and the existing account/epoch guards.

Shared desktop capture and the main Web recorder now use the same format selection: AAC in MP4 first, then supported fallbacks. Existing selected files remain unchanged. The tested new browser recording was AAC-LC, mono, 48 kHz, with a 3.58-second container duration. This changes new recordings; it does not transcode historical originals.

## Live acceptance

| Exercise | Observed result |
| --- | --- |
| Web multiline text → shared account → Mac/iOS | Exact message identity and text received, including Unicode, combining characters, blank lines, indentation and trailing spaces |
| Mac PNG → Web/iOS | Original retained; server SHA-256 and exact generated-file bytes matched; Web and Mac decoded the 640 × 640 image |
| iOS Photos picker → shared account → Web/Mac | Only the labeled synthetic image was sent; one PNG attachment, 18,486 bytes; exact generated-file bytes matched after download |
| Web recording → shared account → Mac/iOS | New AAC recording retained as audio/mp4, 63,084 bytes, checksum verified; iOS received it automatically and its native playback slider reached the end without a playback error |
| New AAC playback during another peer message | Mac WebKit kept the same attached audio element playing, with advancing time, no error and the original disclosure still open |
| Original M4A playback | Web Chromium and Mac WebKit played the clip; the iOS native player decoded it and reached its playback endpoint |
| Refresh/reopen continuity | Fresh Web login resolved the canonical test identity; Web reload needed no login. The installed Mac reopened with the same identity and completed sync; reloading its conversation retained messages. iOS was terminated and reopened with its existing session, then retained all six primary synthetic messages |

Legacy compatibility finding: the initial WebM/Opus test recording synchronized with intact original bytes and played in Chromium, but the installed iOS AVPlayer reported that it could not play it. New AAC recordings solve the tested recording path. Historical WebM files, and fallback recordings in browsers without AAC support, still need a separately designed compatible playback rendition. No historical audio was rewritten, and universal legacy-format playback is not claimed.

## Verification and delivery

- `npm run check` and `git diff --check` passed.
- Full service/Web/tooling/integration suite: 726 passed, zero failures, one existing external fixture skipped.
- Full Mac suite: 368 passed, zero failures or skips.
- Focused Chromium conversation/capture/media suite: 61 passed; the subsequently added fallback/original-preservation case passed with all 18 capture cases.
- WebKit conversation/capture suite: 59 passed. The actual Mac HTTP response-policy test decoded a PNG and played WAV under the production page policy.
- Regressions reproduced missing peer delivery, detached Web media rows, the Mac Blob policy failure and WebM-first recording before the fixes.
- The existing private service received three client files, verified by hashes against the staged release. Backend files and configuration were unchanged; the previous release remains available for rollback.
- The installed Mac received three resources and was reopened. Runtime configuration and the secure session helper were unchanged; the canonical test identity restored and synchronization completed.

Synthetic acceptance receipts remain in ignored local storage. No private records, credentials, exports or account-specific administration links are committed. No physical microphone/iPhone, offline background delivery, ASR/provider acceptance, public deployment or paid hosted checks are claimed by this exercise.
