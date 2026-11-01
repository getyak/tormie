# Native capture detail polish

Status: local implementation, November 1, 2026. Continues [direct native voice capture](native-direct-voice-2026-11-01.md); no TestFlight publication or physical-device acceptance is claimed.

## Changes

Direct capture retains the owner's confirmed tap/start, tap/cancel and hold/release semantics. The hold indicator starts after 280 ms while microphone startup still begins on touch-down. A held finger sees “Release to finish · slide up to cancel”; a latched recording sees “Tap × to cancel.” Cancellation has a 16 pt return band so minor tremor across the entry threshold does not repeatedly change the outcome. Actual recording start and cancel-arm transitions carry restrained native haptic feedback. Cancellation leaves a short, self-clearing notice.

Completing a recording now opens a 340 pt native review instead of the full recovery page. Its primary action saves the original; transcription is a separately named action. Local playback shows duration before Play and occupies a stable full-width row. Metadata inspection does not fetch remote media or start playback. Recordings/history and original sharing remain in the options menu. The local-retention copy does not imply that saving deletes the original. Saving disables close and interactive dismissal.

At xxxLarge and accessibility text sizes, review offers the full-height sheet; its body remains scrollable. The record editor exposes a native grabber and interactive keyboard dismissal. Existing unsaved-edit protection and Records keyboard isolation remain intact.

## Evidence

- `npm run test:ios`: 383 native checks plus three Python fixture-server helper tests passed. New hold-recognition and cancellation-boundary checks were observed failing before their implementations, then passing.
- `npm run build:ios`: full arm64 iOS 26 simulator build passed. The separate synthetic QA host also compiled and launched.
- `npm run check` and `git diff --check` passed.
- A generated 1.8-second AAC tone exercised local playback. Playback reached its end, and final review showed its duration before playback. No personal recording was played or transcribed for that check.
- The actual native confirmation page was inspected at default and maximum standard (xxxLarge) text size. At xxxLarge it expanded to the full-height sheet; playback, original save, separate transcription and local-retention copy stayed readable. The simulator text size was restored afterward.
- An explicit original-save attempt against the synthetic unavailable service showed a recoverable error. Its audio bytes remained on-device and available to play/retry. No successful provider/service delivery is claimed.
- Short tap recording, tap cancellation, held recording hints, slide-up cancellation, a small return near the cancel boundary, and release cancellation were exercised. No confirmation/send surface opened for the canceled hold.
- Double-tap entered the actual record editor with its software keyboard; dragging its grabber closed the sheet. The sampled background list height remained 778 pt throughout, and the unchanged record list returned.
- Independent read-only review found no blocking correctness issue. Its copy clarification about retaining local originals was incorporated and inspected in the final build.

Synthetic screenshots, generated audio, QA host and command logs are ignored under `outputs/native-capture-polish-2026-11-01/`. Microphone-path gesture checks retained only local test-app originals; no audio was sent to transcription or a model. Private archive content was not used.

Physical microphone sound, actual finger/haptic feel, VoiceOver speech, accessibility sizes above xxxLarge in real system settings and real-device animation timing remain unverified.

## Platform references

- [Apple: state-triggered sensory feedback](https://developer.apple.com/documentation/swiftui/view/sensoryfeedback(_:trigger:condition:))
- [Apple: presentation modifiers and sheet detents](https://developer.apple.com/documentation/swiftui/view-presentation)
