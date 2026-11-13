# Typographic sharing across Web, Mac and iOS

GET-536 follows the owner's request for icon-free sharing inspired by [Quote](https://maaslalani.com/quote/). See the [design](superpowers/specs/2026-11-14-typographic-sharing-design.md) and [plan](superpowers/plans/2026-11-14-typographic-sharing.md).

The eight existing themes retain their distinct typography, colors and photo treatment. Character artwork and QR export are removed from the studio and generated cards. Short notes sit within open page space; the footer is a small theme-aware text colophon. Font and alignment are independent controls. Optional date and time use the selected original, and optional count describes only selected records/messages. Missing source timestamps are omitted. Copy text still contains the exact selection without added metadata.

Web and Mac share one implementation. Changing font, alignment or footer options invalidates and reflows the image before export. The Web shell cache has a new revision. iOS now shares the Latin cursive face, with an explicit Chinese handwriting cascade. The native TTF adds 266,076 bytes, decompressed from the existing licensed WOFF2; its hash is in the font manifest. Native export also checks that layout options still match the current controls.

## Checks actually completed

- `npm run check`: passed, including TypeScript, resources, syntax and documentation links.
- Full host suite with the existing explicit ffmpeg path: 1,371 passed, zero failed, nine skipped.
- Shared selection/layout tests: ten passed. Chromium studio, Mac adapter and offline tests: 22 passed. WebKit studio/Mac adapter tests: 21 passed. These include current PNG bytes, rapid configuration changes, font/photo failures, cancellation, account replacement, long text and narrow screens.
- Native selected-content host tests passed. A serialized Simulator renderer run passed 31 synthetic cases, including eight themes, 15 independent font/alignment combinations, photo aspect ratios, exact text reconstruction and long pagination. The full iOS Simulator application build passed under `dev-ios-session`.
- Synthetic desktop, 375px and native studio/renderer images were inspected. The old delegate-based probe initially produced a blank UI screenshot; it now uses a SwiftUI scene. Screenshot writes use the simulator container before copying to the managed artifact directory. An early full build was rejected because its input changed while compiling; the stable final build passed.
- Independent code review reported no confirmed P0/P1/P2 findings.

## Actual installed Mac

Before this change, the running user-installed application contained the pre-#81 studio: its resources were packaged at 01:44 on November 14, before the cursive/export PR merged. Source availability did not prove the installed application was current.

The existing local ad-hoc application was updated to local build 4, reusing its native executable/runtime and replacing only reviewed sharing resources, licenses and the #81 font-serving correction. Its signature verifies. A recoverable prior bundle remains outside Git. The pre-existing per-launch QA workspace environment was restored after detecting that a plain launch would open an empty default workspace; no account was relinked or migrated. Fresh HTTP reads from the running installed helper match all four source hashes for the studio, core, sharing CSS and Cursive font. Account identity and inventory counts for drafts, conversations, artifacts and pending/uncertain receipts match their pre-update values.

Detailed synthetic images, test logs, source hashes and local installation receipts are retained outside Git under the task's private evidence directory. Actual macOS share-destination acceptance, deployed Web activation, iPhone distribution and physical-device acceptance are separate and are not claimed by these local checks.
