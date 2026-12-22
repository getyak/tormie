# Account connections and confirmed Gmail actions

## Update on 22 December 2026

The shared service now connects Gmail, Google Calendar and Google Drive independently through Google OAuth. These are built-in API adapters. Linear uses the official remote MCP endpoint. A live test workspace completed a synthetic search on each service both directly and through a single Tormie chat. Write tests used simulated providers. Google verification for public distribution remains pending.

New owner-initiated connections can grant tools to the main Tormie Agent when it uses custom permissions. The initial grant preserves existing choices, leaves other Agents unchanged and does not override a workspace or disabled configuration. Tormie checks the selected tool, arguments and current grant before dispatch.

| Connection | Ordinary automatic reads | Requires individual approval |
| --- | --- | --- |
| Gmail | Search and read threads | Save a draft and send a message separately |
| Google Calendar | Search and read events on the primary calendar | Create or edit a personal timed event without guests or recurrence. An edit must match the current event version. No delete tool is provided. |
| Google Drive | Search files and read text from Docs, Slides, plain text, Markdown and CSV | No write tools |
| Linear | Recognized read operations with matching read-only annotations | Other validated operations, including issue changes |

Use the dedicated Google client and callback described below. Enable each corresponding Google API. Calendar requests `calendar.events.owned` and Drive requests `drive.readonly`, each with `userinfo.email` to verify the account. Gmail uses its own profile endpoint and the Gmail scopes listed below. The Google consent screen describes provider permissions. Tormie exposes only the tools above. See [Google restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) before wider distribution.

For Linear, browser authorization remains the standard flow. The service can also accept an owner-supplied bearer credential on the Linear preset. The larger tool directory budget applies only to the official endpoint. Individual schema checks and result limits still apply.

## Original report from 11 November 2026

The original branch `codex/shared-mcp-gmail-20261111` used synthetic service/browser acceptance and a locally packaged Mac preview. The following sections describe that earlier implementation and its verification.

## Product behavior

Library → Connections stores an account connection once. The owner independently selects discovered tools for Tormie and personal Pi Agents. Connection discovery grants no Agent access. The existing local-loopback MCP option remains local to the Mac helper; account-managed services use public HTTPS Streamable HTTP. Original notes and versions stay distinct from external mail and tool results.

Gmail tools search mail, read a chosen thread, save a plain-text draft, and send a reviewed message. To combine a note and mail, reference the intended exact note version in the conversation and ask the chosen Agent to read the relevant thread and compose a reply. Creating a draft does not send it. Sending uses a separate immutable full-message request, never a mutable draft identifier.

The confirmation displays the verified sending account, To/Cc/Bcc, complete subject/body, any reply thread/headers, and the absence of attachments. Gmail send always requires confirmation, even if other selected tools may run automatically. Changed content requires a new request. Changing the Agent grant, connection/schema, source context or account while waiting prevents the old request from dispatching. Denial and expiry are terminal. A dispatch receipt can be consumed only once; a lost acknowledgement is an uncertain outcome that must be inspected rather than silently retried.

Only current email-preview clients submit the email-specific confirmation and its canonical review digest. Older clients, including unchanged iOS builds with generic Allow once, cannot approve Gmail sending; ordinary tool approvals remain compatible. Shared Web waits for positive connection-library discovery before allowing mutations, preserves uncertain call identities, and resolves existing service presets without granting tools implicitly.

The initial compose tools support plain text and address-only ASCII mailboxes. Attachments and unsupported fields are rejected before dispatch. Read results are bounded, explicitly external and untrusted; they do not become original notes or authority to act. Model capability/quality and fixture-provider success remain separate evidence.

## Operator setup for real Gmail

Use a dedicated Google OAuth web-application client, separate from Tormie's Google sign-in. Enable the Gmail API in the existing chosen Google Cloud project. Configure its consent screen and the exact redirect URI:

```text
https://<your-tormie-service>/api/v1/connections/oauth/callback
```

Set the server-only `TORMIE_GMAIL_CLIENT_ID` and `TORMIE_GMAIL_CLIENT_SECRET`. Store them in the service's private environment, never in a committed file, chat message or screenshot. Configure these scopes:

```text
https://www.googleapis.com/auth/gmail.readonly
https://www.googleapis.com/auth/gmail.compose
https://www.googleapis.com/auth/gmail.send
```

For a Google app in external testing, add only the intended authorized Google accounts as test users. Broader public distribution and restricted-scope review follow Google's actual requirements. Google sign-in to Tormie is not Gmail consent; Gmail account selection does not link or merge Tormie identities. The connector verifies Google's actual Gmail profile and stores credentials encrypted under the existing connection key. No Gmail access token/refresh token enters Pi or model context.

If the dedicated client is absent, the product reports Gmail unavailable and does not fabricate a successful connection. After configuration, the account owner chooses Connect Gmail, completes Google's browser authorization, returns to Tormie and refreshes the connection. The UI then shows the actual Gmail address and grants tools separately to each Agent. The owner's requested real account is kept outside repository documents and fixtures.

This first-party connector uses Gmail REST APIs because the current official Gmail MCP preview does not expose a send tool. User-added remote MCP services remain independently configurable, including compatible OAuth and registered-client credentials. This implementation adds no new hosting or paid integration dependency.

## API additions

`GET/POST /api/v1/connections` and `POST /connections/:id/connect`, `PATCH/DELETE /connections/:id` manage the account library. A connection includes credential-free identity/status/tools and its separate Agent grants. Existing `/agents/:agent/connections` routes remain compatible. New policies name exact tools and include the expected connection generation.

`POST /agents/:agent/connections/:id/calls` prepares immutable arguments and optional exact source references. It returns the call id, actual tool schema/generation and trusted review. `POST .../calls/:call/decision` approves or declines the stored call; GET inspects its state. All use live interactive account sessions. Administration, authorization and sending are unavailable through existing scoped MCP API tokens.

Cloud chat retains its durable run/tool requests. Gmail dispatch verifies the persisted nonautomatic request's account, Agent, session, tool, arguments, full review, source references and grant/schema generations. The server claims a receipt before issuing a side effect. The Mac helper/Pi prepare and decide through the same service, with additional account/run/source leases on the helper.

## Validation record

Before this implementation, `npm run check` passed and the canonical `npm test` completed 838 tests: 837 passed, one pre-existing explicit private resident-overlay skip, zero failures. This establishes only the source baseline.

At source `b302211`, the five complete affected service test files passed **95/95** with serial execution: Gmail provider, shared connections, legacy connections, cloud chat tools and the selected-note/Gmail workflow. The workflow used real local HTTP with synthetic Google/model responses; it read a thread, created a draft, rejected generic or mismatched send confirmations, accepted the exact review once and preserved the original note text/version. This establishes orchestration and source handling, not real-model composition quality or delivery through Google.

After the final implementation fixes, the Web/Mac Gmail UI run passed **12/13**. Its only failure was a six-second fixture page-load timeout; that exact connection-draft scenario passed independently with the original timeout. A separate real local service/MCP conversation-consent scenario also passed unchanged in isolation. The implementer's broader affected Web/Mac run passed **55/56**, with its timed-out send-review fixture likewise passing independently. Neither partial run is reported as a green complete suite.

The broader pre-fix integration runs remain recorded: service/Web `npm test -- --test-concurrency=2` ran **880 tests: 877 passed, two failed, one existing explicit skip**; the full Mac suite ran **439: 432 passed, six failed, one cancelled**. Failures included browser navigation/startup deadlines and the real local conversation consent wait while host load averages ranged roughly 40–125. Isolated original-timeout reruns recovered account HTTP, prototype, sidebar, demo, conversation and Gmail cases. The final isolated tag-navigation file passed **8/14**; six cases still timed out loading the browser fixture before reaching their assertions. Host contention was observed; it does not by itself prove the cause of every timeout. No timeout was relaxed and no test was disabled. A complete green broad run on the final branch is still outstanding.

`npm run check`, `git diff --check`, the native Mac bundle build and its deep/strict ad-hoc signature verification passed. The standalone preview is outside Git at `~/.codex/outputs/tormie-shared-mcp-gmail/Tormie Gmail Preview.app`; it did not replace the installed app. Desktop/narrow screenshots contain synthetic messages only. Independent task reviews and one whole-branch review/fix wave accepted the provider, grants, exact email confirmation, preset compatibility and uncertain-receipt behavior. The last test-only restart-fixture correction was also reviewed. Logs and reports are retained outside committed source.

Read-only inspection of the existing private-service configuration found Google sign-in configured but no dedicated Gmail client. The Google Cloud credentials page eventually opened after browser-control timeouts; control then failed before a project or client was configured. No Google configuration, service configuration, Gmail authorization, real read/draft/send or private-record operation occurred. Real Gmail therefore remains a setup/consent gate, followed by separate acceptance against the deployed service. No real mailbox was used to construct fixtures or screenshots.

## Implementation choices and remaining work

This branch starts from the existing clean Mac-capable source `74e8ab3`, rather than the older `main`; integrating it requires resolving that branch dependency. Gmail uses four narrow first-party REST tools, which Tormie must maintain alongside its generic MCP client. Plain-text-only composition leaves attachments and richer address forms for later work. Unchanged iOS clients cannot approve Gmail sending and must use the current Mac/Web full preview.

Before live acceptance, configure the dedicated Google client and redirect, make the reviewed service/client changes available in the intended environment, then let the owner authorize the intended Google account. Verify the actual profile returned by Google, grant tools separately to Tormie/Pi, and use synthetic test mail and a selected synthetic note for read/draft acceptance. Any send still requires the owner's full-message confirmation. Public Google verification and distribution remain separate work.

## References

- [Google OAuth web-server authorization](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Gmail sending and MIME](https://developers.google.com/workspace/gmail/api/guides/sending)
- [Gmail draft behavior](https://developers.google.com/workspace/gmail/api/guides/drafts)
- [Gmail scopes and verification](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail MCP preview tools](https://developers.google.com/workspace/gmail/api/reference/mcp)
- [Implementation design](superpowers/specs/2026-11-11-shared-mcp-gmail-design.md)
