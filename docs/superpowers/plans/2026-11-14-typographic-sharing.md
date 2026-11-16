# Typographic Sharing Implementation Plan

**Goal:** Deliver icon-free sharing and direct typography controls across Web, Mac and iOS.

**Architecture:** Refine the existing shared browser renderer and native CoreText renderer. Keep existing export adapters, selected-content boundaries and revision checks.

**Tech Stack:** JavaScript Canvas, CSS, SwiftUI/UIKit/CoreText.

**Spec:** [Typographic sharing design](../specs/2026-11-14-typographic-sharing-design.md).

1. Add regressions for truthful source metadata, missing dates, independent font/alignment and layout after metadata changes. Preserve selection/privacy/long-content checks.
2. Replace illustrated/QR footers with theme-aware text colophons, add independent font/alignment and metadata controls, simplify studio surfaces and bump the Web shell cache.
3. Apply equivalent options and typography in iOS, bundle the existing Latin font as native TTF, preserve Chinese fallback and remove studio icons.
4. Run check/full host tests, native selection tests and a serialized simulator renderer build. Inspect synthetic desktop/mobile/native proofs, review independently, link GET-536 in a PR and follow normal gates.
5. Record local checks, CI, merge, runtime and distribution separately. Close the issue only when its acceptance is met.

## Owner correction pass

1. Restructure Web/Mac and iOS around a centered proof, content miniatures, collapsed Customize and More ways. Preserve existing selected-content and export adapters.
2. Refine the eight automatic compositions, matching native/browser geometry and short-card minimums. Reflow all layout-changing controls and preserve exact long text.
3. Check default phone/desktop paths without opening customization, then exercise advanced controls, recovery, pagination and native rendering. Inspect real synthetic screenshots before installing the refinement.
4. Update the existing GET-536 / PR #84, keeping CI, installation and distribution evidence separate.
