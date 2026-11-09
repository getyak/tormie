# Mac account and record synchronization

Status: requested continuation of the runnable Mac prototype. The owner asks for the same login logic as iOS and for the dedicated test account’s records to appear in this workspace. Keep the existing shared service; no server deployment, account merge, provider registration or archive processing is authorized by this change.

## Selected approach

Reuse iOS’s configured service origin and native auth contract. The Mac helper keeps bearer sessions in macOS Keychain through a small bundled Security-framework helper, never in Web storage or a JSON file. Apple/Google use ASWebAuthenticationSession and the existing one-use native exchange. Email and account creation use the same endpoints and provider availability as iOS. A fresh login verifies returned UUID/email with auth/session before opening any cache. Previously verified unexpired sessions can reopen their own cache during a transient outage; confirmed rejection hides it and returns to sign-in.

An embedded remote Web page would give up the local Pi workspace. Copying credentials into the local browser would weaken the native session boundary. Continue with the current local shared interface plus an owned service client instead. The public service URL remains configuration, outside the sign-in form.

## User experience

The signed-out surface follows iOS: the existing companion, Tormie, “Leave something here. Return to it together.”, configured Apple/Google entrances and a disclosure for email/password. Keep the paper-white/fog-sage visual system. Do not flash the form during session restoration. The example workspace remains an explicit alternate entrance, separate from all signed-in accounts.

After login show the newest records first. “Syncing earlier records…” reports actual background work while reading is already available; completion becomes “Up to date.” The account row opens identity, Sync now and Sign out. Offline states preserve known saved records and distinguish uploads awaiting completion. Search and older-record navigation work over the account cache without mounting thousands of cards at once. Images/audio/video/files remain original owned attachments, fetched only when needed.

## Data and authority

Each service-origin/UUID pair has its own cache, original versions, outbox, local Pi contacts, threads and results. The previous example records are not uploaded or assigned to the test account. Every local data request carries its expected workspace identity; stale windows cannot send drafts or tools through a replacement account. Account changes revoke prototype-owned Pi execution and drop late work before switching stores. Explicit sign-out is durable even if Keychain removal or remote revocation fails; retained local originals stay with their owner.

Bootstrap a recent page, then drain the account’s monotonic sync cursor. Apply a page and persist its cursor together. Do not dispatch Pi or legacy capture feedback for any synchronized historical/remote record. Refreshes, account restoration, imports and replays are read/sync operations, not model authority. New captures retain their own explicit receiving choice. Local-first captures and explicit text edits have stable service idempotency identities, frozen payloads and expected versions; retries do not copy them to another account. Conflicts preserve the local draft for review. Pi outputs remain local in this slice; no phone-visible Agent-thread protocol is invented.

Remote requests include the bearer and expected UUID, use HTTPS with normal certificate validation, reject redirects and never expose secrets in URLs, UI or diagnostics. Keychain access is limited to this application’s session namespace. Account metadata/expiry may be stored locally; passwords are not retained. Media requests must still match the account that started them. Imported original HTML is never rendered as active content.

## Acceptance

Use only the dedicated test account after a fresh metadata audit proves separate ownership. Login with its existing credential, sync its actual records without printing/screenshotting archive contents, and compare count/IDs/version hashes using content-free evidence. Verify a newly authored synthetic record reaches the service and an independent client; verify a remote synthetic capture appears without reload and without a Pi run. Preserve originals, no automatic ASR/model work. Use a synthetic-only filter for screenshots. Verify Keychain restoration, sign-out, stale requests, offline cache/outbox, conflict, account switching and rapid/late auth responses with local fixtures. Exercise the native window and record the provider/service/UI evidence separately.

The existing full repository suite has three known baseline Zod collection failures; report them separately from new checks. Mac build, targeted tests, npm run check and native UI acceptance are required. Actual Apple/Google human consent is not implied by compiling their native flow.
