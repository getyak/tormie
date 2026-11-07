# Tormie API v1 implementation contract

Status: active implementation contract. The current private service is `20261031-chat-mcp-092c342cb7e8`; [chat-tool delivery](chat-mcp-tools-2026-10-31.md) records the later onboarding/Agent/MCP implementation and private acceptance. The October 30 baseline runs on the owner-private shared service, with actual acceptance recorded in [the delivery record](delivery-2026-10-30.md). The October 31 conversation-media additions and retry-order correction are deployed as `20261031-composer-0.1.3`; [operations](operations.md) records real HTTPS/provider checks. Native publication remains separate; see [the release record](testflight.md).

Base path: `/api/v1`. All timestamps are ISO 8601 with offsets; user IDs are stable Tormie UUIDs. The backend origin plus user ID defines a realm. New provider identities never merge existing accounts by email, including verified matches. Google/Apple identities link only after authenticating the existing account; Apple private-relay addresses require the same explicit linking.

## Onboarding and connections (local October 31 continuation)

The later [chat-tool continuation](chat-mcp-tools-2026-10-31.md) adds `chat_tools`, `GET /agents/:agent/connection-presets`, `PUT /agents/:agent/connections/:id/policy` with `{enabled,auto_approved_tools}`, lazy `search_tools` discovery and durable Chat approvals. Interactive `POST /messages` requests opt into tool-capable chat with `X-Tormie-Chat-Tools: 1`; tokens cannot acquire this authority. `GET /runs/:id` exposes `tool_requests`; `GET /messages` includes up to 20 recent tool-enabled runs for interactive clients. `POST /runs/:run/tools/:request/decision` accepts `{approved:boolean}` with Idempotency-Key. `awaiting_approval` is a suspended run state. Approval/denial never creates a fake human message. API-token sync pages redact raw tool events while preserving cursors. Operator-managed URLs use a separate exact-endpoint boundary; all user-supplied remote endpoints retain the public-HTTPS restrictions.

These additive local routes are advertised by `/config.capabilities.onboarding` and `mcp_connections`. All require interactive sessions except state-protected OAuth browser endpoints. Deployment is separate.

- `GET /onboarding` → `{onboarding:{version,status,step,first_record_id,updated_at}}`. Status is `active|completed|skipped`; step is `welcome|record|connections|finish`. New accounts start at version zero; a one-time migration establishes older accounts.
- `PUT /onboarding` with Idempotency-Key accepts `{expected_version,step?,status?,first_record_id?,restart?}`. Stale versions conflict; completed/skipped states are terminal. Completion requires an owned saved original, skipping does not. A separate `restart:true` update deliberately reopens the guide.
- `GET /agents/:agent/connections` → `{connections:[{id,name,url,status,auth_type,tools,updated_at,error?}]}`. `POST` with Idempotency-Key accepts `{name,url,auth:{type:'none'|'bearer'|'oauth',token?}}` → `{connection,authorization_url?}`. No secret is returned; connected requires actual permitted tool discovery.
- `POST /agents/:agent/connections/:id/connect` explicitly retries discovery/authorization. `DELETE /agents/:agent/connections/:id` disconnects, erases credentials and invalidates flows.
- `POST /agents/:agent/connections/:id/call` with Idempotency-Key accepts `{name,arguments,approved:true}` → `{result}`. Reusing an identity never dispatches a second remote call. An uncertain outcome requires external inspection rather than blind repetition.
- `GET /connections/oauth/start?state=...` and `/connections/oauth/callback` are one-use browser endpoints bound to the originating active session and a separate flow cookie. Open the returned service authorization URL unchanged; no permanent token appears in return URLs.

These outbound HTTPS MCP connections are distinct from Tormie's existing stdio server. See the [scope and verification record](onboarding-and-connections-2026-10-31.md).

## Transport and errors

JSON requests and responses. Errors: `{ "error": { "code": "unauthorized", "message": "Sign in to continue.", "retryable": false }, "request_id": "uuid" }`. Status codes retain meaning (401 session, 403 scope, 409 version/idempotency conflict, 413 size, 429 limit, 503 dependency unavailable). Cookies are HTTP-only, same-site Lax and secure on HTTPS. Native/CLI/MCP may use a bearer session or scoped API token. Never put permanent tokens in URLs.

Record, message, conversation, import and feedback writes bind `Idempotency-Key` to their payload. Replaying the same key/payload returns its receipt; a changed payload returns 409. Binary upload retries deduplicate by authenticated owner, hash and filename. Authentication and token issuance retain their own lifecycle semantics. All reads/writes are account scoped; browser mutations enforce origin, and user-data responses are `private, no-store`.

## Configuration and authentication

- `GET /config` -> `{ "product": "Tormie", "auth": { "mode": "server", "providers": { "email": true, "google": false, "apple": false }, "identity_linking": true }, "capabilities": { "ai": true, "voice": true, "sync": true }, "limits": { "record_page": 100, "message_page": 100 }, "api_version": "1" }`. Provider flags describe configured availability; real provider acceptance is tracked separately in the delivery record.
- A local preview explicitly configured with `TORMIE_SHARED_SERVICE_URL` may also return `auth.shared_sign_in: { "origin": "https://shared-service.example", "available": true, "providers": { "google": true, "apple": true } }`. This is an external shared-workspace entrance, not local provider configuration or a cross-origin session. Failed discovery retains the origin with `available: false` and both flags false. A service with `TORMIE_PUBLIC_URL` does not advertise this alternate realm.
- `GET /auth/session` -> `{ "user": null }` when signed out, otherwise `{ "user": { "id": "uuid", "email": "...", "providers": ["email"] }, "session": { "expires_at": "ISO", "realm": "origin" } }`.
- `POST /auth/email/login` and `POST /auth/email/register`: `{ "email": "...", "password": "...", "client": "web|native|cli" }`. Success sets browser cookie and returns session shape above. For `native|cli`, also returns `{ "access_token": "opaque-session", "expires_at": "ISO" }`; clients store it in Keychain/OS credential storage or process environment. Registration requiring confirmation returns `{ "confirmation_required": true }`.
- Email passwords require at least six characters, including exactly six. Web registration, sign-in and password updates use the same minimum.
- `POST /auth/logout` -> `{ "ok": true }`; revokes this server session.
- `GET /auth/google/start` and `/auth/apple/start`: configured provider redirect, Google S256 PKCE and Apple confidential-client flow; optional `client=native&redirect_uri=tormie://auth-callback` and `link=true`. Only allowlisted return locations are accepted. Unconfigured provider returns 503 with an actionable error.
- `GET /auth/callback`: exchanges OAuth code, establishes the canonical user and browser session. Native return contains a short-lived, one-use `code`, never a permanent token.
- `POST /auth/exchange`: `{ "code": "one-use-code", "client": "native" }` -> session plus bearer token.

## Records and assets

Record shape: `{ "id": "uuid", "user_id": "uuid", "text": "unaltered original", "kind": "text|audio|image|video|file", "created_at": "ISO", "updated_at": "ISO", "captured_at": "ISO", "version": 1, "tags": [], "assets": [], "meta": { "schema_version": 1, "source": "web|ios|cli|mcp|flomo", "source_id": null, "source_hash": "sha256", "timezone": "Asia/Shanghai", "original_html": null }, "deleted_at": null }`.

- `GET /records?limit=60&cursor=opaque&q=...` -> `{ "records": [], "next_cursor": null, "total": 0, "server_time": "ISO" }`. Newest captured records first, with stable ID tie-break. `q` performs bounded server-side text/tag search.
- `GET /records/:id` -> `{ "record": { ... }, "versions": [] }`.
- `POST /records`: `{ "id": "optional-client-uuid", "text": "...", "kind": "text", "captured_at": "optional-ISO", "tags": [], "meta": { "source": "web" }, "assets": [] }` -> `{ "record": { ... }, "feedback": { "status": "not_requested|pending|unavailable", "text": null } }`. Original saving finishes independently of optional AI feedback; imported history never requests AI feedback.
- `PATCH /records/:id`: `{ "text": "...", "expected_version": 1, "tags": [] }` -> `{ "record": { ... } }`; saves a new version without altering earlier versions. Version mismatch is 409.
- `POST /records/import`: `{ "records": [record-create-input], "batch_id": "stable-id" }` -> `{ "imported": 0, "duplicates": 0, "record_ids": [] }`. Maximum 100 per batch. Source IDs/hashes make imports idempotent.
- `POST /assets`: binary body with `Content-Type`, `X-Filename` (URL-encoded UTF-8), `X-Content-SHA256`; optional `X-Record-ID`. -> `{ "asset": { "id": "uuid", "sha256": "...", "filename": "...", "mime_type": "...", "size_bytes": 0, "url": "/api/v1/assets/id" } }`.
- `GET /assets/:id`: authenticated, account-scoped bytes. Never render imported HTML as active document content.

## Conversation, AI and bounded context

- `GET /conversations` -> `{ "conversations": [{ "id": "uuid", "title": "With Tormie", "updated_at": "ISO" }] }`.
- `POST /conversations`: `{ "title": "optional" }` -> `{ "conversation": { ... } }`.
- `GET /messages?conversation_id=uuid&limit=60&cursor=opaque` -> `{ "messages": [{ "id": "uuid", "conversation_id": "uuid", "role": "user|assistant", "text": "...", "sources": [{ "record_id": "uuid", "version": 1, "quote": "snapshot" }], "created_at": "ISO", "status": "complete|pending|failed" }], "next_cursor": null }`. Chronological items within a page; cursor paginates older messages.
- `POST /messages`: `{ "id": "optional-uuid", "conversation_id": "optional; primary conversation is default", "text": "...", "sources": [], "request_ai": true }` -> `{ "message": { ... }, "run": { "id": "uuid", "status": "pending|not_requested" } }`. Durable user message is acknowledged before model completion.
- `GET /runs/:id` -> `{ "run": { "id": "uuid", "status": "pending|running|complete|failed|cancelled", "error": null, "message_id": null, "metrics": {} } }`.
- `POST /records/:id/feedback`: intentional request for brief AI expression based on this exact record -> `{ "run": { ... } }`.
- `POST /voice/transcribe`: binary audio with `Content-Type` and `X-Filename`; original audio is retained as an asset. -> `{ "asset": { ... }, "transcript": { "text": "...", "provider": "...", "derived": true } }`; transcript does not replace original media.
- `POST /agent/run`: `{ "conversation_id": "...", "text": "...", "sources": [] }` -> same durable message/run shape. No arbitrary tool execution, external messages or shell commands.
- `GET /sync?cursor=0&limit=100`: `{ "changes": [{ "seq": 1, "entity": "record|message|conversation|run", "id": "uuid", "operation": "upsert|delete", "data": {} }], "cursor": "decimal-string", "has_more": false, "server_time": "ISO" }`. Per-user monotonic cursor. Polling is supported; events are invalidation hints and clients can refetch pages. A cursor advances only after successful local apply.

All messages are retained. Context compilation supplies system rules, a bounded summary, recent complete turns and explicitly selected immutable source snapshots. Summaries retain message-range/source pointers and are derived, never user-authored messages. Model context limits, output reserve and prompt character/token budget are enforced before provider calls. No test may claim provider context coverage using fixture-only calls.

## Agent tokens

`POST /tokens`: `{ "name": "...", "scopes": ["records:read", "records:write", "messages:read", "messages:write", "agent:run"], "expires_in_days": 30 }` -> `{ "token": "shown-once", "id": "uuid", "scopes": [], "expires_at": "ISO" }`. Tokens are hashed at rest. `GET /tokens` lists metadata only; `DELETE /tokens/:id` revokes. Narrow scopes default to read only. Administrative/session/token-management operations are not available through MCP tokens.

## Conversation originals and photo understanding (October 31 continuation)

This additive implementation is deployed on the owner-private service. `/config.capabilities.chat_media` identifies support for enriched exact-version sources; `vision` identifies the configured DeepSeek Flash image adapter. Existing clients and legacy sources remain readable. Native distribution is recorded separately in [the release record](testflight.md).

A source may include `purpose: reference|attachment`. The server derives `kind`, `coordinate`, `assets` and optional `viewing_asset` from the cited owned revision. Client-supplied asset metadata is ignored. `purpose: attachment` requires an actual original asset. Native conversation attachments are preserved records first, then exact-version message sources; selecting an original in a draft does not upload or send it.

The original record may retain `meta.viewing_copy: { asset_id, source_asset_id, derived: true }`. This is a separately stored, owner-validated viewing copy; it does not replace the original file. The native sender produces a bounded still preview (up to 1200 px, including supported HEIC input) and saves its upload checkpoint before creating the original record. A still viewing copy does not represent every frame of an animated image. Recovery excludes linked viewing copies from unattached uploads.

`POST /messages` / `/agent/run` accept `analyze_images: true` as explicit current-message consent. The default is false. Image understanding requires `agent:run`, `messages:read`, `messages:write` and source `records:read` scopes as before. Only `purpose: attachment` sources with an owned immutable `viewing_asset` are eligible; ordinary note references and historical images are excluded even when combined with new photos. Up to four images, 8 MiB each, are read with integrity checks; no authenticated/private URLs are sent to a provider. Inline model requests are separately bounded to 48 MiB. Only metadata, source pointers and image counts are persisted; image request bytes remain ephemeral. The adapter uses the existing configured DeepSeek Flash model, not an automatic provider/model fallback.

Raw originals with no caption or transcript can be sent without an AI run. Audio transcription remains an explicit `/voice/transcribe` action. Its result is a derived, unreviewed source body alongside preserved original audio; it never silently replaces typed message text. A captionless voice message receives a generated context carrier referring to that derived snapshot, not a fabricated human-authored message in storage. Native sends freeze original-creation and message request bodies before their first request so retries survive lost acknowledgements without duplicate records/messages or repeated transcription.

## Shared Agent module (local October 31 implementation)

This additive module is implemented and locally verified; it is not yet deployed to the owner-private service. `/config.capabilities.agent_module`, `agent_space` and `scheduled_tasks` advertise it when available.

- `GET /agents` lists owned agent identities; `POST /agents` creates a new independent agent with `{id?, name}` and an idempotency key. Creation requires an interactive session. Tormie has the stable default ID `tormie`; additional IDs are UUIDs.
- `GET /agents/:id/space` returns `{space, runtime}`. Space includes `version`, profile, Soul, Prompt, manually curated Memory, instruction Skills and links. `PUT` saves the full configuration with `expected_version`; stale versions return 409. `GET /agents/:id/space/versions/:version` inspects an owned prior revision.
- `GET /agents/:id/conversation` resolves that agent's owned conversation. `/messages` and `/agent/run` accept `agent_id` (default `tormie`). Different-agent conversation IDs are rejected. All invocations snapshot the selected agent/space revision before execution.
- `GET /agents/:id/tasks` lists owned tasks. `POST` creates `{id?,title,prompt,timezone,hour,minute,weekdays}` paused. `PUT /agents/:id/tasks/:task` uses `expected_version` and an explicit `enabled` boolean. `POST .../:task/run` intentionally runs now; `GET .../:task/runs` reads real activity. The existing run-cancel route cancels active work. Task writes and manual execution require interactive sessions.
- `/agent-space` and `/agent-space/tasks` remain aliases for Tormie's routes.

`space:read` is a new explicit token scope; existing tokens do not gain it. Sourced space reads require `records:read`, and task result/history reads require both `messages:read` and `records:read` in addition to space access. Task list/detail metadata redacts results without those permissions. Runs that include saved space context enforce the corresponding permissions on direct result reads as well. Model compilation omits source-linked Memory unless source access was authorized. Agent settings cannot expand transport, tools or token permissions.

Runs may have kind `scheduled`, with inspectable `agent_id` and `space_version`. Scheduled invocations do not create fake user messages; completed assistant messages identify their scheduled origin. New jobs stay paused until explicitly enabled. The scheduler skips stale downtime occurrences, handles missing/repeated DST slots and never automatically scans original history or media.

## Clickable record tags (local November 1 implementation)

This additive implementation is locally verified separately from private-service or native distribution. `/config.capabilities.record_tags` advertises the feature when deployed.

- `GET /records?tag=%23Work` intersects the existing text query and cursor pagination with an exact, case-sensitive tag or its `/` descendants. `#Work/Project` matches `#Work`; `#Workbook` and `#work` do not. Literal `%` and `_` are not wildcard operators. Empty `tag` keeps the ordinary feed; an invalid nonempty path returns `400 invalid_tag`.
- Responses include `tag_scope`, the applied canonical path or `null`. New clients require an exact echo on every scoped page, so an older service that ignores the parameter cannot be presented as a successful filter.
- `GET /tags` requires `records:read` and returns `{tags:[{path,name,parent,count,direct_count,implicit}],total,server_time}`. Counts deduplicate records across descendants. Implicit ancestors organize navigation and are never added to original source labels.
- Newly saved text contributes inline tags without changing the text. Text edits replace previous inline labels, retain metadata-only labels and tolerate old clients resending an unchanged tags array. A tags-only PATCH replaces metadata labels while retaining the existing inline taxonomy. Parsing does not consult another record's taxonomy during a write.
- Imported HTML/text/source tags and historical snapshots remain intact. Separate `record_tags` and `record_tag_indexed` tables provide a rebuildable current-record navigation index. Index markers include record and index versions, including indexed empty results. Startup backfills missing or outdated index entries without rewriting originals or revisions.
- Source paths retain case, Unicode and meaningful spaces; known full labels take precedence over generic token boundaries. URL query/fragment text remains inert. Stored and virtual parent paths round-trip through the same filter normalization.

Web and native tag links open a lightweight Records scope with Clear and text search. Native offline fallback is explicitly limited to matching cached records. Filtering itself never dispatches AI/ASR or imports a private archive. Full rename/delete/merge management and unused export-taxonomy import remain separate capabilities.

## Email-scoped identity and browser context — November1,2026

The deployed `auth.identity_policy` is `email-scoped-v1`; `capabilities.identity_context` is true. A verified provider's current and stored email must match its canonical account, including legacy subject resolution. Different emails require separate accounts; same-email unlinked subjects retain the explicit-link requirement.

Cookie-authenticated owned data requests require `X-Tormie-User-ID` matching the current session. DOM original-media URLs and explicit `/auth/{provider}/start?link=true` navigation may instead carry the matching `owner` query. Missing/mismatched context returns409 `user_context_required`/`user_context_mismatch`; unrelated query parameters cannot supply ownership. Bootstrap `/auth/session` remains metadata-only. Bearer callers remain compatible, while an explicitly supplied context must match.

A mismatched stored provider/account email prevents application startup before workers. Restore and ownership repair must remain offline until this invariant holds. See [account isolation](account-isolation-2026-11-01.md) for revoked legacy sessions, client cache admission and safe recovery.
