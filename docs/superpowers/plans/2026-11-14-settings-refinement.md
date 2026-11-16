# Desktop Settings Refinement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the shared Web/Mac settings concise, polished and safe to operate.

**Architecture:** Refine the existing shared markup/CSS and account controller. Keep host ports, verified account authority, service disclosures and API contracts intact. Use transient owner-bound privacy choices and a separate native deletion dialog.

**Tech Stack:** Existing ES modules, native CSS/dialog/input controls, Node tests and Playwright; no new dependency.

**Spec:** [settings refinement design](../specs/2026-11-14-settings-refinement-design.md)

## Global Constraints

- Preserve all original records, service disclosure strings, permission defaults and user/origin/generation checks.
- No credentials or confirmation input in retained state, logs or durable drafts. Use synthetic acceptance accounts only.
- Keep Mac-only language/sync/history controls, current feature guards and the native titlebar gutter.
- Use registered DataSSD artifacts, serial browser suites and existing builds.

## Review Focus

- A failed privacy write must preserve the user's visible choices without claiming success.
- A disclosure version change or replacement account must never inherit a previous permission choice.
- Nested deletion Escape must preserve Settings and restore its entrance; no background or premature DELETE request.
- Long provider names, narrow windows and 200% text must not hide controls or create page overflow.
- Native/legacy global styles must not change the common settings geometry or control appearance.

### 1. Preserve explicit privacy editing and deletion authority

**Files:** `apps/web/account-privacy.mjs`, `apps/web/account-settings.mjs`, `tests/web/account-privacy.test.mjs`, `tests/web/settings-refinement.test.cjs`, `tests/web/helpers/quiet-settings.cjs`.

**Interfaces:** Existing `privacyMarkup(state)` and `createAccountSettings(options)` remain. Add an exported deletion markup helper; pending privacy values are booleans plus their service disclosure version, held only by the current controller.

- [x] Add failing browser regressions for failed-save recovery, version change, account retirement and deliberate deletion/cancellation/failure.
- [x] Run the focused cases and retain their actual RED result.
- [x] Implement owner-bound pending choices, explicit save acknowledgement and the separate deletion step. Clear all transient state on retirement and close; keep failed confirmation errors inside the dialog.
- [x] Run privacy plus existing security/device/account recovery cases; inspect requests to ensure no implicit write.

### 2. Refine the shared settings composition

**Files:** `apps/web/account-settings-view.mjs`, `apps/web/account-settings.css`, `apps/web/desktop-workspace.css`, relevant settings screenshots/tests.

**Interfaces:** Keep current section IDs/action attributes and host options. Privacy's visible category label becomes Privacy; its existing ID remains `privacy`.

- [x] Add actual layout/keyboard checks for the 920px dialog, 24px-equivalent section heading, aligned switches, disclosure controls and reachable close at 380×280/200% text.
- [x] Rebuild the common row hierarchy, profile, section descriptions, progressive forms, footer actions and restrained control states using the existing palette.
- [x] Inspect synthetic screenshots, then refine spacing/type/contrast and error/loading states until the composition meets the design.
- [x] Re-run affected tests after each behavior-changing correction; keep existing control authority and password clearing.

### 3. Verify both shipping entries and deliver

**Files:** `tests/integration/client-parity.test.mjs`, shared resource/static tests, `docs/decisions.md`, dated delivery record.

- [x] Extend the actual two-entry harness to compare common settings style and geometry in Chromium/WebKit at 1440/820.
- [x] Run `npm run check`, `npm test`, affected Mac suites and native packaging/static asset checks serially under the resource guard.
- [x] Obtain independent design/code review, fix confirmed P0/P1 findings and rerun the affected evidence.
- [ ] Create a PR linked to GET-550, pass the actual latest applicable CI, merge and read back. Record source, deployment and installation separately; close Linear only after accepted source delivery.
- [ ] Preserve unique screenshots/logs/recovery references and remove only completed task-owned resources.

Validation so far: repository check passes; initial full suite 1,445 pass / 1 fail / 9 skip, followed by a passing unchanged legacy WebKit case rerun; affected Mac suites 82/82; actual two-entry harness 15/15 per engine; isolated native build, signature and five modified common-asset comparisons pass. Independent final source review reports no remaining P0/P1. Final PR workflow and resource closeout are pending.
