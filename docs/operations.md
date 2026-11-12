# Private service operation

## Account isolation — November1,2026

The November 1 historical private release was `20261101-email-isolation-b4db3a552bb0`. The assistant test account and owner-private account now have independent UUIDs. Earlier shared-UUID provider/import observations below are historical and superseded. The old private UUID and all original data/provider subjects were retained; a new test UUID received only the authorized archive. Old mixed sessions were revoked. Cookie data/media/link requests now enforce expected account context, and startup rejects a mismatched identity database. See the [delivery and safe recovery record](account-isolation-2026-11-01.md).

Native0.1.6/build1007 is available in the existing internal Private Preview. Reload Web/update the app and authenticate again. Do not restore a pre-split database directly online or use the private identity for assistant testing.

## Chat tools — October 31, 2026

The October 31 historical owner-private release was `20261031-chat-mcp-092c342cb7e8`, superseding the composer release at that time. It adds conversational onboarding, the shared Agent module and configurable chat MCP tools. A separate `com.getyak.tormie-mcp` LaunchAgent runs pinned Docker MCP Gateway on authenticated loopback port 4184, while the existing Tormie service/HTTPS route remain on 4183/18443. User-controlled remote endpoints cannot use that private-network exception. See the [actual acceptance and rollback boundaries](chat-mcp-tools-2026-10-31.md) and [gateway operation](../ops/mcp-gateway/README.md).

Online backup and independent restore passed before source activation. The prior `20261031-composer-0.1.3` source and private environment backup were retained. All prior original revision hashes and asset hash/size metadata survived reconciliation. Only the new managed MCP URL/token settings were added to private configuration; tokens and backups remain outside Git. A live synthetic Chinese DeepSeek request completed search, exact-argument approval, actual gateway invocation and final reply. Legacy clients do not receive tool calls without the explicit new-client capability header. No TestFlight release or public-network operation is included.

The owner selected a Mac mini shared service. The active private entry is [Tormie](https://smile-m4-minimac-mini.tail25e61f.ts.net:18443/). Tailscale access is required. The host's pre-existing HTTPS root and other services are preserved. No public Funnel, domain/DNS, email-domain, team-sharing or paid infrastructure operation was performed.

## Runtime and data

The service uses a pinned Node 22 runtime, SQLite WAL with full synchronous commits, owner-private original media and a per-user LaunchAgent named `com.getyak.tormie`. The host process listens on loopback port 4183; Tailscale Serve terminates HTTPS on 18443. The LaunchAgent restarts a stopped process while its owner login session is available. A host reboot/power-loss acceptance test has not been performed.

The deployment separates source releases from a private `shared/` area containing configuration, database, originals, imports and backups. Secret configuration is permission-restricted and copied over SSH; it is not in Git, client code or URLs. Application logs omit notes, transcripts, tokens and provider response bodies. Temporary acceptance tokens are scoped and expired or revoked independently.

For local development use `npm ci`, copy only the needed blank keys from [.env.example](../.env.example) into an ignored `.env`, then `TORMIE_LOCAL_SERVICE=1 npm run dev` for a deliberately independent service. Normal `npm run dev` opens the canonical shared HTTPS workspace without initializing a database. There is no default production password or automatic development account. The authorized owner test workspace was provisioned separately without recording its password in repository files.

The October 30 password-minimum patch is deployed as `20261030-password-six-3a13687d2272`, copied from the previous `20261030-oauth-sealed-5870ac6b58d3` release. Only the Web password validators and service-worker cache version changed. Web registration and password updates now accept six characters, matching the existing server. The previous release remains available for rollback; private configuration and storage retain their separate locations. Local checks passed 222/222 with serial test execution; WebKit auth/workspace checks passed 25 with three platform-specific skips. An earlier concurrent run exposed a navigation resize regression; the local guard now preserves real breakpoint-crossing notifications, and the final complete suite passed.

## Conversation-media release — October 31, 2026

The private service is deployed as `20261031-composer-0.1.2`. A verified online backup and independent restore check covered all 195 existing original assets before switching the source-release symlink. Configuration, database and originals remain in the separate shared area. No database migration, provider switch or public-network exposure was needed. The previous `20261030-password-six-3a13687d2272` release remains available for rollback by restoring `current` and restarting the same LaunchAgent.

Staging passed with an isolated synthetic database. The live HTTPS configuration advertises `chat_media`, `vision`, `voice`, `ai` and `sync`. A separate synthetic-only native session preserved a photo original and derived viewing copy, replayed the same message without duplication and completed one real vision request, correctly answering “Blue”. Explicit transcription of generated synthetic speech retained its original asset and recognized the code word Bluebird. The temporary session was revoked. No owner's historical material was used in these provider checks. Native TestFlight distribution is tracked separately in [testflight.md](testflight.md).

## Retry follow-up — October 31, 2026

The active source release is now `20261031-composer-0.1.3`. Actual native HTTPS replay had exposed a pre-existing receipt bug: JSON objects with equal fields but different insertion order were treated as changed content. Receipts now hash recursively ordered object keys while retaining exact strings and array order. Previously stored exact-payload receipt hashes remain accepted. Two regressions verify the correction and compatibility; reordered tags/text are still rejected. An isolated staged HTTP replay passed before activation. A fresh backup and restore check verified all 198 then-existing assets. This update uses the same shared data/configuration and no schema migration. The previous 0.1.2 source remains available; the 0.1.2 native tag stopped before upload and was not moved.

## OAuth configuration and identity linking

Email/password authentication is active. On October 30 the owner authorized direct registration in the Google and Apple consoles. A dedicated Tormie OAuth configuration and Web client were created in an existing unconfigured Google project because the account had reached its new-project limit; unrelated product clients were retained. Apple has a Tormie primary App ID, Web Services ID and app-specific Sign in with Apple key. Both provider credentials are installed in the private service environment, outside Git. Google remains in External / Testing mode with the owner’s existing Google account as a test user; this is not public branding verification or general production publication.

Actual owner linking and signed-out sign-in passed for both Google and Apple, preserving the same imported workspace UUID and 4,515 records. These are real private Web-service checks, not physical iOS OAuth or separate Apple private-relay acceptance. An earlier Apple token exchange had a transport failure; the later sign-ins succeeded without relaxing signature, state or nonce checks. Only allowlisted failure stages/codes are logged, without provider response bodies, credentials or note content. Provider configuration alone is not successful acceptance.

Configure the `TORMIE_GOOGLE_*` and `TORMIE_APPLE_*` keys listed in `.env.example`. The exact redirect URL to register is:

```text
https://smile-m4-minimac-mini.tail25e61f.ts.net:18443/api/v1/auth/callback
```

Google uses state, nonce, S256 PKCE and signed OIDC verification. Apple uses its documented confidential-client authorization-code flow, signed ID-token verification and `form_post`; the short-lived flow cookie is Secure/SameSite=None while the normal session cookie remains HTTP-only/SameSite=Lax. Apple metadata does not advertise PKCE, so the implementation does not claim Apple PKCE protection. See [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect), [Apple authorization requests](https://developer.apple.com/documentation/signinwithapplerestapi/request-an-authorization-to-the-sign-in-with-apple-server).

Provider linking is now limited to the current account's verified email. Authenticate each different email independently; do not link a private provider to the assistant test account. Same-email linking preserves that account's canonical UUID. New provider identities never silently merge by email, including verified email matches or Apple private-relay addresses. Subsequent sign-ins with the linked subject reuse that UUID. Native first sign-in uses `tormie://auth-callback` with a one-use, one-minute exchange code; permanent tokens never enter the callback URL. Native provider linking currently opens the same-service Web account-management flow.

Actual owner linking and signed-out Web sign-ins have passed for both providers. Synthetic checks separately cover cancellation, expired state and identity isolation. Separate private-relay and physical native OAuth/cross-client acceptance remain open; passing a generated-token test is not that acceptance.

### Local Web preview entrance

As of November 11, normal local Web startup performs a fixed-origin navigation to the canonical shared HTTPS workspace. The browser uses that service's existing HTTP-only cookie and OAuth callbacks. No credentials or API writes are proxied through localhost. `TORMIE_LOCAL_SERVICE=1` is required for an independent development service unless `TORMIE_PUBLIC_URL` explicitly configures an authoritative service. Existing local databases are retained. `TORMIE_SHARED_SERVICE_URL` overrides the handoff destination with a validated HTTPS origin.

Web/Mac desktop presentation lives in the same `apps/web/desktop-*` sources; Mac compatibility entries import those exports. Browser and native authentication/delivery adapters stay platform-owned. The private frontend staging tool is [prepare-private-web-release.mjs](../scripts/prepare-private-web-release.mjs): it checks the exact resident server hash, rejects write-path symlinks and release-local private data, reserves a fresh candidate, and adds fixed public routes while preserving the resident backend. Activation and rollback are separate operator actions.

The following October 30 record describes the earlier, explicitly isolated preview entrance:

The local preview can set `TORMIE_SHARED_SERVICE_URL` to the shared service's HTTPS origin in its ignored `.env`. Google and Apple entrances then open that service's existing registered OAuth flow. Sign-in finishes in the shared workspace; the local email account and local records remain separate. Account linking is offered only for providers configured on the current service.

The preview reads only `/api/v1/config`, without user cookies, authorization headers or record data. Discovery is warmed at startup, bounded to eight seconds and 16 KiB, coalesced, and cached for 30 seconds (five seconds after failure). Only verified boolean availability is advertised. If discovery fails, email still works locally and the preview offers a direct shared-workspace link. No provider credentials, permanent tokens, new callbacks, account merges or shared-service deployment are introduced by this entrance.

The October 30 entrance check confirmed enabled local Google/Apple choices, both real provider authorization redirects and the registered HTTPS callback. These checks did not repeat the earlier owner sign-in ceremony; the real owner-login acceptance above remains separately scoped.

## CLI and MCP

`npm run cli -- --help` lists the commands. Use `TORMIE_API_URL` for the service origin. CLI login reads the password from stdin and only emits a token when explicitly requested with `--token-stdout`; capture it directly into a process environment rather than logs or files.

Create a short-lived token with `tokens create --name ... --scopes records:read,messages:read`. Start MCP using `npm run mcp` with `TORMIE_TOKEN` in the process environment. MCP accepts only `tmk_` scoped tokens, checks the server's grants, and defaults to read-only tools. A general `tms_` sign-in session is rejected by MCP. Writes and `agent:run` require explicit grants, with the backend enforcing source/history read dependencies as well.

The harness is a bounded provider adapter, not an unrestricted coding agent. It has no shell, external-message tool or private vault mount. Runs retain attempts, timeouts, cancellation, source eligibility and publication ownership. Context retains the full conversation in storage while supplying bounded recent turns and derived summaries to the model. Default limits are 36,000 input bytes, 768 output tokens, two concurrent runs, two attempts and 16 outstanding runs per user. Queue saturation records a failed AI attempt while retaining the original message.

## Originals, backup and restore

`npm run cli -- export --output .private/exports/NEW-DIRECTORY` produces a readable account export containing record versions, messages, original media, unattached uploads and a manifest. It needs authenticated read scopes and a new private directory. Export fails rather than silently skipping missing media or checksums.

Server-owner commands:

```sh
node scripts/backup.mjs create DATA_DIRECTORY NEW_BACKUP_DIRECTORY
node scripts/backup.mjs verify RESTORED_DIRECTORY
```

Backup uses SQLite's online backup API and verifies every copied original and revision. Restore verification rewrites paths to the copied media, so it cannot accidentally pass by reading the live service's files. The October 30 post-import backup was copied to an independent private directory and verified with all 190 original media and 4,515 records. These checks are not a host-disk loss, off-site recovery or physical power-loss test. See [Node 22 SQLite](https://nodejs.org/docs/latest-v22.x/api/sqlite.html).

When present, the owner-private 32-byte `connections.key` is copied with mode `0600`; the manifest records `connection_key_copied`. Restore verification fails if a required key is missing or invalid. Keep that key with its private database backup, outside Git; a database-only copy cannot recover encrypted connection credentials.

For unsaved uploaded audio/files, Account → Recover unsaved uploads offers original download or an explicit note save. Browser outbox entries remain account/origin-bound; storage quota and private/unsupported storage failures never claim a successful local save. Native audio drafts have their own account-bound recovery manifests and explicit manual retry. Clearing site data or destroying a device can still remove unsynced local-only data; no end-to-end encryption or universal device-loss recovery is claimed.

## Provider boundaries

Import does not call AI or transcription. New typed captures may request a brief response through their visible preference. Original audio is retained before any conversion/transcription. Doubao uses the documented flash API; WebM/M4A are converted locally to derived WAV using a pinned trusted FFmpeg path, without shell or network protocols. There is no silent switch to another provider. Synthetic WAV, WebM and M4A were tested against the real deployed adapter; real microphone/privacy prompts remain a separate device gate. [Doubao protocol](https://docs.volcengine.com/docs/doubao-voice/large-model-recording-file-lite-recognition-api?lang=zh).


## Agent provenance and primary conversation release — November 3, 2026

The remote `~/data/tormie` repository was updated through its existing SSH GitHub identity to main `1305a6ed62588c1a3b7fdb40d67b2e44e96e2b9a`. The active private service is `20261103-fluid-018-7319ad6-overlay`, activated at 01:31:43 UTC. Its runtime integrates the source fixes from merged PR #13 while retaining the resident MCP connections, explicit tool approvals, onboarding, media and feedback modules. Those resident capabilities extend beyond main: this is a reviewed source overlay, not an assertion that the running service equals a clean upstream checkout.

The [exact integration patch](../ops/private-service/releases/20261103-fluid-018.patch) and [before/after source manifest](../ops/private-service/releases/20261103-fluid-018.json) identify all fourteen changed existing paths. A previously absent native README is included from the same upstream commit for document checks; the other 210 packaged files are byte-identical to the actual previous release. All 225 source hashes were verified before activation. The patch must only be applied to the named baseline after checking its before hashes. Configuration and data remain outside source releases. Dependencies reuse the existing pinned installation without a package update.

The new runtime preserves exact curated-Memory references separately from user-selected sources, enforces read dependencies for revision-zero task results, chooses the authoritative primary conversation and returns its identifier to native clients. The database change adds only the `runs_message_owner` lookup index; originals are not rewritten. The existing source/configuration/data separation and private HTTPS entry remain in use.

Before switching `current`, an online backup verified all 395 original assets and revision checksums, followed by an independent restore-path check. The source symlink was changed atomically; the existing LaunchAgent received graceful SIGTERM and restarted through its existing KeepAlive policy. Loopback health returned 200 from a new process. The previous `20261102-feedback-GET359-02ca01c3c25e` source release remains available for rollback; restore its `current` symlink and restart the same service. The additive index is compatible with that rollback.

Validation used isolated synthetic data: 76 focused checks and 17 independent Agent checks passed, including link-only Memory provenance, frozen-version references and deletion invalidation. The final packaged CLI server passed health/configuration, Web/static assets and a synthetic baseline-database upgrade retaining originals, Soul, Skills, links, Memory, onboarding and connection metadata. No provider, ASR or connected-tool call was made by these checks.

The paired full suites report baseline **328 passed, 19 failed, 1 skipped of 348**, and candidate **336 passed, the same 19 failed, 1 skipped of 356**. All eight added checks passed. Failure diagnostics were unchanged except paths/ports/timing and a one-line stack shift for the new index. The historical failures cover obsolete cross-email linking expectations, a Google-link identity-context expectation, a missing native tool fixture, and browser fixtures omitting the existing expected-account context. The resident package also retains its existing missing research-document link; syntax/JSON validation passed before that link check. The updated upstream checkout passes its repository checks. This publication does not claim a fully passing resident suite.

Post-switch acceptance signed into the dedicated test account, verified its UUID against current identity metadata and confirmed zero cross-email bindings. Its record count remained 5,012. HTTPS configuration, Agent space, tasks and messages returned 200; the primary-conversation identifier is now present. The actual native `ServiceClient` decoded the live Agent/list/task/message DTOs and confirmed that external-tool availability remains advertised. Temporary sessions were revoked. No private-account sign-in, private-record acceptance, model or ASR test was performed. Physical-device and host-reboot acceptance remain separate.

## November 10 — Nullable provider reasoning compatibility

The built-in Mac Tormie acceptance exposed a pre-existing provider parser failure on valid optional `reasoning_content: null`. The private service derivative `20261110-tormie-null-reasoning` changes only that parser condition in the previously active source. A live database snapshot and previous release were retained; no shared runs were active at activation. Health, database integrity and the original-revision digest passed. An isolated synthetic reply and follow-up then completed through the native App. The model, private configuration, credentials, account bindings and schema were unchanged. See [the Mac integration evidence](macos-built-in-tormie-2026-11-10.md).


## November 10 — Card research tools

The private service now uses the accepted card-tools overlay described in [the source manifest](../ops/private-service/releases/20261110-card-tools.json). It preserves the earlier resident reaction/context/personality overlay and nullable reasoning fix. Independent verified backups precede each activation; source hashes, SQLite integrity, health and original revision digests were checked. The previous immutable releases remain available for rollback. All Agent card grants start disabled; no historical index/model/ASR job follows from activation. Actual checks and remaining native-window/semantic/handoff boundaries are in [the delivery record](card-tools-2026-11-10.md).

## Mac direct analysis and language — November 10

The Mac preview now starts card analysis when an Agent is chosen and saves a workspace-owned preferred reply language for all its Agents. Interface localization remains a disabled placeholder. Real Tormie/Pi bilingual acceptance and the installed/native-window boundaries are in [the delivery record](macos-analysis-language-2026-11-10.md).

That acceptance found a 768-token cloud analysis budget exhausted before visible output. The same private source release now has one explicit configuration addition, `TORMIE_AI_OUTPUT_TOKENS=4096`. Private configuration/standalone online-backup verification preceded graceful activation with no active cloud work. Health, integrity and every prior revision hash were verified; model, secrets, tools, source release and the separate feedback cap stayed as configured. See the [configuration receipt](../ops/private-service/releases/20261110-analysis-budget.json). This is not a service-source deployment or Apple release.

## Shared device management — November 12, 2026

The private service is active as `20261112-devices-af57a09`, retaining the previous `20261111-record-trash-7f5fa9b` source for rollback. Its [11-file source overlay](../ops/private-service/releases/20261112-devices.json) adds interactive-device metadata, activity/history and owner-scoped revocation while preserving the resident service's additional behavior, private configuration, dependencies and independent MCP process. A verified online backup and independent restore precede activation. Prior revision digests, all 424 original files, the encrypted connection key, SQLite integrity and foreign keys passed post-activation checks.

Live HTTPS configuration and five device/settings asset hashes match the active release. The dedicated test-account smoke passed identity separation, two-session device/presence/history reads, current-session protection and targeted revocation; temporary credentials were signed out without revoking existing other sessions. Mac installation and current canonical test results are recorded in [the device delivery record](devices-2026-11-12.md). These checks do not establish physical-device acceptance.
