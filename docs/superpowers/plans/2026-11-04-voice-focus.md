# Voice Focus Implementation Plan

> **For agentic workers:** Execute inline with superpowers:executing-plans; use one independent whole-branch review under AGENTS.md.

**Goal:** Refine iOS live voice capture, text-first audio cards and long-press reading/actions.
**Architecture:** Keep existing Doubao transport and original recovery. A workspace-owned selected record drives an overlay above all chrome; previews and action controls scroll independently. Feed rows own only presentation and explicit retry state.
**Tech Stack:** SwiftUI, UIKit, AVFoundation, existing Doubao WebSocket service; iOS 26+.
**Spec:** [Design](../specs/2026-11-04-voice-focus-design.md)

## Global Constraints

- English-first copy; preserve exact original records and ownership.
- Existing provider and journal; no new framework or dependency.
- Preserve explicit live-text opt-out; visibly identify Doubao streaming.
- Preserve the incident pause. The owner explicitly authorized this task’s serial local build and Simulator acceptance exception in the current chat.

## Review Focus

- Long press must not fire Edit, Play or Share on finger release.
- Very long Unicode text and large type must keep actions and Close reachable.
- Focus must close across identity, navigation and scene changes.
- Failed or late live-caption work must not change another recording.
- Retry must use a stable request ID and reject overlapping/account-stale work.

### Task 1: Focused card and text-first audio

**Files:** `LiveRecordCard.swift`, `LiveWorkspace.swift`, `ChatComposerMedia.swift`, `Tests/InteractionAudit/UITests.swift`.
**Interfaces:** `LiveRecordRow.onFocus: () -> Void`, `onRetryTranscription: (UUID) async -> Bool`; workspace owns `RecordCardItem?`.

- [x] Replace transcript disclosure with visible text above compact original audio.
- [x] Add quiet inline transcription retry, stable request identity, progress and error.
- [x] Add a whole-card hold and focus overlay with full scrollable content, independent actions, system Share, Close and accessibility escape.
- [x] Update synthetic UI cases for hold, long text, metadata, actions, and existing tap/double-tap behavior.

### Task 2: Glass recorder and live words

**Files:** `NativeCaptureControls.swift`, `VoiceCapture.swift`, `Tests/InteractionAudit/Host.swift`, `Tests/InteractionAudit/UITests.swift`.
**Interfaces:** Keep `VoiceRecordingModule` and `VoiceCapture` call sites compatible; add explicit live-text retry.

- [x] Design real-level waveform, bounded live-text region, glass shell and stable action footer.
- [x] Default new live-text preferences on, retaining explicit opt-out; start on capability arrival and expose explicit failure retry.
- [x] Add a QA-only synthetic recorder scene for light/dark/large-text visual inspection without microphone or model calls.

### Task 3: Verification and reviewable delivery

- [x] Run repository checks and focused native source/logic checks within the resource pause.
- [x] Obtain independent review and fix confirmed material findings.
- [x] Record exact evidence and open Simulator/CI gates; create linked PR and read back Linear state.
- [x] Run serial native tests and Simulator application build under the explicit owner exception; preserve the pause and all failed-attempt evidence.
- [x] Complete the serial full native suite, application/extension builds and all 21 Simulator interaction cases on 24f9780; record the receipt and preserve the pause.
- [ ] Merge only after the latest applicable hosted gates pass; GitHub account billing/spending currently prevents execution.
