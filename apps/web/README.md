# Tormie Web workspace

The default entry opens the account workspace. The preserved browser-local prototype is available only at `/?demo=1`; it never supplies records to a real account.

From the repository root:

```sh
npm install
npm run dev
npm test
```

The account workspace requires the Tormie API service at the same origin. See the [API contract](../../docs/api-v1.md) and [setup guidance](../../docs/setup.md). A missing service shows a connection error rather than synthetic records. Authentication configuration determines which providers are available; only configured methods appear. Email is the primary route when available, with configured social methods as alternatives. Pending authentication/boot has a 20-second deadline and explicit cancellation/recovery, retaining entered details and rejecting stale results.

## Account workspace

`boot.js` chooses the deliberate demo entry or loads `workspace.mjs`. The existing workspace, scoped React conversation and `api.mjs` share the API with native and agent clients. Browser authentication uses HTTP-only server cookies; browser code never stores service keys, permanent tokens or account content in localStorage. Explicitly saved, unsynced obligations use the separate IndexedDB outbox below.

Current Web sign-in and browser session responses carry the workspace capabilities and voice availability. The shared desktop can open Notes and Chat from that verified contract while public sign-in discovery completes. Returning users of older services retain the compatibility workspace, and the shared desktop continues to recover their existing device outbox.

Records and messages are read in bounded pages of 50. Search runs on the account service. Imports retain their original dates, source metadata and original HTML; active HTML is never inserted into the page. Remote images are not fetched automatically. ZIP import currently uses the local import tool rather than a browser upload. Importing historical records does not request AI feedback.

A new interactive capture saves its original first. When AI is configured, the default-on “Brief response to text” option then requests a separate AI run; it can be disabled. With AI unavailable, that preference is disabled and unchecked. The user message and original save do not wait for a model response. Reply failures are reported separately from successful storage. The capture input retains its save receipt; related records show real work states and saved response disclosures. A deliberate click opens full results and exact-version sources. Repeated saves after an uncertain network response reuse an idempotency key and original ID. Explicit human edits create new versions; references reopen their cited version.

“Review records” selects up to eight originals from the loaded page and prepares unsent references plus a question in the existing conversation. It preserves both capture and conversation drafts and never dispatches before explicit Send. Source text is bounded without truncating original snapshots. Generated reviews remain persisted assistant messages, available in the dedicated result reader; no separate report store or automatic Memory promotion is introduced. Newer services advertise `record_activity` to restore actual pending/failed work after reload. Older services can still show source-linked saved messages.

## Editable assistant-ui conversation

The live conversation uses `@assistant-ui/react` with ExternalStoreRuntime. Editable TypeScript/React components live in `assistant-ui/`: `bridge.tsx` owns mounting and scroll, `runtime.ts` adapts saved messages and runs, `thread.tsx` renders replies/sources/actions, and `tool-card.tsx` renders exact tool review and results. The composer and account-bound outbox retain their existing send ownership. No Assistant Cloud connection is configured.

`npm run build:chat` bundles these components into the ignored `assistant-ui.generated.mjs`. `npm run dev`, `npm run check` and `npm test` build it automatically; check also type-checks the components. Build before starting `scripts/serve.mjs` directly or packaging the Web assets. The compatibility workspace loads the module when needed and the service worker caches that request. The current desktop starts without downloading the legacy conversation bundle.

For a separate synthetic design review, run `npm run build:chat` then `node scripts/preview-chat.mjs` and open `http://127.0.0.1:4188/?view=chat`. Its in-memory messages and approvals never contact a provider, private service or calendar. File sending is verified in tests rather than simulated by that preview.

Partial reply text is updated from the existing run polling API, not a new client-side streaming transport. Its stable run identity reconciles with the saved reply. Reasoning is rendered only if explicitly supplied by the service; the current API does not expose provider reasoning. Unsupported regenerate/cancel actions are not advertised. Remote Markdown images are links rather than automatic requests, and raw HTML is inert.

Attachment selection stays unsent. Send journals original-file records with no feedback, then a message referencing their exact version. The message waits for those originals to sync. Approval/decline sends only `{approved}`; an ambiguous network response retains the first choice and idempotency key. Uncertain execution results require inspection of the connected service and do not offer automatic rerun.

## Card workspace

The live workspace starts in Records view. Side by side and Conversation are explicit view choices; references open an adjacent conversation at widths of at least 1100px, or a single conversation surface below that width. Both surfaces remain mounted so view switches preserve drafts, unsent source snapshots and reading positions. Closing the conversation remains respected when the window grows. Session storage contains only view and width preferences. The separator supports pointer dragging and keyboard arrows, and a width selector provides a non-drag alternative.

The owner's latest flomo reference selects a card-based workspace. Desktop has light left navigation and a bounded feed; phone/tablet use an explicit navigation drawer. Search remains visible above a top capture card. Escape clears its filter without concealing the field. The native **Workspace view** disclosure keeps width, counts, healthy connection state and manual refresh; offline and unsynced items remain outside it. Switching to Records preserves the mounted forms and reading position.

Each record is a white card on a warm-neutral canvas. A quiet timestamp and more-actions entrance sit inside its top row. The anchored menu opens the original, adds an unsent exact-version reference, or explicitly edits a new version. Long notes and original attachments retain direct inspection. Ordinary text remains selectable. Default origin/version labels stay in details; derived transcript labels remain visible. Long records use a six-line display preview without truncating stored originals or quote payloads. Source navigation retains loading and local retry states.

The note composer is a defined white card above the saved-note scroller (about 166px desktop idle / 110px phone idle in the synthetic fixtures). Its voice/files toolbar and Save remain in a stable place. The same original fields, media and choice nodes stay mounted. A typed note's visible AI-response preference and scope remain with Save. Empty text cannot send references alone; recording or transcription cannot re-enable Save accidentally. Short-height windows constrain and scroll draft content, and input leading scales with text size. Read failures can be retried in place; Account retains import instructions and connection details. Browser ZIP import and account-wide tag navigation are not implemented.

`workspace-cards.mjs` owns presentation, responsive navigation and the one anchored card menu. It never saves, sends or dispatches a model; callbacks resolve real records in `workspace.mjs`. Menu opening pauses polling so a loaded row cannot disappear under its action; a queued same-position scroll event does not close a freshly opened menu. The [card direction](../../docs/research/2026-10-30-card-workspace.md) records the owner's reference and boundaries.

Real browser voice capture uses MediaRecorder and stops microphone tracks before preview. A recording stays in the open tab until explicitly saved to the device outbox or explicitly sent for transcription. The Add files entry preserves selected photos, videos and files with their original bytes and an unchanged typed caption. Queued originals are uploaded only under the same authenticated account; the original Blob is retained until the note is acknowledged. Audio transcription is always a separate, explicit action. An optional transcript is a labeled derived layer and does not replace the original words or audio.

If transcription fails after retaining an upload, its canonical asset metadata stays available to the capture form. **Account → Recover unsaved uploads** also lists uploaded originals that are not attached to records, including after closing a tab or signing in again. Recovery uses pages of 50, offers an authenticated original download, and creates a note only after an explicit “Save as note” action. Recovery retries reuse a stable idempotency key and do not request AI feedback. Server filesystem paths and arbitrary error fields are discarded.

Account records use the service as their source of truth. A connected foreground workspace polls every 1.5 seconds with one refresh in flight, pauses during saves, sends and account dialogs, and stops in the background. Unchanged records and messages retain their existing nodes. This is polling rather than a claim of instant synchronization. A session or account change prevents stale responses from entering the next account view.

Explicit Save and Send first commit their immutable obligation to IndexedDB using strict durability, then acknowledge “Saved on this device · queued for sync”. The next capture or message becomes available after that local commit; network delivery keeps its own lock. Only the service acknowledgement permits “Saved to your account”, and an earlier message's AI response cannot replace a newer message's queued status. Each origin plus canonical account UUID has its own bounded queue (100 items / 8 MiB including original file bytes; text and metadata up to 1 MiB per item; up to 20 originals per note). Reconnect and a server-authenticated session for that same account resume delivery using the original record/message ID and idempotency key. Signing out hides the queue without deleting obligations and resets the session's local saving controls; another account cannot display or flush it. Referenced messages retain exact versions and quote snapshots. A note’s optional brief-response intent is visible per item and runs only after the original save is acknowledged. Imported history never enters this path.

The account’s **Device outbox** offers retry, separate original-file downloads, and JSON text/metadata export. Binary Blobs are never represented as empty objects in that export. Non-retryable service errors stay blocked for review and rescue. Browser quota or transaction failures leave the composer and file selection intact, keep original downloads available, and never claim successful storage. Drafts and selected files or recordings that have not been explicitly saved remain in the open tab only. Notes containing unread media request no AI response unless the user supplied typed text; the response uses that text only. Clearing site data removes unsynced obligations. Browser eviction, hardware failure and physical-device recovery require separate verification.

The public shell and runtime modules are cached for reopening offline; authenticated API responses, session responses and account record pages are never cached. An offline cold start does not infer identity or display queued content. Reconnect and reauthenticate to open the account’s outbox.

Timing measurements keep only endpoint operation names and durations in browser memory. They exclude content, search phrases, credentials and source IDs. Connection details expose recent timings. These are local measurements rather than a production performance guarantee.

## Verification

`tests/web/workspace.test.cjs` exercises synthetic API transport fixtures: sign-in gating, 1,200-record pagination and search, uncertain save retries, original whitespace, save-before-feedback, version references, inert HTML, password updates on one UUID, sign-out cleanup, responsive layouts and a synthetic microphone with a separate transcript. These fixtures do not verify an OAuth provider, a model provider or the real server. The default engine is Chromium. To run the non-microphone checks in installed Playwright WebKit:

```sh
TORMIE_TEST_BROWSER=webkit node --test tests/web/workspace.test.cjs
```

Screenshots and temporary downloads go to ignored `.local/web-tests/`. Binary durability checks use a persistent Playwright WebKit profile: ephemeral WebKit test contexts reject IndexedDB Blob writes with UnknownError and correctly leave the save unconfirmed. Real Safari, private browser modes, physical devices, screen-reader speech, OAuth completion, microphone hardware and long-term recovery require separate verification.

The polish suites (`layout-polish`, `records-polish`, `composer-polish`, `polish-integration`, and `surface-proof`) additionally cover view/draft/scroll retention, local-date grouping, compact complete references, source retries, AI-unavailable controls, capture feedback visibility, long transcripts, attachments, and short-height action/focus reachability. Route-backed synthetic fixtures block service workers so intercepted API calls remain synthetic after reload; actual worker and offline recovery tests continue to use the real local application. The fake microphone check is Chromium-only. See the [surface audit](../../docs/research/2026-10-30-workspace-surface-audit.md) for the full inventory.

## Preserved synthetic demo

The earlier local prototype migrated from `moray-parallel/01-web/v3` is served at `/?demo=1`. Its initial records, attachments, conversation and interpretations are synthetic. Its AI, voice, upload, sync and device continuation are simulations. Demo voice never accesses a microphone. These boundaries are displayed in the demo.

Demo state uses `tormie-web-v1` in localStorage, `tormie-web-v1-files` in IndexedDB and a scope-specific `tormie-web-v1:` cache prefix. It does not read previous namespaces. Its service worker caches only the prototype shell and never caches account API responses. Clearing site data removes local demo records and files. Text export contains text and metadata; original files must be downloaded separately.

The sample entry uses one persistent sample/simulated-AI identity, with active simulations identified near their controls. Fixture transfer progress is session-only; reopening preserves original text, versions, Memory, files and nonfixture states while removing stale synthetic transfer flags. Local text/Memory saves and Undo roll back their in-memory changes when persistence fails. A failed text save keeps the editor and offers one visible retry action.

`workspace-motion.mjs` is a presentation-only shared layer loaded before either entry. Explicit surface changes use finite source-anchored motion; dialogs and panel exits can be interrupted without allowing an old completion to close a newer view. Reduced-motion settles immediately and retains the intended action. Resize/drag/first mount do not animate. Floating materials support hierarchy while original reading surfaces stay flat. App character motion is finite and follows runtime state; the separate gallery's loop is explicitly user controlled.

The [five-flow review](../../docs/research/2026-10-30-perceived-quality-review.md) records independent scores and corrected failures for login, sample entry, timeline, capture and Memory. These scores cover the tested local Web scope and do not establish real provider, native or physical-device acceptance.

The runtime uses platform fonts and shared [design tokens](../../design/tokens.css). Tormie is the current product name; the final character and production brand assets remain undecided.

## Source allowlist

Only these eight runtime files were imported. Screenshots, historical reports, browser data and the exploration's work directory were excluded. Hashes identify the source before Tormie naming, English copy, isolated namespaces and migration fixes.

| Source file | SHA-256 |
| --- | --- |
| `index.html` | `3737a7c835a852756a1013948fb090888080fbae2cd1ee2e8885447af0af2158` |
| `app.js` | `3666a8bf236a70961f9da5092370cfeba5804b006b065d8071be1b7962871c50` |
| `style.css` | `59d8a9c4885d186e2b67690c01c870b605418f9b5fa5c29bedb67d304a8e66b5` |
| `shell.css` | `9905a151cc3d53912dfbef76ef3253ff9c5a0493265b10f6b1ad5839c76c85ef` |
| `brand-shell.css` | `91a9c2794567be9b3ce431c1b2a9780cd172a7d84574d862b861d17ca74bc495` |
| `components.css` | `41b8661cfd5dcaf705e9c5f9b2c88865fb17912c1598ad6b70144e066fa66fdc` |
| `finishing.css` | `9530da3cc10c6c2611888a21feb781e7aaa627cf29f3a9dad39c44c2cdd3c877` |
| `sw.js` | `0493c66954421d093d286807cec21cd40bab01f67a21978bf512acc5eaaa980a` |
