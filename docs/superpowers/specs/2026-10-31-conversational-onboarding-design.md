# Conversational onboarding and workspace entry

Date: October 31, 2026, Asia/Singapore.

Status: the owner confirmed the entry policy and conversational onboarding direction, clarified third-party/MCP connections, then requested implementation. This design preserves the selected approach and proposed mechanics; the [delivery record](../../onboarding-and-connections-2026-10-31.md) describes actual local behavior and verification. No deployment or release is implied.

## Owner-confirmed direction

- First use opens Chat. Tormie guides the user through onboarding, introduces recording and helps connect third-party services, including MCP services.
- Normal new sessions open Records after onboarding.
- Returning from a short absence preserves the current page, including an ongoing conversation. Entry from a reply notification targets the corresponding conversation.

## Approaches

| Approach | Tradeoff | Outcome |
| --- | --- | --- |
| Always open Records | Immediate capture and browsing; the user must discover conversational guidance separately | Not selected for first use |
| Always open Chat | A consistent companion entrance; routine capture and browsing require another step | Not selected for ordinary new sessions |
| Chat for onboarding, Records for ordinary entry, preserve active work | Each entrance supports its immediate purpose; requires explicit onboarding and navigation state | Selected by the owner |

## Proposed first-use flow

Use the actual Tormie conversation surface. Guidance is brief, appears one step at a time and allows ordinary user questions at any point. Optional quick replies and action cards support the conversation; the user need not follow a rigid questionnaire. Names, preferences and connections can be added later.

1. Tormie briefly introduces recording and returning to it together, then offers a first text, voice or photo record. Request media permissions only when the user chooses the relevant action.
2. Make saving the first record an explicit action. A conversational answer is not automatically a record. Preserve the original first, acknowledge the actual save state and keep derived text or interpretation separate. A failed save retains a usable draft and retry path.
3. Offer to connect an external service when it supports the user's stated purpose. Explain the benefit and requested access before the connection action. Connections are optional; no connected service is required to begin using Tormie.
4. Show an integration action card inside Chat. Authorization or credential entry uses a dedicated surface, then returns to the same conversation and pending step. Keep credentials out of message history, model context, logs and source control.
5. After a verified connection, describe the capability actually available. Offer one bounded, user-requested example; connecting alone does not trigger an archive import, history scan, model request or external write. Preserve source identity if external content is subsequently read.
6. Offer **See your records** and **Keep chatting**. Either may finish onboarding after the first-save acknowledgement. An explicit **Skip for now** can also finish without a record or a connection. Keep the current page until the user chooses to leave it. Ordinary new sessions then default to Records.

Product copy remains English-first. Lead with recognizable service names and useful tasks. Keep custom MCP server configuration in an advanced connection action instead of teaching protocol terminology in the opening conversation. Only advertise available integrations.

## Connections and MCP

Third-party connections belong to the owned Agent module. Onboarding provides a contextual entrance; the agent's Connections section remains the durable place to inspect, reconnect or disconnect them. Additional agents must not inherit another agent's access automatically.

A saved URL, validated server, completed authorization, usable capability and completed task are distinct states. Show **Connected** only after the service verifies the granted access and discovers the permitted capability. Keep cancellation, failure and expired access recoverable without restarting onboarding.

The proposed initial MCP scope is remote HTTPS servers through a shared-service MCP client, reusing existing account and agent ownership. This is an implementation proposal, not an existing capability. Support each server's actual authentication method; use the MCP authorization flow for applicable protected HTTP servers. Do not assume all MCP servers use OAuth or require users to paste secrets into Chat. Local stdio servers and command installation require a separate product/runtime design.

Connection consent describes the server, data and capabilities involved. Subsequent actions stay within that grant and the user's request. Reading, changing and sending data have separately understandable scope; an integration or tool description cannot grant itself permission. Users can inspect activity and disconnect access. Reuse an already granted scope rather than repeatedly asking for the same authorization.

## Entry and progress proposal

Persist onboarding progress against the service origin and account, independently of record count, import history, agent Memory or model inference. Preserve the pending step across retries and device changes. Completion must be an acknowledged state, with an explicit skipped outcome where applicable.

Use explicit entry intent before a default route: a valid conversation/reply link opens its target; otherwise restore an existing live session; otherwise resume unfinished onboarding in Chat; otherwise open Records. Do not change a mounted page when a background progress refresh arrives. Authentication and ownership checks still apply to explicit targets.

For the initial implementation, native foreground return and same-tab Web restoration count as continuation; a fresh app launch or new Web session uses the default route. Avoid an arbitrary inactivity timer. This session boundary is proposed and must be checked against owner expectations.

Existing accounts should not receive a forced first-use flow based on missing legacy metadata. Proposed rollout policy: treat pre-rollout accounts as established and offer a deliberate way to open the guide. A record deletion or fresh installation must not restart completed onboarding.

## Current implementation gaps

The native workspace currently initializes to Records and keeps its selected page in view state. Web defaults to Records and stores its layout choice in session storage. The inspected API has no onboarding progress contract. Reply-notification routing is a product requirement here, not a verified shipping feature.

The existing [Tormie MCP server](../../../packages/mcp/README.md) exposes Tormie data to external MCP clients. Receiving third-party MCP tools requires the opposite role: a new MCP client and connection lifecycle. The current [Agent module](../../adr/0002-shared-agent-module.md) does not grant external tools; its saved links are not working integrations. Neither existing feature fulfills the requested onboarding connections.

## Acceptance before claiming implementation

- A new account enters Chat; a completed or explicitly skipped account starts a fresh session in Records. Another device respects the same acknowledged progress. Existing accounts follow the explicit rollout policy.
- Background return preserves the active conversation, record position and unsent draft. Explicit reply entry opens the owned target. Finishing onboarding does not force a page change during a conversation.
- First-record saving preserves the original, has recoverable failure and cannot duplicate it on retry. Ordinary onboarding answers do not silently become records or curated Memory.
- Connection success requires an actual permitted capability. Cancellation, expired grants, unavailable servers and an unsupported server remain distinct from success. Credentials never enter the conversation or model context.
- A connection can be skipped, inspected and disconnected. No unrelated history is read or external action performed merely by completing onboarding or connecting a server.
- Verify service and Web changes with the repository's Node checks, native changes with native checks and a simulator build, and actual remote connections separately. Synthetic provider/server evidence cannot establish third-party or physical-device acceptance.

Before implementation, select the first supported third-party services and the compatibility target for custom remote MCP servers. This document does not imply support for a particular service, local MCP execution or public production readiness.

## Protocol references

- [MCP authorization, July 28, 2026](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization): HTTP authorization, scope selection and transport-specific authentication boundaries.
- [MCP tools, July 28, 2026](https://modelcontextprotocol.io/specification/2026-07-28/server/tools): capability discovery, visible invocation and user control. The conversational interface above is Tormie's proposed product design, not a UI prescribed by MCP.
