# Customer connections through Nango

GET-537. The owner requested Nango integration and working discovery, connection creation and connected-tool execution for Tormie and third-party Agents. This record separates implementation, actual synthetic OAuth/provider evidence and publication.

## Delivered behavior

Tormie, local Pi/Codex/Claude and leased remote Mac Agents receive four bounded setup tools: `tormie_connections_catalog`, `tormie_connections_list`, `tormie_connection_propose` and `tormie_connection_status`. A proposal creates an account-owned durable review entrance. The review identifies the requester, service and Agent; signing in and deliberately accepting creates the connection. OAuth happens in a separate browser surface. The person then reviews exact tool schemas and selects access for that Agent. New connections never silently enroll Agents or change workspace defaults.

Third-party MCP and CLI/API clients use explicit `connections:read`, `connections:write` and `tools:run` scopes. Ordinary existing tokens do not gain these scopes. `tormie_tool_propose` stages one exact call to an already-selected tool. A signed-in human reviews it, and the existing durable executor owns dispatch, outcome and replay. Neither an API token nor an Agent can approve its own proposal. Confirmed results are withheld when the requester, source grant, tool schema or local scope ceiling no longer permits access.

Shared conversations can explain connection discovery and pending review requests without selecting a note. These replies use service-owned connection metadata receipts, with the initiating session, Agent authority, requester's authority and current result checked again before delivery. They prove no note content or external execution. Both service models and remote Mac clients recognize this separate basis. The original reply remains readable; its mutable setup metadata is excluded from fresh history evidence.

New remote OAuth connections use Nango when configured. Existing direct OAuth, bearer, public and managed connections retain their paths. Nango stores and refreshes credentials; Tormie persists only encrypted connection/session references. Full product, account, connection, generation, request, provider, endpoint and broker environment bindings are verified before reading a current access token into backend invocation memory. That token is never persisted or sent to the model. Calls use the existing DNS-pinned transport and reject redirects. The shared Nango proxy allows upstream redirects, so tool execution deliberately does not use that proxy.

Disconnect immediately removes local access and queues encrypted credential/session cleanup in the same transaction. Revoked pending initiators are swept without the UI. Cleanup retries and late-grant watches survive restart and account erasure; they retain only the encrypted information needed to delete outstanding broker resources. A successful session deletion or an empty poll alone cannot prove that an earlier OAuth callback has closed. The original connection encryption key remains mandatory for startup, backup and restore while these tombstones exist.

## Notion access for the main Agent

For new direct setups from Plugins, the official Notion preset gives the main Tormie Agent access to the current tool catalog after successful OAuth and discovery. Tormie pins the tool schemas. Ordinary page search, listing and reading can run without a prompt. Searching users or requesting transcripts, discussions or file URLs needs review. Changes and deletions require confirmation. Other Agents receive no access.

The default is applied once. Reconnecting does not restore revoked selections. New official-preset setup proposals for Tormie follow the same one-time default; existing connections, proposals for other Agents, workspace inheritance and conversation-only settings retain their choices. A custom endpoint named Notion does not qualify. To check the default, search for a synthetic page and verify the result without approving a call. Verify that a proposed edit pauses before the provider receives it.

## Public documentation for the main Agent

New direct additions of Context7 Docs and DeepWiki follow the same one-time selection rules. Tool discovery alone sends no query. Subsequent automatic reads send the requested library identifiers and queries to Context7 or public repository names and questions to DeepWiki. The approved operations are `resolve-library-id`, `query-docs`, `read_wiki_structure`, `read_wiki_contents` and `ask_wiki_question` on their respective official, unauthenticated endpoints. Other discovered operations, including MCP resource access, start with review. A change to the selected tool schema invalidates its automatic grant. Adding the Context7 account preset or pasting a custom URL does not select the public preset.

## Recovering interrupted Notion setup

If an attempt shows “Connection interrupted”, open Plugins → Notion → Manage and retry that account. Complete the [Notion OAuth flow](https://developers.notion.com/guides/mcp/build-mcp-client) for the intended workspace. Check the callback against the configured Tormie service origin and the path `/api/v1/connections/oauth/callback`. Return to Tormie to check effective access. For an identity check, confirm a `notion-get-self` call and compare the workspace and user IDs. Tool discovery alone does not verify a call.

If retry returns HTTP 502, check the service error code and reachability of both configured Nango origins from the API host. An edge proxy can hide the original error. Do not log authorization URLs, cookies or credentials. On `nango_unavailable` or `nango_timeout`, an account-library browser preset with the exact official endpoint and empty broker state can start direct OAuth on initial setup or retry from `unavailable`. Existing broker sessions retain their binding. Custom endpoints still require a working broker when configured. A successful direct connection does not establish Nango health.

## Operator configuration

Use a dedicated `tormie-mcp-generic` integration backed by Nango's `mcp-generic` provider. Configure the exact API origin, Connect UI origin, integration, environment and Tormie service key with the `TORMIE_NANGO_*` variables in [the environment example](../.env.example). Only the operator can select trusted broker origins. The key needs exactly:

- `environment:connect_sessions:write`
- `environment:connections:list`
- `environment:connections:read`
- `environment:connections:read_credentials`
- `environment:connections:delete`

The pinned self-hosted runtime requires `read_credentials` for current-token reads and refresh. Its public DELETE endpoint accepts only `provider_config_key`; environment authority comes from the key. Dashboard credentials, key values, Connect tokens and account-specific links stay outside Git, logs and model results. The existing Talent Signal integration/key is separate and was not modified.

The observed Mac Nango API and Connect UI are private Tailnet services. Local/tailnet success does not establish public customer reachability. A production activation needs the real backend's independent broker reachability and browser authorization route; this implementation does not open a public tunnel or alter DNS.

## Actual acceptance

The real self-hosted Nango completed authorization-code consent against the [official MCP remote example](https://github.com/modelcontextprotocol/example-remote-server), using its explicit synthetic mock identity. SDK initialization discovered nine tools and a real `echo` call returned the supplied marker. Session and connection deletion were confirmed, exact-binding readback returned zero connections and subsequent use was denied before any target request. This proves the actual OAuth protocol and installed broker; it does not claim a personal Notion, Linear or Google grant or universal provider-side revocation.

A second isolated actual Tormie service ran the complete customer flow through its own HTTP APIs and an official SDK MCP client: external discovery and proposal, human review, real Nango browser consent, successful tool discovery, exact schema grant, external call proposal/approval/result, then real configured DeepSeek `deepseek-flash` discovery, exact-call approval, execution and confirmed reply. The workspace contained zero original records. Its disposable account was erased, the connection was removed, no broker cleanup remained pending and the browser profile was removed. Synthetic-only receipts are retained outside Git.

The complete OAuth and tool flow also passed through the actual shared conversation with the current metadata-release checks, still with zero original records. After account erasure, no broker deletion remained pending; one encrypted late-grant watch and its original key were retained for recovery rather than deleting its private workspace. A separate run used the installed Codex CLI as the third-party MCP client and completed the scoped discovery, proposal, review and real tool-result path.

The dedicated review page was exercised in Chromium at desktop and 390px phone sizes, including sign-in, refresh, tool selection and reload continuity. Both layouts had no observed page/console errors or overflow. This is browser evidence, not native distribution or physical-device acceptance.

## Regression evidence and release boundary

Tests cover cross-account and cross-product bindings, original/current session revocation, stale schemas and grants, transient-secret reflection, reauthorization, authority changes, late grants, account deletion, backup/restore key preservation, external local scope ceilings and approval replay. Independent review reproduced the failed reauthorization path, incorrect public DELETE query, broker authority drift and list/shutdown lifecycle issues before their corrections.

The first integrated full run reported 1,419 tests: 1,405 passed, five failed and nine skipped. Two failures exposed a deterministic provider fixture that selected the first non-search definition instead of the actual discovered counter tool; its explicit discovery contract was corrected and the real browser regression passed. Two voice fixtures used an unavailable decoder path; the unchanged tests passed when configured with the installed decoder. One existing transcript-menu click detached during that run and did not reproduce in isolation or its complete service file; it remains a recorded first-run flaky result, not a claimed product fix.

The second serial full run, with the installed decoder configured, reported 1,433 tests: 1,423 passed, one failed and nine skipped. A controlled delayed IndexedDB save reproduced that test reopening the editor before its previous Close completed. Two close/reopen fixtures now wait for the semantic closed state; the complete capture file passed 15/15 afterward. Product capture behavior and deadlines were unchanged. Temporary native CI also needed its child artifact check updated from the retired internal temporary path to the exact parent-allocated DataSSD artifact; seven native-summary and six runner-policy cases passed. Final actual GitHub job results and PR/publication state are recorded in the linked issue and PR.

Source implementation, local actual acceptance, CI, merge, public service activation and installed client distribution are distinct evidence states. No App Store/TestFlight release or physical-device result is implied here.

Both CI checkouts retain complete commit history and ancestry checks while filtering historical file blobs with `blob:none`. The pinned checkout action materializes the current source before removing authentication; the CI steps do not need remote historical file contents. All service, phone and Watch checks remain required.
