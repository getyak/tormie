# Voice refinement implementation plan

**Goal:** Make native voice capture, sending, Chinese transcription and playback feel like one quiet flow (GET-376).

**Architecture:** Keep SwiftUI/UIKit, the owner-bound durable outbox and the existing Doubao flash adapter. Local Speech is a preview, not the default saved transcript. New voice sends visibly opt into provider transcription; one serial outbox drain performs network work after local journaling. Originals and immutable versions remain reachable.

**Constraints:** English-first copy; no private recordings in tests or provider probes; no silent provider fallback; preserve recovered drafts. The shared host pause prohibits local heavy builds; use the existing isolated GitHub native verification worker for simulator build and synthetic UI evidence.

**Design calls:** Compact recording panel with measured input, elapsed time, reversible cancellation and a progressive lock target; explicit send/cancel controls when locked. Caption language follows keyboard/preferred language with an explicit Chinese/English override. Primary cards show a playable voice object and a Transcript disclosure; detailed provenance stays in inspection. Routine new captures have no Undo receipt or delay. Existing recovered drafts remain accessible.

## Tasks

- [x] Add behavioral regressions for immediate durable media delivery, background message handoff, Chinese provider transcription, provider failure recovery and account boundaries. Keep explicit legacy outbox-window tests for old journals.
- [x] Add opt-in, checkpointed provider transcription to new native voice outbox entries; send originals on failure and expose explicit saved-record transcription retry. Bound service ASR concurrency and preserve exact versions/scopes.
- [x] Refine stable gesture tracking and the compact recording panel; remove caption finalization wait and normal Undo presentation. Move file/provenance work off the UI actor where feasible.
- [x] Add voice playback to record/pending cards; seek/replay/interruption/error states, single active playback, and observers only while a player exists. Remove technical transcript labels from primary surfaces.
- [ ] Run lightweight host checks locally; native logic, simulator build and synthetic UI acceptance in existing CI. Obtain independent branch review, fix confirmed P0/P1 findings, open linked PR and merge after latest-head gates pass. Record local/provider/CI/device/distribution evidence separately.

## Review focus

Account changes during ASR/download must not publish old data; provider failure must preserve and send the original without pretending local captions are Doubao; disk failure must prevent dispatch before a durable journal; rapid stop/start must not attach a previous transcript; playback/download cancellation and view recycling must release only owned resources.

Execution status: inline implementation and independent re-review are complete. Shared-host lightweight checks and one fresh synthetic Chinese provider call passed. Full CI/Simulator acceptance, merge and runtime/distribution activation remain pending because GitHub reports a billing/spending gate and the shared pause remains active. See the delivery evidence in `docs/native-voice-refinement-2026-11-04.md`.
