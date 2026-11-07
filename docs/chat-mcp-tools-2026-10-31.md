# Chat MCP tools and Mac mini management

> Historical report recovered during the November 7 source integration. Its results describe the dated source and observed environment; fresh combined-source checks are recorded separately in `source-sync-2026-11-07.md`.
Date: October 31, 2026, Asia/Singapore.

Status: implemented and deployed to the owner-private Mac mini service as `20261031-chat-mcp-092c342cb7e8`. Native release/TestFlight and physical-device acceptance remain separate.

## Delivered behavior

Interactive chat initially exposes only `search_tools`. Search returns relevant tools from the current agent's connected, enabled services; it does not execute anything. Up to five matches are ranked by service/name/description, and only selected schemas are loaded. Stable connection-specific aliases avoid same-name collisions. Search is lexical, not a claimed embedding or semantic index.

An actual model tool call creates a durable request with the exact service, tool and arguments. The default is Ask; the run releases its worker while awaiting approval. Allow once, Decline, result, failed-before-start, cancellation and uncertain external outcome are distinct. Explicitly selected automatic grants are rechecked after the MCP handshake. Remote annotations cannot grant permission. Connection generations and schema hashes bind approval to the discovered tool version; changed definitions remove prior automatic grants.

Native and Web display these requests inside Chat, retain drafts, and refresh existing run activity across clients. A new client advertises `X-Tormie-Chat-Tools: 1`; the service additionally requires an interactive session. Older installed clients without an approval UI retain ordinary chat and cannot enter invisible tool approvals. API tokens, capture feedback and schedules do not acquire tool execution permission. Raw tool events are excluded/redacted from API-token run/message-discovery/sync responses; normal final assistant messages remain covered by the existing message-read scope.

Current same-owner sessions may decide on another device while the original authorizing session remains valid for execution. Revoked/expired original sessions cannot execute; safe denial and queue reconciliation terminate orphan requests so later conversation is not blocked. Dispatch identity is persisted before the external action. Retries reuse completed results; interrupted or unacknowledged dispatches remain uncertain rather than automatically repeating effects. Results are bounded, quoted external data, separate from user-authored messages and original records.

Connection configuration includes per-agent enablement and explicit per-tool automatic grants, plus six presets: Tormie tools (managed gateway), DeepWiki, Context7, Notion, Linear and GitHub. Presets are configuration entrances, not connected accounts. Context7 uses the user's key; GitHub uses a PAT, with browser OAuth requiring an unsupported separate registered client. Notion/Linear use compatible dynamic-registration OAuth. Actual authorization/refresh with those personal third-party accounts has not been performed.

## Limits and infrastructure

Each run has at most 12 provider tool turns, eight external calls and eight loaded definitions. Individual schemas/arguments, loaded metadata, results, provider wire bytes and the complete context including images/tools/continuations have explicit bounds. Unsupported parallel calls fail before execution. Local stdio, arbitrary command execution and filesystem mounts are not user-configurable transports.

The managed service is the [dedicated Docker MCP Gateway](../ops/mcp-gateway/README.md) on the existing Mac mini/Colima environment. Only the exact operator-configured loopback URL is exempt from the public-HTTPS rule; users cannot override it, escape to another path or redirect into private network resources. The initial managed tools are current time and timezone conversion, with no linked personal accounts. Other Mac mini products and their MCP instances are preserved.

## Verification

Synthetic provider/local-MCP tests exercise lazy search/load, frozen approval, denial, explicit automatic grants, revocation races, retries, restart, cancellation, source loss and account boundaries. Independent review found raw tool events leaking through scoped-token sync and expired-session approval blocking the queue. Both were reproduced failing, fixed, and independently rechecked (25 focused tests passed). A legacy-client regression was also observed failing before capability negotiation was added. The responsive navigation test-helper race was reproduced with delayed resize events and fixed through readiness checks, without changing product navigation or increasing timeouts.

Final verification passed all 324 Node/Web tests with two test-file workers, 358 native checks, three Python fixture checks and the simulator build. Earlier unconstrained simultaneous browser/Swift runs hit a three-second sync deadline or fixture startup, and another run hit an existing retry-button wait; these failed runs are retained in local logs. No acceptance deadline was relaxed. The full bounded run passed, and isolated 4,515-record peer visibility measured 796/1,310/1,302 ms. Actual synthetic simulator approval and Web approval/results/settings screenshots are outside Git. Mac locking prevented a final native result-screen interaction; HTTP/native result handling was verified independently. No physical device, VoiceOver speech or hardware keyboard acceptance is claimed.

Actual Mac mini staging used a separate synthetic account/database and the configured DeepSeek Flash provider. The model requested `search_tools`, loaded the actual gateway time tool, waited for approval, invoked it with `Asia/Singapore`, and replied with the returned timestamp. This succeeded twice against the actual Docker-managed Time server. No imported record, real personal account grant or historical archive content was used.

## Private activation

The private source was activated only after staged real-provider checks, an online backup and an independent restore verification. The previous `20261031-composer-0.1.3` source remains available for rollback. Private configuration differs only by the two managed-gateway settings; all pre-existing original revision hashes and original asset hash/size metadata were reconciled against the backup and preserved. No credential or backup contents are in Git.

The supervised `com.getyak.tormie-mcp` gateway exposes only its authenticated loopback endpoint and two Time tools. Vendor protocol logging is disabled at the LaunchAgent output boundary. Existing Docker/Colima services and product-specific MCP instances were preserved. A locally downloaded, digest-verified arm64 OCI image was relayed because direct registry layer downloads were slow; the gateway still uses the official catalog's pinned image digest.

After activation, an isolated synthetic account used a Chinese prompt with the actual configured DeepSeek Flash model. It discovered the tool, suspended for approval, executed the gateway's `get_current_time`, and answered with the returned Singapore timestamp. The same live check verified raw-tool sync redaction for a scoped token and ordinary chat for a legacy client without the capability header. Its temporary grants/session were revoked and the connection disconnected. Private HTTPS health/configuration were also verified; the command-line proxy required an explicit bypass for the Tailscale address. No public DNS/Funnel or native publication was performed.

Real personal third-party OAuth/PAT flows, token refresh against those services, physical-device UI/VoiceOver and host reboot/power-loss behavior remain outside the observed acceptance. Presets and schema compatibility are not a claim that those personal accounts are connected.
