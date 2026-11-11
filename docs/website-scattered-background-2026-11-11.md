# Scattered record background — November 11, 2026

The owner selected the “散落的记录” visual study, then found the first implementation too faint, slow and disconnected from the foreground. The revision makes the records visibly participate in the same continuous homepage story while retaining the original paper companion and foreground source boundaries.

Five DOM slots show text, a voice waveform, a photograph, a video poster and a place. Numeric tracks share the foreground's scroll time, moving and resizing the perimeter cards continuously in either direction. Their emphasis changes with the active chapter. Opacity ranges from 18% for receding cards to 82% for featured imagery, before the existing 85% world opacity; the broad center mask and grayscale wash are removed. Phone positions keep the heading clear and reserve the bottom guide.

In writing and connection chapters, the featured text is an exact preview of the relevant synthetic original, retaining its source ID/version. CSS limits the visible preview to three lines without altering text. The picture chapter features the same public image as the foreground print. The focused card remains stable while one of the other cards updates every 1.55–1.95 seconds during idle. Content exits in 160 ms and enters in 240 ms, with 280 ms spatial settling. Chapter changes take priority over idle updates. Main-film height is 560svh, down from 820svh: scroll travel drops from 720svh to 460svh (7.2 to 4.6 viewport heights, about 36%). Scroll following uses 60 ms smoothing, down from 85 ms. No chapter advances automatically.

All text is newly authored synthetic content in English, Chinese, Japanese, French, Spanish, Arabic and Korean. Photo and video-poster cards reuse the three public generated Kyoto scenes documented in [the previous provenance record](website-living-platform-film-2026-11-11.md). The background uses no private records, account access, model requests, audio/video playback or device-location requests.

The DOM field survives WebGL initialization failure and receives scroll progress in that fallback. Replacement timers stop when hidden or offscreen. An interrupted chapter selection is retained for visibility recovery. Disposal cancels pending replacements and removes visibility/resize listeners; resuming creates exactly one new field. The existing website motion control and system reduced-motion preference keep the full static story alternative.

## Verification

Local source checks passed. Repository tests: 471 passed, zero failed, one pre-existing optional skip. Website tests: 32 passed, including continuous/reversible background tracks, chapter emphasis and invalid input. Production build and whitespace checks passed; Vite retains the existing large Three.js chunk warning.

Initial browser checks covered all five types, loaded posters, offscreen pause, simulated document-visibility changes, explicit pause/resume, page lifecycle recovery, reduced motion and WebGL-disabled fallback. Revision checks cover foreground-linked transforms and reverse seeking, stable exact-source previews during faster idle updates, matching photo sources, and phone/desktop layouts. There were no application errors or API requests. The existing production-build native-wheel forward/reverse acceptance passed on desktop and phone. Screenshots and temporary browser checks remain outside Git.

This is local implementation and browser evidence. No public deployment, private-service change or native release was performed.
