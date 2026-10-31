# Tormie companion system

Status: implemented local prototype expansion of the owner's selected character direction, October 30, 2026. The final production icon and wordmark are not decided by this work.

## Assets

The shared library is [design/assets/tormie](../design/assets/tormie/README.md). It contains seven independent transparent PNG poses: idle, wave, listening, thinking, saved, rest and photo. The app icon is an opaque copy of the selected direction's close portrait exploration. All eight images are 1254 × 1254. The pose PNGs retain their generated alpha channels.

The built-in image generation tool made the state illustrations using the same full-character reference. [Exact prompts](../design/assets/tormie/prompts.json) and [asset provenance and checksums](../design/assets/tormie/manifest.json) are retained. Generated scenery in the photo pose is synthetic; it is not an original user attachment.

## Web integration

`apps/web/companion.js` defines a presentation-only custom element. It accepts seven fixed states, `motion="none|once|loop"` and an optional `label`. Unknown states use idle, and asset URLs come from a fixed state list. Without a label the character is decorative; readable text still describes storage and service state.

The character appears in the App identity, conversation authorship, profile, empty conversation and input feedback. Demo capture only shows saved after browser storage succeeds. Connected capture follows service confirmation. Actual voice recording and the synthetic voice demo remain distinguishable in their existing adjacent text. Referencing, saving and sending keep their previous separate actions.

The interactive `/companion/` specimen offers seven expressions, controlled motion, 24/32/48/64px samples and synthetic conversation/source/image/first-visit scenes. It does not save a record or contact a model. `/?demo=1` opens the explicit synthetic App; the normal account entry stays separate.

The preview server allowlists the component, specimen and eight image paths. Asset prompts and repository files are not public routes. The demo offline shell includes its identity resources; other expressions are cached on use. Private account records are not added to the offline shell.

## Native integration

`apps/ios/TormieCompanion.swift` loads the same PNGs from the `TormieAssets` bundle folder. The simulator build copies the shared assets and derives launcher-sized icons. The native component supports finite entry motion and system Reduce Motion. It is decorative, with actual state supplied by neighboring labels.

Identity, conversation, profile and preview surfaces use the same character in both the synthetic demo and connected UI. This visual work does not change authentication, storage, model requests or source relationships.

## Acceptance boundary

Checks run for this expansion:

- `npm run check`: passed JavaScript/JSON, entry-resource and documentation-link checks.
- `npm test`: 21/21 passed in the final full run, including local save failure, no send on capture, source/version preservation, offline reopening, 320px layout and service-backed synthetic acceptance.
- WebKit workspace acceptance: 5 passed; the synthetic microphone case was explicitly skipped because that fixture uses Chromium's fake device.
- Chromium and WebKit character checks: actual non-identity animation transforms were observed; finite playback returned to Still. Reduced motion stopped movement and disabled playback. Mobile App layouts fit without script errors.
- Interactive specimen: seven states, once/loop/pause, scene arrow-key navigation, reference inspection and interpretation correction were exercised. Original version 1 remains intact. Desktop and 320px screenshots were inspected, including source and attachment scenes.
- Native `apps/ios/test.sh`: 16 interaction-core, 13 live-core and 9 HTTP-boundary checks passed (38 total). `apps/ios/build.sh` succeeded with all eight shared resources and derived launcher icons.
- An isolated simulator installation launched the synthetic demo; the record screen, service entry and Home Screen icon were inspected. Screenshots and local Web review captures are kept outside Git in `.local/companion-review/`.
- An independent integration review found no blocking character-integration issue.

Browser fixtures and generated artwork are synthetic. The service-entry screenshot preserves an unavailable-service message; it does not prove provider sign-in or a live model response. Physical-device rendering, VoiceOver speech, production performance and deployment remain unverified by this work.
