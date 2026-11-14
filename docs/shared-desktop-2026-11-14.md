# Shared desktop application — November 14, 2026

[GET-544](https://linear.app/getyak/issue/GET-544/share-the-desktop-workspace-between-web-and-mac) implements the owner’s request to share Web/Mac capabilities and render a consistent account workspace. [PR #91](https://github.com/getyak/tormie/pull/91) is the review surface. This record describes source and synthetic acceptance; it does not establish private-service deployment or replacement of the installed Mac app.

## Ownership

`apps/web/desktop-application.mjs` owns the account shell, navigation, roster and lifecycle. Notes/feed/capture have shared controllers. Both real entrypoints use the same markup and styles; `desktop-assets.json` supplies static serving, the offline shell and Mac packaging. Existing conversation, exact-source, Agent Space, settings and full-note modules remain shared.

The browser binds cookie requests and IndexedDB originals to a verified account. The Mac host retains Keychain/helper authority, receiving rules, local pending originals and local results, native window actions and a clearly labelled cache fallback. Its local histories/runtime setup remain behind **On this Mac** with a return to the account workspace. Native titlebar chrome keeps its existing system-button gutter. No account or history is merged.

## Retention and authority

Text and original file bytes stay exact. Explicit edits retain saved versions. Saving and selecting Agents are separate actions. Typed mention selections and explicit receiving rules carry authority; pasted names and restored drafts do not request work automatically. Selected feedback has independent durable receipts and retains the verified post-ASR version. Retry restores the owned responder.

Ordinary/duplicated tabs own separate composers. Other unfinished composers can be discovered without merging active tabs; recovery keeps the previous copy. Pending delivery exposes retry and original downloads. Inline edits whose original disappears remain recoverable/exportable after reload. Legacy queues retain a visible entrance and resume delivery.

Late capability discovery checks for authored/touched work again immediately before replacing DOM, after asynchronous loading and lease acquisition. If work began meanwhile, it releases the new lease and retains the existing editor. Identity changes synchronously retire old controllers and prevent late reads from entering the replacement account.

## Verification

All accounts, records, files, provider replies and local Agent fixtures in acceptance are synthetic. The real two-entry harness runs an actual HTTP service and actual Mac helper with separate persistent profiles. It covers original bytes, v1/v2 edits, source-bound conversations, reactions, Agent/task configuration, sharing, session renewal, helper restarts, closed-tab recovery, cache-only Mac reading, local workspace return and distinct-account redaction.

At 1440 and 820 CSS pixels, both Chromium and WebKit compare common font, line height, spacing, color and border values, with geometry within one CSS pixel. Paired screenshots and geometry JSON are retained privately. Native-only controls and system chrome are explicit host differences. This is not a pixel-equality claim across rendering engines.

Focused regressions cover continuous reading beyond a page, retired scopes/accounts, loaded-range refresh, recording completion, reconnect, IME, duplicate-tab ownership, exact edit recovery, recipient refresh, media-retention progress, feedback checkpoints and native cache ownership. The offline manifest regression first reproduced duplicate canonical URLs aborting `Cache.addAll`; normalized URL de-duplication then passed actual offline reload/share tests.

The full service/Web command was run, with the two voice cases rerun successfully after correcting the owned absolute asset URL and using the host’s existing FFmpeg command. Native helper suites, native packaging and independent code review were also exercised. Final CI conclusions belong to the actual latest PR check, not a local command or manually written check result.

Hosted Actions could not start because of the repository budget. The reviewed temporary-runner route supports exact per-PR/head/base labels so one task does not overwrite another task’s active routing. External pre-checkout policy still binds the actual run, attempt and workflow SHA; ephemeral registration and the current mapping are removed after execution. No spending limit or repository gate is bypassed.

## Rollout boundary

The new `desktop_application` capability enables the account application in both updated clients. Older-service and local-only entry paths remain usable. An already active legacy writer can finish in place and adopt the new shell on the next open/reload. There is no new database migration or provider. Service rollout, installed-app distribution and physical-device acceptance remain separate from these source checks.
