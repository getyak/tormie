# Cursive sharing on Web and Mac

The owner requested cursive typography on suitable cards and improved sharing, then selected Web / Mac first. GET-532 tracks this bounded refinement of the shared studio. The [design](superpowers/specs/2026-11-14-cursive-sharing-design.md) and [plan](superpowers/plans/2026-11-14-cursive-sharing.md) describe its scope.

Letter and Field notes now use the bundled Tormie Cursive Latin face with Tormie Letter for Chinese. The other six templates retain their typography. Both handwriting faces load before measurement and PNG encoding; the style samples identify Cursive. [Font provenance and licenses](../design/fonts/README.md) include the static 400 Caveat conversion, unchanged glyph coverage, hashes and 103,516-byte WOFF2 cost. Fonts load from first-party assets without sending note contents to a font service.

Changing the preview immediately invalidates the previous PNG, including during the text-size debounce. Both the controls and export handler require the latest completed image. Text copy remains independent of font, photo and PNG readiness. Font/encoding failures offer Retry preview. Cancelling a system/native share keeps the selected style and preview ready for retry. Browser download fallback and native Save now report their actual outcome.

The independent review found two P2 cases, both fixed: an excluded background photo could refresh the revision during native sharing, and the new font was absent from the offline cache whitelist. The photo completion now leaves an excluded image's preview untouched. The service worker caches the loaded cursive face and uses a new shell cache version. The regression tests reproduced failure before each fix and pass after it.

## Verification boundaries

- `npm run check` passed JavaScript syntax, TypeScript, resources and maintained-document link checks.
- Final targeted browser run: 23 passed, zero failed. This combines WebKit studio/Mac-adapter checks, Chromium offline document reload and actual Mac-server resource/policy checks. It covers delayed PNGs, failed fonts/encoding, selected-text copy with failed photos, native cancellation/failure retry, late excluded photos, exact PNG bytes, account replacement and narrow layouts.
- Website build and 32 website tests passed. The built cursive WOFF2 hash and packaged license match their source files. The existing large-chunk build warning remains.
- The first full repository run had 1,364 passes, two voice-waveform failures and nine skips. Both failures also reproduced in isolation: those tests default to `/opt/homebrew/bin/ffmpeg`, which is absent on this host. Explicitly selecting the existing `/Users/cubxxw/.local/bin/ffmpeg` passed both cases without changing voice code. The final configured full run passed: 1,368 tests passed, zero failed and nine skipped. CI receipts belong in the PR.
- Synthetic desktop and 375px previews were visually inspected. The Browser plugin was unavailable; validation used the repository's existing Playwright setup. No private records, external recipients or model calls were used.

The Mac native-request adapter is exercised with controlled host responses; this does not prove acceptance by an actual macOS share destination. No deployed Web/Mac build, iPhone typography change or TestFlight publication is claimed here.
