# Persistent sign-in

Status: implemented and independently reviewed for GET-378. The owner subsequently requested source merge with the disclosed GitHub billing blocker. Distribution is separate.

The owner requested long-lived Web/iOS sign-in and quick return to the workspace. Keep the current Node/SQLite service, HTTP-only browser cookie and device-only Keychain. Interactive sessions receive a 400-day sliding lifetime, renewed at most daily through authenticated use. Expired/revoked credentials remain invalid, scoped API tokens keep fixed expiry, and explicit logout still revokes access. Existing unexpired sessions upgrade on their next verified request.

Extending the fixed lifetime alone would still eventually interrupt active users. Rotating credentials on every launch adds concurrent-tab and lost-response failure modes. Use the same opaque, hashed-at-rest session credential for sliding renewal; no browser token storage or new provider flow is needed. Chrome's [400-day cookie limit](https://developer.chrome.com/blog/cookie-max-age-expires/) bounds the browser default. Browser eviction, user clearing and explicit revocation can end a session earlier.

1. Add regressions for long lifetime, legacy renewal, concurrent renewal, fixed API expiry, account boundaries and revocation; implement store/HTTP renewal.
2. Open Web configuration and session discovery concurrently. Keep network recovery separate from confirmed signed-out state; never cache private records or trust browser metadata as identity proof.
3. Hide native sign-in until restoration is resolved. Restore only a previously verified, unexpired UUID/email pair before network work; verify legacy sessions online. Persist renewed expiry from session responses, retain credentials on transient failures, and suppress overlapping startup work. Expose the email form directly when it is the only configured method.
4. Exercise native cold start, renewal, offline/temporary-service failure, identity drift, logout and late responses with synthetic fixtures. Run required Web/service checks, native checks and Simulator build in CI while the shared host pause is active. Obtain an independent review before merging.

Review focus: revoked credentials must not renew; expected-account mismatch must not extend a session; an old native startup must not overwrite a replacement account; transient failures must preserve Keychain state; successful renewal must update the native offline expiry. No private account, model request, deployment, DNS change or TestFlight publication is part of these checks.

## Verification

Local: the new 400-day regression failed on the baseline's 14-day session, then passed after implementation. All 19 HTTP/identity-context tests passed, including a partial-body old-account response finishing after sign-out and replacement login. Another 27 Store/OAuth regressions passed (46 total). `npm run check`, Python fixture syntax, shell syntax and `git diff --check` passed. Only lightweight checks ran on the shared host because its resource pause is active.

The independent review found two P2 races: asynchronous data responses could overwrite a newer cookie, and native sign-out during early restoration could leave no configured entrance. The corrections restrict cookie reissue to synchronous session discovery, add daily expected-owner checks for long-open Web tabs, and independently discover public sign-in configuration. Web also enters a verified session before configuration finishes. A follow-up Web sign-out/configuration finding was corrected by rediscovering public configuration before showing sign-in choices. Final review of code at `9af158c` found no outstanding P0/P1/P2. The new synthetic regressions cover these paths; code review does not replace the unrun browser/native checks.

The first service/Web CI run did not start any step: GitHub reported failed account payments or a spending limit. The native job was still queued at that checkpoint. Merge was initially held; the owner's subsequent source-merge instruction is recorded below. CI and runtime acceptance have not passed, so issue completion remains open. The shared host pause was not removed to bypass this restriction.

CI must run the full service/Web suite, native logic tests, Simulator build, real Simulator Keychain restoration tests and existing synthetic native interaction acceptance. Provider consent, physical-device behavior, the deployed private service and TestFlight are not established by these checks.

## Owner-requested merge — November 4, 2026

After disclosure of the remaining verification gates, the owner explicitly requested merging PR #21. Integrating voice PR #20 preserves both decision records. Integration review found that a temporary configuration failure could consume queued voice transcription intent; unknown capabilities now leave that intent durable and retryable, with capture/conversation regressions added. No CI status or branch protection is changed, and the incident-owned pause remains intact. Source merge does not complete browser/native runtime acceptance, deploy the private service or publish TestFlight.

After integration, all 46 HTTP/identity-context/Store/OAuth checks and `npm run check` passed again. The first integration attempt lacked the newly added `ws` dependency; its log is retained, and the rerun reused the voice worktree's matching dependencies. Independent integration re-review found no outstanding P0/P1/P2. The new native integration regressions remain unexecuted; no native build or runtime evidence is inferred from the server results.
