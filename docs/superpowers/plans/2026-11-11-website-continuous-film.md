# Continuous film implementation

**Goal:** Make the import-to-artifact journey a smooth, reversible film controlled by scroll.

**Architecture:** Keep Vite, GSAP, Three.js and the existing Cloudflare Worker. `film-motion.mjs` owns deterministic interpolated motion; `scroll-story.js` renders persistent objects and reading fallbacks; `film-world.js` supplies progressive spatial depth. `main.js` keeps phone capture and invitation handling separate from that lifecycle.

**Spec:** [continuous-film design](../specs/2026-11-11-website-continuous-film-design.md).

**Constraints:** Synthetic sources only; no real agent dispatch, private service, applicant writes or paid CI. Keep exact originals and actual HTML export. Validate intermediate frames and changing viewport/motion preferences, not only endpoints.


- [x] Replace the isolated hero/chapter frames with one persistent cinematic stage and concise import-to-artifact narrative.
- [x] Implement continuous, reversible motion tracks and a progressive Three.js depth field with phone-specific composition.
- [x] Preserve full semantic reading, reduced-motion/static fallback, real HTML export and independent sample routes.
- [x] Inspect intermediate frames and real scrolling; run local checks and independent review.
- [x] Publish using the existing authorized configuration and verify the public experience.
