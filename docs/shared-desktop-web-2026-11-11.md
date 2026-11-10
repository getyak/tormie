# Shared desktop Web and canonical account entry

The normal Web launcher previously initialized an independent local service and account database. Web also retained an older desktop shell while Mac used newer navigation, capture, tags and inline editing. Web now opens the existing canonical HTTPS workspace. Browser HTTP-only cookies and native Keychain sessions remain separate secure sessions for the same service account; their credentials are never copied between clients. iOS retains SwiftUI and the same authoritative API.

`npm run dev` provides the shared-workspace handoff. `TORMIE_LOCAL_SERVICE=1 npm run dev` explicitly selects an independent development service; `TORMIE_PUBLIC_URL` continues to configure an authoritative service. An optional `TORMIE_SHARED_SERVICE_URL` must be an HTTPS origin without credentials, paths, queries or fragments. The handoff creates no database and does not proxy credentials or API writes. Previously created local databases are preserved.

Web and Mac import the same desktop view functions, CSS, sidebar geometry, discussion divider, fluid writer, tag directory, icons, card menu and inline editor from `apps/web/desktop-*`. Mac compatibility modules export the identical controller function objects. Public resource tables, Mac packaging and the offline Web cache include the shared dependency graph, including the pinned Markdown/Vditor browser assets. Browser cookie/outbox transport and native Keychain/system integrations remain in their existing host bindings.

The Web surface uses the persistent capture dock, full paper cards, hierarchical sidebar tags and native textarea editing in the selected card. Tag scopes preserve the mounted top draft and restore prior search/reading positions. The sidebar supports manual resizing, icon rail, hover/focus preview and a narrow drawer. Notes and conversation use the shared divider. Existing settings, original/history inspection, source references, image sharing and data/recovery entrances remain available. Mac-only device actions and unsupported cloud deletion stay honestly unavailable in the browser.

A single independent final review identified account/source, authoring and release-boundary issues. Regression cases first reproduced retired input writes into a replacement account, composition-time detachment, frozen-menu source substitution, unconfirmed edit receipts, disappearing edits after remote removal, multi-tab capture cleanup and unsafe release write paths. The fixes pin capture writes to their mounted host/epoch, defer list replacement until composition ends, deliver exact menu snapshots, require matching ID/text/next-version acknowledgements, retain owner-scoped recoverable edits across reload and conditionally remove only the submitted draft revision. Recovery enumeration reads only this account's draft namespace. Release staging exclusively creates a candidate and rejects overlay-path symlinks and release-local private data before copying.

## Verification

All functional data and screenshots used synthetic material. Live checks read identity/session/configuration metadata and public assets only.

- `npm run check` passed; `git diff --check` passed.
- Full service/Web/tooling/integration suite: 723 passed, zero failures, one existing owner-private overlay check skipped because its exact external fixture is unavailable.
- Complete serialized Mac suite: 367 passed, zero failures/skips. A fresh Mac application bundle built successfully.
- Chromium and WebKit shipping Web/Mac cross-client acceptance: 11/11 each, covering original Unicode/whitespace, immutable historical versions, original binary bytes, Agent/task edits, references/reactions, share studio, aged-session renewal, browser reload, helper restart and account replacement.
- Swift ServiceClient cross-client contract passed. No new physical iPhone or physical IME-candidate acceptance is claimed by this iteration.
- Final review regressions and release-boundary checks: 15/15 passed. Delivery regressions additionally cover the complete shared entry and resource graph.
- Both browser engines accepted the reviewed frontend against an isolated synthetic instance of the actual resident backend, including capture, exact editing, full-note vendor loading, tags and cookie reload.

## Private and local delivery

The frontend was staged from the actual resident release and activated as `20261111-shared-desktop-final`. Only public Web/design/vendor assets and additive fixed static routes changed. Resident API/backend source hashes, private configuration, external data directory, dependency link and provider behavior were retained. The previous release remains available for rollback. All 97 activated public assets were checked against the staged receipt; a subsequent atomic whitespace-only cleanup retained the verified receipt.

The installed local Mac preview was backed up, updated and reopened. Its original runtime and secure Keychain helper remained byte-for-byte identical. Thirty-four common/frontend resource responses and the static helper were verified against the reviewed source. The dedicated canonical account restored automatically and reported completed synchronization.

The visible Web tab was reopened through the local handoff at the canonical HTTPS origin, signed into the same dedicated account, and retained as the user-facing workspace. Its actual DOM confirmed the common desktop surface, persistent capture dock and inline Tags entrance without reading note content into acceptance output. Live metadata verified the canonical UUID, persistent HTTP-only cookie and more than 399 remaining session days. The resident service retains its existing sliding renewal policy.

This is an owner-private frontend update. It does not change DNS/public access, backend APIs, database schemas, cloud-deletion availability, provider credentials, paid infrastructure or Apple distribution. Hosted Actions results are reported separately from local acceptance; no spending increase or paid runner is authorized.
