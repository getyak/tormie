# Chat Composer Implementation Plan

> Execution: the assigned worker implements this approved scope in the current worktree. The parent owns builds, Simulator, independent review, scoring and commit. Do not spawn agents or operate services/CI here.

**Goal:** Make typing and held voice a single native composer without losing originals or sending a changed draft.

**Architecture:** Reuse the native field and UIKit tracker. A pure owned handoff guards permission/start/finish and a store boundary stages the original before checking the current composer and using the existing durable queue. A shared voice controller drives inline and sheet entry.

**Tech Stack:** Swift, SwiftUI, UIKit, AVFAudio, existing local stores.

**Spec:** `docs/superpowers/specs/2026-11-06-chat-composer-design.md`.

## Global constraints

- English product text; original audio, explicit transcription, source versions and owner-bound drafts remain distinct.
- 44 pt targets, 280 ms Chat hold, Notes touch-down unchanged, 88/64 pt cancel hysteresis and 72 pt lock.
- Unknown configuration permits local original capture; known unsupported chat media does not.
- Retain the guarded baseline SwiftUI Cmd-Return handler; hardware delivery is unverified. The optional hosting-controller shortcut extension is withdrawn, with its failed phases/source receipts preserved.
- Native host commands use `dev-ios-session run` after resource/audit checks; disk below 10 GiB pauses new heavy work.
- No worker branch/commit/push, service, CI, Simulator or child-agent operations.

## Review focus

- Permission result after release must have no microphone authority.
- New text/reference/media during staging must remain unsent.
- Same owner on a different service and same-looking reference reselection must invalidate old context.
- System cancellation must preserve originals; explicit cancellation must affect only the owned recording.
- Stable UIKit identity and larger-text layout require actual native evidence.

### 1. Own and guard the voice handoff

Files: `NativeCaptureCore.swift`, `VoiceCapture.swift`, `ChatMedia.swift`, `WorkspaceStore.swift`, `Tests/ChatComposerTests.swift`, `Tests/NativeCaptureTests.swift`, `test.sh`.

- [x] Write host tests for primary selection, capability unknown/false, pending-start invalidation, owner/service mismatch, finish once, changed draft/reference/media, preserved original and unchanged durable handoff.
- [x] Run the targeted host command and save the first failing result.
- [x] Implement `VoiceStartAttempt`, `ChatVoiceContext`, `ChatVoiceHandoff` and the store's original-staging boundary with exact-context revalidation.
- [x] Run targeted host checks and preserve green and a runtime mutation rejection.

### 2. Reuse tracking and native presentation

Files: `NativeCaptureControls.swift`, `ChatComposerVoice.swift`, `LiveChatComposer.swift`, `ChatComposerMedia.swift`, `ChatAttachmentPicker.swift`, `LiveWorkspace.swift`, `build.sh`, `project.yml`.

- [x] Add scoped activation/interruption/appearance options and call UIKit cancellation superclass; preserve Notes defaults.
- [x] Implement the shared voice controller, pending-start stop, distinct cancel/preserve paths and stable finishing latch.
- [x] Replace the two trailing buttons with one primary, keep the native field and trays, and add + > Voice fallback with owner validation.
- [x] Keep the transcript choice visible while configuration is unknown and retain each selected original's processing intent.

### 3. Expose actual acceptance boundaries

Files: `Tests/InteractionAudit/UITests.swift`, `Tests/InteractionAudit/Host.swift`, `Tests/InteractionAudit/run.py`, `docs/chat-composer-2026-11-06.md`, `docs/decisions.md`.

- [x] Adapt Test 29 to Attach + Send and separately prove voice fallback, retaining exact-source/once/no-dispatch assertions.
- [x] Add normal/large native input and real UIKit tracking-flow cases; recorder stand-ins remain explicitly synthetic and confined to the test harness.
- [x] Cover editor/menu preserve-stop, fallback recovery without auto-start, explicit replacement Start and changed-text finish through the visible primary in `test36ComposerPresentationPreservesVoiceAndVisiblePrimaryFinishes`; require exact new original bytes, one actual UIKit tracker finish and zero dispatch.
- [x] Preserve UI2–UI5 hardware-route negatives and exact superseded source/binary receipts before removing the optional host/pager extension. This is scope contraction, not a passing hardware test.
- [x] Hand the parent exact new method names and host evidence; record native/build/provider/device/distribution as pending until actually observed.
- [x] Parent reviewed final source (zero confirmed unresolved P0/P1), passed the current 740-check host suite and four focused UI6 cases, and accepted the fixed-rubric local experience assessment of 96/100 before the feature commit. Current-head CI/merge and hardware/provider/device acceptance remain separate.
