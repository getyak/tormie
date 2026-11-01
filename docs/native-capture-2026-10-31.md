# Compact native capture and video diaries

Status: local implementation, October 31, 2026. Not a private-service deployment or TestFlight release.

The owner selected A from the simulator alternatives, requested matched side controls, right-hand Search, configurable bottom shortcuts, front-camera video diaries and portrait/landscape media fitting.

## Implementation

The neutral native regular-glass header has 34 pt visual controls within 44 pt targets. Search is on the right; the menu retains conversation/records navigation alongside paging. A single 164 × 52 pt capture toolbar holds three configurable shortcuts (Write, Voice, Add by default). Selecting an occupied action swaps the two positions. Reading collapse keeps the middle action; VoiceOver retains all controls. The existing reading geometry policy and List viewport remain intact.

Add offers system Photos/videos, Video diary and Files. Video diary opens a dedicated review/recovery surface. Camera recording uses native controls and selects the front camera when available; camera and microphone access are requested only after intentional record entry. An unavailable camera has a truthful import alternative. The local copy is account scoped, exact byte-for-byte, and recoverable before upload. Upload checkpoints and frozen record bodies preserve retry identity after lost acknowledgements. Oversize recordings remain exportable locally under the existing 30 MB service upload limit. Saving video never requests model feedback or transcription.

Media fitting preserves transformed image geometry without cutting off portrait/panorama edges. Content-aware heights have a shorter landscape ceiling. Full-screen viewing supports pinch/double-tap zoom and resets its fitted viewport after rotation. Original export remains in exact-source inspection. Chat draft image tiles are 60 pt; repeated composer paragraphs and the permanent vision toggle are removed. A deliberate photo preview states that the AI choice applies to all supported images in that message, including later additions, and active thumbnails show the selected state.

## Review corrections

Independent read-only review found (1) ambiguous single-photo wording for a draft-wide AI choice and (2) an untracked iCloud photo import task that could save after closing capture. Scope copy now names the complete draft and image count. Import has a cancellable task plus a session identity, checked before upload; close/disappearance invalidates it. The session cancellation regression was observed failing before implementation and passing afterward. No findings were deferred. Simulator interaction subsequently reproduced an empty full-screen photo: the image and Boolean presentation flag were separate state values, and the presentation closure could capture the earlier nil image. Direct viewer presentation worked. Full-screen presentation now carries a single identifiable image payload; the same route is checked again after rebuilding. Noninteractive thumbnails do not install a consuming tap gesture.

## Evidence

- `apps/ios/test.sh`: 268 native checks passed, plus three fixture-server helper tests. These include 19 shortcut/import/media-geometry checks, 11 video recovery checks and six actual loopback upload/save checks. The video fixture deliberately loses the first record acknowledgement; the retry returns the same original ID and requests zero AI feedback.
- The final arm64 iOS 26.0 simulator build passed using the iOS 26.4 SDK. An isolated synthetic host uses the actual current workspace, settings, composer and photo components; it has its own app identity and no real account/session.
- Simulator interaction verified Add → Video diary, intentional camera permission entry, denial with an actionable Settings path, configurable shortcut selection, immediate toolbar updates, persistence after relaunch, and Restore defaults. No camera permission was granted and no real footage was recorded.
- Actual draft interaction opened a 60 pt thumbnail into photo preview. Software keyboard layout was inspected with the draft in place; the old repeated composer paragraphs and toggle are absent. The preview exposes the explicit draft-wide photo-AI choice.
- Opening a portrait from a record, double-tap zoom and device rotation were exercised. A secondary rotation issue preserved the old zoom offset; disabling automatic scroll insets and resetting content offset with the changed viewport restored all four synthetic corner markers. Both portrait and landscape screenshots were inspected after rebuilding. Geometry regression checks also cover landscape photos and panoramas.
- `npm run check` and `git diff --check` passed before final acceptance-document updates and are repeated afterward.

Screenshots and local review material are in ignored `outputs/native-capture-delivery-2026-10-31/`. Landscape screenshot pixels are rotated only to match the actual simulator window orientation. No real personal media was used or sent to a model/ASR.

Physical front-camera recording, camera switching, microphone sound, actual recorded-video playback, physical pinch feel and VoiceOver speech are not verified here. The camera-unavailable branch is implemented but the simulator exposed a camera permission route, so this run proves permission denial recovery rather than the unavailable-hardware branch. Hardware performance, public production readiness and TestFlight publication are not claimed.

## Platform sources

- [Apple camera front selection](https://developer.apple.com/documentation/uikit/uiimagepickercontroller/cameradevice-swift.enum/front)
- [Native movie recording controller](https://developer.apple.com/documentation/uikit/uiimagepickercontroller)
- [Video quality and original preservation](https://developer.apple.com/documentation/uikit/uiimagepickercontroller/videoquality)
- [Liquid Glass materials](https://developer.apple.com/design/human-interface-guidelines/materials)
