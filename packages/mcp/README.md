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

`TORMIE_MCP_SCOPES` is a comma-separated local allowlist. Its default is
`records:read,messages:read,feedback:read`. Adding a scope here cannot grant a scope that
the token does not have. Scope checks, expiry, account isolation and token
revocation are enforced by the backend on every request.

| Tool | Required scope | Behavior |
| --- | --- | --- |
| `tormie_notes_list` | `records:read` | Up to 20 concise record previews |
| `tormie_notes_search` | `records:read` | Up to 20 original-text/tag search previews |
| `tormie_notes_read` | `records:read` | Exact original-version text chunks |
| `tormie_notes_create` | `records:write` | Intentional original text save |
| `tormie_conversations_list` | `messages:read` | Conversation list |
| `tormie_messages_list` | `messages:read` | Up to 10 message/source previews |
| `tormie_runs_read` | `agent:run` | Actual run state |
| `tormie_conversations_create` | `messages:write` | Intentional conversation create |
| `tormie_messages_create` | `messages:write` | Durable message, no AI request |
| `tormie_feedback` | `feedback:read` or `feedback:write` | One tool: local draft, exact-confirmed file, on-demand check |
| `tormie_agent_run` | `agent:run`, `messages:read`, `messages:write` | Intentional configured AI request |

Message and agent source snapshots additionally require `records:read` in both
the token and local allowlist. Without it those tools accept an empty source
list only. Requesting `agent:run` alone cannot advertise the agent-dispatch tool.

## Consumer context bounds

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
