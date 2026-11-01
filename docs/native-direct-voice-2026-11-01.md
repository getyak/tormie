# Direct native voice capture and record-sheet dismissal

Status: local implementation, November 1, 2026. No TestFlight publication or physical-device acceptance is claimed.

## Behavior

The bottom microphone requests recording on touch-down. A short tap keeps recording; another tap cancels. Holding for at least 0.28 seconds and releasing stops and opens the existing explicit save/review surface with that same original. Sliding upward by 48 pt arms cancellation; returning to the control disarms it. Finish is also a visible, accessible action. Only intentional save/transcription actions leave this local capture flow.

The tracking control remains mounted in its configured shortcut slot. Dock position is frozen while capturing, including delayed restore and inertial scrolling. Timer updates stay in the small recording status view. Permission completion is guarded by an attempt identity and task cancellation; duplicate starts are rejected. Navigation, scene inactivity and account changes stop capture and preserve its original. Opening a record detail or photo viewer also stops capture before it can be hidden behind that surface.

Explicit cancel marks only the active uncommitted draft as canceled and excludes it from ordinary recovery. Its original bytes remain local. Other recoverable originals, queued saves and linked records are unaffected. The existing account/service ownership and deliberate transcription boundaries remain intact.

## Dismissal finding

An isolated host renders the actual current AccountWorkspace, record editor, media and capture components, using 803 synthetic records and a separate app/account identity. Background UICollectionView geometry was sampled without recording note contents.

Before the fix, the list viewport changed from 778 pt to 477 pt when the editor's software keyboard appeared. The background pager was participating in the sheet keyboard's safe-area resize. The Records workspace now ignores the keyboard safe area; the active Chat workspace retains keyboard avoidance. Under the same simulator conditions, opening the editor, showing the keyboard and dragging the sheet closed kept the background list at 778 pt and offset 0. This is geometry evidence; it is not a physical-device frame-rate measurement.

## Verification

`npm run test:ios` passed 374 native checks plus three fixture-server helper tests. `npm run check` and `git diff --check` passed. The full simulator app build passed.

The gesture and canceled-draft recovery checks were observed failing before implementation and passing afterward. Review found two further issues: recording could be covered by record detail, and a side-slot microphone could still move with dock collapse. Both are addressed. Dock-position regressions were observed failing before the freeze and passing afterward.

Simulator interaction exercised first microphone permission, direct tap recording, another tap cancel, held recording and release into the original's review, actual drag dismissal with the software keyboard visible, and opening record detail while recording. After that detail navigation, all test-app audio manifests were stopped (`ready` or explicitly `canceled`), with no active `recording` manifest. No transcription, upload, AI request or real-account record was used for these interactions. Local logs and synthetic screenshots are in ignored `outputs/recording-dismiss-2026-11-01/`.

Physical microphone sound, finger/haptic feel, VoiceOver speech and physical-device animation timing remain unverified. The original-audio review and recovery surface remains available through the menu.

## Platform references

- [Apple: keyboard safe areas](https://developer.apple.com/documentation/swiftui/view/ignoressafearea(_:edges:))
- [Apple: native control tracking](https://developer.apple.com/documentation/uikit/uicontrol/begintracking(_:with:))
- [Apple: understanding SwiftUI performance](https://developer.apple.com/documentation/Xcode/understanding-and-improving-swiftui-performance)
