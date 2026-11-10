# Quiet Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Web and Mac one quiet, navigable settings surface with honest account controls.
**Architecture:** Shared account rendering owns Account/Security/Advanced and optional Mac General; the host owns one dialog/close action. A small Mac adapter supplies existing preferences/sync actions without creating another modal.
**Tech Stack:** Existing ES modules/CSS, Node tests, Playwright and AppKit/WKWebView.
**Spec:** docs/superpowers/specs/2026-11-10-quiet-settings-design.md

## Global Constraints

- Retain English product text and system fonts; no dependencies or service/auth policy changes.
- Passwords never enter retained UI state, drafts, snapshots or diagnostics.
- All reads/writes/link completion remain pinned to the current verified owner and generation.
- Settings opens read-only; password/provider/guide/sync actions remain explicit.
- Preserve minimum 380×280 layout, keyboard close/focus return and increased text-size usability.

## Review Focus

- Navigation while a credential/provider action is pending must not expose or misattribute a completion.
- New and failed account loads must not imply verified email or continuous login guarantees.
- Category switching, details and native dialog dismissal must clear secrets without losing unrelated note drafts.
- Narrow/short windows and large text must retain the close control and reachable form actions.
- A local sync/preference response after account/generation change cannot mutate the replacement workspace.

### Task 1: Shared quiet settings and dedicated host surface

**Files:** Create `apps/web/account-settings-view.mjs`; modify `account-settings.mjs`, `account-settings.css`, `desktop-workspace.mjs`, `desktop-workspace.css`; register the shared module in `scripts/serve.mjs`, Mac server/build. Test `tests/web/quiet-settings.test.cjs`, existing account-settings/desktop tests.

**Interfaces:** `createAccountSettings` adds optional `embedded`, `onSignOut`, `deviceSettings`; `open({section})` accepts Account/Security/Advanced/General when supplied. `deviceSettings` has `read()`, `saveReplyLanguage(code,context)`, `synchronize(context)`, optional `review(context)`. Context contains pinned `identity` and `isCurrent()`. Shared renderer is a pure markup function; controller retains authority and action handlers.

- [ ] Add failing tests for clean Account default, explicit password expansion, safe category transitions, one host close, hidden technical details and narrow keyboard use.
- [ ] Run `node --test --test-concurrency=1 tests/web/quiet-settings.test.cjs`; expect failures against old layout.
- [ ] Implement categorization/progressive disclosure and a dedicated host mode, retaining existing auth/onboarding request semantics.
- [ ] Update older tests to navigate to their actual category; run new and affected existing suites in Chromium/WebKit; expect green.
- [ ] Commit shared implementation and proof.

### Task 2: Unified Mac entry and device preferences

**Files:** Create `apps/macos-prototype/web/device-settings.mjs`; modify Mac `shared-workspace-host.mjs`, `app.mjs`, server static allowlist; test `apps/macos-prototype/tests/settings-ui.test.mjs` and shared host tests.

**Interfaces:** Adapter wraps the current Mac preference/sync APIs with captured identity/epoch, supplies finite supported languages and metadata-only sync status, and adopts a response only while `context.isCurrent()` and its owner still match. Both Settings entrypoints use the shared controller; demo remains clearly separate.

- [ ] Add actual-entrypoint failing tests for footer/Command-Comma convergence, General language save/retry, sync/review and stale owner response.
- [ ] Run those tests; expect old separate modal or missing General to fail.
- [ ] Implement the adapter and stable entry/focus routing; expect no account-password mutation from navigation.
- [ ] Run affected tests, `npm run check`, `npm test`, and complete Mac suite; inspect synthetic desktop/narrow/short states and native Settings.
- [ ] Commit implementation and evidence.

## Final delivery

After the technical tasks, obtain one fresh final review, make one manual RED→GREEN fix pass for confirmed important issues and run whole affected suites. Back up/update the existing local App, verify preserved runtime/Keychain plus restored identity/sync, then document and push to the existing draft PR. No new permission pause is needed for this already-authorized reversible iteration.
