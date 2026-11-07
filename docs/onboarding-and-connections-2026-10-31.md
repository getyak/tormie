# Conversational onboarding and remote connections

> Historical report recovered during the November 7 source integration. Its results describe the dated source and observed environment; fresh combined-source checks are recorded separately in `source-sync-2026-11-07.md`.
Date: October 31, 2026, Asia/Singapore.

Status: implemented locally. No shared-service deployment, TestFlight release or real third-party account authorization is included.

Later continuation: this record describes the first local delivery. The [chat-tool delivery](chat-mcp-tools-2026-10-31.md) supersedes its automatic-tool/deployment boundary with actual private-service activation; native publication and personal third-party acceptance remain separate.

## Entry and guidance

New accounts enter the existing Tormie conversation. Brief getting-started guidance introduces an explicit first text, voice or photo record, then optional service connections. Ordinary conversational answers remain messages. A confirmed original save advances the guide; selecting media or drafting alone does not. Users can skip without a record or connection and deliberately reopen the guide later.

Completion offers Records or continued conversation without forcing a page change. Fresh sessions after completion/skipping default to Records. The mounted native workspace and same-tab Web session preserve the selected page and drafts; native foreground return retains reading. Explicit supported conversation entry takes precedence over default routing. These handlers do not implement push-notification delivery.

Progress belongs to the service/account, with version checks and idempotent writes. A one-time migration marks accounts present at module initialization as established. Newer accounts remain new across imports and service restarts. Record count, library deletion, model inference and fresh installation do not determine completion.

Only an explicitly requested interactive Tormie conversation receives a bounded server-owned snapshot of the active guide stage/version and first-save flag. No original content or connection secret is added by that snapshot. Feedback, schedules and scoped API tokens do not gain it. The model cannot claim to save, connect or execute a tool itself.

## Remote MCP scope

Connections are account/agent owned. The guide offers an entrance; native Agent space → Connections and the Web account dialog retain management entrances. There is no invented supported-brand catalog.

The MCP SDK acts as a remote HTTPS Streamable HTTP client. Authentication supports no credentials, bearer tokens of at least 16 characters, or compatible OAuth services accepting dynamic client registration. OAuth uses discovery, PKCE, single-use state, a dedicated HttpOnly browser cookie and issuer validation before token exchange. Clients inspect actual status after browser return.

Connected requires actual nonempty permitted tool discovery. Authorization-required, unavailable, connecting and disconnected remain distinct. Users inspect tool schemas, review arguments and explicitly approve calls. Results remain labeled external results in Connections; they are not silently saved as originals or sent to a model. Automatic natural-language tool invocation is a separate capability.

Local stdio, legacy standalone SSE, pre-registered OAuth client configuration and Client ID Metadata Documents are outside this initial compatibility boundary. Refresh uses the SDK but has no separate real-third-party refresh acceptance. Unsupported services never receive a fabricated connected state.

## Credentials, network and recovery

Credential input is separate from Chat and excludes browser storage, model context, logs and plaintext receipts. The service uses AES-256-GCM with an owner-private `connections.key`. Workspace backup copies this key with mode 0600; restore verification rejects a backup whose manifest requires the missing key. Losing it requires reauthorization.

All server and OAuth discovery/registration/token requests validate public addresses and pin DNS. Production rejects private/local/special-purpose destinations and redirects. Response bytes, discovery pages/tools, duration and tool results are bounded. Loopback/transport overrides require explicit Node-test configuration. Invalid remote response construction rejects the operation instead of terminating the shared service.

Disconnect erases credentials, invalidates authorization flows and aborts current work; late results cannot restore the connection. It cannot undo an already dispatched external action. Stable invocation identities prevent a second dispatch on ambiguous retry; clients preserve those identities for the same unconfirmed reviewed call. An uncertain outcome tells the user to inspect the external service before approving another invocation. This is not an exactly-once guarantee inside a remote service, nor automatic recovery of pending client UI after a full process restart.

## Evidence and remaining acceptance

Baseline: 249 Node/browser tests passed. Missing progress/routes, missing guide context and absent first-use Chat guidance were observed failing before implementation. Additional real-service tests cover original-save response loss, completion, account isolation, active-session restore, MCP discovery/call/disconnect, OAuth and uncertain-call replay.

Independent read-only review reproduced a P1: a remote HTTP 600 status caused an uncaught Response-construction exception. A real child-process regression failed with that crash, then passed after status validation and callback rejection handling. No other confirmed P1/P2 was reported in the reviewed feature scope.

Final verification: `npm run check` passed; `npm test` passed 283/283; `npm run test:ios` passed 333 Swift checks and three Python fixture checks; the simulator build and `git diff --check` passed. The separate synthetic simulator app verified first-use Chat, explicit capture/save, connection discovery and reviewed tool results, completion while remaining in Chat, foreground return with an unsent draft, and a fresh launch into Records with the original intact. Fresh desktop, phone and short-height Web screenshots were inspected; guide actions and the composer remain reachable. Test accounts, MCP servers, provider responses and screenshots are synthetic. No private archive content or real third-party credential was used. Physical-device OAuth return, VoiceOver speech, real-provider onboarding quality and actual third-party authorization/refresh require separate acceptance.

See the [design](superpowers/specs/2026-10-31-conversational-onboarding-design.md), [plan](superpowers/plans/2026-10-31-conversational-onboarding.md), [API](api-v1.md) and [Agent boundaries](adr/0002-shared-agent-module.md).
