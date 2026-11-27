# Tormie native CLI

Build the opt-in Rust command with a current Rust toolchain.

```sh
cargo build --locked --release --manifest-path packages/cli-rs/Cargo.toml
packages/cli-rs/target/release/tormie-native doctor --json
```

The Mac app and npm Beta use their existing binaries. Run `tormie-native help --json` for the native command list. `tormie-native help legacy` runs discovery through the existing CLI. Commands such as exact `search` and `read`, Memory, Library, attachments, conversations, flomo, export and Keychain administration use the compatibility client. The command resolves an existing `tormie` on PATH or the absolute executable in `TORMIE_COMPAT_CLI`. Select the Mac or source CLI explicitly when a public npm Beta also appears on PATH. It forwards the arguments and standard streams directly. `doctor` reports the chosen path without loading credentials.

## Authorization

On macOS, sign in through Tormie Web and store the result in Keychain.

```sh
tormie-native auth login
tormie-native auth login --access write
tormie-native auth status
tormie-native auth logout
```

Choose read or write when creating the grant. Copy the terminal's one-time code into **Developer access**, then confirm the signed-in account and permissions. The default is read-only. A write grant can also update and delete notes, so approve it only on the intended terminal. Use `--expected-email` to require a particular Web account. `--no-open` prints the instructions without opening a browser. For a self-hosted service, specify `--base-url` and, if needed, `--web-url`.

The command can resume the same pending approval after an interruption. Use status to check access and expiry, and logout to cancel or revoke this CLI's grant. To renew an active grant or change its scope, log out first and approve a fresh one. An active saved credential nearing expiry produces a JSON notice on stderr. The withdrawal of a grant does not sign the browser out. New device sign-in requires a Tormie service that advertises `cli_device_login`.

### Explicit credentials for automation

Set `TORMIE_API_URL` to the intended HTTPS origin, `TORMIE_EXPECTED_USER_ID` to the approved workspace UUID, and supply `TORMIE_TOKEN` from a host credential manager. Native writes require a scoped API token with `records:write`. Native ordinary reads accept a verified session or a token with `records:read`. The native Keychain profile is used by note commands when there is no explicit token. On a terminal without a native profile, ordinary reads can use the existing Mac CLI and its read-only Keychain profile.

`--token-stdin` is available when stdin is free. For JSON or JSONL stdin, inject the credential through the protected environment. The native client checks the workspace and scope before sending any note. The public Beta grant and the legacy Mac read-only profile cannot authorize writes.

## Create

```sh
tormie-native notes create \
  --text 'Synthetic field note.

  Keep this indentation.' \
  --tags 'Project A,Meeting' \
  --captured-at '2026-11-20T18:30:00+08:00' \
  --timezone Asia/Shanghai --city Shanghai --district Xuhui \
  --idempotency-key synthetic-field-note-01
```

Pass a stable idempotency key for automated writes. Use `tormie-native schema notes create` for the input shape. `--input-stdin` accepts a JSON object in place of the note flags. It supports larger originals, embedded whitespace and file redirection. Omit optional tags, capture time, timezone and place or supply null in JSON. A district requires a city. Without a capture time, the service uses its current time. Asset-only originals can reference uploaded asset UUIDs with `--asset-id` or JSON `asset_ids`. An original needs nonblank text or at least one asset. The CLI rejects NUL because the service cannot read it back exactly.

## Import JSON Lines

Each nonblank line is a create payload. Start without credentials to validate the entire input locally.

```sh
tormie-native notes import --format jsonl --input ./notes.jsonl --dry-run
tormie-native notes import --format jsonl --input ./notes.jsonl \
  --apply --idempotency-key synthetic-field-import-01
```

Import accepts `--input-stdin` in place of `--input`. Preview validates input structure, original text and capture metadata and reports the original line numbers. On apply the service also checks existing asset ownership, derived tags and idempotency. Maximum batch size is 1,000 nonblank records or 16 MiB of input. The client uses one HTTP session for the batch and writes in order. On the first service failure, it exits nonzero with completed receipts, the failed line and pending lines. Replay the same unchanged file with the same key after an unconfirmed result. Replaying successful lines returns their original receipts.

Run the crate checks with `cargo test --locked --manifest-path packages/cli-rs/Cargo.toml`. The integration tests use an isolated fixture service and synthetic content.
