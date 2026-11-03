# Native recording module and card hold

Status: local implementation, November 3, 2026. Publication and physical-device acceptance are separate.

## Interaction

The Records toolbar shares one voice gesture across its three configured slots. The microphone starts immediately; another slot starts after a 280 ms hold. Short taps retain configured shortcuts; attachment choices use a native confirmation dialog. If a hold timer is delayed until after release, the original shortcut remains usable. Movement before recognition abandons a side-slot hold.

Recording opens a bottom module with actual microphone state, elapsed time, measured input levels and visible Cancel/Finish controls. The tracking button remains mounted and the dock holds position. The background dims. Reduce Motion uses opacity instead of the brief dock-origin transition. Maximum accessibility text stacks labels/actions, and the module can scroll within the available height.

Release a hold for original-audio review. Slide left 88 pt to arm cancellation; return inside 64 pt to disarm it. Slide upward 72 pt with predominantly vertical movement to lock hands-free recording. Lock survives release and touch interruption. A microphone tap also enters hands-free mode. Finish or another toolbar tap opens review; Cancel is explicit in the module. These gestures supersede November 1's slide-up-to-cancel and tap-again-to-cancel defaults.

Original save and transcription remain separate deliberate actions. AVAudioRecorder metering does not send samples to a provider. Existing account-bound recovery, permission-attempt invalidation and navigation/background stop behavior remain in place.

## Record reading

Holding a collapsed card expands the full original in place. Holding an expanded or short card leaves it readable. A brief post-hold guard prevents the same release from toggling it closed. Show More/Collapse, double-tap editing and the explicit ellipsis menu remain available. Accessible Expand record is also available. Whole-card long press no longer opens the context menu.

## Evidence

Commit preparation uses the published 0.1.8 baseline (`39ff98c`) in an isolated branch. The changes preserve its separate reading-chrome views and text-owned card tap recognizers. Unrelated onboarding/tag work in the original development checkout is excluded.

On this commit's baseline, `npm run test:ios` passed 362 reported native checks plus five reading-chrome assertions and three Python fixture helpers; `npm test` passed all 306 tests. The full simulator app build and source checks passed. Final review restricted the post-hold cooldown to incidental text taps so the explicit Show More/Collapse button remains immediately usable. The final callback change was rebuilt with the existing simulator build script using whole-module compilation, without a build-script source change.

Earlier evidence in the original development checkout: `npm run test:ios` passed 443 native checks plus three Python fixture helper tests. `npm test` passed all 372 tests. `npm run build:ios`, `npm run check` and `git diff --check` passed on the final implementation. The source-snapshotted synthetic host also compiled and launched against the actual live workspace/card/recording components.

Simulator interaction confirmed side-shortcut hold/release into review, short Add tap, upward slide locking with continued recording after release, explicit Cancel, left-slide cancellation, maximum accessibility-size layout, a 450 ms card hold expanding the original, another hold retaining expansion, and ellipsis actions on the expanded card. Input bars came from actual AVAudioRecorder metering. All five test-app audio manifests ended stopped (two ready, three canceled), with no active recording. No save, transcription, provider or model request was issued.

Review found and corrected a delayed-timer shortcut no-op with a failing regression check followed by a passing one. The earlier upward-cancel behavior was also observed failing the new lock expectation before implementation. Maximum text initially truncated the horizontal controls; final stacked controls showed Recording, timer, Finish and Cancel in full. A post-hold suppression guard protects against release-triggered collapse.

Synthetic screenshots, source snapshots, task diffs and logs are ignored under `outputs/voice-module-2026-11-03/`. The first QA build was invalidated by an in-progress source edit and was replaced with a stable source-snapshot build. No private-account records or private flomo content was used.

Physical microphone quality, finger/haptic feel, VoiceOver speech, external-keyboard activation, landscape with maximum text and rapid tag/child-control arbitration remain unverified. The simulator accessibility-tree service returned an empty app tree, so the interaction evidence above uses physical-coordinate simulator events and inspected screenshots; it does not claim automated VoiceOver acceptance.

## Platform references

- [Apple: control touch tracking](https://developer.apple.com/documentation/uikit/uicontrol/begintracking(_:with:))
- [Apple: audio-recorder metering](https://developer.apple.com/documentation/avfaudio/avaudiorecorder/updatemeters())
