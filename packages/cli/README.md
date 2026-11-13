# Tormie CLI

This client uses the same account-scoped `/api/v1` API as Web, native and MCP.
Run `node packages/cli/index.mjs --help` from the repository root. Set
`TORMIE_API_URL` to the intended backend origin and `TORMIE_TOKEN` in the
process environment. A remote origin requires HTTPS. `--base-url` overrides
the origin; `--token-stdin` reads a bearer token without putting it in process
arguments or a credential file.

`auth login --email ADDRESS --password-stdin` verifies email/password
authentication without printing the returned session secret. To capture a
short-lived CLI session in a calling process, explicitly use `--token-stdout`.
Do not log its output. Password arguments are intentionally unsupported.

The client covers records, bounded search, conversations, durable messages,
run status, sync cursors and scoped agent tokens. Message creation defaults to
`request_ai: false`. `--request-ai` and `agent run` intentionally request the
configured model path. They do not give the backend permission to execute
arbitrary external tools, shell commands or messages.

`agent status --expected-user-id UUID --expected-email ADDRESS` verifies the
current workspace and reads bounded service capabilities without reading notes
or messages. Either expectation is optional and a mismatch is an error. API
tokens report their granted scopes; interactive sessions report their session
policy with `effective_scopes: null`, rather than claiming an empty token grant.
For repeatable writes, pass `--idempotency-key KEY` and reuse the exact same
input/key after a lost response. CLI writes retain their earlier optional-key
behavior; the MCP interface requires callers to provide the key.

Connection discovery is separate from record reading. `connections catalog`
and `connections list --agent-id ID --q TEXT` require `connections:read`.
Selected tools include their exact input schemas; follow `next_offset` using
`--offset` to inspect more tools. `connections propose --preset-id notion
--idempotency-key KEY` requires `connections:write` and returns a durable review
URL. Custom endpoints use `--name`, `--url` and `--auth-type`. Enter service
credentials only in the signed-in Tormie review page. A proposal never creates
a connection or Agent tool grant by itself.

`tools propose --connection-id UUID --name TOOL --arguments JSON
--idempotency-key KEY` requires both `connections:read` and `tools:run` and
accepts only a tool already selected for the chosen Agent. The account owner
reviews the exact arguments in their browser; scoped API tokens cannot approve
themselves. `connections status --id UUID` reads the saved status and confirmed
result, with `tools:run` additionally required for call receipts. Lost call
outcomes remain uncertain and are never automatically repeated. Default read
tokens do not receive these additional scopes.

## Import and export

`import flomo --input PATH` defaults to dry-run. It validates the complete ZIP
and reports only aggregate counts, hashes, date range and timezone. It never
prints note text, tags, source filenames or media references.

Add `--apply` to import into the authenticated account. The importer validates
the complete archive before any API write, stages media as content-addressed
files under ignored `.private/imports/`, uploads and verifies those bytes,
and writes batches of at most 100 records. Stable source IDs and source
hashes preserve identical duplicate notes as separate records and permit
safe retries. Exact original HTML is inert provenance in `meta.original_html`;
the derived plain text, original wall-clock timestamp, timezone, tags and
all referenced media metadata remain available separately. `Asia/Shanghai`
is an explicitly labeled timezone assumption, overridable with `--timezone`.
Import does not request AI feedback, ASR, or any external action.

The ZIP reader is Python standard library code. It incrementally decompresses
and parses UTF-8 HTML, bounds archive expansion and record complexity, rejects
path traversal, symlinks, conflicting ZIP paths and external/missing media,
and hashes media in chunks. No original filename is used as a staging path.

`export --output .private/exports/NEW-DIRECTORY` writes a private workspace
snapshot containing records and retained versions, conversations, messages,
verified original asset bytes and a count manifest. Unattached original uploads
retained after optional transcription failures are listed in
`unattached-assets.json` and included as verified asset bytes. Legacy string
references or incomplete asset hashes/sizes fail the export explicitly.
The output directory
must be new. A manifest is written only after all downloads pass hash and
size verification. This is an export artifact; automated restoration of an
arbitrary workspace export is not yet implemented.

## Agent harness

`harness` verifies signed-in read operations without exposing record text.
`harness --write` deliberately saves labeled synthetic records and a
conversation/message with an original-version reference. `--agent` also
dispatches a synthetic model request; it reports the run ID separately from
provider completion. It never treats a fixture response as proof of a real
provider result. Synthetic harness data is retained for inspection.

Run `node --test tests/importer.test.mjs tests/integration/agent-harness.test.mjs`
for synthetic ZIP, API-client, idempotent-import, export and MCP stdio contract
tests. Real gateway, provider and production acceptance are separate checks.
