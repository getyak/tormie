# Capture Defaults Implementation Plan

**Goal:** Move the capture response default into Settings without changing unset AI behavior.
**Architecture:** One account/device scoped preference model shared by the mounted desktop capture and account Settings. The existing store, authoring envelope, delivery and validation remain authoritative.
**Tech stack:** Existing JavaScript modules, browser/WebKit UI, Node and Playwright tests.
**Spec:** ../specs/2026-11-27-after-save-settings.md

- [ ] Add failing behavioral coverage for hidden main picker, Settings discovery and persistent default; preserve current Save only behavior.
- [ ] Add a small capture-preference module registered in desktop assets. Bind it to the mounted account identity; serialize writes, publish only acknowledged changes and report storage failures.
- [ ] Pass the shared preference from desktop application through desktop workspace to account Settings. Add Capture section with native labeled select, scope/help text and visible save outcome.
- [ ] Remove the main picker. Initialize and reset capture from default while preserving legacy explicit draft envelopes and frozen submissions. Preserve @Agent overrides and unavailable-recipient validation.
- [ ] Verify account isolation, reload, draft/retry, media-only, current receiving rules and keyboard behavior using real desktop/Mac synthetic fixtures. Run relevant browser regression tests then repository check/test under shared resource guards.
- [ ] Inspect full diff, independently review the final commit, resolve P0/P1, open a scoped PR and return evidence. Parent merges; no deployment.
