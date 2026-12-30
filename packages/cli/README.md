# Tormie CLI

This client uses the same account-scoped `/api/v1` API as Web, native and MCP.
Run `tormie help` after installation, or `npm run cli -- --help` from the source checkout. Set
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
or messages. With explicitly supplied credentials, pin a workspace UUID or
expected email. A mismatch is an error. API tokens report their granted scopes; interactive sessions report their session
policy with `effective_scopes: null`, rather than claiming an empty token grant.
For repeatable writes, pass `--idempotency-key KEY` and reuse the exact same
input/key after a lost response. CLI writes retain their earlier optional-key
behavior; the MCP interface requires callers to provide the key.

## Install with Tormie for Mac

The Mac package installs the app and adds `/usr/local/bin/tormie` to make
its bundled CLI available from a standard terminal. The bundled command runs
the Rust executable directly. Check the version and your shell's executable lookup before signing in.

```sh
tormie --version
tormie doctor --json
```

`--version` prints the CLI version. Doctor reports the CLI executable, the
first executable `tormie` on PATH and its resolved target. If an older command
takes priority, invoke `/usr/local/bin/tormie doctor --json` to inspect the
bundled installation directly. Both commands run offline without reading
account credentials.

Open the app and sign in before running
`tormie auth connect --expected-email ADDRESS`. The bundled CLI uses the
verified app it belongs to. A source CLI looks for a verified app in
`/Applications` and `~/Applications`. Use `auth connect --app PATH` to select
the intended copy explicitly when both are installed. For an ad-hoc developer
build, use that build's bundled CLI and specify its path explicitly.
The connection issues a separate, expiring read-only credential for the CLI.

## Connections and tool reviews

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
## Agent-native discovery and knowledge

Install into your own command directory with `npm run cli:install` (defaults to
`~/.local/bin`), or `npm run cli:install -- --bin-dir DIRECTORY`. The installer builds with Cargo and copies the CLI executable. Node is used by
the installer and the distinct MCP server. Existing unrelated commands are never
overwritten. This does not install credentials or grant account access.

The host supplies `TORMIE_API_URL` and a scoped `TORMIE_TOKEN` through protected
environment (or `--token-stdin`). Use a distinct token per external Agent. Public
production and a local/private workspace are separate realms; select the
intended origin explicitly. Pin `TORMIE_EXPECTED_USER_ID` and/or
`TORMIE_EXPECTED_EMAIL` for new knowledge operations. The existing Space endpoint additionally requires `records:read` alongside
`space:read` whenever any Memory retains source references, including disabled
or unavailable items. The CLI never broadens that grant automatically.

```sh
tormie help
tormie help memory
tormie help search
tormie schema read
tormie help --json
tormie agent guide
tormie agent status

tormie search --query "smaller experiment" --tag Work --limit 5
tormie search --query "工作" --since 2026-11-01T00:00:00+08:00 --until 2026-12-01T00:00:00+08:00
tormie read --input-stdin
tormie context get --query "smaller experiment" --include-memory --byte-budget 12000
tormie context build --input-stdin
tormie memory list
tormie memory search --query "experiment"
tormie memory read --input-stdin
```

`--input-stdin` reads one bounded JSON object, never a prompt. Pass a search
item's `read_args` to `read`; pass `{requests:[...exact read requests]}` for
batches; wrap a returned `next_requests` array in `{requests: next_requests}`. `context build` takes `{task,refs,byte_budget}` with actual exact source
refs. Convenience flags and JSON input cannot be mixed. Command schemas document
nested filters, modes, typed fields, bounds and optional batch inputs. Unknown
arguments fail before authentication. Data output remains compact JSON even on a TTY;
errors are JSON on stderr with `code`, `http_status`, `retryable` and `next_action`.
Invalid CLI input exits 2; operational failures exit 1. No TUI or model call is
started by knowledge retrieval. `help legacy` retains the older command reference.

`search`, `read`, `on-date`, `related`, `terms`, `stats`, `notes browse`, and
`context build` use the existing shared card tools. `--agent ID` narrows calls
through the selected owned Agent's saved tool policy; without it a scoped API
token uses its reviewed account read grant. An interactive session uses its
account library authority explicitly. Missing/changed service capabilities do
not silently fall back to older, weaker retrieval. New operations verify the
current identity and pin that UUID on every data request.

Follow `next_cursor` even on empty candidate pages. Exact reads return
`next_read` / `next_requests`; Memory reads return `next_offset` (Unicode code
points). Memory list/search return `read_args` including the required content
revision. Stale revisions/cursors require rediscovery. Only enabled Memory
with currently valid sources is projected; original inputs, transcripts and
interpretations remain separate. The CLI does not compile or write Memory.

`context get` retrieves one page by default (or up to `--pages` bounded pages, 1–5),
builds a transient exact-source excerpt pack and reports candidate
coverage/cursor plus omissions. At most 20 references are submitted to one
build; `search.refs_collected`, `search.refs_submitted`, `search.truncated_refs`,
`search.stop_reason` and `context.coverage` describe what was submitted and what
actually entered the pack. To recover omitted or truncated candidates, run
`tormie` with the returned `search.recovery.argv` array and pipe
`search.recovery.input` to stdin, setting `cursor` to the matching entry of
`search.recovery.cursors` when it is not null; replay every such page before
advancing `search.next_cursor`. When a tight byte budget omits the cursor list
(`search.recovery.cursor_replay: "walk_next_cursor"`), start from
`search.recovery.input` and follow each page's `next_cursor` up to
`search.pages_fetched` pages. If even the minimum recovery envelope cannot fit the requested `--byte-budget`, the CLI rejects with `output_budget_exceeded` before search or build calls; increase the budget or reduce the query or task size. Its argv pins the service origin and expected
account; its input retains the selected Agent policy. Keep the same protected
token environment and do not execute it by evaluating a shell string. Optional Memory is a
separate derived layer. The requested CLI total budget is 2–32 KiB (JSON bytes),
while the existing service caps its context tool at 4,000 bytes; increasing the
CLI envelope does not widen that service cap. Memory removed for budget reports
`truncated` and `restart_required`; inspect it separately instead of claiming
exhaustion. Search/read tool results retain their existing structural budgets.
Semantic/hybrid still reports lexical fallback, not embedding-based recall.

See [the portable Agent Skill](../../skills/tormie-cli/SKILL.md) for the full
search → exact read → context → cite workflow. Terminal-capable Tormie and
third-party Agents can use the installed CLI with their own grants. Cloud
Tormie Agents keep using equivalent service tools and admitted Space Memory;
installing a CLI does not give a cloud runtime a terminal.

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

## Hosted Harness in the terminal

Use `tormie agent status` to check advertised DSH support for built-in chat,
scoped terminal reads and interactive questions. Check `tormie runs read`
for actual run metrics, including the execution engine and DSH resume flag.
Normal chat and agent runs send the local IANA time zone when available.

With `chat --tools`, an API grant still allows only scoped reads. A signed-in
interactive session on a compatible service also shows live tasks and questions.
Enter `/answer #1` to select the first choice, `/answer #1,3` for a multi-select,
or `/answer Tuesday` for free text. Separate consecutive answers with `|`,
as in `/answer #2 | Tuesday`. Use `/skip` to skip the batch. Questions expire
after 60 seconds. Answers never approve a tool action.
