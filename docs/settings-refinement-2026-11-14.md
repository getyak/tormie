# Desktop settings refinement — November 14, 2026

[GET-550](https://linear.app/getyak/issue/GET-550/make-web-and-mac-settings-simpler-and-more-polished) refines the shared Web/Mac settings after the owner found the privacy form too dense. The [design contract](superpowers/specs/2026-11-14-settings-refinement-design.md) uses flomo's published settings example as a reference for concise rows and clear grouping. It retains Tormie's typography, palette and existing controls.

## Result

Settings uses a quiet category rail, consistent spacing and aligned controls. Account starts with verified identity and groups sign-in, Connections & Skills and guide recovery. Security reveals password fields only when requested. Mac-only language, sync and local recovery remain available in their existing destinations. The visible privacy category is now **Privacy**; its internal identifier remains unchanged.

Privacy shows each provider and the processing scope beside an accessible switch. Full service-provided disclosures and retention terms remain under **How your data is used**. Permission changes require **Save permissions** and never initiate processing. Failed saves retain edited choices. Reads rebase untouched fields so an external revocation is not silently replaced by an old grant. Disclosure-version changes, including the existing 409 response, retire pending choices and require review. Only an owner-validated response with the requested values acknowledges a save.

**Delete account…** is a separate entrance on Account. Its modal explains the existing consequences and retention boundary, requires exact `DELETE` confirmation and initially focuses Cancel. Escape returns to Account without closing Settings. Confirmation input is cleared before dispatch and is never retained. Late results cannot sign out a replacement account. Password fields, observers and transient choices are retired on close, account change and reopening without an identity.

No provider, permission default, API contract, account binding or original-record retention policy changes. There are no new dependencies or database migrations.

## Verification

Acceptance uses synthetic accounts, records, provider replies and device states. The actual HTTP service and Mac helper entrypoints share the tested settings files. Chromium and WebKit each compare 17 common regions at 1440 and 820 CSS pixels: styles match and the measured geometry difference is zero in each comparison. This compares hosts within the same engine, not pixels across engines or native system chrome. Explicit Web permission changes are read back through the Mac helper.

Focused regressions cover failed saves, disclosure changes, per-field rebasing, account retirement, deliberate deletion, cancellation, failure recovery, keyboard focus and category scrolling. The existing small-window and enlarged-text acceptance covers 380×280 and 200% text. Iterative synthetic screenshots cover all settings categories and deletion. The common controls preserve reduced-motion and forced-color behavior.

Repository syntax, TypeScript, resources and documentation checks pass. The initial full service/Web invocation has 1,445 passed, one failed and nine skipped checks. Its single failure was the existing legacy WebKit conversation test reporting that clicking a checkbox did not change its state; the unchanged case passed a separate rerun without relaxing assertions or deadlines. The initial invocation is not represented as wholly green. Final acceptance is additionally gated on the actual latest PR workflow.

The first executing PR workflow exposed a different legacy tag-test race: clearing the filter renders cached rows before the refresh finishes restoring the reading position. The test checked scroll position as soon as the row count returned. It now waits for that asynchronous restoration using the same three-pixel condition before retaining the original assertion, within the existing test deadline. Product behavior and the precision requirement are unchanged. The unchanged tag file also passed all 14 checks separately; that rerun alone is not substituted for a final PR workflow.

The affected Mac settings, account, sync, preferences, link lifecycle and runtime/CLI packaging suites pass all 82 checks. An isolated Mac app compiles and passes strict nested signature verification. Its five modified common settings assets match their owning Web source byte for byte. The bundle points to an unavailable loopback service and a separate acceptance namespace; it does not connect to a private account. Independent final code review found no remaining P0/P1 findings after the permission-rebasing correction.

## Delivery boundary

This record establishes source and synthetic acceptance. It does not establish private-service deployment, replacement of the installed Mac application, live-provider acceptance or physical-device acceptance. The private report retains final PR/CI receipts and screenshots separately from this source record.
