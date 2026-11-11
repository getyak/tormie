# Assistant-ui Web conversation

Status: implemented and verified locally on November 11, 2026. No private-service deployment, native build, TestFlight release or physical-device acceptance is claimed.

The owner's request selected assistant-ui and delegated the detailed design. The Web conversation now uses editable local React/TypeScript components and ExternalStoreRuntime, retaining the current API, account ownership, source snapshots and durable device outbox. The design keeps Tormie's system typography, paper/ink/sage palette and quiet human bubbles. A November 11 follow-up explicitly requested a frame around assistant replies; each reply now groups its identity, body, sources and actions within a lightly bordered, rounded paper surface.

## Delivered

- Markdown replies with inert HTML, safe links and no automatic remote images; exact-text Copy, unsent Reply quotes, Share card and Select messages in More.
- Partial text from the existing run polling API, stable completion reconciliation, source-version inspection and scroll preservation with Latest. Historical pages do not replay unrelated completed replies.
- Tool cards with exact tool/service identity, argument values and exact JSON, one-time approval/decline, running/success/denied/failure/uncertain states, plain-text results and inspectable raw output. Ambiguous decision retries retain their first choice and key. Approval events never fabricate human messages.
- Original-file attachment drafts. Send atomically journals every original record and the referring message. Quota/commit failure leaves zero new obligations. Messages wait for original acknowledgements without starving independent queued notes; unsent selections are cleared on an account switch.
- Fixed-allowlist local bundle/CSS and offline shell integration. Editable source is in `apps/web/assistant-ui/`; the generated bundle is ignored. Bundling preserves dependency license notices. No Assistant Cloud account or new service is configured.

The current service does not expose provider reasoning. The UI renders reasoning only when explicitly returned; no synthetic thought transcript was added. Cancel/regenerate are not advertised because the existing adapter does not provide those operations. Native iOS/macOS interfaces remain separate.

## Actual verification

| Check | Result |
| --- | --- |
| npm run check | Passed: bundle, TypeScript, JavaScript/JSON, local resources and document links |
| npm test | 491 total: 490 passed, 0 failed, 1 skipped |
| WebKit chat-tools and chat-media suites | 5 passed, 0 failed |
| Independent review | Three actionable issues corrected; focused recheck 3/3 passed and no remaining blocker |
| Synthetic desktop/phone screenshots | Inspected at 1440px and 390px; phone had no horizontal document overflow |

The skipped test requires the exact owner-private resident overlay, unavailable on this worker. Browser fixtures, local real HTTP/SQLite/file storage, offline IndexedDB and a local synthetic MCP tool were exercised. No external model provider, private user content or real calendar was used.

Regression coverage includes exact clipboard text, unsent quoting, partial-to-saved reconciliation, historical page isolation, raw-file byte round-trip, offline attachment enqueue, account separation, two 5 MiB attachments failing as one batch without uploads, frozen approval retries, uncertain outcomes without rerun, ten dependency-blocked messages not starving another note, reading-position retention and reduced-motion/narrow layouts.

The bordered-reply follow-up reran npm run check and the full suite with the same 490 passed / 1 unavailable private-overlay skip. Updated desktop and 390px phone screenshots were inspected; the phone retained zero horizontal document overflow.

## Review locally

See [Web build and preview instructions](../apps/web/README.md#editable-assistant-ui-conversation). `node scripts/preview-chat.mjs` serves a visibly synthetic in-memory scenario at `http://127.0.0.1:4188/?view=chat` after `npm run build:chat`. It demonstrates source → reply → approval → result without external effects. Its file picker stages previews; actual attachment delivery is verified by the test suites.
