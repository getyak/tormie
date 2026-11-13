# Website playground implementation plan

**Goal:** Let public visitors operate a synthetic Tormie Web workspace and Mac preview, connected to the paper-world hero.

**Architecture:** Keep Vite, Three.js, GSAP and Cloudflare. Build a second playground entry reusing the Web client, with an isolated synthetic transport. A separate browser recreation presents the local Mac prototype.

**Spec:** `docs/superpowers/specs/2026-11-11-website-playground-design.md`.

## Constraints and review focus

No private records or service connection; no paid CI; English product text; preserve invitation consent and intake. Verify rejection of unknown/external requests, exact-version originals after edits, reload/session isolation, narrow-window controls, and motion/resource cleanup.

- [x] Implement and test the synthetic transport: bounded saves/search, immutable versions, explicit scripted replies and no network fallback.
- [x] Build the actual Web client entry and Mac preview; scope frame permission to the playground only.
- [x] Integrate responsive playground, cases, expansion and accessible Three.js modes into the homepage.
- [x] Run browser interaction and layout checks, website tests/build, repository checks/tests and final source review. Record only observed results.

Actual results and corrected review findings are recorded in `docs/website-playground-2026-11-11.md`. Public publication was authorized, completed and verified; the owner’s focused-case correction supersedes the initial sandbox presentation.


## Scroll-led revision

The owner’s latest correction supersedes the homepage player/expansion controls above. Preserve the independent sandbox routes and use the same immutable fictional sources.

- [x] Render six coherent scenes with a shared source/context/caption/gallery package and a standalone HTML artifact.
- [x] Map ordinary document scrolling to the desktop visual; show every scene inline on mobile and when motion is disabled.
- [x] Keep external-agent work illustrative, semantic reading order complete and the artifact link keyboard accessible.
- [x] Complete built-Worker browser acceptance, independent review and local regression checks.
- [x] Publish through the existing authorized website configuration and verify the public runtime.
