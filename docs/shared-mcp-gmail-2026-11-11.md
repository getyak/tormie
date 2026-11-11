# Account connections and confirmed Gmail actions

Status: implementation and integration in progress. Final executed checks are recorded below before delivery. This document does not claim live Gmail consent, shared-service deployment, physical-device acceptance or public release.

## Product behavior

Library → Connections stores an account connection once. The owner independently selects discovered tools for Tormie and personal Pi Agents. Connection discovery grants no Agent access. The existing local-loopback MCP option remains local to the Mac helper; account-managed services use public HTTPS Streamable HTTP. Original notes and versions stay distinct from external mail and tool results.

Gmail tools search mail, read a chosen thread, save a plain-text draft, and send a reviewed message. To combine a note and mail, reference the intended exact note version in the conversation and ask the chosen Agent to read the relevant thread and compose a reply. Creating a draft does not send it. Sending uses a separate immutable full-message request, never a mutable draft identifier.

The confirmation displays the verified sending account, To/Cc/Bcc, complete subject/body, any reply thread/headers, and the absence of attachments. Gmail send always requires confirmation, even if other selected tools may run automatically. Changed content requires a new request. Changing the Agent grant, connection/schema, source context or account while waiting prevents the old request from dispatching. Denial and expiry are terminal. A dispatch receipt can be consumed only once; a lost acknowledgement is an uncertain outcome that must be inspected rather than silently retried.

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

Final implementation checks, browser evidence and independent review will be appended after integration. Real Gmail consent/read/draft/send must be recorded separately from synthetic Google/provider fixtures. No real mailbox was used to construct fixtures or screenshots.

## References

- [Google OAuth web-server authorization](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Gmail sending and MIME](https://developers.google.com/workspace/gmail/api/guides/sending)
- [Gmail draft behavior](https://developers.google.com/workspace/gmail/api/guides/drafts)
- [Gmail scopes and verification](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail MCP preview tools](https://developers.google.com/workspace/gmail/api/reference/mcp)
- [Implementation design](superpowers/specs/2026-11-11-shared-mcp-gmail-design.md)
