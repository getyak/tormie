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

## Second design pass: a finished card first

The owner rejected the initial interface as unattractive and too burdensome. The correction removes the permanent settings column and Aa swatches. The studio now opens on a centered finished composition, selected-content miniatures and one primary Share image action. Customize contains optional typography, format, photos and source-information controls. More ways contains Save, Copy and multi-page export. Copy remains available when image resources fail; failed photos additionally offer Share text only without finding the photo setting.

Short text starts in Book; selected photos start in Field notes. These are implementation choices for the requested lighter experience. Long text and conversations retain Paper. Automatic short cards have a 1,080px square minimum, then grow with their contents. Paper has wider margins and clearer leading; Book has literary page margins; Letter has closer handwriting and a signed colophon; Night uses a muted blue ink field. Original strings, photo aspect ratios, source eligibility and the 12,000px bitmap boundary remain intact.

The updated default path is checked at desktop, 720px and 375px widths. The independent review reproduced a clipped first theme at medium widths; safe centering fixes the overflowing rail, and the new 720px assertion covers it. Native long-preview inner/outer heights are both 390pt. Source metadata, font failures, exact current PNGs, cancellation and offline behavior retain their regression coverage. The integrated Web/Mac check's old grid assertion was updated to the actual new flex layout; its isolated rerun passed all 11 checks. Earlier failed runs remain in the external evidence.

The local Mac application is now build 5. Its running helper serves the refined studio, core and CSS with matching source hashes, and a normal relaunch restores the same account and workspace inventory. Native selected-content tests, 31 renderer cases, a long-preview proof and the complete iOS Simulator build passed. Browser-specific and full-suite totals for this correction are recorded with the PR. iOS application distribution and online Web activation have not occurred. PR #84 remains open because the hosted Actions budget prevented its jobs from starting; local passes are separate evidence.

Correction-pass results: `npm run check` passed. Chromium sharing/Mac/offline passed 23/23; WebKit sharing/Mac passed 22/22; integrated Web/Mac parity passed 11/11. The final full run had 1,371 passes, one failure and nine skips. The remaining failure was the unchanged WebKit card-conversation account-switch test, which collected two access-control console messages. Its isolated 12-case file rerun and the pre-refinement baseline both passed 12/12. This is retry/baseline evidence, not a confirmed fix or a clean full-suite result; the underlying timing cause remains unconfirmed. No conversation product code was changed.
