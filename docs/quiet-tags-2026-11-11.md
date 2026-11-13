# Quiet Tags in the Mac workspace

Date: November 11, 2026. Local implementation on the existing parity branch; no hosted activation, merge, TestFlight upload or public release.

The old Mac Tags destination opened the source-less common Records inspector, showing a second navigation bar, duplicate Close controls and a large outlined tag cloud. Tags now expands a directory in the existing sidebar. Parent disclosure, muted counts and a small path search make the hierarchy navigable without leaving the writing workspace. The selected path appears once below pinned capture, beside the result count and Clear action.

Selection uses account-service pagination, including slash descendants, rather than filtering the first cached page. The ordinary note stream keeps its native capture and inline edit controls. Clear restores the previous query, loaded reading context and scroll anchor. Notes remains a separate navigation destination. Narrow windows keep the directory in the existing drawer; selecting a path dismisses the drawer. The collapsed rail uses its existing hover/focus expansion.

Source-less shared Records navigation and tags inside original/version inspection delegate back to this directory on Mac. Deliberate original/version/reminder inspection remains available. The shared Web inspector retains its independent fallback; this change does not claim a new Web tag-directory layout.

Scoped responses require the exact service tag echo and matching record ownership. The entire page is validated before the normal synchronization merge caches any original. Newer local versions, old versions and pending edits remain intact. Retired owners, changed queries, cleared scopes and stale pages cannot replace the current results. Failures offer Retry and Clear without substituting unfiltered records. No automatic Agent/model action is added.

Verification completed after one independent review and a manual regression fix pass:

- `npm run check` passed.
- Complete serialized Mac suite: **367/367**, no failures/skips.
- `npm test`: **690 passed**, no failures, one existing owner-private resident-overlay skip.
- Focused final review suite: **27/27**. Eight new failure cases reproduced the six confirmed findings before fixes: remote-deletion races (including pending edits), interrupted uncached pagination, failed-page retry, metadata-only search, direct sharing of older scoped cards, unopened directory/narrow shared navigation, and canonical versus opaque historical labels.
- Actual temporary-service cross-client acceptance passed **11/11**, including scoped inline edit to version 2, unchanged version 1 and original bytes, exact unsent references, reactions, renewal/restart and distinct account isolation. It also passed inside the final complete npm run.
- The actual AppKit/WKWebView synthetic fixture verified the directory, branch disclosure, a 65-record scope over 60+5 pages and Clear back to notes. Final patched native resources rendered the workspace; a further native pointer/AX repeat was blocked by invalid-element/noWindowsAvailable tool responses despite the visible window. Final native image-share interaction is not claimed. Final patched behavior has Chromium/WebKit and temporary-service regression coverage.
- The authorized local preview was backed up, updated and reopened. Its seven changed frontend resources, helper, draft store and new tag reader matched the reviewed source. Runtime and secure session helper stayed byte-for-byte identical. The same canonical dedicated test identity restored automatically and synchronization completed. No real password or provider method changed.

The first broad run exposed old tests that still waited for the removed Mac tag dialog and a DOM-free harness that stripped the new import without injecting its controller. Those harnesses now exercise scoped inline editing and the actual tag controller; their original source/version/draft assertions remain intact. Final complete suite commands exited 0.

All demonstrations and screenshots use synthetic data; the owner archive is excluded. Local evidence is under `.local/tags/`, including `tags-desktop.png`, `review-red.log`, `review-green.log`, `review-mac.log`, `review-npm.log` and the source/identity installation audit. Hosted checks have no passing result established for this head; no paid runner or budget change was requested.

[Design](superpowers/specs/2026-11-11-quiet-tags-design.md), [plan](superpowers/plans/2026-11-11-quiet-tags.md).
