# Test and personal account isolation

Date: November 1, 2026. Owner explicitly authorized implementation and consistent online deployment.

## Account model

Different emails have independent UUIDs and workspaces. Same-email providers may be explicitly linked; signed provider email and stored identity email must match the canonical user email, including an existing-subject lookup. Preserve the existing explicit-link requirement for an unlinked subject matching an existing email.

Preserve the old mixed UUID as the owner-private Gmail account, retaining every original, version, asset, conversation, message, setting, source link, and provider subject. Change only its canonical email/verification status and remove the known testing password. Create a new dedicated test UUID with the original test password hash/salt; the private account keeps Google/Apple access and may later set its own password. Do not move private user_id relations or copy private settings/history to test. Import test records solely from the supplied ZIP, with new record/asset UUIDs and owned media paths.

## Authority and transition

Take fresh online backup and independent restore verification. Rehearse the exact, sealed migration on the independent copy, with synthetic unit regressions first. Stop the LaunchAgent without automatic restart and confirm the service process/port is gone before the live transaction. Revoke all old mixed sessions/API tokens and one-use auth continuations; cancel unfinished old work and pause enabled schedules without invoking providers or repeating uncertain external tools. Current audit found none unfinished/enabled. Preserve private histories and encrypted settings.

The database migration is atomic and idempotent, guarded by expected UUID/email/provider bindings/password fingerprint and absence of a separate Gmail user. If a distinct Gmail account appears, stop rather than merge. Mark the new account partition in an operation receipt. Never restore a pre-split database directly into a running service; restoration must reapply partition/revocation while offline or use the post-split safe recovery point.

## Client/session boundary

Cookie-authenticated data requests carry X-Tormie-User-ID. Missing context returns409 user_context_required; mismatch returns409 user_context_mismatch before owned data access or writes. DOM media uses an owner query checked against the actual session. Bootstrap auth/session remains metadata-only; bearer tokens remain compatible, but an explicitly supplied context must match. This prevents stale browser tabs from sending one owner's outbox through another cookie.

Web binds expected UUID after session discovery, clears on identity failure, and keeps unsent content under the original owner. Native treats401 and context mismatch as authentication loss, cancels the active workspace and removes only the corresponding Keychain session. Historical unverified sessions cannot expose cached private data before online UUID+email verification. Verified sessions retain normal offline access; raw offline originals remain owner-bound. Old offline copies cannot be remotely erased by server revocation and are not claimed to be erased.

## Scope and release

Create the private-service hotfix from the active release and patch only identity resolution, request context and corresponding Web auth code. Publish the minimal native patch from the already-distributed v0.1.5 source via the existing internal-only TestFlight pipeline. Preserve unrelated working-tree changes, provider registrations, DNS, other services and internal audience. Web, native and CLI use the same existing shared HTTPS service in production; localhost remains explicitly isolated development.

## Acceptance

Synthetic tests cover old/new subject mismatch, old session revocation, private password isolation, cookie swap/outbox protection, media ownership, late401, cache admission and cancellation. Restore/live preservation checks compare private row digests and immutable revision/asset hashes without printing content. Verify test-source import5012/193, retry zero additions, no copied private settings/messages/runs, and cross-account source/asset/conversation access denied. Use no real private content in fixtures, screenshots, logs, model/ASR or tool calls. Record live service, browser, simulator, signed build and physical-device evidence separately.
