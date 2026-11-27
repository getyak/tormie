# Tormie native CLI

Build the opt-in Rust command with a current Rust toolchain.

```sh
cargo build --locked --release --manifest-path packages/cli-rs/Cargo.toml
packages/cli-rs/target/release/tormie-native doctor --json
```

The Mac app and npm Beta use their existing binaries. Run `tormie-native help --json` for the native command list. `tormie-native help legacy` runs discovery through the existing CLI. Commands such as exact `search` and `read`, Memory, Library, attachments, conversations, flomo, export and Keychain administration use the compatibility client. The command resolves an existing `tormie` on PATH or the absolute executable in `TORMIE_COMPAT_CLI`. Select the Mac or source CLI explicitly when a public npm Beta also appears on PATH. It forwards the arguments and standard streams directly. `doctor` reports the chosen path without loading credentials.

## Authorization

Set `TORMIE_API_URL` to the intended HTTPS origin, `TORMIE_EXPECTED_USER_ID` to the approved workspace UUID, and supply `TORMIE_TOKEN` from a host credential manager. Native writes require a scoped API token with `records:write`. Native ordinary reads accept a verified session or a token with `records:read`. When no explicit credentials or account selection are supplied, ordinary reads can use the existing Mac CLI and its Keychain profile.

`--token-stdin` is available when stdin is free. For JSON or JSONL stdin, inject the credential through the protected environment. The native client checks the workspace and scope before sending any note. The public Beta grant and the Mac read-only profile cannot authorize writes.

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
