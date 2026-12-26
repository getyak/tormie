# Service operation

## Runtime and configuration

Tormie runs a Node service with SQLite WAL and a single write authority. The service stores original media alongside the database. Keep the data directory, environment file and backups outside the checkout. Restrict filesystem access to the service account and backup operators. Protect remote access with HTTPS and keep application logs free of note content, transcripts, credentials and provider response bodies.

For an independent development service, install dependencies with `npm ci` and run `TORMIE_LOCAL_SERVICE=1 npm run dev`. The default address is `http://127.0.0.1:4173/`. Copy the keys you need from [.env.example](../.env.example) into an ignored `.env`. Use `TORMIE_PUBLIC_URL` for your deployed service's own HTTPS origin. See the [deployment templates](../ops/production/README.md) for Linux setup.

Outbound MCP connections use two budgets. `TORMIE_CONNECTION_TIMEOUT_MS` (default 10,000) bounds address verification, connect, initialization and tool discovery. `TORMIE_CONNECTION_CALL_TIMEOUT_MS` (default 30,000, at most 120,000 and never below the setup budget) bounds one approved tool call from the moment it is dispatched, so a slow remote tool is not cut off by the handshake it already used.

When neither local service mode nor a public service origin is configured, `npm run dev` opens the shared HTTPS workspace. The browser uses that service's own cookies and OAuth callbacks. To choose another service, set `TORMIE_SHARED_SERVICE_URL` to its HTTPS origin. Local and remote accounts and data remain separate.

## OAuth configuration and identity linking

Email and password sign-in can run without third-party credentials. For Google or Apple, configure the corresponding `TORMIE_GOOGLE_*` or `TORMIE_APPLE_*` keys from [.env.example](../.env.example). Register your deployed service's exact HTTPS callback URL with each configured provider. For an example origin, the URL is:

```text
https://tormie.example.com/api/v1/auth/callback
```

Google uses state, nonce, S256 PKCE and signed OIDC verification. Apple uses a confidential-client authorization-code flow with signed ID-token verification and `form_post`. Its short-lived flow cookie uses Secure and SameSite=None. The normal session cookie is HTTP-only and uses SameSite=Lax. See the [Google OIDC reference](https://developers.google.com/identity/openid-connect/openid-connect) and [Apple authorization reference](https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server).

Link a provider through the existing authenticated account. The verified email must match that account, and a new provider sign-in does not automatically merge accounts. Native first sign-in uses `tormie://auth-callback` and a one-use, one-minute exchange code. Provider linking on native opens the same service's Web account settings. See [account isolation](account-isolation-2026-11-01.md) for migration and restore boundaries.

## CLI and MCP

Use `npm run cli -- --help` to list commands and `TORMIE_API_URL` to select the service. CLI login reads the password from stdin and only emits a token when explicitly requested with `--token-stdout`. Pass credentials directly to the consuming process. Revoke temporary credentials after testing.

Create a short-lived token with `tokens create --name ... --scopes records:read,messages:read` and use `npm run mcp` with that token in `TORMIE_TOKEN`. MCP accepts scoped tokens, verifies grants server-side and defaults to read-only tools. Writes and `agent:run` require explicit grants as well as any applicable source/history read permissions. See the [MCP reference](../packages/mcp/README.md) and [managed gateway setup](../ops/mcp-gateway/README.md).

## Managed local test workspace

The Mac-only managed workspace requires `TORMIE_LOCAL_TEST_EMAIL` in the private operator environment of both the workspace launcher and the CLI. Set it to the independently verified dedicated test account's email. Use the same private setting for each process, including existing launcher wrappers. The operator's account authority, cached snapshot and authenticated remote session must still agree on the original account and service. Keep the environment setting and the verified authority outside Git.

## Originals, backup and restore

`npm run cli -- export --output .private/exports/NEW-DIRECTORY` produces a readable account export with record versions, messages, originals, unattached uploads and a manifest. The command needs authenticated read scopes and a new private directory. Missing media or failed checksum checks stop the export.

For an application data backup and isolated restore check, use:

```sh
node scripts/backup.mjs create DATA_DIRECTORY NEW_BACKUP_DIRECTORY
node scripts/backup.mjs verify RESTORED_DIRECTORY
```

The backup command uses SQLite's online backup API and verifies copied originals and revisions. Restore verification resolves media paths under the copied data directory. Keep the connection key with its matching database backup, when present. Without it, encrypted provider credentials cannot be restored. Test restored data in an isolated environment before replacing a running instance. See [the SQLite API](https://nodejs.org/docs/latest-v22.x/api/sqlite.html).

Account → Recover unsaved uploads lets a user download an original or save it as a note. Browser outboxes and native audio recovery are scoped to the account and service origin. Clearing site storage or losing a device can remove local-only data before it syncs.

## Provider boundaries

Import preserves originals and never triggers AI or transcription. New typed captures can request brief AI feedback. The saved audio original is kept before conversion or explicit transcription. The Doubao adapter converts unsupported formats locally to derived WAV using a configured FFmpeg executable.

The bounded AI harness tracks attempts, cancellation, input eligibility and publication ownership. Context uses recent turns and source-aware derived summaries while the service retains the full conversation. A failed model run or full queue leaves the original saved. Use synthetic data to verify provider connectivity, and test physical-device permission and recording behavior separately.

See the [API contract](api-v1.md), [initial shared-service verification](delivery-2026-10-30.md), [chat tools acceptance](chat-mcp-tools-2026-10-31.md) and [device management behavior](devices-2026-11-12.md).
