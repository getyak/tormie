# Platform Access Implementation Plan

**Goal:** Give visitors an accurate, directly accessible platform and acquisition overview.

**Architecture:** Add one static Vite HTML entry and scoped styles. Reuse the existing public examples and iPhone application form; preserve all private runtime boundaries and the existing homepage film.

**Tech stack:** Existing Vite, semantic HTML and CSS; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-12-platform-download-design.md`.

## Tasks

- [x] Read current product/design/distribution boundaries and the official Claude reference.
- [x] Add `apps/website/download/index.html` and `apps/website/src/download.css`: explicit platform states, functional destinations, existing screenshot assets, responsive layout and native disclosures.
- [x] Add the Vite build entry without removing pre-existing changes. Link the homepage header/footer and add the route to the public sitemap.
- [x] Build and run existing website tests, repository checks/tests and homepage scroll acceptance. Website/check/scroll acceptance passed; the interrupted whole-suite run and failing client-parity rerun remain explicitly recorded in the spec.
- [x] Inspect desktop/mobile screenshots, anchors, demos, invitation routing, no-JavaScript and reduced-motion states; correct material issues.
- [x] Record actual verification and leave deployment/distribution status explicit.
