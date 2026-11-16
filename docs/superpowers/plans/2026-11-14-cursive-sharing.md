# Cursive Sharing Implementation Plan

**Goal:** Add cursive Letter/Field notes cards and make Web/Mac export reflect the current preview.

**Architecture:** Reuse `share-core.mjs` and `share-studio.mjs` and the existing Mac bridge. Bundle the font and license through existing static-resource packaging.

**Tech stack:** JavaScript canvas, FontFace, HTML dialog, existing Playwright/node:test.

**Spec:** [Cursive sharing design](../specs/2026-11-14-cursive-sharing-design.md).

1. Add browser regressions for loaded cursive/Chinese faces, exact copy during resource failure, delayed/failed encoding and retry. Run the new cases and confirm the existing behavior fails them.
2. Add the static WOFF2 and license/manifest; update named Web/Mac routes, private overlay allowlist and website sample packaging. Reuse fonts across templates.
3. Update image-ready guards, immediate preview invalidation and retry, keeping text copy independent. Preserve direct user activation for current-page sharing and account/disposal checks.
4. Run `npm run check`, `npm test`, targeted WebKit sharing/Mac bridge tests and website packaging checks. Inspect synthetic desktop/narrow screenshots and exported PNGs.
5. Review the bounded diff, link GET-532 in a PR, and use normal repository gates. Record local, CI, merge and publication evidence separately; leave incomplete acceptance open.
