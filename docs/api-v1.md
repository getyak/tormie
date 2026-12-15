# Tormie API v1 implementation contract

## Agent Markdown workspaces

On iPhone, the Soul and Memory cards open the selected Agent’s `SOUL.md` and `MEMORY.md` directly when the service supports Markdown workspaces. Services advertising `agent_markdown_memory_safe_edits` preserve entries hidden by source availability during file replacement. On earlier services, the iPhone shows the Memory file and routes service-hosted Agent edits through Curated memories. That list also provides original sources and per-entry inclusion. Ordinary signed-in chat admits the saved Soul as owner instructions and eligible Memory as quoted reference data. A version-anchored discussion keeps its reviewed instruction revision.

On services advertising `agent_markdown_workspace`, open an Agent's Space and choose **Workspace** to edit, import, or export its documents. The workspace belongs to the selected Agent. The archive contains the seven root documents, `memory/`, `skills/`, `tools/`, `blogs/`, and a manifest. The manifest preserves revision and source information. `MEMORY.md` shows a maximum of 200 lines. The current permission and source checks also apply when reading an older revision.

All workspace routes are under `/agents/:id/workspace`. Interactive owner requests use the normal account binding. Mutations carry `Idempotency-Key`. A committed edit or import checks `expected_revision`, and each replacement or removal checks its file's base hash. The owner can inspect import changes with `POST /import/preview` before `POST /import`. File restore creates a new revision. `GET /export` returns the selected workspace archive as JSON for clients to materialize as files.

In Agent Space, create a recipient under **External access** and choose read paths, proposal paths, and whether source-linked data may be read. The service returns the dedicated bearer credential once. It is bound to that Agent and expires or can be revoked. Supply the credential and the expected Tormie account through the runner's protected environment. Existing note, message and Agent Space scopes do not imply this grant.

| External operation | CLI | MCP |
| --- | --- | --- |
| `GET /context` | `tormie agent workspace context` | `tormie_agent_workspace_context` |
| `GET /files` | `tormie agent workspace files` | `tormie_agent_workspace_files` |
| `POST /proposals` | `tormie agent workspace propose --file proposal.json` | `tormie_agent_workspace_propose` |
| `GET /proposals` | `tormie agent workspace proposals` | `tormie_agent_workspace_proposals` |

Pass `--agent <id>` to the CLI workspace command before its subcommand to select a different Agent. MCP uses `agent_id`. Read tools require `agent-workspace:read`. Proposal tools require `agent-workspace:propose`, explicitly included in the MCP host's local allowlist. Call the context reader before every turn. Place its `instructions` and quoted `data` in their respective prompt sections. Update requests carry `base_revision`, `rationale`, and `changes` with `op`, `path`, optional `content`, and a `base_hash` when replacing or deleting an existing file. A write receipt means the draft is pending owner review. Only the owner can commit it. External file reads use the current workspace revision. A continuation carries the result's revision, hash, and offset. If a save changes the revision, restart the read from fresh context.

The standalone Codex adapter accepts one JSON turn over stdin. Use `TORMIE_API_URL`, `TORMIE_EXPECTED_USER_ID` and `TORMIE_TOKEN` from the recipient's environment, plus the standalone CLI's own sign-in. No Tormie bearer token is passed into Codex. The adapter fetches a fresh workspace and returns the answer and eligible logical history as JSON. Feed that history back on a later call if carrying conversation context. To request a proposal, include `proposal_path` and an `idempotency_key` alongside the user's question. The adapter returns the pending receipt if Codex supplies a complete proposal.

```sh
printf '%s\n' '{"question":"What workspace instructions apply to this turn?"}' | node scripts/tormie-workspace-codex.mjs
```

`BOOTSTRAP.md` remains editable and exportable after initialization. `HEARTBEAT.md` schedules use a `tormie-heartbeat` fenced block containing `{"tasks":[...]}`. The owner reviews and enables definitions separately. The service runs enabled definitions with a service-hosted Agent and its current permissions. File edits to an enabled definition pause it for review. Agent-generated changes to the core files, including curated Memory, are proposals.

Use `tormie agent workspace files --query <text>` to find accessible dated journal files. Search returns file metadata. Use `--path` to read the selected date. Tormie-launched Mac Agents offer the same workspace to local and remote chat with no extra tool grants. Delegated Mac tasks retain their existing selected-input boundary.

## First AI reply in desktop chat

When `privacy_consent` is available, desktop chat checks the signed-in account with `GET /privacy` before the first AI reply and rechecks on send after a minute. A rejection invalidates the local permission cache immediately. If permission is off, the composer keeps the draft locally. Only an explicit confirmation saves the shown disclosure via `PUT /privacy` and resumes that send. The client preserves the current transcription choice and passes `ai_only: true` so a concurrent change to transcription returns 409. An earlier denied message requires its own retry.

For plain text messages with an uncertain acknowledgement, desktop chat checks `GET /messages/{id}/inspection` before releasing later messages. A matching owner, conversation, user role, completed message, exact text and unchanged local queue entry are required. The check never posts the original again. A missing or mismatched receipt retains the original and shows the delivery problem in the conversation.

The account can retain consent across routine model revisions at the same provider. Changes in recipients or processing scope require review. Queued runs and stale permission forms still require the exact disclosure version. Settings → Privacy allows revocation.

## Desktop writing assistant

Services advertising `writing_draft_context` accept `writing_draft` on an authenticated interactive `POST /messages` that asks the selected Agent a text question in an owned topic. A Mac Harness receives the draft as quoted data in its existing bounded conversation context. The draft is an unsaved text snapshot at Send. The request can carry up to 32,000 UTF-16 code units. Long drafts send an excerpt from the end, which the model context may shorten further to fit its budget. The snapshot is quoted data for the current run, retained with that run for retries. The question remains the chat message. The draft has no saved-note identity or citation, and it grants no tools or permissions.

## Built-in Tormie insights and chat

When hosted model selection is enabled, `GET /privacy` includes account `chat_model` and `disclosure.ai.chat_models` entries with id, label and model. To switch, PUT the usual processing permissions and disclosure version together with `chat_model` and `previous_chat_model`. An unknown or conflicting change returns 409. Existing clients can omit both fields. A new disclosure requires renewed AI consent. Only hosted DSH conversations and feedback use the selected model. Other AI services, speech and external Agents have separate routing.

When `GET /config.capabilities.deepseek_harness` is enabled, new built-in Tormie conversation and card feedback Runs use the isolated DSH SDK. Existing Run, context, approval, source and retry endpoints are unchanged. Completed DSH runs report `metrics.execution_engine: "dsh"`. A saved tool decision resumes the same run with its admitted receipts.

DSH runs report `metrics.dsh_resumed` and `metrics.dsh_context_window` (tokens). Optional `metrics.dsh_compactions` counts internal summary requests, not assistant replies. The worker session identifier, JSONL checkpoint and internal summary are never returned. `context_input_bytes` measures Tormie's admitted payload, not the size of the resumed model history. After upgrading, clients should show the updated AI disclosure before requesting renewed consent.

A hosted DSH Chat can request exhaustive text processing with `/scan <question>` on a plain standalone message with authorized Notes list and read access. Direct questions such as “Who have I mentioned in my notes?” can also select this path. The current search, frozen scope and exclusions still apply. The server exposes `analysis_coverage` during the scan, including `matched_records`, `inspected_records`, `missing_text`, `batches` and `complete`. A record advances only after all its text ranges are processed. Coverage describes text processing, including existing transcripts. It cannot establish recognition accuracy. No automatic transcription, OCR or import processing occurs.

A retryable transient failure retains provisional `partial_text` when evidence remains eligible. Pending retries can expose `metrics.retry_at` in Unix milliseconds. Keep drafts distinct from committed messages. The service releases a worker during retry backoff and when asking an interactive question. A repeated unproductive cycle reports `tool_no_progress`. Model and tool counts are telemetry. Payload sizes, grants, provider capacity and approval validity still apply.

For signed-in interactive built-in conversation turns, a leading `/goal ` followed by a task opts into progress-based continuation. Excludes isolated messages, scoped research and writing drafts. A Run can include `goal: {state, events, continuations, reviewCount}`. Model calls, streamed content and tool progress renew the inactivity timer. Chat and goals have no total duration limit. A waiting goal keeps Run status `running` with goal state `waiting_for_answer` across service restarts. Use the same answer and cancellation endpoints. Goal states on a completed reply are `completed` (all listed steps marked complete), `incomplete` (unfinished steps) or `unverified` (no checklist). Other interactive runs can include `activity`. Both event lists contain only `{kind,at}`. Tool receipts remain authoritative.

When `capabilities.dsh_interactions` is true, signed-in interactive clients with chat tools may send `dsh_interactive:true` and an IANA `context_timezone` with an ordinary Tormie message. Only that login can poll `GET /runs/:id` for live `todos` and a `question` batch. Each question includes an ID, prompt, option labels and a multiple-selection flag. Submit `POST /runs/:id/answer` with `{id, answers:[{id, selected, custom?}]}` or `{id, skip:true}` using the batch ID. A closed or already answered batch returns 409. This is not a tool decision. See the [profile and limitations](adr/0004-tormie-dsh-profile.md).

`POST /messages` accepts optional `note_research: true` when the user selects Ask AI in Notes. An API token must also carry `records:read`. The request keeps the conversation ID and exact supplied sources. Note retrieval uses the built-in Agent's owned-library default or the Agent's saved policy. Date scoping, card versions, consent, exclusions and collection review still apply.

When `/config` advertises `capabilities.note_research_scope`, Notes Ask AI can also send `note_research_scope` with `q`, optional `tag`, `captured_from`, `captured_before` and `sort`. With `scoped_note_research_sessions`, a dedicated research topic can send the same scope on each turn, plus optional `match: "literal"` and `kind` (`text`, `image`, `audio` or `video`) to match native search filters. For this mode, send the analysis question to Tormie without separate note references, image analysis or a quoted reply. The service applies the search constraints within the existing Agent grant. The analysis uses the current question and matching notes, and dedicated topics admit a bounded excerpt of the latest exchange. Clients check support again before retrying a queued analysis.

On services advertising `calendar_note_search`, a direct text request such as “Summarize all my travel notes from last month” can send `context_timezone` as an IANA timezone. The service fixes the previous calendar month at message admission, applies the Notes keyword filter within the current search and exact-read grant, and verifies fixed pages of saved originals. The answer and run expose `analysis_coverage`. If a page fails or the remaining originals exceed the context budget, the answer identifies the number of authorized matches it actually used and states that the remainder was unprocessed. In this case the service shows up to four verified excerpts from inspected notes and suppresses unverified model prose.

When the authorized matches fit the model context, the service supplies the
exact saved versions directly for scoped analysis.
The run and the saved reply expose `analysis_coverage` with `matched_records`,
`inspected_records`, `batches`, and `complete`. Inline citations link the
passages used in the reply to their saved versions. The same Notes list and
read grants govern reuse of the answer as conversation context.

When the full text exceeds the context budget, the service reads the matching
versions in bounded groups and selects exact passages for the question. Its
coverage includes `excerpted: true` and counts the notes supplying passages in
`supplied_records`. A scan with an unavailable revision
records the affected `failed_batches` and reports the reviewed subset.
One scan can review up to 2,000 records and 64 MiB of saved text. The wire
budget for each supported model transport is applied before sending excerpts.

An exhaustive empty search has the grounding basis `empty_notes`. When the
owner approves a public search and usable results arrive, the reply gives
the empty Notes finding separately from the linked public evidence and uses
the grounding basis `public_web`. A scoped Notes run makes built-in web
research available after its authorized search range is confirmed empty.

## Agent connection setup and external tool reviews

Service and scoped external Agents share the owned connection library. The
service model loop and Pi/Codex/Claude capability bridges expose metadata-only
catalog/list/propose/status operations when the Agent is not conversation-only.
These operations never create a connection, authorize OAuth, or grant tools.

| Route | API scope | Behavior |
| --- | --- | --- |
| `GET /connection-tools/catalog` | `connections:read` | Supported setup entrances and actual configured availability |
| `GET /connection-tools?agent_id=ID&query=TEXT&offset=N&limit=N` | `connections:read` | Owned connection metadata and bounded selected tool schemas; optional `connection_id`, follow `next_offset` |
| `POST /connection-requests` | `connections:write` | Durable setup proposal; exact `agent_id`, `preset_id` or `name`/`url`/`auth_type`; no credentials |
| `POST /connection-tool-requests` | `connections:read`, `tools:run` | Freeze one selected tool, argument object, generation, schema and Agent grant |
| `GET /connection-requests/:id` | `connections:read`; also `tools:run` for a call | Owner-scoped actual status and confirmed result when current authority still permits it |

Both proposal routes require a stable `Idempotency-Key`; the same key and input
reuse the saved request, and different input conflicts. Responses contain
`request.id`, `request.status`, `request.revision`, expiry, recognizable
requester/Agent identity and a stable `review_url`. Setup expires after 24 hours;
call reviews expire after 10 minutes. Token/session revocation blocks pending
requests. Credentials and Connect session tokens are absent from model/API
proposal receipts. Default token scopes and the default MCP read allowlist do
not include the three new scopes.

The review URL opens a dedicated Tormie page that signs in, verifies the current
account and reads the durable request. Only an active interactive owner session
may post `/connection-requests/:id/decision`, `/connect` or `/grant`. The review
uses expected request revisions and connection generations. Creation reuses
`/connections`, and the person separately selects exact current tool schemas
for the named Agent. This saves a Custom Agent setup while preserving its other
selected connections, Skills and links; it does not change workspace defaults
or add automatic approvals. API tokens cannot provide `approved:true` as a
substitute for this human action.

External tool proposals require an existing exact Agent tool selection. Human
approval uses the existing session-bound durable `connection_calls` executor;
Gmail sends retain their full-message digest confirmation. The request can be
reopened after reload, confirmed results can be read through its status route,
and uncertain outcomes cannot be automatically retried. Changes to the exact
connection schema/generation, grant or Agent selection invalidate pending
dispatch and withhold stale results. Existing service/local tool executors and
their separately reviewed automatic grants retain their own approval policies.

## November 12 card discussions and conversation reads

Use the service's advertised `conversation_contexts`, `conversation_context_management` and `conversation_tools` capabilities. Paths below are relative to `/api/v1`. The original unfiltered conversation export and the daily primary ID stay available to existing clients.

**Opening and sending.** `GET /conversations/card-context?record_id=…&version=…` accepts an optional `agent_id`, source `coordinate` and `space_version`. It resolves an owned immutable version and returns the anchor, current settings version, conversation and context. A valid unbound source returns a null conversation. Lookup and source inspection create no messages or requests. On the first explicit Send, post the person's words to `/messages` with a stable idempotency key and `card_context: {record_id, version, coordinate, space_version, match_initial_sources: true}`. Freeze the reviewed additional sources in the same request. The service atomically resolves or creates the binding for the selected Agent, version, layer and settings. Continue with `conversation_id` and the viewed `context_revision`. Choose `request_ai` explicitly. A matching retry returns its original receipt. A changed key payload, stale context or materially different settings requires review.

When `focused_card_discussions` is advertised, lookup also returns `discussion_status` (`same_version`, `version_choice_required`, or `new`), a visible exact discussion's `message_count`, and an `alternate` with its anchor, conversation and message count when a different version already has a visible discussion. Archived exact bindings remain readable by older clients. A focused client sends `require_version_choice: true` in `card_context`; if a different version gained a discussion after lookup, the send fails with `card_version_choice_required` and keeps the draft. Set `force_new_conversation: true` only after the user chooses a new discussion. The receipt's `discussion_resolution` is `reused` or `created`. To continue a different version's discussion, keep its anchor, add the newly selected exact version through revision-checked `PATCH /conversations/:id/context`, and send to the existing ID.

A message without an explicit discussion ID or card-discussion intent goes to the account's primary conversation. Explicit sends with exact note references can request a reply with empty human text. The service supplies the Agent with a bounded reference request while retaining the empty text in the original message. Attachment-only delivery keeps its separate processing boundary.


**Card handoff.** With `card_handoff` advertised, a signed-in client can send `{conversation_id, reply_to_message_id, card_handoff:true, text}` to Main. The selected message must be a completed assistant result in an owned card discussion. The service checks the exact source revision, destination exclusions and current evidence access. The resulting user message carries `card_handoff:true` as a delivery acknowledgement. Only the selected reply and its admitted source context are eligible for the turn.

**Selected scheduled sources.** A signed-in client can save an exact list of `{record_id,version,coordinate?}` on a scheduled task. With `scheduled_note_watch` advertised, `source_mode:"watch"` follows newer revisions of those same records on the saved schedule. An unchanged successful baseline creates no model run. A changed revision is frozen in the admitted occurrence. The baseline survives a pause and resume if the selected sources are unchanged.

**Directory and work.** `GET /conversations?view=workspace` accepts `limit` (1–100), `cursor`, literal title substring `q`, `archived=true` and `activity=active|attention`. It returns `conversations`, `primary_conversation_id`, `next_cursor` and separate `note_work`. With `conversation_directory_scopes`, `directory_scope=chat` lists ordinary conversations and returns empty `note_work`. `directory_scope=notes` lists anchored card discussions and dedicated Notes research sessions, with the existing note work projection. Each scope applies before pagination. History reads identify established research sessions with `conversation.is_note_research`; new sends to those sessions require research mode. Omit the parameter for the combined directory. Successful brief feedback and empty topics do not create visible directory entries. Activity views recover transient or failed feedback even on a card with a discussion. `GET /record-work?record_ids=…` accepts 1–50 IDs and returns up to 200 rows, with active runs first and the latest terminal discussion result per conversation ID and the latest terminal feedback per source/version, layer and Agent. Work rows include the selected coordinate. A discussion row opens its own conversation ID, including after the preferred settings change. These projections require both message and record reads. A protected preview may return `text_redacted: true`. Use the owned message or run for the full result. Archive/restore with `PATCH /conversations/:id` and `{archived:true|false}`. The primary conversation cannot be archived.

**Replies and receipts.** With the positive `typed_replies` capability, a shared composer sends the author's words in `text` and the selected same-conversation target in `reply_to_message_id`. The owner queue retains both across retries. The service verifies the target, freezes its evidence dependencies beside the new message, and rechecks those sources, Memory and current grants on later model use. An ordinary reply uses the same bounded excerpt in the editor, the session quotation and the model request (up to 600 graphemes and 8 KiB before a truncation mark). The original target remains readable by ID in full. Explicitly selected daily feedback includes its verified source snapshots as quoted evidence. Session history can show the archived quotation separately through `reply_to`. An unavailable or out-of-conversation selection requires review. Without positive service support, the composer retains the draft and its selected quotation. Queued replies recheck service support before uploads and delivery. A deleted card anchor leaves its owned conversation readable and disables continuation from that source.

**Feedback retry.** With the positive `feedback_run_retry` capability, on explicit Retry post `{expected_version, retry_run_id}` with a stable `Idempotency-Key` to `/records/:id/feedback`. A retryable failed run identifies the permitted saved layers. The server admits one successor for that failed attempt across reopened views and devices. A changed record version requires review. Successors of legacy daily feedback use the hidden context for the frozen source layer and Agent. Without exact-retry support the inspector explains how to review the original.

**Context.** `GET /conversations/:id/context` returns the revision, immutable anchor, additional selected sources, exclusions, pinned and latest settings. `PATCH /conversations/:id/context` requires an interactive session, an idempotency key and `expected_revision` to replace the reviewed selection/excluded conversation IDs. Removed sources stop feeding future context. User-visible history, original bytes and prior receipts survive. Card and topic settings pin material instructions. Memory eligibility and permission to read sources or use tools are checked at each admission. A new topic uses `POST /conversations` with `kind: "topic"`, title, optional Agent, settings version and up to 20 selected sources.

With the positive `shared_card_discussions` capability, use `reuse_across_agents=true` on card lookup and `reuse_across_agents: true` on the first-send card context to reuse an exact discussion when the next responder changes. An owned, active preferred discussion wins. A sole existing active default can be reused. When older defaults are ambiguous, agent-specific lookup remains available. A normal first send records the shared preference in the same transaction as the message. Branching and explicit settings changes retain their own selection, and archiving releases the shared preference. Existing conversation IDs and author attribution remain stable.

**History tools.** `POST /conversation-tools/call` takes `{name, arguments, scope_ceiling?}`. Supported names are `tormie_conversations_list`, `tormie_conversations_search` and `tormie_conversations_read`. Token access requires `messages:read`. Original- and Space-derived evidence requires the relevant additional grants and current eligibility. `GET/PATCH /agents/:agent/conversation-tools` manages the signed-in user's separate Agent grant with an expected generation, selected tools and exact automatic approvals. A read operation supplies quoted evidence. It grants no mutation, external send or model dispatch.

Pages take a limit of 1–20. Account and local Pi readers examine up to 128 candidate positions per request. Local cursors seek within the append-only thread/message arrays, and legacy message aliases are generated as individual candidates are visited. The local 128-position budget counts the outer scan. Validating a completed Pi answer's earlier tool inputs can still visit all preceding messages and runs in that thread. Follow `next_cursor` even on empty pages to exhaust sparse or source-ineligible archives. For a long selected message follow its Unicode `next_offset`. Retain the conversation/message IDs, full-text hash, excerpt range, source metadata and truncation flags. A title-only reference uses the title hash. For nested citations `tool_name` retains the original retrieval operation and `admission_tool_name`, when present, identifies the enclosing retrieval used for authorization. Messages and completed runs distinguish `conversation_sources`, inherited `history_sources`, direct sources and the admitted `memory_manifest`. `POST /conversation-tools/validate` rechecks exact owned references. Revocation or loss of evidence can make historical text ineligible for future model input.

The raw conversation list preserves IDs and order for history-only tokens and uses a neutral card title without source access. The MCP compatibility message reader requires positive service support for its evidence view and an eligible mark on every disclosed row. Unattested rows retain their IDs, ordering and continuation with empty text and sources.

## November 11 shared voice jobs and waveforms (source implementation)

`GET /config.capabilities` adds `voice_jobs` and `voice_waveforms`. Older clients retain the synchronous routes below; new clients save originals before admitting shared work.

`voice_sentence_timing` advertises a compatible Doubao Flash configuration. To request sentence timing explicitly, send `POST /records/:id/timed-transcription` with `{expected_version,asset_id}` and an `Idempotency-Key`. It uses the same source scopes, voice consent, job state and receipt storage as a regular transcription. Reusing a key across modes is rejected. Poll `GET /records/:id/transcription` for the job and saved record. A timed request that encounters human-corrected words keeps them and ends in `needs_review`.

When a provider sentence matches the saved wording and its position can be verified, its source transcript contains an optional `cues` array. Each tuple is `[start_utf16,end_utf16,start_ms,end_ms]` for `original_asset_id`. A note with multiple originals stores each timing table under `meta.transcripts[asset_id]`. Read the exact saved version and use the matching original media. Corrections invalidate timing for the newly edited words. The ordinary transcription endpoint keeps its text-only request behavior.

- `POST /records/:id/transcription` accepts `{expected_version,asset_id?}` or `{expected_version,asset_ids?}` plus a bounded `Idempotency-Key` and returns 202 `{job,record}`. A selector pins one attached audio/video original or an atomic batch of 1–20 distinct originals. Both selectors together, duplicate IDs and unattached/non-media IDs are rejected before recognition. Omitted selectors preserve the legacy first-audio/first-video default; new clients pin the original the person selected. Scoped tokens require `records:read`, `records:write` and `agent:run`. A duplicate active request for the same owned source set/version joins one job. A different set while active returns `transcription_busy`. Replaying its admission key returns the same job with its current state, including after completion. A failed job can be explicitly retried with a new action key; confirmed per-source results are reused only for the same source set/version. Repeated retries join the new active attempt. A deliberate later transcription uses the current content version.
- `GET /records/:id/transcription` requires source read and returns `{job:null|object,record}` without starting recognition. Current record/list/sync responses may include top-level `voice_processing` with `id`, `record_id`, compatible first-selected `asset_id`, ordered `asset_ids`, `expected_version`, `status`, `attempt`, `updated_at` and optional structured `error:{code,message,retryable}`. Status is `queued|processing|complete|failed|needs_review`; review-needed results include `result_text`. Progress emits an ordinary owned record upsert at the same content version. Clients compare processing state as well as content version. Transient job fields are excluded from immutable revision snapshots.
- Successful recognition creates a new content version while retaining original bytes. An empty or already derived body uses `record.text` and `meta.text_layer:derived_transcript`. A typed original caption remains in `record.text`; recognized words coexist in `meta.transcript.text`, with `derived:true`, provider and `original_asset_id`. Text search includes this attached transcript. Late recognition against changed words or removed media becomes review-needed instead of replacing them. Oversized results fail recoverably before making record metadata exceed its editing limit.
- `PATCH /records/:id` additionally accepts `{expected_version,transcript_text}` to correct an attached transcript without replacing typed words; scoped tokens need both source read and record write. A save creates a version and marks `meta.transcript.edited:true`. Do not combine `text` and `transcript_text` in one edit. Exact-version sources may explicitly select `coordinate:derived_transcript`; the quote must match the derived text in that immutable revision.
- A batch completes in one new content revision. Multi-original records retain each raw recognized output in `meta.transcripts[asset_id]`, with its provider and original ID. `meta.transcript.text` aggregates known per-original outputs in attachment order with a blank line between them. It identifies one `original_asset_id` or multiple `original_asset_ids`; a combined result never claims a single original. Existing derived-body behavior remains compatible and typed captions remain unchanged. A later recognition cannot regenerate a human-edited multi-original aggregate from the raw outputs: it enters `needs_review` with `edited_transcript`, retaining the human text and proposed new words.
- An explicitly selected post-transcription follow-up waits for its exact admitted job, selected originals and completed revision. `POST /records/:id/feedback` accepts `{expected_version,include_transcript:true}` to freeze original text and attached recognized words as separate labeled source coordinates. The opt-in requires a version; an intervening edit returns 409 before any new AI run. Receipt replay retains the same frozen sources after later edits. Legacy `{}` feedback remains unchanged and does not add an attached transcript. Transcription reads/sync never create feedback authority.

With `feedback_quotation` advertised, a human can explicitly attach a completed owned note feedback message as `reply_to_message_id` when sending to a visible conversation. The service verifies its feedback run and exact saved-source attribution, then compiles a bounded quotation when a reply is requested. The original feedback transcript stays on its note.

- `GET /assets/:id/waveform` requires owned source read and returns `{waveform}`. HTTP 202 represents queued/processing deterministic analysis, HTTP 200 a terminal result. Shape: `{schema_version:1,status,duration_seconds,start_seconds,end_seconds,peaks:[],rms:[],error?}`. Completed arrays contain at most 256 normalized finite values in `[0,1]` on a fixed decibel scale. Optional numeric `start`/`end` seconds select a magnified region of the same cached envelope. Original duration and quiet regions retain their positions. This operation never invokes ASR or a model.
- `GET`/`HEAD /assets/:id/preview?size=480|960|1600` returns an owned derived WebP, with `records:read`, the same account context and source checks, digest ETag, `X-Content-SHA256`, and `private, no-cache`. Conditional reads recheck permission before 304. Unsupported/corrupt sources return 422; size/input limits return 400/413 and a full queue returns 429. Originals stay separate. See [implementation and limits](image-loading-2026-11-15.md).
- Authenticated `GET /assets/:id` streams originals with `Accept-Ranges:bytes`, one satisfiable byte range, 206/416 and strong SHA-based ETag/If-Range behavior. `HEAD` returns full metadata and no body, ignoring Range. Ownership and account-context checks precede every range response. Credentials never enter media URLs.

Waveform generation requires the existing absolute `TORMIE_FFMPEG_PATH`. Missing/unsupported conversion yields a bounded, redacted failure with original playback retained. Analysis is cached by owner, original hash and algorithm version, with duration/output/input/time limits. Queued transcription survives client closure; interrupted external dispatch is visibly retryable after service restart. Shutdown fences prevent a pending local read/conversion from beginning a new provider request after close. These are implementation contracts; provider, deployed service, Simulator, native Mac and physical-device evidence are recorded separately in the dated delivery record.

Job `updated_at` values strictly increase across state changes and subsequent admissions for one record, including transitions within one wall-clock millisecond. Clients additionally preserve terminal state when an equal-time stale response for the same job arrives. `POST /records/:id/feedback` accepts optional `{expected_version}` to guard deferred feedback against an intervening edit; successful admission freezes its immutable source version and retries replay that same run. Omitting the field retains the legacy request shape.
## November 11 record reply reads (local implementation)

`GET /records?include_replies=true` adds `reply_summaries` for only that original page. Each summary contains `record_id`, completed-reply `count`, `latest_message_id` and `latest_created_at`. Ordinary record pages retain their existing shape and scope. The opt-in additionally requires `messages:read`.

`GET /record-replies?record_ids=id1,id2` refreshes summaries for at most 100 distinct UUIDs. It requires `records:read` and `messages:read`, skips deleted/unavailable/foreign originals without exposing their existence, and returns no source text. `GET /records/:id/replies?limit=60&cursor=...` requires both scopes and an existing owned original; it returns `{messages,next_cursor,conversation_id}` with the ordinary provenance redaction and a maximum page size of 100. Paging uses the descending `(created_at,id)` pair.

These reads follow the existing primary Tormie conversation. They include completed assistant messages with an explicit source pointing to the original, deduplicate multiple versions/references within one message, and exclude user messages, incomplete work, other conversations and separately stored Memory provenance. They do not start a run, create a conversation message or change an original. Native counts can combine this historical snapshot with known newer completed messages. Messages in this contract remain append-only; future message-deletion support must also revise the snapshot-merging rule. Service deployment is separate from these source changes.

## November 11 Agent collaboration and web research (source implementation)

- `GET /config.capabilities.agent_collaboration` advertises source support; `web_search` reports actual server configuration availability without exposing its key. These do not establish deployment or provider acceptance.
- Agent collaboration and web research are discoverable built-in tools in the existing session-authorized chat tool pipeline. Delegation and every public web query/fetch require exact-argument approval. API tokens do not silently gain these chat authorities.
- With `terminal_dsh` enabled, built-in Tormie uses DSH for scoped reads and confines checkpoint reuse to the same terminal grant. Interactive questions and external services remain unavailable to scoped reads. With `terminal_read_tools` advertised, a scoped terminal token can opt in with `X-Tormie-Chat-Tools: read` on `POST /agent/run`. It needs `messages:read`, `messages:write`, `agent:run`, `records:read` and `space:read`. Live Agent grants still govern discovery and invocation. The tool set includes only Tormie reads, and the terminal uses the interactive workspace to review Ask-only operations. Scoped terminal Runs remain visible through the same Run scope and provenance checks. `GET /messages?include_runs=true` returns active and bounded recent conversation Runs readable by the requesting token.
- A session-originated message can narrow its tool set with `builtin_tools_only:true`. This is frozen on the run, excludes external MCP discovery and rejects previously loaded external tools on execution. The Mac account adapter uses it for card, collaboration and web tools; it does not opt account MCP connections into that Mac entry point.
- `GET /agent-directory` returns same-account Agent metadata. Session-only `/agent-hosts` registration and `/agent-hosts/:id/heartbeat`, `/claim`, `/tasks/:task/result`, plus host DELETE, bind to the enrolling sign-in and expected account. Mac presence expires after 45 seconds. `GET /agent-delegations/:id` inspects a durable owned task.
- Runs add `delegation` as a separate invocation kind and `waiting_for_agent` as a durable state. Waiting parents release workers and block later turns only in their own conversation. Child results restore the original typed tool continuation once. A terminal uncertain outcome can still carry a separate pending stop request to its Mac.
- Web tools return typed external sources, requested URLs, retrieval times and truncation. Public URLs never become account original sources automatically. DeepSeek target retrieval does not attest a final redirect URL or target HTTP status.
- Discovery offers the web tools only when the request names the public web. A Chinese request reaches them when it names the web, a public page or URL, fetching, news or weather; the generic verbs that let Chinese requests find connected services never offer an external tool on their own. A request without Han script keeps its existing English ranking. A Chinese request that names the public web still reaches both tools when no description word matches.
- Full protocol and verification boundaries are in the [collaboration contract](agent-collaboration-contract-2026-11-11.md), [web adapter contract](dsh-web-search-2026-11-11.md) and [tool assessment](tools-exploration-2026-11-11.md).

## November 5 message reactions (source implementation; deployment pending)

- `GET /config.capabilities.message_reactions` advertises the additive contract.
- `PUT /messages/:id/reaction` accepts `{emoji: one Unicode RGI emoji | null}` and an Idempotency-Key. It requires messages:read/messages:write. Interactive sessions write the user actor; API tokens additionally need agent:run and write the assistant actor. The service never trusts an actor submitted by a caller. The receipt freezes the action, while the response reads current message state.
- Messages expose `reactions`, current `reaction_actions` (including removal), and monotonic `reaction_version`; changes publish normal message upserts. Originals are untouched. The next requested conversation admits bounded, causally eligible recent reaction actions and target excerpts, revalidating inherited sources and budget.
- New message requests can explicitly set `allow_reaction: true` for the bounded `react_to_current_message` model tool. It can only set/remove the assistant reaction on that request's current user message; no target ID or external action is allowed. At most one tool round is followed by a tool-disabled continuation; reaction and final reply commit atomically. Historical/frozen requests without this flag retain their prior capabilities. Saving a user reaction itself does not invoke a provider.
- Scoped MCP exposes `tormie_message_react` with the same read/write/agent grants. See [evidence and unverified gates](everyday-chat-2026-11-04.md).

## November 4 voice additions (source implementation; deployment pending)

- `GET /config.voice.live_captions` advertises configured Doubao bilingual streaming. `DOUBAO_ASR_STREAMING_RESOURCE_ID` defaults to Doubao 2.0 `volc.seedasr.sauc.duration` when unset. Old duration and concurrency IDs migrate to their respective 2.0 equivalents. Only 2.0 streaming IDs can reach the provider. Blank or unknown values disable streaming. File recognition has a separate resource. Configuration is not device or entitlement acceptance.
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

DOM media URLs and explicit provider-link navigation may instead use `?owner=<expected UUID>` on `/assets/:id`, `/assets/:id/preview` and `/auth/google|apple/start?link=true`. Other data routes require the header. Duplicate or conflicting contexts are rejected. `/config` advertises `capabilities.identity_context: true` and `auth.identity_policy: "email-scoped-v1"`.

Startup rejects stored provider-email/account mismatches with `identity_email_migration_required` before workers start. Offline ownership repair must precede service startup; a restored database with an invalid binding cannot reopen the old shared workspace.

## Configuration and authentication

- `GET /config` -> `{ "product": "Tormie", "auth": { "mode": "server", "providers": { "email": true, "google": false, "apple": false }, "identity_linking": true }, "capabilities": { "ai": true, "voice": true, "sync": true }, "limits": { "record_page": 100, "message_page": 100 }, "api_version": "1" }`. Provider flags describe configured availability; real provider acceptance is tracked separately in the delivery record.
- A local preview explicitly configured with `TORMIE_SHARED_SERVICE_URL` may also return `auth.shared_sign_in: { "origin": "https://shared-service.example", "available": true, "providers": { "google": true, "apple": true } }`. This is an external shared-workspace entrance, not local provider configuration or a cross-origin session. Failed discovery retains the origin with `available: false` and both flags false. A service with `TORMIE_PUBLIC_URL` does not advertise this alternate realm.
- `GET /auth/session` -> `{ "user": null }` when signed out, otherwise `{ "user": { "id": "uuid", "email": "...", "providers": ["email"] }, "session": { "expires_at": "ISO", "realm": "origin" } }`.
- `POST /auth/email/login` and `POST /auth/email/register`: `{ "email": "...", "password": "...", "client": "web|native|cli" }`. Success sets browser cookie and returns session shape above. For `native|cli`, also returns `{ "access_token": "opaque-session", "expires_at": "ISO", "sync_seq": 123 }`; clients store it in Keychain/OS credential storage or process environment. Registration requiring confirmation returns `{ "confirmation_required": true }`.
- Verified browser-cookie sessions and successful Web email sign-in or registration can include `workspace: { voice, capabilities }`. It uses the same workspace configuration as `GET /config`, so the client can open while optional provider discovery continues.
- Email passwords require at least six characters, including exactly six. Web registration, sign-in and password updates use the same minimum.
- `POST /auth/logout` -> `{ "ok": true }`; revokes this server session.
- `DELETE /auth/account` requires an interactive session and `{ "confirmation": "DELETE" }`. The committed result is `{ "deleted": true, "backup_retention_days": 30 }`. If an original directory could not be removed immediately, the result also includes `originals_cleanup_pending: true`. All sessions and API tokens are already revoked at that point. The service retries physical cleanup from the durable deletion receipt.
- Interactive email/OAuth sessions use a 400-day sliding lifetime. Successful session discovery and account-bound API use renew an unexpired session at most daily, preserving its opaque credential. Existing unexpired sessions upgrade on use. The synchronous session-discovery path reissues browser cookies; slow data/upload responses never reissue them. Long-open Web workspaces check that path with expected-account context daily. Cookie renewal is HTTP-only and same-site, with Secure on HTTPS; bearer requests never replace browser cookies. Scoped API tokens retain their chosen fixed expiry. Revoked or expired sessions cannot renew, and an old browser cookie does not prevent fresh sign-in.
- Native session restoration reads `session.expires_at` (falling back to top-level `expires_at` for earlier sign-in responses) and persists renewal in Keychain. Only a previously verified, unexpired UUID/email pair may reopen its own cache before online verification. Transient connection/service failures retain that session; confirmed rejection hides the workspace and requires sign-in. Browser session discovery remains the authority before any account data is opened; browser storage never receives session credentials.
- `GET /auth/google/start` and `/auth/apple/start`: configured provider redirect, Google S256 PKCE and Apple confidential-client flow; optional `client=native&redirect_uri=tormie://auth-callback` and `link=true`. Only allowlisted return locations are accepted. Unconfigured provider returns 503 with an actionable error.
- `GET /auth/callback`: exchanges OAuth code, establishes the canonical user and browser session. Native return contains a short-lived, one-use `code`, never a permanent token.
- `POST /auth/exchange`: `{ "code": "one-use-code", "client": "native" }` -> session plus bearer token.

## Records and assets

The service advertises `capabilities.record_trash: true` and `limits.trash_retention_days: 7`. Note Delete moves the acknowledged version into recoverable Trash without a confirmation step in clients. The bottom `Deleted. Recover from Trash within 7 days.` notification offers Undo for six seconds.

- `DELETE /records/:id`: `{ "expected_version": 1 }` with a stable `Idempotency-Key` -> `{ "deleted": true, "record_id": "uuid", "version": 1, "deleted_at": "ISO", "expires_at": "ISO" }`. Existing active-run/transcription guards remain. Ordinary source/version reads return 404 while trashed.
- `GET /records/trash?limit=60&cursor=opaque` requires `records:read` -> `{ "records": [Record with deleted_at and expires_at], "next_cursor": null, "total": 0, "retention_days": 7 }`. Descending deletion time, then ID; expired notes are excluded.
- `POST /records/:id/restore` requires `records:read`, `records:write`, a stable `Idempotency-Key` and `{ "expected_deleted_at": "ISO" }` -> `{ "restored": true, "record": Record, "sync_seq": 124 }`. The exact deletion cycle is checked atomically; original ID, version, captured time, attachments and revisions are preserved. Restore advances `updated_at` and emits a normal record upsert without AI/ASR.

A repeated delete or restore cannot override a later deletion/restore cycle: stale receipts return `409 stale_deletion`. Restore at or beyond its per-note seven-day deadline returns `410 trash_expired`. A successful restore receipt remains retryable while that same cycle stays restored. Purged content receipts retain their key/hash with a payload-free sentinel; replay returns `410 record_expired`, preventing a lost create acknowledgment from recreating an expired note.

Cleanup starts with the service and runs independently of clients, draining bounded batches. Only newly admitted Trash ledger entries are eligible: pre-feature tombstones are not backfilled or retroactively purged. Expiry removes original record content, revisions and record-specific processing copies, rewrites record sync payloads to tombstones, and collects attachments only when no surviving record/revision or independently saved message source references them. Physical cleanup failures remain queued for retry. Independently saved messages/quotations and backups retain their own policy; this does not promise secure erasure of SQLite free pages or backups. Same-version restore upserts are authoritative after earlier sync deletes.


Record shape: `{ "id": "uuid", "user_id": "uuid", "text": "unaltered original", "kind": "text|audio|image|video|file", "created_at": "ISO", "updated_at": "ISO", "captured_at": "ISO", "version": 1, "tags": [], "assets": [], "meta": { "schema_version": 1, "source": "web|ios|cli|mcp|flomo", "source_id": null, "source_hash": "sha256", "timezone": "Asia/Shanghai", "original_html": null }, "deleted_at": null }`.

- `GET /records?limit=60&cursor=opaque&q=...` -> `{ "records": [], "next_cursor": null, "total": 0, "server_time": "ISO", "sort_scope": "newest" }`. Use `sort=newest|oldest` to choose descending or ascending capture time, with IDs ordered in the same direction to break ties. The default is `newest`. Unknown orders return 400. Each page echoes its order in `sort_scope`. Cursors apply to one order and changing order requires a fresh cursor. Existing newest cursors are still accepted. `q` performs bounded server-side text and tag search. Desktop Notes can pass `match=keywords` for normalized word segmentation and conjunctive terms across text, tags and transcripts. Eligible Latin words allow one edit at lengths four through seven and two edits at lengths eight through 64, including adjacent transpositions. Matching and totals are computed before pagination. `captured_from` is inclusive and `captured_before` is exclusive. Both bounds accept valid absolute ISO timestamps. The response echoes supplied bounds in `capture_scope` as normalized `from` and `before` fields. Date, text and tag constraints intersect before pagination.
- Interactive Notes search can send `match=keywords&search_order=exact_first` to read exact normalized text, tag, transcript and location matches before spelling-tolerant matches. Each result page identifies its `search_stage` and `next_search_stage` (`exact`, `spelling`, or null at the end). Keep all other scope parameters when passing `next_cursor`. The exact page reports its exact-match total. Spelling pages exclude exact matches, and report `total:null` so the first results do not wait on an overall fuzzy count. The selected chronology applies within each stage. The spelling continuation can return an empty terminal page after a complete exact search. Older clients that omit the order continue to receive the original combined result.
- With `notes_page_revisions`, interactive list reads without `include_replies` return an opaque `notes_revision`. A quiet first-page refresh can send that value as `if_revision` after all loaded pages returned the same revision. An unchanged scope returns HTTP 200 `{unchanged:true,notes_revision,server_time,tag_scope,sort_scope,capture_scope?}`. Retain the existing pages and their cursor. Scope changes, workspace changes and server restarts return the normal page. Continuation requests always read a page.
- `GET /records/:id` -> `{ "record": { ... }, "versions": [] }`.
- `GET /records/:id/versions/:version` returns `{record,current:{version,coordinate}}` for one immutable snapshot. It requires `records:read` and an active owned record. API tokens respect Agent source exclusions. A missing version returns `404 source_version_missing`. Older services omit `exact_record_versions` from `/config`.
- With `record_version_pages`, `GET /records/:id/versions` returns `{record,current_version,versions,next_before_version}` for an active owned record. The page lists up to 100 version numbers newest first. Fetch `?before_version=<next_before_version>` to continue toward earlier versions. Continuation pages include `current_version` and version numbers. Open a selected version with the single snapshot route. Reading requires `records:read`, with the same Agent exclusions for API tokens.
- With `related_note_sources`, `GET /records/:id/related?version=1&coordinate=original_text` accepts one exact seed from an interactive account session with `records:read`. It returns up to eight owned active notes as `{items:[{ref,captured_at,preview,matched_terms}]}`. Each reference names the saved match version, coordinate and source hash. Lookup uses local indexed terms, respects Agent source exclusions and creates no message or Run.
- `POST /records`: `{ "id": "optional-client-uuid", "text": "...", "kind": "text", "captured_at": "optional-ISO", "tags": [], "meta": { "source": "web" }, "assets": [] }` -> `{ "record": { ... }, "feedback": { "status": "not_requested|pending|unavailable", "text": null } }`. Original saving finishes independently of optional AI feedback; imported history never requests AI feedback.
- `PATCH /records/:id`: `{ "text": "...", "expected_version": 1, "tags": [] }` -> `{ "record": { ... } }`; saves a new version without altering earlier versions. Version mismatch is 409. When the exact-version response advertises `edit_capabilities.replace_metadata_tags`, submit `metadata_tags` with `text` to replace metadata tags and merge the new inline tags in the same revision. This requires `records:read` and `records:write` and is mutually exclusive with `tags`. With `note_attachment_edits`, `append_asset_ids` accepts 1–20 already-uploaded asset IDs owned by the caller and requires `records:read`. New files are appended in the same version as any text edit, with previous attachments and revisions preserved. With `note_image_removal`, `remove_image_asset_ids` accepts 1–100 image IDs attached to the expected version and requires `records:read`. Removals apply before appends in the same edit. The note must retain text or an attachment. Earlier revisions and their original files remain available.
- With `record_text_restoration`, `POST /records/:id/text-restoration` accepts `{ "restore_text_from_version": 1, "expected_version": 3 }` with an `Idempotency-Key`. It requires `records:read` and `records:write`, and applies the same Agent source exclusions. The server saves the earlier version's exact original written text into a new version and records `meta.text_restoration` with `from_version` and `to_version`. The save keeps current attachments and separately stored transcripts. Inline tags follow the restored text. The request body contains only the two versions. A concurrent change returns `409 version_conflict` and requires a new reviewed base.
- With `note_edit_proposals`, an interactive user's AI message to Tormie can set `note_research: true` and `note_edit_target: { "record_id": "uuid", "version": 1, "coordinate": "original_text" }`. The selected references must include the complete current original wording. The Run permits Tormie reads. A completed, grounded reply with one `tormie-note-edit` block and a fully admitted target can expose `note_edit_proposal: true`.
- `GET /messages/:id/note-edit` returns the reviewed target, its current text and the saved suggested wording to the interactive account owner. `POST /records/:id/note-edit` accepts `{ "message_id": "uuid", "expected_version": 1 }` with an `Idempotency-Key`. The owner confirms this operation after review. The service verifies the reply, target and current version and saves the reply's suggested wording as a new version. `meta.note_edit` records the conversation, message and version lineage. If the same reply was already applied, the preview includes `applied_version`.
- `POST /records/import`: `{ "records": [record-create-input], "batch_id": "stable-id" }` -> `{ "imported": 0, "duplicates": 0, "record_ids": [] }`. Maximum 100 per batch. Source IDs/hashes make imports idempotent.
- `POST /records/bundle-import` accepts `{ source: { realm, user_id }, text_only, records }` and requires both record scopes. Each of the 1–100 records supplies `source_record_id`, `source_version`, current note fields and original descriptors containing `id`, `sha256`, `size_bytes`, `filename` and `mime_type`. The response returns per-record statuses `imported`, `updated`, `originals_restored`, `already_present`, `older`, `conflict` or `originals_required`. The CLI uploads the requested original IDs with verified bytes and submits those records again. A write checks the last imported source and destination sequence in the same transaction as the new revision. Updated and conflicting records retain earlier destination revisions.
- `POST /assets`: binary body with `Content-Type`, `X-Filename` (URL-encoded UTF-8), `X-Content-SHA256`; optional `X-Record-ID`. -> `{ "asset": { "id": "uuid", "sha256": "...", "filename": "...", "mime_type": "...", "size_bytes": 0, "url": "/api/v1/assets/id" } }`.
- `GET /assets/:id`: authenticated, account-scoped bytes. Never render imported HTML as active document content.

## Legacy project boards

The `spaces_panel` capability retains private, account-wide boards for existing API clients. Web and Mac now use [Library Spaces](library-pages.md) instead. The board is a fixed application view over saved items and exact note versions. An interactive account session is required for every endpoint.

- `GET /panels` returns `{panels,settings,pending}`. `POST /panels` creates a board from `{title,kind}` with `kind` set to `board` or `bugs`. A workspace can have 24 legacy boards.
- `GET /panels/:id` returns one board, up to 100 recently updated items, and up to 12 sources and 12 status events per item. Each source identifies the original record, version and exact quote. Trash hides derived content until restore. Permanent original expiry clears the affected titles and item evidence.
- `POST /panels/:id/items` accepts `{title,text}`, saves the original in Notes and links it to the new item in the same transaction. `PATCH /panels/:id/items/:item_id` accepts `{status,expected_revision}` and records the owner-confirmed change. The statuses are `open`, `working`, `verify`, `done` and `archived`. An archived item can be restored by setting one of the active statuses. Send a stable `Idempotency-Key` for these mutations and board creation.
- `PUT /panels/settings` accepts `{enabled,disclosure_version}`. Automatic organization starts off and requires current AI processing consent and a separate opt-in through the legacy board settings endpoint. Opting in admits new interactive captures with eligible original text through Notes and Library. Imports, earlier notes, API-token captures and derived transcripts are outside this path. A durable worker starts after the note transaction and checks for retryable jobs each minute for up to 24 hours after capture. Turning automatic organization off clears pending jobs.
- Classification sends a bounded excerpt and owned Space and item labels to the configured AI provider. A validated outcome can create a board, add an item, attach a follow-up, or leave the note alone. It can suggest a status for an item, with the exact source quote beside the suggestion. Applying a status requires an owner action.

## Shared Library

[Private Library Pages](library-pages.md) use the independent `library_pages` capability and explicit page access grants.

The `shared_library` capability advertises a private account-wide Library. Interactive text captures can use `POST /library/captures` with the existing record input and a stable `Idempotency-Key`. The saved record is returned immediately with a separate `organization.status`. `GET /library/settings` reports the organizer's provider, availability, AI permission and disclosure version in `organization`. Organization starts off. To enable it, an owner with current AI processing consent sends `PATCH /library/settings` with `{enabled:true,disclosure_version}`. Owners can separately enable recall of organized entries in built-in Agent replies with `agent_read_enabled`. Conversation-only Agents retain their tool-free mode. Imports and ordinary record saves do not enter the Library queue.

- `POST /library/search` filters objects and typed entries. `GET /library/entities/:id` pages through an object’s entries. `GET /library/records/:id/organization` reports actual preparation progress and related entries. `POST /library/recall` returns a bounded evidence pack with exact version and quote coordinates.
- `POST /library/changes` creates a version-bound correction or source exclusion proposal. `POST /library/changes/:id/confirm` requires an interactive owner and a stable request key. Read confirmed status through `GET /library/changes/:id`. Excluded originals remain available in the owner’s Notes and are removed from Agent search and evidence.
- API reads require both `records:read` and `library:read`. Capture requires both `records:write` and `library:write`. A token needs both read scopes as well to queue organization under the account's enrollment. Proposals require Library read access plus `library:write`.

Films, people and books use the same tools and source shape. Tormie's background organizer receives a bounded excerpt of the exact saved version through the account's configured model provider. It may return zero entries. The service verifies exact quotes and supported fields before publishing derived entries. Disabling organization or revoking AI processing cancels pending work. Upgrading from local recognition does not enroll accounts or dispatch earlier queued text to the provider.

## Conversation, AI and bounded context

- `GET /conversations` -> `{ "conversations": [{ "id": "uuid", "title": "With Tormie", "updated_at": "ISO" }] }`.
- `POST /conversations`: `{ "title": "optional" }` -> `{ "conversation": { ... } }`.
- `GET /messages?conversation_id=uuid&limit=60&cursor=opaque` -> `{ "messages": [{ "id": "uuid", "conversation_id": "uuid", "role": "user|assistant", "text": "...", "sources": [{ "record_id": "uuid", "version": 1, "quote": "snapshot" }], "created_at": "ISO", "status": "complete|pending|failed" }], "next_cursor": null }`. Chronological items within a page; cursor paginates older messages.
  Interactive session pages include `server_time` (ISO 8601). Desktop uses elapsed time from a fresh response to position unsent rows without trusting the device wall clock. Cached responses cannot calibrate this clock. The local ordering hint never enters the request body. Saved messages follow the service cursor order. New writes in a conversation advance `created_at` by at least one millisecond to keep tied writes in acceptance order. A replay keeps the original ID and timestamp.
  With `capabilities.message_context`, optional `around=message-uuid` locates a bounded page around a message in that owned conversation and echoes `around_message`. It cannot be combined with `cursor`. This restores an old result's context without scanning all conversation history; existing scope and source redaction still apply.
- `POST /messages`: `{ "id": "optional-uuid", "conversation_id": "optional; primary conversation is default", "text": "...", "sources": [], "request_ai": true }` -> `{ "message": { ... }, "run": { "id": "uuid", "status": "pending|not_requested" } }`. Durable user message is acknowledged before model completion.

On services advertising `reference_day_context`, a cloud AI message with a selected note reference accepts `reference_day: {"date":"YYYY-MM-DD","timezone":"IANA timezone"}`. iOS sets it when the sender enables **Include today's notes** on the referenced draft. It freezes the device-local day when the person sends and retains that day across delivery retries. When both the capture-date and exact-read tools are granted in the current Agent scope, the service reads a bounded set of that day's eligible originals before the first model request. The tool receipts identify the exact date bounds, read versions and available excerpts. Later model requests reuse the saved answer only when the person explicitly quotes it and its evidence is still authorized. Agent Space resolves through the saved conversation binding and current authorization.

When `note_create_review` is advertised, interactive cloud chat clients that implement an editable review can send `note_create_review: true`. The `tormie_create_note` tool submits a draft with up to 16 KiB of UTF-8 text and pauses the run. The tool decision endpoint accepts `{ "approved": true, "confirmation": { "type": "note_create", "text": "exact reviewed wording" } }` or `{ "approved": false }`. The approval commits one owned original and its decision receipt together. The service completes the run without another model request. Exact retries can return the completed receipt after the owner signs in again. A later decision to save different text for that same reviewed proposal receives a conflict.
  Services advertising `continuous_chat` accept `accept_while_replying: true` on new messages. Each message is saved immediately with its own idempotency key. Cloud and Mac replies follow admission order in the same conversation and use that turn's pinned context. Existing requests without the flag retain their admission behavior.
- `GET /runs/:id` -> `{ "run": { "id": "uuid", "status": "pending|running|complete|failed|cancelled", "error": null, "message_id": null, "metrics": {} } }`.
- `POST /runs/:id/cancel` stops the owned active attempt. The execution lease must still be current before a partial or final result can be published.
- With `conversation_run_retry` enabled, an interactive session can `POST /runs/:id/retry` for an owned conversation run with `can_retry: true`. The response is `202` with one successor per predecessor, including on receipt replay. The successor keeps `conversation_id`, `trigger_message_id`, the original responder and sources, and sets `retry_of`. An expired source or revised discussion context requires review. Previously claimed Mac work and known or uncertain dispatched effects require inspection before another request.

- `GET /record-activity?ids=uuid,uuid`: interactive sessions only, advertised by `capabilities.record_activity`. Accepts 1–50 owned, non-deleted record IDs and returns at most 100 related runs, active first and recent first within each group. Each activity contains `agent_name`, the public `run`, immutable `{record_id, version}` source pointers and an optional saved assistant `message`. Ordinary records return no activity. This read restores pending/failed states and saved result links; it never dispatches a model or grants additional API-token read scopes.
- `POST /records/:id/feedback`: intentional request for brief AI expression based on this exact record -> `{ "run": { ... } }`.
  A capture explicitly saved with feedback can send `trigger: "note.created"` and its saved `expected_version`. Version 1 is the creation default. Redeliveries return the same run for the owned note and selected Agent even when their transport keys differ. Keep each delivery's `Idempotency-Key` and payload stable. A separate manual request or a confirmed retry uses the ordinary feedback contract.
  An optional positive-integer `expected_version` refuses a changed original with 409 before creating a run. The expected version is part of the idempotent payload; replay of an acknowledged request returns its original receipt even if the record later changes. Clients without this field retain their existing behavior.
- `POST /voice/transcribe`: binary audio with `Content-Type` and `X-Filename`; original audio is retained as an asset. -> `{ "asset": { ... }, "transcript": { "text": "...", "provider": "...", "derived": true } }`; transcript does not replace original media.
- `POST /agent/run`: `{ "conversation_id": "...", "text": "...", "sources": [] }` -> same durable message/run shape. No arbitrary tool execution, external messages or shell commands.
- With `note_research_sessions`, create a Tormie topic with `POST /conversations`. Send its `conversation_id`, `note_research: true`, and `note_research_session: true` to `POST /messages` with an interactive session and the chat-tools header. The run uses earlier turns from this topic and read-only Notes tools. Wait for its reply before sending a follow-up. Read the topic and its exact citations with `GET /messages?conversation_id=…`.
- With `message_only_chat`, `POST /messages/message-only` sends plain text to the account's hosted Tormie Main conversation. Supply `conversation_id`, `text`, a stable `Idempotency-Key`, and optional `id` and `accept_while_replying`. The provider receives the current text and standard reply instructions. Notes, attachments, replies, prior turns, personal workspace context and tools are excluded. Acknowledgements contain `run.context_mode: "message_only"`. This endpoint is exclusive to this send intent, including offline retries.
- `GET /sync?cursor=0&limit=100`: `{ "changes": [{ "seq": 1, "entity": "record|message|conversation|run", "id": "uuid", "operation": "upsert|delete", "data": {} }], "cursor": "decimal-string", "has_more": false, "server_time": "ISO" }`. Per-user monotonic cursor. Polling is supported; events are invalidation hints and clients can refetch pages. Read the current streamed reply with `GET /runs/:id`. The sync feed carries run state changes and one committed assistant message rather than every streamed prefix. A cursor advances only after successful local apply.

All messages are retained. Context compilation supplies system rules, a bounded summary, recent complete turns and explicitly selected immutable source snapshots. Summaries retain message-range/source pointers and are derived, never user-authored messages. Model context limits, output reserve and prompt character/token budget are enforced before provider calls. No test may claim provider context coverage using fixture-only calls.

## Agent tokens

`POST /tokens`: `{ "name": "...", "scopes": ["records:read", "records:write", "messages:read", "messages:write", "agent:run"], "expires_in_days": 30 }` -> `{ "token": "shown-once", "id": "24-hex-characters", "scopes": [], "created_at": "ISO", "expires_at": "ISO" }`. Tokens are hashed at rest. `GET /tokens` lists metadata only. `DELETE /tokens/:id` revokes. Narrow scopes default to read only. Administrative/session/token-management operations are not available through MCP tokens.

`/config.capabilities.cli_knowledge_read` advertises dedicated CLI Beta grants. Issue one from an interactive session with `scopes: ["knowledge:read"]` and the expected owner UUID in `X-Tormie-User-ID`. This scope must be the token's sole scope. It permits `GET /auth/session`, `GET /config`, and the `tormie_notes_search` and `tormie_notes_read` operations on `POST /card-tools/call`. The two reads require the same owner UUID, the exact shared card schema, and a live bearer token. The server applies Library source exclusions and supplies exact text-layer references and continuations. This grant omits attachment metadata and denies binary access, general record reads, writes, model dispatch and other tools.

### Developer access

`tormie auth login` requests `records:read` by default. Note access alone cannot start a chat. On macOS, `tormie auth connect --access chat` links a separate grant to the same signed-in Mac account. It includes `messages:read`, `messages:write`, `agent:run`, `records:read` and `space:read`. It does not grant note writes.

The signed-in workspace can use `GET /tokens?history=1`. The response contains `tokens` (including expired grants) and `revoked` (with `revoked_at`). Both arrays contain only the short grant ID, name, scopes, creation and expiration timestamps, and nullable `last_used_at`. Last use records authentication, including status checks, at most once per minute. A null timestamp means usage has not been recorded. Device approval appears after the terminal claims its grant. Revocations are recorded from the service upgrade onward. Deleting the account removes its history.

## Reviewed note requests from external clients

`/config.capabilities.external_note_actions` advertises this contract. Issue a
scoped API token with `notes:propose`; updates additionally require `records:read`
and honor Agent source exclusions. The grant only submits proposals.

- `POST /note-action-requests` accepts `{action:"create",text}` or
  `{action:"update",record_id,expected_version,text}`, a stable
  `Idempotency-Key`, and the expected `X-Tormie-User-ID`. Both actions accept
  nonempty original text up to 16 KiB. The same key and payload return the same
  request. The response reports `awaiting_review` and a Tormie review URL.
  Proposals expire after 24 hours.
- `GET /note-action-requests/:id` returns status and, once saved, the exact
  record ID, version and link. Only the original API token can read a request
  through token authentication. The same token can recover a lost submission
  acknowledgement with `GET /note-action-requests/by-key?key=…`. A signed-in owner can also read the proposed
  text and the current original when reviewing.
- `GET /note-action-requests/:id/review` opens the authenticated Tormie review.
  The owner can inspect the destination account, edit the proposed wording,
  save or decline. `POST /note-action-requests/:id/decision` takes
  `{decision:"approve",text}` or `{decision:"reject"}` and requires an
  interactive account session and expected owner header. The save commits one
  original version and its receipt together. A stale version or revoked
  requester prevents a new save. Replaying the same decision returns its
  receipt.

`POST /tokens` with `{purpose:"agentroom",name,expires_in_days}` creates a
dedicated conversation and returns its `conversation_id` with a scoped token.
The credential can run Tormie and read replies within that conversation, read
the connector profile, and submit or read its own reviewed note requests.
Other workspace conversations, direct record writes and account settings are
outside the credential's authority. The bound conversation is returned by
`GET /auth/session` when called with that token and the expected workspace ID.

The [AgentRoom connector](a2a-agentroom.md) maps the request to an A2A task so
the calling client can show approval and later read the original task receipt.

## Conversation originals and photo understanding (October 31 continuation)

This additive implementation is deployed on the owner-private service. `/config.capabilities.chat_media` identifies support for enriched exact-version sources; `vision` identifies the configured DeepSeek Flash image adapter. Existing clients and legacy sources remain readable. Native distribution is recorded separately in [the release record](testflight.md).

A source may include `purpose: reference|attachment`. The server derives `kind`, `coordinate`, `assets` and optional `viewing_asset` from the cited owned revision. Client-supplied asset metadata is ignored. `purpose: attachment` requires an actual original asset. Native conversation attachments are preserved records first, then exact-version message sources; selecting an original in a draft does not upload or send it.

The original record may retain `meta.viewing_copy: { asset_id, source_asset_id, derived: true }`. This is a separately stored, owner-validated viewing copy; it does not replace the original file. The native sender produces a bounded still preview (up to 1200 px, including supported HEIC input) and saves its upload checkpoint before creating the original record. A still viewing copy does not represent every frame of an animated image. Recovery excludes linked viewing copies from unattached uploads.

`POST /messages` / `/agent/run` accept `analyze_images: true` as explicit current-message consent. The default is false. Image understanding requires `agent:run`, `messages:read`, `messages:write` and source `records:read` scopes as before. Only `purpose: attachment` sources with an owned immutable `viewing_asset` are eligible; ordinary note references and historical images are excluded even when combined with new photos. Up to four images, 8 MiB each, are read with integrity checks; no authenticated/private URLs are sent to a provider. Inline model requests are separately bounded to 48 MiB. Only metadata, source pointers and image counts are persisted; image request bytes remain ephemeral. The adapter uses the existing configured DeepSeek Flash model, not an automatic provider/model fallback.

Desktop clients on services advertising `capabilities.image_tools` send
`image_tools: true` for interactive questions with photos. This requires
current AI consent, a signed-in session and the chat tools header. The Agent
receives turn-local `image_paths` for the exact discussion anchor and current
attachments. One `tormie_read_images` call selects up to four distinct paths.
The server validates ownership, version and integrity before supplying pixels
to the next model request. No file paths, bearer URLs or image bytes enter
the tool ledger. Saving, importing and attachment-only delivery do not invoke
this tool. Direct image flags and on-demand mode are mutually exclusive.

Services advertising `capabilities.card_vision` accept `analyze_card_images: true`
on an AI send to a card discussion. This separate consent includes photos
from the exact saved card version. Current message attachments use their own
consent. The same four-image total applies across the
card and explicit attachments. A supported saved card image up to 30 MiB can
use a bounded viewing preview if the provider format or 8 MiB inline limit
requires one. The saved original remains unchanged. Card discussions also send
the selected version's capture time. Services advertising
`capabilities.card_text_layers` accept `include_card_text_layers: true` to send
the other saved text layer alongside the selected caption or transcript. A
later send that selects only one layer excludes the other layer and any
earlier content that depends on it from the model context.
When the full quoted text does not fit the model budget, the source is marked
truncated.

Raw originals with no caption or transcript can be sent without an AI run. Audio transcription remains an explicit `/voice/transcribe` action. Its result is a derived, unreviewed source body alongside preserved original audio; it never silently replaces typed message text. A captionless voice message receives a generated context carrier referring to that derived snapshot, not a fabricated human-authored message in storage. Native sends freeze original-creation and message request bodies before their first request so retries survive lost acknowledgements without duplicate records/messages or repeated transcription.

## Product feedback

`POST /feedback` accepts `action: feedback_draft|feedback_file|feedback_check` through the same account/identity protections. This product feedback pipeline is separate from `/records/:id/feedback`, which requests a brief AI response to a record. See [the complete feedback contract](feedback.md) for exact confirmation, public-summary validation, local context, dedupe, rate limits, configuration and execution boundaries. API token scopes are `feedback:read` and `feedback:write`; source-linked operations additionally need `records:read`.

## Agent spaces and task provenance

`GET/POST /agents`, `GET /agents/:id`, `GET /agents/:id/conversation`, `GET/PUT /agents/:id/space`, immutable `/space/versions/:version`, and `/agents/:id/tasks` use the same owned Agent module. Existing `/agent-space` and task aliases resolve to Tormie. Identity, space and task administration require interactive sessions. Space writes use expected versions and durable request identities; task creation remains paused even if an input requests `enabled: true`. Enable, manual Run now and cancellation are explicit actions. Schedules retain bounded execution, per-task active-run exclusion, explicit time zones and missed-occurrence skipping.

When `capabilities.memory_history` is true, an owner session can inspect a reply's `memory_manifest` through `GET /messages/:id/memory`, then open `GET /agents/:agent/space/memory/:item` for an account Space. The second endpoint returns the current Space `version`, the current item or null, and up to 20 item changes newest first. Each change carries its Space version, timestamp and item or null after removal. Continue with `?before=<next_before>`. An item's `revision` hashes its wording and source references. A past version is evidence of earlier wording, never permission to reuse it.

`PATCH /agents/:agent/space/memory/:item` requires an owner session, an Idempotency-Key, `expected_version` and `expected_revision`. Send `action: "correct"` with nonempty `text` or `action: "forget"` without replacement data. Stale edits return 409. Corrections preserve references and enabled state. Forget removes the item from current recall while retaining historical evidence. The response identifies the item, action and resulting Space version. The owner can inspect the same edit on another signed-in client.

Including saved Agent context requires `space:read`; source-bearing context also requires `records:read`. Task output and run-result access require `messages:read`, including when the frozen space is unsaved version zero. Skills are instruction text; adding them does not grant external tool or messaging authority.

Assistant messages and runs may contain `agent_id`, `space_version` and `memory_sources`. The last is an array of exact immutable `SourceReference` snapshots for curated Memory actually admitted to that run's model context. It remains distinct from user-selected `sources`. Readers without the required space/source scopes receive `memory_sources: []` and `memory_sources_redacted: true`. Message provenance is preserved in persistence, pagination and synchronization; source deletion invalidates dependent future context.

`GET /messages` now includes its resolved top-level `conversation_id`, including empty pages. Omitting a conversation always selects the existing primary conversation. Account-wide `/sync` still includes other owned Agents' conversations: a client displaying only Tormie's default chat must filter messages by that primary ID while advancing the shared cursor. Clients interoperating with older responses can infer it from a populated primary page; they must not infer it from an arbitrary sync event.

## Native CLI device sign-in

The `cli_device_login` capability exposes a scoped terminal grant through an interactive Web approval. The CLI generates a random API bearer and commits to its SHA-256 hash at start. The Web browser authorizes the human code without receiving the bearer or the separate polling code.

- `POST /auth/cli/device/start` with `{access,token_hash,expected_email?}` starts a ten-minute challenge. The response contains `device_code`, `user_code`, `expires_at` and `interval_seconds`. Read grants allow `records:read`. Write grants also allow `records:write`.
- `POST /auth/cli/device/inspect` and `POST /auth/cli/device/approve` accept `{user_code}` from an interactive, identity-bound session. Inspect returns the requested access and scopes. Approval binds the grant to the displayed account. A device expectation mismatch has its own `cli_device_account_mismatch` response.
- `POST /auth/cli/device/poll` accepts `{device_code,token}`. A valid request reports pending or returns the exact approved account, scopes and expiry. A grant is issued once with a 30-day expiry. Repeated proof returns the same receipt while the grant remains live within the challenge window.
- `POST /auth/cli/device/cancel` uses the polling proof to cancel an unclaimed challenge. The CLI revokes its own issued API bearer through `POST /auth/logout`; browser session and pending sign-in links are independent.

## Native authored capture context

Native writing optionally supplies `meta.capture_context` with `format: "markdown"`, `writing_started_at`, `timezone`, and `locale`. Explicitly added iPhone places use `place: { city, district? }`. The district is optional. The iPhone displays the place alongside the record, and `text` contains the user's original writing. The coordinate fix used to look up a place is discarded after the request.

### Places

Services advertising `capabilities.note_places` support these interactive session routes. A note can have one **Recorded at** place (`captured`) and one **Mentioned in the note** place (`mentioned`). Saving or clearing an association leaves the capture metadata, body, media and record versions intact. Trashed notes do not appear in Places.

- `GET /places` returns `places` and up to 60 `unlocated` notes. Each place includes its linked note summaries. Use `record_id` to read only the links for a single owned note. A place can have null coordinates when the original capture contains only an unresolved area name. Existing notes carry through the precision of their original capture.
- `GET /places/search?q=...` matches confirmed names, public landmark aliases included in the service, and optional geographical context. Use `saved=1` for private saved places only. Use an owned `record_id` with an empty query to get first-party suggestions from that note. The service sends no upstream requests for these modes.
- `GET /places/search?q=...&discover=1` may send the typed place name to Photon and, when a match is missing, Wikidata. It does not send the note content, owner ID or coordinates. The service reports when discoveries are unavailable and keeps local matches in the response. `lang` can supply an input language.
- `PUT /records/:id/places` accepts `role` and `selection_token`. Use a token from the current search session to set the role, or `null` to remove it. Repeating the same selection has the same effect. The response is the updated Places collection. Clearing a capture association also hides the historic automatic map marker for that note.

Search results include the candidate's label, detail, aliases, stable ID, optional WGS84 coordinates, precision (`place` or `area`), category and an expiring session-bound selection token. An item can appear more than once in a place's note summaries when it has both roles. Ordinary interactive Notes search also finds saved places by alias.

The search adapter defaults to the low-volume public Photon endpoint and limits concurrent calls, pace and retries. Use `TORMIE_PHOTON_URL` to configure a dedicated Photon instance for a larger service, or set it to `off` to disable external discovery. Map tile requests from the clients use the map viewport. [Photon](https://github.com/komoot/photon) · [Wikidata API](https://www.wikidata.org/wiki/Wikidata:REST_API/Comparison/en)


Older iPhone clients and Web capture can supply a `location` snapshot containing `latitude`, `longitude`, `horizontal_accuracy_meters`, `captured_at`, `precision` (`full` or `reduced`) and `source: "device_one_shot"`. Existing location text remains in its original version. The original capture behavior is documented in [native writing](native-writing-2026-11-08.md).

The Mac Notes composer saves a manually entered place name or address as `meta.capture_context.place_text`. Choosing a search result stores its ID, label, geographic detail, aliases, precision and optional coordinates as `meta.capture_context.selected_place`. This snapshot can sync with the note after the search session ends and appears in Places as Recorded at. The original writing stays in `text`. A place added with the current-location control can include a `location` snapshot and a resolved `place` with a city and optional district.

Services advertising `note_capture_place_edits` accept `capture_place` on the version-checked `PATCH /records/:id` alongside text and original asset changes. Supply the same capture-place fields used by the new-note composer or `null` to clear them. The save replaces the recorded-at override, retains other capture metadata and any separately selected mentioned place, and preserves earlier versions. A scoped caller also needs `records:read`.

## Onboarding and connections (local October 31 continuation)

The later [chat-tool continuation](chat-mcp-tools-2026-10-31.md) adds `chat_tools`, `GET /agents/:agent/connection-presets`, `PUT /agents/:agent/connections/:id/policy` with `{enabled,auto_approved_tools}`, lazy `search_tools` discovery and durable Chat approvals. Interactive `POST /messages` requests opt into tool-capable chat with `X-Tormie-Chat-Tools: 1`; tokens cannot acquire this authority. `GET /runs/:id` exposes `tool_requests`; `GET /messages` includes all active tool-enabled runs plus up to 20 recent terminal runs for interactive clients. `POST /runs/:run/tools/:request/decision` accepts `{approved:boolean}` with Idempotency-Key. `awaiting_approval` is a suspended run state. Approval/denial never creates a fake human message. API-token sync pages redact raw tool events while preserving cursors. Operator-managed URLs use a separate exact-endpoint boundary; all user-supplied remote endpoints retain the public-HTTPS restrictions.

These additive local routes are advertised by `/config.capabilities.onboarding` and `mcp_connections`. All require interactive sessions except state-protected OAuth browser endpoints. Deployment is separate.

- `GET /onboarding` → `{onboarding:{version,status,step,first_record_id,updated_at}}`. Status is `active|completed|skipped`; step is `welcome|record|connections|finish`. New accounts start at version zero; a one-time migration establishes older accounts.
- `PUT /onboarding` with Idempotency-Key accepts `{expected_version,step?,status?,first_record_id?,restart?}`. Stale versions conflict; completed/skipped states are terminal. Completion requires an owned saved original, skipping does not. A separate `restart:true` update deliberately reopens the guide.
- `GET /agents/:agent/connections` → `{connections:[{id,name,url,status,auth_type,tools,updated_at,error?}]}`. `POST` with Idempotency-Key accepts `{name,url,auth:{type:'none'|'bearer'|'oauth',token?}}` → `{connection,authorization_url?}`. No secret is returned; connected requires actual permitted tool discovery.
- `POST /agents/:agent/connections/:id/connect` explicitly retries discovery/authorization. `DELETE /agents/:agent/connections/:id` disconnects, erases credentials and invalidates flows.
- `POST /agents/:agent/connections/:id/call` with Idempotency-Key accepts `{name,arguments,approved:true}` → `{result}`. Reusing an identity never dispatches a second remote call. An uncertain outcome requires external inspection rather than blind repetition.
- `GET /connections/oauth/start?state=...` and `/connections/oauth/callback` are one-use browser endpoints bound to the originating active session and a separate flow cookie. Open the returned service authorization URL unchanged; no permanent token appears in return URLs.

Connection setup and one approved tool call use separate budgets. `TORMIE_CONNECTION_TIMEOUT_MS` (default 10,000, 100–30,000) bounds address verification, connect, initialization and tool discovery. `TORMIE_CONNECTION_CALL_TIMEOUT_MS` (default 30,000, 100–120,000, never below the setup budget) bounds one approved call from the moment it is dispatched, so a slow remote tool is not cut off by the handshake it already used. A call that exceeds its own budget still reports an uncertain external outcome.

These outbound HTTPS MCP connections are distinct from Tormie's existing stdio server. See the [scope and verification record](onboarding-and-connections-2026-10-31.md).

## Account connection library and Gmail (November 11 implementation)

`/config.capabilities.shared_connections` advertises the account library. `GET /connections` returns credential-free `connections` plus `gmail.available`. `POST /connections` accepts generic MCP `{name,url,auth:{type,token?,client_id?,client_secret?}}` or `{preset_id:"gmail",name?}` and grants no Agent access. `POST /connections/:id/connect`, `PATCH /connections/:id` (expected generation plus replacement bearer token), and `DELETE /connections/:id` manage the shared account connection. Each public connection has a generation, discovered schemas/hashes and independent Agent grants/revisions. OAuth returns only a one-use service authorization URL; provider tokens are encrypted on the service.

`PUT /agents/:agent/connections/:id/policy` names `{enabled,tools,auto_approved_tools,expected_generation}`. A changed catalog conflicts with stale setup. Gmail send is never automatic. Legacy connection routes retain the original Agent's grant rather than expanding it to other Agents.

`POST /agents/:agent/connections/:id/calls` freezes `{name,arguments,sources?}` into a durable pending call; GET `/.../calls/:call` inspects it. POST `/.../calls/:call/decision` accepts `{approved,automatic?}` and executes only the stored request. Identities, sources, catalog and grant revisions are rechecked. Prepared calls are originating-session bound, expire after ten minutes and have terminal decline/expiry states. A claimed external dispatch cannot repeat after lost acknowledgement or restart. All routes require the owning live interactive session; existing scoped API tokens gain no administration or send authority.

Gmail tools are `gmail_search`, `gmail_read_thread`, `gmail_create_draft` and `gmail_send_message`. Compose arguments are complete plain-text messages rather than mutable draft ids. A trusted send review includes verified From, To/Cc/Bcc, full subject/body and reply context; unsupported attachments fail before dispatch. Cloud chat binds approval to its persisted tool request, while the Mac/Pi helper uses the shared prepared-call contract. [Setup and exact verification boundaries](shared-mcp-gmail-2026-11-11.md).

Gmail run and prepared-call requests include `review_digest`. An approved send decision additionally requires `confirmation:{type:"email_send",review_digest}` from a client displaying that exact trusted preview. Generic boolean approvals remain compatible for ordinary tools and fail closed for Gmail sending; older clients can complete mail review on the current Mac/Web surface. A terminal uncertain/dispatching receipt remains inspectable and cannot be forgotten as a successful empty result.

## Clickable record tags (local November 1 implementation)

This additive implementation is locally verified separately from private-service or native distribution. `/config.capabilities.record_tags` advertises the feature when deployed.

- `GET /records?tag=%23Work` intersects the existing text query and cursor pagination with an exact, case-sensitive tag or its `/` descendants. `#Work/Project` matches `#Work`; `#Workbook` and `#work` do not. Literal `%` and `_` are not wildcard operators. Empty `tag` keeps the ordinary feed; an invalid nonempty path returns `400 invalid_tag`.
- Responses include `tag_scope`, the applied canonical path or `null`. New clients require an exact echo on every scoped page, so an older service that ignores the parameter cannot be presented as a successful filter.
- `GET /tags` requires `records:read` and returns `{tags:[{path,name,parent,count,direct_count,implicit,last_used_at}],total,server_time}`. Counts deduplicate records across descendants. The nullable `last_used_at` field is the newest capture timestamp of a visible note with that exact tag. Implicit ancestors organize navigation and are never added to original source labels.
- Newly saved text contributes inline tags without changing the text. Text edits replace previous inline labels, retain metadata-only labels and tolerate old clients resending an unchanged tags array. A tags-only PATCH replaces metadata labels while retaining the existing inline taxonomy. Parsing does not consult another record's taxonomy during a write.
- Imported HTML/text/source tags and historical snapshots remain intact. Separate `record_tags` and `record_tag_indexed` tables provide a rebuildable current-record navigation index. Index markers include record and index versions, including indexed empty results. Startup backfills missing or outdated index entries without rewriting originals or revisions.
- Source paths retain case, Unicode and meaningful spaces; known full labels take precedence over generic token boundaries. URL query/fragment text remains inert. Stored and virtual parent paths round-trip through the same filter normalization.

Web and native tag links open a lightweight Records scope with Clear and text search. Native offline fallback is explicitly limited to matching cached records. Filtering itself never dispatches AI/ASR or imports a private archive. Full rename/delete/merge management and unused export-taxonomy import remain separate capabilities.

Delete/Restore acknowledgments carry `sync_seq`, the authoritative per-record mutation boundary in the service change stream. A successful Restore replay returns current content (possibly a newer version) and the latest record sequence. Clients keep owner-bound per-record sequence barriers across cache restoration and ignore earlier/equal record events while consuming the rest of a page normally. This prevents both in-flight pages and historical sync backlog from undoing a newer confirmed local action.


## Devices and recent sign-ins (November 12)

`GET /auth/devices` requires an interactive session and the existing expected-account context. It returns `user_id`, `server_time`, `online_window_seconds: 120`, `history_days: 30`, `history_limit: 30`, `devices` (all valid interactive sessions, current first) and `recent_sign_ins` (the latest 30 successful sign-ins within 30 days). API tokens are excluded and cannot access this endpoint. Responses are private/no-store.

Each entry contains an opaque random UUID `id`, `client`, `platform`, nullable `browser`, `sign_in_method`, original `created_at`, nullable `last_seen_at`, `ended_at`, `expires_at`, `status` and `current`. Status is `online`, `offline`, `unknown`, `signed_out` or `expired`. Online is recent authenticated communication, including background sync, rather than a physical-device reachability guarantee. A separate browser/app login is a separate session. No IP/location or hardware fingerprint is returned.

`DELETE /auth/devices/:id` revokes one owned other session. It is safe to retry, returns 404 for an unknown/other-account ID and 409 for the current device; use the existing local sign-out for that device. `POST /auth/devices/sign-out-others` returns `{ok:true,revoked:number}` and keeps the caller's session. Both require interactive authority, preserve owner-bound local originals and never revoke API tokens.

First-party clients send `X-Tormie-Client: macos|ios|ipados`; browser labels are inferred from a bounded user agent. These labels are hints, not authentication. Legacy details remain unknown until observed. Credential refresh preserves the metadata ID and original sign-in time. See [implementation and verification](devices-2026-11-12.md).

## Remote Mac conversations

The November 12 continuity extension advertises `shared_agent_conversation`, `remote_agent_settings`, `note_eval` and `note_grounding`. Authenticated `GET /conversation` returns `{conversation}` for the existing shared primary. Its explicit `conversation_id` permits another owned responder while legacy `agents/:id/conversation` routes keep their separate histories. Assistant messages include optional `agent_id`/`agent_name`; runs include an optional `grounding` receipt.

Remote Space GET returns its acknowledged safe projection and runtime `editable_fields`. PUT returns a `pending_update`; queued/applying edits are HTTP 202 until the exact Mac revision is confirmed. Hosts use POST `agent-hosts/:host/settings/claim` and `settings/:command/result` under their enrolling session. Scoped remote note tools use POST `agent-hosts/:host/chats/:task/tools/discover` and `/call`, with `lease_id` and a stable call identity. Legacy tasks retain their earlier conversation-only behavior. See [the extension and its verification boundaries](agent-continuity-2026-11-12.md).

Interactive `GET /conversation-agents` combines editable account Agents with same-account registered Mac contacts. Mac entries have a stable UUID, `location: "mac"`, `host_name`, `status` and `last_seen_at`. Known Mac entries include the registered `kind` (`pi`, `codex` or `claude`) for portraits, including when offline. `/agents` remains the cloud configuration directory. Existing `/agents/:id/conversation`, `/messages` and `/runs/:id` routes carry shared remote histories and terminal replies. Remote sending requires `request_ai:true`, bounded text and explicit text quotes; media analysis and attachment forwarding are rejected.

Host registration accepts a durable `installation_id` distinct from its session-bound `host_id`. `POST /agent-hosts/:id/chats/claim` leases one admitted remote turn; `POST /agent-hosts/:id/chats/:task/result` confirms its bounded outcome. Heartbeats include stop requests from either task ledger. Rebinding the same installation preserves contact identity and retains unresolved execution slots until their old leases are drained. A late or invalidated outcome can acknowledge stopping without inserting a reply. See [implementation and delivery](mobile-local-agents-2026-11-12.md).

### Account connection catalogue

`GET /api/v1/connection-catalog` returns `{ "presets": [...] }` to an interactive workspace session. The order is curated on the service. Each entry includes a category, icon, short mark, description, access summary, recommendation flag, and a flow (`browser`, `public`, `credential`, or `managed`). Availability reflects configuration; the response contains setup metadata only. Post the preset ID to `/api/v1/connections` to use its configured endpoint. Browser flows return a same-service authorization link. Existing Context7 connections and explicit Bearer requests keep the key-based endpoint. The Agent-scoped preset route continues to list services supported by the legacy Agent creation route.

## Unified Connections and Skills

The `unified_capabilities` configuration flag gates the account setup editor. These administration routes require an interactive owner session; API tokens cannot manage setup or read portable Skill packages.

- `GET /capability-library` returns credential-free connection catalogs, immutable Skill metadata, reference links, canonical account/Mac Agent contacts and migration inventory.
- `GET/PATCH /workspace-setup` reads/saves `{revision, setup}`. PATCH requires `expected_revision`, the complete reviewed `setup` and an `Idempotency-Key` bound to that exact payload.
- `GET/PATCH /agents/:id/capabilities` reads/saves inheritance (`workspace`), an explicit override (`custom`) or `none`. PATCH requires the Agent `expected_revision`; choosing workspace also requires the reviewed `expected_workspace_revision`. Existing Agents remain Custom until deliberately changed. A stable key retries the same mutation without duplicating it.
- `POST /agents/:id/capabilities/validate` validates a trusted frozen invocation manifest against live authority.
- `GET/POST /skills`, `GET/PATCH /skills/:id`, `GET /skills/:id?version=N` manage immutable versions. Updates require `expected_version`. Create/update/import receipts never select a Skill or grant tools.
- `POST /skills/:id/read` is the bounded administrative package reader. `POST /agents/:id/skills/read` additionally requires exact selected `{id,version,hash,path?,offset?,limit?}` and the invocation manifest. Paths are validated package-relative UTF-8 resource identifiers.
- `GET /capability-migrations`, `POST /capability-migrations/skills` and `/links` inventory/import reviewed legacy data with exact source hashes and retry receipts. Imports preserve the old version and do not automatically select the copy.

A setup contains `connections`, exact-version `skills` and passive `links`. Every nonempty connection selection supplies a complete reviewed `schemaHashes` map. Automatic calls are an explicit subset; collection saves and Gmail sends retain exact-action review. Empty/conversation-only setup grants no tools. Reference links are not browsing authority. Skills with missing resources, tool dependencies or a required script runner remain unavailable.

Host-local selections additionally require `allowHostLocal`, `catalogHash`, `hostCatalogHash` and `hostCatalogRevision`. Only the canonical Agent on the matching live Mac may use them, intersected with independently reviewed local permissions and exact schema hashes. Catalog publication sends names/hashes, never local endpoints, schema bodies or secrets. Cloud/other-device execution reports the unavailable reason. The Mac supplies schemas only within its isolated invocation.

The existing leased `/agent-hosts/:host/chats/:task/tools/{discover,call}` transport carries selected account tools, history and Skills. A host-local call persists an exact review, issues one dispatch nonce and requires a live `dispatch-check` after local discovery immediately before the physical request. `dispatch-result` records the same nonce/arguments/outcome; `receipt_only` recovery acknowledges immutable receipts without exposing evidence, restoring a model or permitting another effect. Confirmed tool errors are not successful grounding. Lost external responses remain uncertain and are never automatically dispatched again.

See [the implementation and verification record](unified-capabilities-2026-11-13.md) for adapter guarantees and executed platform checks.

## Adding from a link and finding references while writing (December 9 implementation)

`POST /link-import/preview` accepts exactly `{ "url": "https://…", "kind"?: "auto"|"reference"|"skill"|"mcp" }` from an interactive owner session and stores nothing. It returns `{ "preview": … }`:

- `reference` — `{kind, url, label, host}` for an ordinary page.
- `skill` — a public GitHub `SKILL.md` blob or raw URL. The response carries `source {url, commit, path, repository, content_hash}`, the exact `text` that would be saved, `name`, `description`, `bytes`, `issues` and the `missing` dependencies (`not_included`, `runner_unavailable`). The commit comes from the repository's public ref advertisement, with the commits API as the fallback; the file is always re-read at that commit, from its raw URL or, when that host cannot be read, from the contents API at the same commit, and `source.url` and the saved `provenance.url` record the address the bytes actually came from. A source that cannot be reached at all returns `link_import_unavailable` with status 502.
- `mcp` — `{kind, url, tools}` from an unauthenticated discovery against the address. No credential is sent or accepted.

`POST /skills/import` requires an `Idempotency-Key` and `{url, commit, content_hash, name?, description?}`. It re-reads the pinned source, refuses a changed content hash (`skill_source_changed`) and credential-like text, and saves an immutable Skill version whose `provenance {url, commit, content_hash}` is returned by `GET /skills` and `GET /skills/:id`. A hand-edited version carries no provenance.

`POST /connections/preview` accepts `{url}` and returns `{preview:{url, tools}}` without creating a connection.

`POST /writing/references` accepts exactly `{repository: "owner/name", draft, agent_id?, connection_id?}` from an interactive session. It resolves the Agent's live capability manifest and calls at most one external tool: a granted repository documentation tool (`read_wiki_structure`, `read_wiki_contents`) with `{repoName}` only, or the named query `list_project_references(project, limit)` of a granted read-only SQL source. A supplied `connection_id` narrows both choices to that one connection. The draft never reaches an external tool; it is combined with the returned material by the account's configured model, which returns two or three leads. Only links the service itself produced are attached to a lead: for a repository documentation tool that means the connection's endpoint must be DeepWiki, which publishes one page per repository; any other documentation service returns an empty `sources` and leads without links, and its receipt names the connection and tool that supplied the material. The response is `{repository, agent_id, source_kind, receipts[], sources[], skills[], skills_unavailable[], skills_not_read[], material_chars, available, reason?, leads[]}`; one search reads at most three ready Skills, and any further selected Skill is named in `skills_not_read`; each receipt is readable through `GET /agents/:id/connections/:connectionId/calls/:callId`. An MCP response marked as an error retains its receipt and returns `reference_source_unavailable` without sending the draft to the model. The service checks AI consent again before model dispatch. Link previews and imports share a 30-per-minute account limit. Writing reference requests have a separate 30-per-minute account limit.

`GET/POST /sql-sources` and `DELETE /sql-sources/:id` manage named-query sources. A source is an absolute path to a separate SQLite file opened read-only; this service's own store, relative paths and files above 256 MB are refused. SQL sources are disabled until the deployment sets `TORMIE_SQL_SOURCE_ROOTS` to a comma-separated list containing a usable folder. Use dedicated folders whose contents can be shared with accounts on the deployment. Each source must resolve inside one of those folders. Every query revalidates the saved path and refuses files that no longer resolve to the same allowed location. A search whose origin this service would refuse returns `invalid_origin` before any call and writes no receipt. The statement is fixed in the service, so a request carries only `project` and `limit`. Calls keep the same `connection_calls` receipt rows as remote calls. A source that cannot serve a read-only query returns `sql_source_unavailable` with the reason: the file is no longer at its saved path, it is not a SQLite database, it is locked by another process, or it uses WAL in a folder this service cannot write beside it. A database without the named query's table returns `sql_query_failed`.

## Temporary AI setup suggestions

`GET /config.capabilities.setup_suggestions` is true only when the service has a supported configured AI provider. `POST /setup-suggestions` accepts exactly `{ "goal": "explicit short goal", "agent_id": "owned Agent ID" }` from an interactive session with current AI processing consent. Goals allow normal multiline whitespace and at most 4,000 UTF-8 bytes.

The result is `{ "suggestion": { "summary": "...", "setup": { "connections": [], "skills": [], "links": [] }, "presets": [] } }`. Connections use current exact tool schema hashes and no newly automatic calls; note access is selected sources with collection saving off. Skill versions are immutable. Presets are supported, available services to connect separately, each with a short reason.

Only the goal and bounded app/tool/Skill names with opaque keys reach the configured provider. Note contents, conversation history, credentials, connection addresses, local paths and Skill bodies are excluded. Provider output is untrusted: unknown keys, extra fields, unavailable Skill dependencies, stale catalogs and incomplete output fail closed. The response never saves permissions, messages, runs or tool calls. The client separately merges the draft additively and uses the existing immutable review/apply endpoints.

One request per account, a 30-second provider deadline, a 32 KiB response cap, authenticated ownership readback and consent/catalog fences bound the request. Cancellation, consent revocation or a service shutdown retires the request. Failures offer retry or manual setup, without simulated success.

## Share card statistics

`GET /records/month-counts?days=…` requires an interactive session. Send 29–32 comma-separated Unix seconds for consecutive local midnights, including the first midnight of the following month. Each entry of `counts` covers one half-open interval and includes only the current account’s active notes by capture time, independent of tag and search filters. No note text or identifiers are returned.

`GET /records/share-stats` requires an interactive account session and expected-account context. It returns only `{total, first_captured_at, as_of}` for all owned non-trashed records, independent of search, tags and pagination. `first_captured_at` is null for an empty library and preserves imported capture chronology. No original bodies, IDs, email or attachment metadata are returned. API tokens cannot use this presentation endpoint. Responses are private/no-store. Clients compute inclusive calendar days in their current timezone using the frozen `as_of`; unavailable statistics never fall back to loaded-page counts.


### Mac Agent session renewal

A shared Mac chat claim includes the owning `conversation_id`. The Mac binds it to the signed-in workspace and selected responder. Each admitted task has its own execution lease and runtime ID. The conversation ID alone grants no access.

When tool discovery advertises `lease_check: true`, the same Mac may POST `/agent-hosts/:host/chats/:task/tools/check` with its existing `lease_id` and `runtime_id`. The service revalidates the host, task, policy and admitted evidence, returning only `{"valid":true}` on success. A denied or timed-out renewal ends execution. Clients use discovery for renewal only when the service did not advertise the check. No model prompt or tool call is retried by this check.
