# Native voice refinement

Status: implementation and bounded checks for GET-376. Source delivery is tracked in [PR #20](https://github.com/getyak/tormie/pull/20). Merge, full Simulator acceptance, private-service activation and native distribution are not claimed.

## Behavior

The recording panel uses a compact microphone meter and timer, reversible leftward cancellation and progressive upward locking. Hands-free capture has explicit Send/Cancel controls. Caption language is recognized by the bilingual Doubao model, including mixed Chinese/English. There is no language menu or keyboard-language override. Live cloud captions use a separate visible choice, off by default; the former device-only preference does not enable microphone streaming. Finish closes the original immediately without waiting for model finalization.

New voice sends visibly offer **Transcribe · Doubao**. The preference is snapshotted when sending. An owner-bound local journal is committed before the serial outbox uploads, requests ASR and saves the record/message. The recording control and next composer are released before provider work. Upload and transcript checkpoints survive lost acknowledgements; a successful keyed provider response can be replayed without another recognition. Original-only save and recovered historical recordings never inherit automatic transcription consent. Explicit transcription retry creates a new source version and preserves the original version.

Ordinary creation and recovered-draft resending have no Undo shelf or five-second delay. The legacy journal/window decoder remains for old local state. Existing deliberate action/confirmation boundaries are retained; this work introduces no new deletion or external-tool permission.

Record cards and pending voices have direct playback. Saved duration, seeking before first playback, replay, single active audio, interruption/route changes and recoverable errors share one player. A remote recording is downloaded only after Play into a private temporary file with owner, size and checksum checks. Only instantiated players register playback observers; there is no per-card idle polling timer. Transcripts use a quiet **Transcript** disclosure; provider/source/version details remain in inspection. No decorative waveform is fabricated for saved audio.

## Service contract

The existing Doubao flash adapter remains selected; no provider fallback is introduced. The service permits one active file ASR/conversion and one live preview, so the next recording can show captions while the previous file is processed. Additional work receives a bounded busy state. Live preview uses 200 ms PCM packets, a 96 KB client backlog and no local recognition model. Same-owner/controller handover uses increasing attempt numbers; late connections cannot evict newer ones. Closing sockets have a 500 ms termination bound. Local FFmpeg decoding, filtering and encoding are limited to one thread. Provider failures preserve and send the original, mark the transcript unavailable and require an explicit retry rather than repeatedly spending recognition calls during sync.

See [API v1](api-v1.md) for uploaded-asset transcription, saved-record transcription, source-read scopes, immutable-version and receipt behavior. The new client requires the service to advertise the Doubao provider; the old live service has not yet advertised that additive field. Its current configuration was separately read without exposing credentials and is Doubao with local conversion configured.

## Evidence

- Local `npm run check`: passed (syntax, JSON, resources and documentation links).
- Focused voice server tests: 12 passed, 1 optional real FFmpeg conversion test skipped because the test discovery paths did not contain FFmpeg. These exercise synthetic Chinese responses, owned-asset scopes, version conflicts, caption preservation, keyed replay, one-request capacity and provider failure. A skipped test is not conversion acceptance.
- Earlier native gesture/language policy: 50 checks passed before removal of three manual-language cases. Legacy draft/delivery recovery: 31 checks passed. These are host checks, without device UI.
- Native host core type checking: passed. A bounded native voice-flow executable passed 16 checks, including return before deliberately slow ASR, available next composer, immediate delivery, frozen replay, one ASR attempt after lost acknowledgements, original-only failure recovery, authenticated disk playback downloads crossed-owner rejection, and skipping content-free AI feedback after failed ASR. This is host logic/HTTP evidence, not Simulator or physical-device evidence.
- A fresh **synthetic** Chinese WAV was generated locally with the installed Tingting voice. One real call through the changed adapter and current configured Doubao credentials completed in 762 ms. It returned “这是一段合成语音测试，明天下午3点去图书馆。” Chinese text, the time and destination matched. This was one synthetic file, not an iPhone microphone, real-user recording, broad accuracy or latency benchmark. No historical recording, private note or account record was submitted.
- Independent read-only review found and verified fixes for original-only recovery accidentally inheriting transcription, pre-play seeking being discarded, and a failed stop potentially selecting an older recording. Re-review found no remaining actionable P0/P1/P2. No build or device evidence was produced by that review.

## Open gates

GitHub's service/Web job for the first PR head did not start: its annotation reports failed account payments or a spending limit. The native worker remains queued. The shared Mac's `.agent-pause` remains intact, so no local full app build, Simulator UI acceptance, service restart or release was substituted for these gates. The final head needs applicable CI and the updated synthetic playback/recovery UI test before merge. GET-376 remains In Progress / Needs Human until this external gate is resolved.

### Automatic-language follow-up

The owner rejected manual caption language selection. Apple Speech, its additional permission request, the language picker and its stored override have been removed. The recorder now uses the existing Doubao bilingual streaming resource (`volc.bigasr.sauc.duration`, independently verified with current credentials); configuration can override it or explicitly disable it with a blank value. No resource purchase, account setting or live service environment was changed.

A newly generated Chinese WAV followed by an English WAV in **one real streaming connection**, with no language parameter, produced **14 text updates** and recognized both the Chinese destination and “review the pull request tomorrow.” Total session duration was 7,204 ms including paced audio transmission; this is not a first-character or end-to-end latency benchmark. It remains synthetic provider evidence, not microphone/Simulator acceptance.

Current bounded checks include PCM batching/latest-text/validation (12), original preservation through preview overflow (7), native WebSocket → isolated service → synthetic provider (3), and voice delivery with truthful phase state (17). The final service/tooling serial suite passed 131 tests with one optional conversion skip, including late-handshake rejection, controller handover, owner/origin/scope and token-revocation cases. The corrected native test-script section ran each test/fixture once; its core (12), audio (7), client/service (3) and gesture (47) checks passed. The recorder and new transport/audio types also passed narrow iOS SDK type checking. Full app build and rendered UI remain open.

Deep review also corrected sheet-start cancellation, capability refresh restarting the microphone, the Cancel button's hit area, pending messages showing an inaccurate waiting state, uncancellable playback downloads, and rapid replacement/late handshakes. The test harness runs each new native check once with a fresh fixture identity.

The dependency audit reports an existing high-severity Zod collection-validation issue; this predates the added `ws` dependency. Its suggested fix is a major-version upgrade, outside this voice change. No broad dependency upgrade or security acceptance is claimed.

The new server/client code has not been activated on the private service or published to TestFlight. Physical microphone/speaker, hardware interruption, live device captions, CJK visual appearance and frame pacing remain unverified.
