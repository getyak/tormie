# Task 3: Mac account connections and Pi approval broker

Status: implemented locally; final focused verification and commit recorded below. No deployment, private-account use, live OAuth authorization or real email was performed.

## Implemented

- Added `AccountConnections`, a credential-free projection of the account library. It preserves local workspace/card connections and instruction Skills, normalizes public schemas and trusted review metadata, and projects each Agent's independent grants and revisions. Discovery never creates a Pi service identity or enables a grant.
- Pi's UUID is resolved/registered remotely only when an account grant is saved. New signed-in remote MCP/Gmail creation and all subsequent management go through account service endpoints; explicit local loopback MCP retains its existing local broker and Keychain path.
- Account/library mutations check the current account before and after asynchronous requests. Forced refresh waits for older discovery and fetches fresh authority; acknowledged library mutations invalidate older pending discovery. Disconnect immediately closes cached tool authority even if the next refresh fails.
- `CapabilityRuntime` prepares account calls before displaying approval, persists the durable call ID and trusted review, and compares prepared generation/schema/grant revision against frozen/current authority. It rechecks account/run/Agent/source/schema/grants after preparation and after source validation immediately before dispatch. The original plus exact sources returned by previous successful card tools are bound into prepared service calls.
- Automatic permission is derived exclusively from runtime review context. Gmail send and trusted required-confirmation tools cannot gain automatic approval through grant saving, a forged cache, or model-supplied arguments. Explicit cancellation forwards a negative prepared-call decision. Lost/5xx dispatch acknowledgements and persisted uncertain/dispatching outcomes stay uncertain, without redispatch under a new local call ID.
- Tormie card refresh preserves account service grants and stable connection order. Tormie cloud requests advertise tool UI when service tools are selected independently of card grants. Shared-Tormie reply projection preserves the trusted `review` object.
- Library exposes Gmail availability, Gmail connection, reconnect/refresh, account remote MCP OAuth and explicit local loopback choices. OAuth client secrets/tokens remain write-only and are excluded from retained modal drafts. Browser opening accepts only service-returned same-origin `/api/v1/connections/` URLs; native uses the existing `openExternal` bridge. Focus return refreshes the account library.
- The send dialog renders verified From, every To/Cc/Bcc address, complete subject/body, no attachments, thread ID and reply headers. It exposes Send/Cancel and never falls back to generic Allow for a Gmail send without trusted review. Expired, removed, or changed requests lock the open dialog. The full body wraps and scrolls without truncation.

## RED to GREEN evidence

1. Initial focused account/UI run failed because `account-connections.mjs` did not exist, the send modal had the generic title, and Gmail send offered automatic permission. Implemented the account bridge and dedicated exact email review; those tests became green.
2. Runtime/shared-Tormie regressions failed because requests immediately entered approval without durable preparation, no prepared receipt was forwarded, and card refresh replaced service grants. Added preparation, frozen review/receipt forwarding and grant-preserving refresh; all became green.
3. Added and observed failures for uncertain dispatch acknowledgement, additional exact card source binding, forced refresh after earlier discovery, expired open-dialog Send locking, prepared-schema substitution, older frozen grant revision reuse, and disconnect cache closure when refresh fails. Implemented the corresponding guards and reran successfully.
4. Source/account/schema/grant-revision changes during asynchronous preparation are covered individually. Browser tests use explicitly synthetic records, Gmail identity, recipients and body.

## Verification

- Focused suite includes account-connections, capability-library/runtime, shared-Tormie, Gmail UI/browser, capability UI/HTTP, Agent chat browser, card-connection and Pi environment tests.
- An earlier broad focused run passed 83/83. The final run after disconnect cache hardening is recorded below.
- `npm run check` passed: JavaScript syntax, JSON, local entry resources, document links and required guidance. Final repeat recorded below.
- Full `npm test` completed with 872 tests: 869 passed, 2 failed, 1 skipped, approximately 314 seconds. Both failures are shared-Web onboarding expectations outside Task 3 ownership: `tests/web/onboarding.test.cjs:116` times out awaiting Connected, and `:203` waits for the old per-Agent POST connection endpoint. Root was notified with full diagnostics at `/tmp/tormie-shared-mcp-mac-task3-npm-test.log`; root owns those shared-Web integration updates. This full run overlapped active service/Web integration and is not a clean final integration result.
- Real synthetic MCP transport/HTTP completed an approved call and retained exact source versions; browser Send/Cancel and ordinary connection draft retention passed. No decision request occurred before the explicit Send/Cancel click. Secrets survived only in the mounted form and were empty after closing/reopening.
- No native Swift source or packaging list changed. Existing `build.sh` copies every helper `.mjs`, so the new module is included automatically. A native bundle build, simulator run and physical-device test were not performed by Task 3.

## Limits and follow-through

- Real Gmail provider consent, Google Console configuration, physical Mac-window interaction, and real read/draft/send acceptance remain unverified and require the separately intended operator/test identity setup. Fixture evidence does not establish those outcomes.
- Several connection grants are separate service requests; a later failure can leave earlier explicit grants saved remotely. The UI reports the error and refresh reconciles actual service state; no transaction across multiple connection grants is claimed.
- Existing disconnected account rows are terminal at the service; new connection creation is available. Reconnect is intended for authorization-required/unavailable active rows.
- Browser tests validate exact review and decision forwarding with synthetic UI transport, while service/provider integration is owned by Tasks 1/2 and root. No model-generated synthetic thread-plus-note end-to-end transcript is claimed here.

## Final Task 3 results

- Final focused suite: **84/84 passed**, 14.16 seconds (`/tmp/tormie-shared-mcp-task3-focused-final.log`).
- Final `npm run check`: **passed** (`/tmp/tormie-shared-mcp-task3-check-final.log`).
- Root subsequently reported fixes for both shared-Web onboarding failures; root is responsible for their combined rerun, final whole-suite verification and native bundle build.

## Independent review fix round 1

- Finding: `gmail_create_draft` receives the same trusted email review shape as sending, so the email branch incorrectly described draft creation as Send.
- RED: added a regression requiring `Save this draft?`, `Save draft`, `Saving…`, normal Cancel, and every trusted review field. Observed the expected failure: actual title `Send this email?` versus required `Save this draft?`.
- Fix: select draft wording from the trusted request tool name while retaining the complete review snapshot. `gmail_send_message` retains `Send this email?` / `Send` / `Sending…`; the send Ask policy and prepared-call approval boundary are unchanged.
- GREEN: focused Gmail UI/browser, capability UI, Agent chat browser and capability runtime suites passed **41/41**, 5.17 seconds. Added a browser regression proving draft approval offers Save draft, no Send button, no decision before the click, and the exact request decision afterward. The existing separate Send/Cancel, expiry and forced-Ask tests passed.
- Syntax: `node --check apps/macos-prototype/web/capabilities-ui.mjs` passed. No full npm rerun, native build, live OAuth or email operation was performed in this fix round.
