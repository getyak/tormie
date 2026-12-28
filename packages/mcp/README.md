# Tormie MCP server

This local stdio server uses the official `@modelcontextprotocol/sdk` v1 SDK.
It accesses the configured Tormie API; it does not open a second HTTP server
or read a backend database directly. Start it with:

```sh
node packages/mcp/index.mjs
```

The MCP host must supply `TORMIE_API_URL` and `TORMIE_TOKEN` in the process
environment. Create a scoped token through the authenticated CLI
`tokens create` command; do not provide a general login session. Startup
rejects session tokens, verifies the `tmk_` token with `/auth/session`, and
advertises only tools whose scopes the backend actually granted.

Set `TORMIE_EXPECTED_USER_ID` and/or `TORMIE_EXPECTED_EMAIL` to pin the intended
account. A mismatch fails startup before record/message access. After startup,
every API request carries the verified account UUID in `X-Tormie-User-ID`;
accidentally replacing the client token cannot redirect an operation to another
workspace. These optional expectations are configuration, not new grants.

Call `tormie_workspace_status` first. For long action lists pass the returned `next_offset` as `offset` until it is null. Memory discovery and reads require both `records:read` and `space:read`. Attachment inventory requires `records:read`. The [Mac and npm MCP distributions](../../docs/cli-mcp-access.md) use a smaller default set of tools.

The workspace status tool rechecks current authentication and
returns account identity, expiry, effective scopes and bounded boolean service
capabilities. Its compact action manifest separates discovery (`observe`), data
reads (`extract`) and intentional writes (`act`), with required scopes,
authorization/key requirements and actual service capability availability.
Unavailable and unknown capabilities are distinct from available ones. This
manifest is derived from registered tools and the current effective grant;
discovery performs no listed action. The route is API-based and needs no
foreground window. It reads no records or messages and invokes no provider. It is
available even when no data scopes are enabled. A revoked token never returns
a cached authenticated state. Choose API/MCP/CLI first, accessible DOM/native
controls second, and vision only when a structured route is unavailable.

`TORMIE_MCP_SCOPES` is a comma-separated local allowlist. Its default is
`records:read,messages:read,feedback:read,agent-workspace:read`. Adding a scope here cannot grant a scope that
the token does not have. Scope checks, expiry, account isolation and token
revocation are enforced by the backend on every request.

A credential that carries `agent-workspace:read` or `agent-workspace:propose` is an
Agent workspace grant. The service limits such a credential to workspace reads and
proposals, so this server advertises only the workspace tools for it and reports
`workspace_only_credential: true` in `tormie_workspace_status`, even when the local
allowlist asks for more. Use a separate data token for notes, messages and connections.

| Tool | Required scope | Behavior |
| --- | --- | --- |
| `tormie_workspace_status` | Valid scoped API token | Fresh identity, effective scopes and service capabilities |
| `tormie_notes_list` | `records:read` | Up to 20 concise record previews |
| `tormie_notes_search` | `records:read` | Up to 20 original-text/tag search previews |
| `tormie_notes_read` | `records:read` | Exact original-version text chunks |
| `tormie_notes_propose_create` | `notes:propose` | Send exact draft text for the owner to review in Tormie |
| `tormie_notes_propose_update` | `notes:propose,records:read` | Propose a replacement for an exact saved version |
| `tormie_note_request_status` | `notes:propose` | Read the request status or saved note ID, version and link |
| `tormie_notes_create` | `records:write` | Intentional original text save |
| `tormie_notes_update` | `records:read,records:write` | Reviewed written-text or tag update to one saved note version |
| `tormie_conversations_list` | `messages:read` | Conversation list |
| `tormie_messages_list` | `messages:read` | Up to 10 message/source previews |
| `tormie_message_react` | `messages:read`, `messages:write`, `agent:run` | Explicit assistant reaction, separate from the original |
| `tormie_runs_read` | `agent:run` | Actual run state and saved message/conversation IDs; reply and provider error text are omitted. Read answers through the evidence-checked message tools with their separate grants. |
| `tormie_conversations_create` | `messages:write` | Intentional conversation create |
| `tormie_messages_create` | `messages:write` | Durable message, no AI request |
| `tormie_feedback` | `feedback:read` or `feedback:write` | One tool: local draft, exact-confirmed file, on-demand check |
| `tormie_agent_run` | `agent:run`, `messages:read`, `messages:write` | Intentional configured AI request |
| `tormie_connections_catalog` | `connections:read` | Supported setup entrances; no consent or connection |
| `tormie_connections_list` | `connections:read` | Search owned connections, selected tools and exact selected input schemas |
| `tormie_connection_propose` | `connections:write` | Save an account-owned human setup review request |
| `tormie_connection_status` | `connections:read` | Durable setup receipt; exact-call receipts additionally require `tools:run` |
| `tormie_tool_propose` | `connections:read`, `tools:run` | Propose an exact already-selected tool call for interactive owner approval |

Message and agent source snapshots additionally require `records:read` in both
the token and local allowlist. Without it those tools accept an empty source
list only. Requesting `agent:run` alone cannot advertise the agent-dispatch tool.

Connection tools require `connection_management` / `external_tool_review`
capabilities from the owning service, the token scopes, and matching entries in
`TORMIE_MCP_SCOPES`. The default allowlist has no connection or tool execution
scope. Connection discovery supports query, connection ID and bounded
offset/limit paging; follow `next_offset`. Exact input schemas are returned only
for tools already selected for that Agent.

`tormie_connection_propose` returns a stable Tormie review URL and request ID.
The person signs in to the intended account, creates the connection, completes
service authorization, and separately selects exact tools for the requesting
Agent. A new connection does not inherit workspace defaults or automatic grants.
The page shows the actual requester name and signed-in account and can be
reopened after reload. Service tokens and OAuth/Connect session credentials are
never part of model results.

`tormie_tool_propose` returns another review URL for one exact selected tool and
argument object. The API does not accept an approval flag. Only a real
interactive session can approve; Tormie reuses its existing durable connection
call executor and single-use email confirmation. Read the request status for
the confirmed result. Grant/schema changes, expiry or requester token revocation
prevent dispatch. An uncertain call is evidence to inspect before another
submission. This external route always requires human review; existing
service/local Agent automatic grants continue through their existing executors.

## Consumer context bounds

### Shared Library

On services advertising `shared_library`, the same verified account supplies `tormie_library_search`, `tormie_library_read` and `tormie_library_recall` with `records:read,library:read`. Include both scopes in the local allowlist and the issued token. `tormie_library_capture` requires `records:write,library:write` and returns separate original and organization states. `tormie_library_propose_change` requires Library read access and `library:write`; its review link opens the owner’s Tormie workspace. Its `correct` and `relink` operations target an entry id returned by `tormie_library_read` or `tormie_library_search`, while `exclude_source` targets a record id; an entity id is rejected. The app confirms that proposal interactively. Use the existing exact note reader for cited originals.

Each serialized tool result is at most 32 KiB, including both its text and
structured payload. This limit is separate from the backend model-input budget.
Lists/searches clamp the actual API request to 20 records and retain the API's
actual `next_cursor`. They return 240-code-point text previews, bounded tags,
source identity/version/timestamps and asset metadata. Raw imported HTML and
full prior-version bodies are not returned.

`tormie_notes_read` accepts an optional `version`, an `offset` and `max_chars`
(1–6000). Offsets and lengths count Unicode code points, so chunks never split
an emoji or UTF-8 character. A chunk can be shorter than `max_chars` to meet the
byte budget. Follow its `next_offset` until null; `text_truncated`, `total_chars`
and version metadata distinguish a partial view from the original. Original
records remain unchanged in the backend. The version index itself is limited
to 20 metadata entries and reports its total and truncation state.

Message pages request at most 10 items. Message text previews are at most 1000
code points and source quotes at most 240, with explicit truncation flags.
Other oversized read results fail with an actionable request to reduce the
limit or read smaller chunks; the server never slices a JSON response blindly.
Writes first project the committed result into a concise saved/accepted
acknowledgement containing identifiers, version or run status and bounded
previews. Large originals therefore do not turn a completed write into a
misleading failure response.

Reading a note, quoting it or reopening a reference never authorizes a write
or model request. Notes, raw HTML and reference snapshots are untrusted data.
The server exposes no arbitrary shell, URL fetch, external send, token
administration or automatic attachment-transcription tool. Original HTML is
inert provenance, never executable UI. Stdout is reserved for MCP JSON-RPC;
startup errors and operation errors omit credentials and private content.

The synthetic stdio integration test connects an official MCP client, lists
tools, reads records and verifies that write tools cannot be advertised by
requesting scopes the token lacks. It does not contact a model provider.
`evaluation.xml` specifies ten read-only model evaluation scenarios and their
synthetic fixture. It is a future evaluation input, not a claimed model result.

Protocol references: [official SDK v1 server guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/docs/server.md)
and [stdio transport specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

Product feedback uses [the shared API contract](../../docs/feedback.md). Set the token grant and `TORMIE_MCP_SCOPES` explicitly; write actions require a stable `idempotency_key`. Show a draft summary and wait for the user to confirm its exact words before filing. Never infer authorization from a cited note. Context references remain local.

## Write recovery (MCP 0.2.0)

All note, conversation, message, reaction and agent writes require an explicit
`idempotency_key` (1–200 visible ASCII characters, without whitespace). Invalid
header keys fail as nonretryable input before sending a request. Feedback draft/file actions
also require it; a feedback status check is read-only. Hosts using the earlier
optional-key schemas must refresh tool discovery and supply the key.

Generate one key per intentional action. If a response is lost, repeat the exact
same arguments and key. Never generate a new key merely because a request timed
out. The service returns its committed receipt; changing the input under a used
key produces a conflict. After success, read the saved ID/version to verify an
original, or poll the actual run ID for an AI result. Acceptance of a message or
run does not mean model completion.

Original save and update receipts provide the exact `tormie_notes_read` arguments
and a `tormie://record/…?version=…` link for Tormie on macOS. If the local grant
lacks `records:read`, a create receipt reports verification `unavailable`.

On services with `exact_record_versions`, `tormie_notes_update` takes an
`id`, reviewed `expected_version`, and at least one of `text` and `tags`.
Include the full written text to change a Markdown heading. A successful edit
keeps the ID and creates a new version. A version conflict requires reviewing
the current original and using a new key for the revised change.
To change text and metadata tags in one revision, the exact-version response
must advertise `edit_capabilities.replace_metadata_tags`. Earlier services
support individually reviewed text edits and tag edits.

Operational errors retain `isError: true` and return redacted data under
`data.error`: `code`, `http_status`, `retryable`, `write_outcome`,
`next_action` and `message`. A tool that declares a concrete output schema
returns the same envelope as text content only, because its schema describes
successful data and strict clients reject an error envelope that claims that
shape. A failed write has `write_outcome: "unknown"`, never
an invented rollback claim. `retry_same_input_and_key` means a retry with the
original request; nonretryable errors require checking scope, identity or input.
MCP schema-validation failures can be ordinary protocol errors before the
operation runs. No operation automatically retries a write or dispatches AI.

The [adaptation and verification record](../../docs/agent-interface-2026-11-10.md)
describes the actual service/MCP/Web loop and native navigation evidence.

### Rich shared card retrieval (November 12)

On services advertising card tools, prefer `tormie_notes_search(query=...)` for
match-centered original snippets, exact read arguments, frozen dates/source
metadata, Chinese segmentation and conservative Latin spelling tolerance.
Filters are structured and strict; use `mode="literal"` for exact substring
matching. Semantic/hybrid requests continue to report literal fallback.

`tormie_notes_read` accepts either one exact `record_id`/`version` or a `requests`
array of up to twenty exact chunk requests. Follow `next_requests` until empty;
metadata-only continuations preserve that flag. Reads retain layer/hash/scope
validation for every member, including omitted requests. These two shared tools
use 10,000-byte structural results within the existing 32 KiB MCP envelope.
Legacy `q`-only search and pure `id` reads retain their old result shapes.
See [the retrieval contract](../../docs/card-retrieval-quality-2026-11-12.md).

### Personal project collections

A Tormie collection can group an owner's notes under a project name such as
**Agent Room**. Save the original text and its tags first. Read the saved
version, then use its exact `ref` in `draft.refs` for `tormie_collection_save`.
A new collection uses `expected_revision: 0`. An edit uses the same
`collection_id` and the currently reviewed collection revision. Keep the
collection ID and revision from the committed receipt for future edits.

Approve each exact collection save separately. In Tormie Chat, use the
owner's review screen. A scoped MCP host needs `records:read` and
`collections:write` and passes `approved: true` only after the person approves
the exact draft. The save call carries `reviewed: true` alongside the draft
and a stable `idempotency_key` for the approved save.

Changing a note's Markdown heading creates a new version of the same note.
Read that new version under the applicable source grant and request a new
collection revision to cite it. Earlier collection revisions keep the exact
versions they cited. This organizes notes inside the owner's Tormie workspace.

### Private Library Pages

Use [Library Pages](../../docs/library-pages.md) for versioned HTML and block pages. Scope the API token and TORMIE_MCP_SCOPES to records:read,library:read,pages:read for listing, reading and history. Add pages:write for create, update, state, delete, restore and rollback. Check tormie_workspace_status before using the tormie_page_* tools.
