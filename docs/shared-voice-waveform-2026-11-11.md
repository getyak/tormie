# Shared voice waveform and transcription delivery

Date: November 11, 2026. Scope: Web, native iOS and the existing macOS host, with the same owned service. Source baseline: `27d6f06`, the existing local three-client integration. Unrelated worktrees and their pending changes are retained.

Status: implemented and locally verified on Web, iOS and macOS. Final source checks, complete Web/service/tooling and Mac suites, native checks/builds and synthetic Simulator interaction acceptance passed as detailed below. No live private service, installed personal application, Apple distribution, DNS or paid CI change is included.

Publication follow-up: Web, the installed Mac app and the shared service were subsequently updated, and iOS 0.1.22 (1023) became installable in Private Preview. See [the separate publication record](shared-voice-publication-2026-11-11.md) for live-provider, three-client, backup and Apple readback evidence. The local-only boundary above describes the earlier implementation phase.

## Resulting behavior

Records lead with readable words. Typed captions remain original text; recognized words can coexist as an identified derived layer, and explicit corrections create immutable versions. A compact static waveform shows actual amplitude and true quiet-region duration. Hover previews a location without loading audio. Click or horizontal drag/release locates playback; vertical/cancelled gestures do not. Keyboard and accessibility positioning remain available. Long recordings can magnify a bounded local region.

The original is saved before asynchronous recognition. Durable owned jobs communicate queue, processing, completion, failure and review-needed states through ordinary record synchronization, including at the same content version. Duplicate active admissions and uncertain acknowledgement retries reuse accepted work. An interrupted provider dispatch is visibly retryable after restart. Late recognition cannot replace newer human words; queued chat and deferred feedback retain the exact source/version they were authorized to use. A permanent source/admission conflict moves recoverable work to explicit review rather than blocking unrelated later messages.

Each admission pins the original the person selected. Multiple selected audio/video files become one durable batch and one final content revision. Confirmed per-original results survive an explicit same-batch retry; unselected originals are never substituted. Individual raw outputs and the readable aggregate retain their source IDs. Human corrections to a combined transcript stay intact when a later recognition requires review. Repeated attachment links are preserved while each distinct original is processed once.

Waveforms are deterministic derived data, not model output. They are decoded once in a bounded background worker and cached by owner, original hash and algorithm. Lists fetch compact envelopes near visible cards and do not decode complete audio. Static bars do not animate. Only the active playhead updates, and hidden/offscreen players stop frame work. Web uses an owned cookie-authenticated media URL; Mac streams through its pinned session/workspace proxy with backpressure; iOS uses bounded authenticated ranges. No credential is placed in a media URL.

Native playback keeps coarse text/state observation at 0.25 seconds and samples actual AVPlayer time in a separate UIKit layer loop, capped at 30 frames per second. Paused, stalled, hidden, background and dismantled controls stop that loop. A Simulator probe observed 61 advancing samples across roughly two seconds of media; tick counts stayed unchanged at 62 after pause and at 127 after removal. This is a focused lifecycle observation, not a physical-device frame-rate or battery benchmark.

An explicitly enabled follow-up waits for the exact transcription job, selected source set and completed version. Its feedback request freezes the original and derived text as separate sources. Lost acknowledgements reuse that request; newer edits require review. Pending transcription or a failing saved-record follow-up does not block another original upload. Closing the desktop capture panel leaves the owned delivery obligation alive, while sign-out/disposal retires its authority.

Shared Agent tools and MCP can search, inspect and quote the attached transcript using exact immutable derived-text coordinates. Original-body defaults remain compatible, and the layers are never concatenated into an unlabeled source.

## Verification record

All functional accounts, notes, audio and media in this task's checks are generated synthetic data. Browser/service tests use an injected synthetic ASR response and real local waveform conversion; they do not establish a real provider recognition result. Earlier overloaded/interrupted runs are retained as failed or incomplete evidence, never counted as final passes.

The baseline `npm run check` passed. Baseline complete `npm test`: 727 passed, one existing external private-overlay fixture skipped, zero failures. Later focused service verification covers exact source preservation, scopes, source corrections, monotonic job progress, deduplicated retry, restart, shutdown fencing, metadata limits, range/HEAD/If-Range, waveform output/time/input limits and protocol-restricted decoding.

Independent reviews reproduced source/version, shutdown and recovery defects before their fixes. Regression coverage includes loss of an admission acknowledgement, changed-job chat recovery, unknown configuration on restoration, first/polled permanent rejection, deferred feedback racing a human edit, hidden derived text in tools, managed editor retention, equal-time progress rollback and authenticated streaming cancellation. A second desktop review exposed wrong-original admission, omitted players for searched/older Mac records and a correction draft stuck on a rejected version. All three were fixed and independently rechecked: six Web cases, six Mac search/tag/older cases across Chromium and WebKit, plus actual multi-file capture and lost-ack restoration probes. Backend batch re-review also fixed repeated-attachment compatibility; 21 focused service cases and independent maximum-20/restart probes passed. Complete final command results and Simulator observations are recorded below after integration.

An actual three-client protocol exercise passed against one disposable service: Web admitted a selected-original job, Mac joined the same ID, and the shipping Swift ServiceClient read the same processing projection at the original version. After completion, Swift corrected the attached transcript. Both Web and Mac read the same new revision, unchanged original caption and preserved earlier transcript. Only one synthetic ASR dispatch occurred and no AI run was created. This exercise uses real adapters and a mocked provider; it does not establish physical-device UI or real-provider recognition quality.

| Final check | Observed result |
| --- | --- |
| Repository source check | `npm run check` passed on the final implementation source (`source-check-complete.log`). |
| Complete Web/service/tooling suite | `npm test`: 803 passed, zero failed, one existing owner-private overlay check skipped because its exact resident source is unavailable; exit 0 (`npm-test-complete.log`, 804 total). |
| Complete serialized Mac suite | 380 passed, zero failed/skipped, exit 0 (`mac-full-integrated.log`). |
| Actual Web/Mac/Swift parity | Two integration cases passed on final source (`three-client-final.log`), including shared voice progress and native correction. |
| Native functional checks | Full native suite passed after the original review fixes; final localized selector/feedback/restore changes passed 74 focused checks. Final system, app, Widgets, Live Activity, Share and waveform SDK type checks passed. |
| Native build/runtime | Final synthetic acceptance app built successfully. Both new voice cases passed, zero failures/skips (`native-runtime/voice-confirm-summary.json`). The separate 5,000-note scrolling case passed in the prior phase on the same production source. |
| Native motion/gesture assertions | Real native List scrolling from a waveform, accepted-pan cancellation without playback/byte loads, horizontal release-to-play near 7.8 s, actual authenticated ranges, active layer sampling, pause/resume/removal cleanup, same-version ASR progress and preserved player identity all passed. |
| Mac bundle | Native compile/packaging passed; final bundled shared resources match source and strict deep signature verification passed (`mac-build-receipt.json`). Bundle not launched. |
| Independent reviews | Service, batch, source tools, native source/recovery and desktop interaction/follow-up findings were fixed and rechecked. No remaining reproduced finding in those scoped reviews. |

The first integrated npm run finished with 789 passed, two failed and one skipped. It exposed retained media metadata after an ordinary feedback acknowledgement; the other failure was an obsolete page-wide audio count after feed players gained accessible labels. Both were corrected and the affected files passed before the final complete rerun. A later independent follow-up probe also caught retrying ready feedback blocking a new upload; prioritization/continuation was fixed and the same probe independently passed with unchanged feedback body/key.

The first native runtime phase passed long-list scrolling but both new voice launches aborted in the QA-only scene: one assignment held `store.state` for modification while reading it again on the right side. Crash stacks identified that overlap. The scene now computes the merged value before assignment; the original waveform assertions remain. The corrected phase passed both new voice cases. Failed results and their crash evidence remain separate from the passing phase; no production player workaround was introduced.

## Boundaries

The optional local Pi executable is absent in this workstation's build PATH. The Mac verification bundle uses the explicit `TORMIE_PI_BIN=pi` override as an unavailable command, preserves normal discovery when unset, and does not substitute a fake runtime or claim Pi connected. This is separate from the shared account's voice capabilities. Existing installed apps, private data and Keychain namespaces are not replaced by the verification build.

The registered QA launcher was attempted after its configuration check but could not complete native identity inspection because its local AXe tool was unavailable or timed out. This is a failed live-login gate, not evidence of successful account UI verification. A separate disposable synthetic Simulator harness exercises the actual product views and new service routes; its results are not a substitute for physical microphone, physical iPhone or Apple installability evidence.

The synthetic harness used the owner-designated iPhone 17 Pro Agent QA. Its task-scoped device selection left the global allowlist unchanged. The local artifact-registration executable was unavailable, so artifacts are explicitly task-owned in the ignored verification directory; the runner retained its 10 GiB free-space floor and shared native-session lock. Automatic QA monitoring was paused around each owned run and resumed afterward. The already-booted device and registered product apps were retained.

Existing unsupported original formats remain recoverably inspectable/exportable. In particular, historical WebM playback in AVPlayer is a separately documented compatibility boundary; originals are not rewritten to disguise it. New supported recordings and synthetic WAV/AAC acceptance are reported only for the formats actually exercised. No historical ASR, AI feedback or private archive processing follows synchronization.

See [the approved design](superpowers/specs/2026-11-11-shared-voice-waveform-design.md), [implementation plan](superpowers/plans/2026-11-11-shared-voice-waveform.md) and [active API contract](api-v1.md).
