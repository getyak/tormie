# Tormie API v1 implementation contract

## November 11 Agent collaboration and web research (source implementation)

- `GET /config.capabilities.agent_collaboration` advertises source support; `web_search` reports actual server configuration availability without exposing its key. These do not establish deployment or provider acceptance.
- Agent collaboration and web research are discoverable built-in tools in the existing session-authorized chat tool pipeline. Delegation and every public web query/fetch require exact-argument approval. API tokens do not silently gain these chat authorities.
- A session-originated message can narrow its tool set with `builtin_tools_only:true`. This is frozen on the run, excludes external MCP discovery and rejects previously loaded external tools on execution. The Mac account adapter uses it for card, collaboration and web tools; it does not opt account MCP connections into that Mac entry point.
- `GET /agent-directory` returns same-account Agent metadata. Session-only `/agent-hosts` registration and `/agent-hosts/:id/heartbeat`, `/claim`, `/tasks/:task/result`, plus host DELETE, bind to the enrolling sign-in and expected account. Mac presence expires after 45 seconds. `GET /agent-delegations/:id` inspects a durable owned task.
- Runs add `delegation` as a separate invocation kind and `waiting_for_agent` as a durable state. Waiting parents release workers and block later turns only in their own conversation. Child results restore the original typed tool continuation once. A terminal uncertain outcome can still carry a separate pending stop request to its Mac.
- Web tools return typed external sources, requested URLs, retrieval times and truncation. Public URLs never become account original sources automatically. DeepSeek target retrieval does not attest a final redirect URL or target HTTP status.
- Full protocol and verification boundaries are in the [collaboration contract](agent-collaboration-contract-2026-11-11.md), [web adapter contract](dsh-web-search-2026-11-11.md) and [tool assessment](tools-exploration-2026-11-11.md).

## November 5 message reactions (source implementation; deployment pending)

- `GET /config.capabilities.message_reactions` advertises the additive contract.
- `PUT /messages/:id/reaction` accepts `{emoji: one Unicode RGI emoji | null}` and an Idempotency-Key. It requires messages:read/messages:write. Interactive sessions write the user actor; API tokens additionally need agent:run and write the assistant actor. The service never trusts an actor submitted by a caller. The receipt freezes the action, while the response reads current message state.
- Messages expose `reactions`, current `reaction_actions` (including removal), and monotonic `reaction_version`; changes publish normal message upserts. Originals are untouched. The next requested conversation admits bounded, causally eligible recent reaction actions and target excerpts, revalidating inherited sources and budget.
- New message requests can explicitly set `allow_reaction: true` for the bounded `react_to_current_message` model tool. It can only set/remove the assistant reaction on that request's current user message; no target ID or external action is allowed. At most one tool round is followed by a tool-disabled continuation; reaction and final reply commit atomically. Historical/frozen requests without this flag retain their prior capabilities. Saving a user reaction itself does not invoke a provider.
- Scoped MCP exposes `tormie_message_react` with the same read/write/agent grants. See [evidence and unverified gates](everyday-chat-2026-11-04.md).

## November 4 voice additions (source implementation; deployment pending)

- `GET /config.voice.live_captions` advertises configured Doubao bilingual streaming. `DOUBAO_ASR_STREAMING_RESOURCE_ID` defaults to the existing `volc.bigasr.sauc.duration`; blank disables it. Configuration is not device or entitlement acceptance.
- `WS /voice/live` accepts a native Bearer session/token, bound `X-Tormie-User-ID`, and `records:write` / `agent:run` scopes. An Origin header must match the service. Credentials never enter URLs or the client. The service forwards only current microphone PCM, not history or personalization context. Client PCM is signed 16-bit mono 16 kHz, normally 6,400 bytes per 200 ms. JSON events are `ready`, `caption` (full replacement text), and `error`; text stays an ephemeral derived preview. `{type: "finish"}` ends input. One live preview and one file conversion/ASR may run concurrently; each lane is bounded separately.
- Live reconnects carry a random `X-Tormie-Caption-Client` and increasing `X-Tormie-Caption-Attempt`. Only the same owner/controller may replace its prior connection; older/equal attempts are rejected. Recent sequence state is bounded to 128 entries with a 60-second inactive retention. Live sessions expire after 10 minutes or 8 seconds without input; closing clients terminate within 500 ms. Original recording remains independent.
- `GET /config` adds `voice: { provider, record_transcript: true }`, identifying the configured service rather than a provider fallback.
- `POST /voice/transcribe` also accepts JSON `{ asset_id }` for an already uploaded owned asset. This form requires `records:read`, `records:write` and `agent:run`; the existing binary-upload form retains its prior scopes. With an `Idempotency-Key`, a completed response is replayed for the same asset without another ASR request; reuse for another asset returns a conflict. Failures preserve the uploaded asset.
- `POST /records/:id/transcript` accepts `{ expected_version }` and a bounded `Idempotency-Key`. It requires all three scopes above, an owned audio record and the current version. It refuses to replace original written captions. A successful provider result creates a new immutable version with `text_layer: derived_transcript` and transcript provider/original-asset provenance. Previous versions and original bytes remain unchanged. A completed keyed request is replayed without recognition; stale versions are rejected before dispatch.
- Only one file ASR/conversion request runs at once. Additional requests receive retryable `429 voice_busy`. Provider failure never selects a different provider or substitutes local preview captions.
- Native captures may include `meta.audio_duration_seconds` and `meta.transcription_failed`; these describe playback duration and recoverable failure, not original speech or model success.

These are additive source contracts. [The refinement record](native-voice-refinement-2026-11-04.md) separates local, provider, CI, deployment and device evidence.

Status: active implementation contract. The October 30 baseline runs on the owner-private shared service, with actual acceptance recorded in [the delivery record](delivery-2026-10-30.md). The October 31 conversation-media additions and retry-order correction are deployed as `20261031-composer-0.1.3`; [operations](operations.md) records real HTTPS/provider checks. Native publication remains separate; see [the release record](testflight.md).

Base path: `/api/v1`. All timestamps are ISO 8601 with offsets; user IDs are stable Tormie UUIDs. The backend origin plus user ID defines a realm. New provider identities never merge existing accounts by email, including verified matches. Google/Apple identities link only after authenticating the existing account and matching its verified email. Different emails, including Apple private-relay addresses, use separate accounts; historical cross-email bindings are rejected.

## Transport and errors

JSON requests and responses. Errors: `{ "error": { "code": "unauthorized", "message": "Sign in to continue.", "retryable": false }, "request_id": "uuid" }`. Status codes retain meaning (401 session, 403 scope, 409 version/idempotency conflict, 413 size, 429 limit, 503 dependency unavailable). Cookies are HTTP-only, same-site Lax and secure on HTTPS. Native/CLI/MCP may use a bearer session or scoped API token. Never put permanent tokens in URLs.

Record, message, conversation, import and feedback writes bind `Idempotency-Key` to their payload. Replaying the same key/payload returns its receipt; a changed payload returns 409. Binary upload retries deduplicate by authenticated owner, hash and filename. Authentication and token issuance retain their own lifecycle semantics. All reads/writes are account scoped; browser mutations enforce origin, and user-data responses are `private, no-store`.

Cookie-authenticated data requests require `X-Tormie-User-ID` with the UUID bound by the client before that request. Bootstrap configuration, session discovery, email sign-in/registration, one-use exchange and ordinary provider sign-in do not require that context. Missing context returns `409 user_context_required`; a changed account returns `409 user_context_mismatch`. Clients clear the old workspace and preserve queued originals under their original owner. Bearer clients remain compatible without a context header; any provided context must match.

DOM media URLs and explicit provider-link navigation may instead use `?owner=<expected UUID>` on `/assets/:id` and `/auth/google|apple/start?link=true`. Other data routes require the header. Duplicate or conflicting contexts are rejected. `/config` advertises `capabilities.identity_context: true` and `auth.identity_policy: "email-scoped-v1"`.

Startup rejects stored provider-email/account mismatches with `identity_email_migration_required` before workers start. Offline ownership repair must precede service startup; a restored database with an invalid binding cannot reopen the old shared workspace.

## Configuration and authentication

- `GET /config` -> `{ "product": "Tormie", "auth": { "mode": "server", "providers": { "email": true, "google": false, "apple": false }, "identity_linking": true }, "capabilities": { "ai": true, "voice": true, "sync": true }, "limits": { "record_page": 100, "message_page": 100 }, "api_version": "1" }`. Provider flags describe configured availability; real provider acceptance is tracked separately in the delivery record.
- A local preview explicitly configured with `TORMIE_SHARED_SERVICE_URL` may also return `auth.shared_sign_in: { "origin": "https://shared-service.example", "available": true, "providers": { "google": true, "apple": true } }`. This is an external shared-workspace entrance, not local provider configuration or a cross-origin session. Failed discovery retains the origin with `available: false` and both flags false. A service with `TORMIE_PUBLIC_URL` does not advertise this alternate realm.
- `GET /auth/session` -> `{ "user": null }` when signed out, otherwise `{ "user": { "id": "uuid", "email": "...", "providers": ["email"] }, "session": { "expires_at": "ISO", "realm": "origin" } }`.
- `POST /auth/email/login` and `POST /auth/email/register`: `{ "email": "...", "password": "...", "client": "web|native|cli" }`. Success sets browser cookie and returns session shape above. For `native|cli`, also returns `{ "access_token": "opaque-session", "expires_at": "ISO" }`; clients store it in Keychain/OS credential storage or process environment. Registration requiring confirmation returns `{ "confirmation_required": true }`.
- Email passwords require at least six characters, including exactly six. Web registration, sign-in and password updates use the same minimum.
- `POST /auth/logout` -> `{ "ok": true }`; revokes this server session.
- Interactive email/OAuth sessions use a 400-day sliding lifetime. Successful session discovery and account-bound API use renew an unexpired session at most daily, preserving its opaque credential. Existing unexpired sessions upgrade on use. The synchronous session-discovery path reissues browser cookies; slow data/upload responses never reissue them. Long-open Web workspaces check that path with expected-account context daily. Cookie renewal is HTTP-only and same-site, with Secure on HTTPS; bearer requests never replace browser cookies. Scoped API tokens retain their chosen fixed expiry. Revoked or expired sessions cannot renew, and an old browser cookie does not prevent fresh sign-in.
- Native session restoration reads `session.expires_at` (falling back to top-level `expires_at` for earlier sign-in responses) and persists renewal in Keychain. Only a previously verified, unexpired UUID/email pair may reopen its own cache before online verification. Transient connection/service failures retain that session; confirmed rejection hides the workspace and requires sign-in. Browser session discovery remains the authority before any account data is opened; browser storage never receives session credentials.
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

## Product feedback

`POST /feedback` accepts `action: feedback_draft|feedback_file|feedback_check` through the same account/identity protections. This product feedback pipeline is separate from `/records/:id/feedback`, which requests a brief AI response to a record. See [the complete feedback contract](feedback.md) for exact confirmation, public-summary validation, local context, dedupe, rate limits, configuration and execution boundaries. API token scopes are `feedback:read` and `feedback:write`; source-linked operations additionally need `records:read`.

## Agent spaces and task provenance

`GET/POST /agents`, `GET /agents/:id`, `GET /agents/:id/conversation`, `GET/PUT /agents/:id/space`, immutable `/space/versions/:version`, and `/agents/:id/tasks` use the same owned Agent module. Existing `/agent-space` and task aliases resolve to Tormie. Identity, space and task administration require interactive sessions. Space writes use expected versions and durable request identities; task creation remains paused even if an input requests `enabled: true`. Enable, manual Run now and cancellation are explicit actions. Schedules retain bounded execution, per-task active-run exclusion, explicit time zones and missed-occurrence skipping.

Including saved Agent context requires `space:read`; source-bearing context also requires `records:read`. Task output and run-result access require `messages:read`, including when the frozen space is unsaved version zero. Skills are instruction text; adding them does not grant external tool or messaging authority.

Assistant messages and runs may contain `agent_id`, `space_version` and `memory_sources`. The last is an array of exact immutable `SourceReference` snapshots for curated Memory actually admitted to that run's model context. It remains distinct from user-selected `sources`. Readers without the required space/source scopes receive `memory_sources: []` and `memory_sources_redacted: true`. Message provenance is preserved in persistence, pagination and synchronization; source deletion invalidates dependent future context.

`GET /messages` now includes its resolved top-level `conversation_id`, including empty pages. Omitting a conversation always selects the existing primary conversation. Account-wide `/sync` still includes other owned Agents' conversations: a client displaying only Tormie's default chat must filter messages by that primary ID while advancing the shared cursor. Clients interoperating with older responses can infer it from a populated primary page; they must not infer it from an arbitrary sync event.

## Native authored capture context (November 8)

Native writing optionally supplies `meta.capture_context` with `format: "markdown"`, `writing_started_at`, `timezone`, `locale` and `location`. The explicit location snapshot contains `latitude`, `longitude`, `horizontal_accuracy_meters`, `captured_at`, `precision` (`full` or `reduced`) and `source: "device_one_shot"`. It is additive provenance in the existing bounded metadata object, not inferred Memory. The corresponding visible location text remains part of the original; ordinary exact-version source selection controls what text reaches a model. Existing record timestamps, original asset descriptors and frozen retry bodies remain unchanged. See [native writing](native-writing-2026-11-08.md).

## Onboarding and connections (local October 31 continuation)

The later [chat-tool continuation](chat-mcp-tools-2026-10-31.md) adds `chat_tools`, `GET /agents/:agent/connection-presets`, `PUT /agents/:agent/connections/:id/policy` with `{enabled,auto_approved_tools}`, lazy `search_tools` discovery and durable Chat approvals. Interactive `POST /messages` requests opt into tool-capable chat with `X-Tormie-Chat-Tools: 1`; tokens cannot acquire this authority. `GET /runs/:id` exposes `tool_requests`; `GET /messages` includes all active tool-enabled runs plus up to 20 recent terminal runs for interactive clients. `POST /runs/:run/tools/:request/decision` accepts `{approved:boolean}` with Idempotency-Key. `awaiting_approval` is a suspended run state. Approval/denial never creates a fake human message. API-token sync pages redact raw tool events while preserving cursors. Operator-managed URLs use a separate exact-endpoint boundary; all user-supplied remote endpoints retain the public-HTTPS restrictions.

These additive local routes are advertised by `/config.capabilities.onboarding` and `mcp_connections`. All require interactive sessions except state-protected OAuth browser endpoints. Deployment is separate.

- `GET /onboarding` → `{onboarding:{version,status,step,first_record_id,updated_at}}`. Status is `active|completed|skipped`; step is `welcome|record|connections|finish`. New accounts start at version zero; a one-time migration establishes older accounts.
- `PUT /onboarding` with Idempotency-Key accepts `{expected_version,step?,status?,first_record_id?,restart?}`. Stale versions conflict; completed/skipped states are terminal. Completion requires an owned saved original, skipping does not. A separate `restart:true` update deliberately reopens the guide.
- `GET /agents/:agent/connections` → `{connections:[{id,name,url,status,auth_type,tools,updated_at,error?}]}`. `POST` with Idempotency-Key accepts `{name,url,auth:{type:'none'|'bearer'|'oauth',token?}}` → `{connection,authorization_url?}`. No secret is returned; connected requires actual permitted tool discovery.
- `POST /agents/:agent/connections/:id/connect` explicitly retries discovery/authorization. `DELETE /agents/:agent/connections/:id` disconnects, erases credentials and invalidates flows.
- `POST /agents/:agent/connections/:id/call` with Idempotency-Key accepts `{name,arguments,approved:true}` → `{result}`. Reusing an identity never dispatches a second remote call. An uncertain outcome requires external inspection rather than blind repetition.
- `GET /connections/oauth/start?state=...` and `/connections/oauth/callback` are one-use browser endpoints bound to the originating active session and a separate flow cookie. Open the returned service authorization URL unchanged; no permanent token appears in return URLs.

These outbound HTTPS MCP connections are distinct from Tormie's existing stdio server. See the [scope and verification record](onboarding-and-connections-2026-10-31.md).

## Clickable record tags (local November 1 implementation)

This additive implementation is locally verified separately from private-service or native distribution. `/config.capabilities.record_tags` advertises the feature when deployed.

- `GET /records?tag=%23Work` intersects the existing text query and cursor pagination with an exact, case-sensitive tag or its `/` descendants. `#Work/Project` matches `#Work`; `#Workbook` and `#work` do not. Literal `%` and `_` are not wildcard operators. Empty `tag` keeps the ordinary feed; an invalid nonempty path returns `400 invalid_tag`.
- Responses include `tag_scope`, the applied canonical path or `null`. New clients require an exact echo on every scoped page, so an older service that ignores the parameter cannot be presented as a successful filter.
- `GET /tags` requires `records:read` and returns `{tags:[{path,name,parent,count,direct_count,implicit}],total,server_time}`. Counts deduplicate records across descendants. Implicit ancestors organize navigation and are never added to original source labels.
- Newly saved text contributes inline tags without changing the text. Text edits replace previous inline labels, retain metadata-only labels and tolerate old clients resending an unchanged tags array. A tags-only PATCH replaces metadata labels while retaining the existing inline taxonomy. Parsing does not consult another record's taxonomy during a write.
- Imported HTML/text/source tags and historical snapshots remain intact. Separate `record_tags` and `record_tag_indexed` tables provide a rebuildable current-record navigation index. Index markers include record and index versions, including indexed empty results. Startup backfills missing or outdated index entries without rewriting originals or revisions.
- Source paths retain case, Unicode and meaningful spaces; known full labels take precedence over generic token boundaries. URL query/fragment text remains inert. Stored and virtual parent paths round-trip through the same filter normalization.

Web and native tag links open a lightweight Records scope with Clear and text search. Native offline fallback is explicitly limited to matching cached records. Filtering itself never dispatches AI/ASR or imports a private archive. Full rename/delete/merge management and unused export-taxonomy import remain separate capabilities.
