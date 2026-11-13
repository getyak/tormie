# Shared Voice Waveform Implementation Plan

> **For agentic workers:** Implement the named tasks against the fixed shared contract. Independent client tasks may proceed in parallel using superpowers:dispatching-parallel-agents; source ownership is disjoint. Steps use checkbox syntax for tracking.

**Goal:** Deliver text-first waveform playback and durable shared transcription state on Web, iOS and macOS.

**Architecture:** Extend the existing Node/SQLite API with bounded waveform analysis and record transcription jobs. Reuse the shared browser interface/host bindings for Web/macOS and the existing SwiftUI client on iOS. Preserve old API callers and account-scoped immutable originals.

**Tech Stack:** Existing Node 22+, SQLite WAL, plain browser modules/Canvas, SwiftUI/AVFoundation, configured local ffmpeg. No new package dependencies.

**Spec:** `docs/superpowers/specs/2026-11-11-shared-voice-waveform-design.md`

## Global Constraints

- English-first product copy; original audio, captions, derived text and saved human revisions remain distinguishable.
- No historical ASR or model calls from reads or synchronization; use synthetic acceptance data only.
- Scopes and owner identities apply to jobs, waveforms and range playback; credentials never enter URLs/artifacts.
- Client lists never decode complete audio to render a waveform; hidden/paused players do no continuous work.
- Retain unrelated worktrees, active client drafts, immutable source references and existing offline obligations.

## Review Focus

- Same-version job progress must update without dropping out-of-order record edits.
- Lost acknowledgements and two clients retrying together must not duplicate provider dispatch.
- A human edit/deletion/account switch during ASR must retain the original and reject late replacement.
- Horizontal waveform seeking must not consume vertical scrolling, card paging or cancellation.
- Long/unsupported audio, malformed ranges and unavailable ffmpeg must fail recoverably with bounded resources.

### Task 1: Shared service media pipeline

**Files:** create `server/audio-waveform.mjs`, `server/voice-jobs.mjs`; modify `server/http.mjs`, `server/store.mjs`; add focused `tests/server/*waveform*.test.mjs`, `*voice-jobs*.test.mjs`, range tests.

**Interfaces:** produce all additive endpoints and record `voice_processing` projection in the spec. Keep legacy synchronous response shapes unchanged.

- [x] Write tests for owned ranges, bounded real waveform/silence, cache reuse, active-job coalescing, persistent progress, retries, original captions and stale corrections; observe expected failures.
- [x] Implement streamed background analysis, durable jobs, safe final application, ordinary sync upserts and compatibility routes.
- [x] Run focused tests, then server regressions; commit only task files after review.

### Task 2: Shared Web/macOS experience

**Files:** reusable browser waveform component under `apps/web/`; shared desktop record rendering/host adapters; `apps/macos-prototype/account-api.mjs`, `account-sync.mjs`, `web/app.mjs` as needed; shipping Web module/resource tables and Mac packaging; focused Web/Mac tests.

**Interfaces:** consume the spec's API verbatim through existing authenticated host bindings. Keep waveform/ASR controls functional against older services with truthful fallback.

- [x] Add failing behavioral cases for caption/transcript hierarchy, hover without audio loading, click/drag seek/play, keyboard, vertical/cancelled touch, same-version job updates and retained playback nodes.
- [x] Implement one shared quiet player, bounded waveform cache/visibility loading and processing actions; integrate saved/new capture admission with stable retry identity and account generations.
- [x] Exercise both desktop hosts and narrow views with real synthetic audio; run focused tests and Mac build; report full suites run by parent integration.

### Task 3: Native iOS experience

**Files:** `apps/ios/ChatComposerMedia.swift`, `LiveRecordCard.swift`, `ServiceClient.swift`, `WorkspaceStore.swift` and a focused waveform core/view if useful; test/build scripts and synthetic native tests.

**Interfaces:** consume waveform/job shapes from the spec. Add optional decoding so old services/caches remain readable. Saved transcript layers and same-version job state must be reflected in feed preparation.

- [x] Add failing native cases for model decoding, same-version progress, saved-first job admission/recovery, cancellation and stale-version handling.
- [x] Implement lazy authenticated streaming, static waveform rendering/position accessibility, horizontal seek/release-to-play, bounded caching and job-based capture/saved-record transcription with old-service fallback.
- [x] Run appropriate native tests, type checks and full Simulator build. Coordinate actual Simulator device use with the parent; do not change another worktree's installed app.

### Task 4: Integration and delivery evidence

**Files:** update API/design/decisions and add a dated verification record; synthetic cross-client tests where needed.

- [x] Inspect all diffs, add regressions for integration gaps and fix them within the requested scope.
- [x] Run `npm run check`, `npm test`, serialized Mac tests/build, native tests/build and meaningful browser/native acceptance.
- [x] Review concurrency, ownership, originals, unsupported formats and performance limits independently.
- [x] Commit reviewable changes and report exact evidence and any unverified deployment/physical-device boundaries. No paid CI, private deployment or Apple publication is part of this implementation request.

Final local evidence: [shared voice delivery](../../shared-voice-waveform-2026-11-11.md). Source check passed; repository suite 803 passed with one existing private-source skip; Mac suite 380 passed; native final focused checks 74 passed; actual Web/Mac/Swift parity 2 passed; both voice Simulator cases and the separate 5,000-note scroll case passed. No deployment or distribution is claimed.
