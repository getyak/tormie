# Tormie CLI in Rust

The Mac application, local installer, and npm package use the same Rust executable. The command in the shell is `tormie`. Builds from source produce `tormie-native`; that name runs the same command set. CLI commands work without another Tormie binary. The separate stdio MCP server continues to use its own Node runtime.

```sh
cargo build --locked --release --manifest-path packages/cli-rs/Cargo.toml
npm run cli:install
tormie doctor --json
tormie help --json
tormie schema read
```

Use `tormie help FAMILY` to discover commands. Ordinary note reads and source-grounded search/read, Memory, Library and attachment operations use their existing service contracts. Conversations, sync, token administration, drafts for connection/tool reviews, flomo import and private export run in Rust as well. See [the full CLI guide](../cli/README.md).

Append `--help` at any depth, for example `tormie auth --help` or `tormie agent workspace files --help`. `tormie --help` groups commands by task. A missing subcommand, typo or invalid argument prints a short diagnostic on stderr and exits with code 2. Suggested corrections never run automatically. With `--json` or redirected stderr, the diagnostic is one JSON object with `schema_version: 1` and an `error` object; `next_action` names the matching help command. When the CLI can determine the gap from the saved grant, `scope_denied` errors also report `missing_scopes` and `granted_scopes` metadata without widening the grant; server-side denials may omit them. Set `TORMIE_TIMING=1` (exactly `1`) to write per-phase duration JSON lines to stderr without request content or credentials; failed phases are included. `ok` reports the transport/JSON sub-phase result, not final command success: capability checks or a missing result object can still fail afterwards.

Search and read capability metadata is cached per origin and account for up to five minutes; set `TORMIE_CAPABILITY_CACHE=off` to disable the cache. Every invocation still verifies its session and saved grant before reading data.

## Authorization

On macOS, sign in through Tormie Web and store the result in Keychain.

```sh
tormie auth login
tormie auth login --access write
tormie auth status
tormie auth logout
```

Choose read or write when creating the grant. Copy the terminal's one-time code into **Developer access**, then confirm the signed-in account and permissions. The default is read-only. A write grant can also update and delete notes, so approve it only on the intended terminal. Use `--expected-email` to require a particular Web account. `--no-open` prints the instructions without opening a browser. For a self-hosted service, specify `--base-url` and, if needed, `--web-url`.

The command can resume the same pending approval after an interruption. Use status to check access and expiry, and logout to cancel or revoke this CLI's grant. To renew an active grant or change its scope, log out first and approve a fresh one. An active saved credential nearing expiry produces a JSON notice on stderr. The withdrawal of a grant does not sign the browser out. New device sign-in requires a Tormie service that advertises `cli_device_login`.

### Chat on macOS

Browser approval grants note access. Chat needs permission to read and send messages and run the Agent. Sign in to the same workspace in the Mac app, then run

```sh
tormie auth connect --access chat
tormie auth status --access chat
tormie chat
```

This separate grant also reads notes and Space. Review it in **Settings → Developer access**, or revoke it with `tormie auth disconnect --access chat`. An explicit `TORMIE_TOKEN` takes precedence over saved grants.

### Explicit credentials for automation

Set `TORMIE_API_URL` to the intended HTTPS origin, `TORMIE_EXPECTED_USER_ID` to the approved workspace UUID, and supply `TORMIE_TOKEN` from a host credential manager. Note writes require a pinned workspace and either a scoped API token with `records:write` or a verified, explicitly supplied CLI session. Ordinary reads accept a verified session or a token with `records:read`. The native Keychain profile is used by note commands when there is no explicit token. A terminal can still use `tormie auth connect` to create or verify a separate read-only grant linked to the signed Mac app. `tormie auth disconnect` revokes that grant while retaining the app session.

`--token-stdin` is available when stdin is free. For JSON or JSONL stdin, inject the credential through the protected environment. The native client checks the workspace and scope before sending any note. The public Beta grant and the legacy Mac read-only profile cannot authorize writes.

## Create

```sh
tormie notes create \
  --text 'Synthetic field note.

  Keep this indentation.' \
  --tags 'Project A,Meeting' \
  --captured-at '2026-11-20T18:30:00+08:00' \
  --timezone Asia/Shanghai --city Shanghai --district Xuhui \
  --idempotency-key synthetic-field-note-01
```

Pass a stable idempotency key for automated writes. Use `tormie schema notes create` for the input shape. `--input-stdin` accepts a JSON object in place of the note flags. It supports larger originals, embedded whitespace and file redirection. Omit optional tags, capture time, timezone and place or supply null in JSON. A district requires a city. Without a capture time, the service uses its current time. Asset-only originals can reference uploaded asset UUIDs with `--asset-id` or JSON `asset_ids`. An original needs nonblank text or at least one asset. The CLI rejects NUL because the service cannot read it back exactly.

## Import JSON Lines

Each nonblank line is a create payload. Start without credentials to validate the entire input locally.

```sh
tormie notes import --format jsonl --input ./notes.jsonl --dry-run
tormie notes import --format jsonl --input ./notes.jsonl \
  --apply --idempotency-key synthetic-field-import-01
```

Import accepts `--input-stdin` in place of `--input`. Preview validates input structure, original text and capture metadata and reports the original line numbers. On apply the service also checks existing asset ownership, derived tags and idempotency. Maximum batch size is 1,000 nonblank records or 16 MiB of input. The client uses one HTTP session for the batch and writes in order. On the first service failure, it exits nonzero with completed receipts, the failed line and pending lines. Replay the same unchanged file with the same key after an unconfirmed result. Replaying successful lines returns their original receipts.

Run the crate checks with `cargo test --locked --manifest-path packages/cli-rs/Cargo.toml`. The integration tests use an isolated fixture service and synthetic content.

### Library Pages

Run `tormie library pages --help` to manage private HTML and block pages. See [Library Pages](../../docs/library-pages.md) for scopes, stable write keys, file imports and optimistic edits. The default read-only Notes session cannot read or write Pages.

## Fast paths

- Inspect the running executable and install channel with `tormie version`. Use `tormie update --check` to compare a packaged npm install to its beta channel or get native update instructions. On macOS, `tormie doctor --fix` opens the verified app's installation dialog. Review any proposed changes there.
- Start with `tormie agent guide --compact`, then request a single command with `tormie schema space update`. Use `flags_schema` for argv and the individual payload schema for supported stdin commands.
- `tormie add --file field.txt --tag Trials --dry-run` validates one original. Omit the preview flag to save it. Use `--key` to make a retry repeatable.
- `tormie context "trial" --project Trials --since 7d --format markdown` matches the Trials tag path during a rolling seven-day window. For continuation use the absolute start in the recovery input. Keep the rendered data private and preserve references when quoting it.
- `tormie ask "Which trials did we discuss?" --wait 0` saves a turn and returns its run receipt. The default wait is 60 seconds. Use `--tools` to opt into scoped read tools. Poll with `tormie runs read --id UUID`. A pending receipt is not a final answer.
- Press **F1** inside chat for local examples. See [MCP access](../../docs/cli-mcp-access.md) and [evaluation](../../docs/cli-evaluation.md).
