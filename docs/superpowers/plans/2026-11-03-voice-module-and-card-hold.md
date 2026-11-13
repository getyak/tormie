# Native voice module and card hold

Status: implementation plan based on the owner's November 3 request. Gesture details below are implementation choices delegated to the agent, not previously confirmed product decisions.

## Design

Keep the existing SwiftUI client and owner-bound original-audio recovery. Open a distinct bottom recording module immediately when recording starts. Keep the pressed toolbar mounted and stationary throughout the gesture. Show actual microphone status, elapsed time and measured audio level, with visible Cancel and Finish actions. Finish opens the existing deliberate original review; it never sends or transcribes automatically.

The microphone starts on touch-down. Every other bottom-toolbar slot starts voice after a 280 ms hold; a short tap retains its configured shortcut. Release a hold to review, slide left 88 pt to arm cancellation (return inside 64 pt to disarm), or slide up 72 pt to lock hands-free recording. Lock is sticky until explicit Finish/Cancel. A quick microphone tap also leaves hands-free recording active. Motion before a non-microphone hold is recognized must not start audio. Touch interruption before lock cancels; background/navigation stops and preserves the original.

A long press on a collapsed record expands the full text in place. Long press on an expanded/short card leaves it readable. The ellipsis retains the existing record actions. Explicit Show More/Collapse and double-tap edit remain.

Alternatives considered: retain inline recording feedback (insufficiently distinct); present a system sheet immediately (would take over the in-progress touch); keep a source-anchored overlay above a stable toolbar (selected to preserve touch continuity).

## Task 1: Voice tracking and recording module

- [x] Replace legacy cancel-up tests with hold activation, reversible left cancel, sticky up lock, short-tap latch, invalid input and touch interruption cases. Observe failure before implementation.
- [x] Extend `VoicePressIntent` in `NativeCaptureCore.swift` and the UIKit tracking buttons in `NativeCaptureControls.swift`; preserve shortcut taps and accessible activation.
- [x] Integrate a source-anchored recording module in `LiveWorkspace.swift`, retaining the mounted toolbar, explicit completion/recovery and permission-attempt cancellation.
- [x] Enable actual AVAudioRecorder metering in `VoiceCapture.swift`; isolate periodic meter updates inside the recording module.
- [x] Run native checks and simulator build. Inspect synthetic module states with no private-account access or provider calls.

## Task 2: Card hold

- [x] Replace the card context-menu gesture with expand-only long press, guard inactive cards and incidental post-hold taps, and retain explicit menu/accessibility actions.
- [x] Verify full text, already-expanded behavior, menu availability and existing tag/tap behavior in the synthetic simulator host.

## Review focus

Permission may finish after a release; no late recording may start. A locked touch must survive finger release without canceling. Shortcut taps must retain their original meaning. Navigation/account changes must preserve owner-bound audio and end recording. Large text and reduced motion must keep explicit controls usable. No fake audio waveform, automatic upload, transcription or model request.

## Completion evidence

Complete locally. The isolated commit baseline passed 362 reported native checks plus five reading-chrome assertions and three fixture helpers; repository suite: 306 tests. Earlier source-workspace evidence remains separately labeled in the delivery record. Final simulator app and synthetic host builds, source checks and diff whitespace checks passed. See `docs/native-voice-module-2026-11-03.md` for exact synthetic UI evidence and remaining physical/accessibility boundaries. The owner requested a local commit after implementation. The commit is isolated on the current published baseline; no publication or private-account data operation is included.
