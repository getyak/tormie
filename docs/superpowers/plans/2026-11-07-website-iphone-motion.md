# Website iPhone Motion Plan

**Goal:** Make iPhone a coherent part of the public Tormie capture story, retaining its local synthetic examples and accessibility boundaries.
**Spec:** [Design](../specs/2026-11-07-website-iphone-motion-design.md).

- [x] Reshape the existing capture markup into an illustrated iPhone and restrained surrounding paper composition; keep `#capture-body`, tab/panel semantics and functional example controls.
- [x] Add scoped responsive device styling in `src/iphone.css`; ensure min-width zero, contained shadows, sufficient functional text contrast and static/reduced-motion composition.
- [x] Implement `initIPhoneShowcase(stage, {paused})` in `src/iphone.js`, returning `setPaused`, `setMode` and `dispose`; keep scroll and pointer transforms on distinct layers and restore safely after page history navigation.
- [x] Connect global motion state and existing capture modes in `src/main.js`; no application or waitlist changes.
- [x] Build, run website/repository checks, inspect real desktop/mobile output, exercise mode switching, audio, keyboard and pause; review independently and resolve findings.
- [x] Commit/push, deploy the existing Worker using ignored configuration, verify live HTML/assets/HTTPS/intake invariants, record results and merge the reviewed source.
