# Account-wide connections, tools and Skills

Date: November 13, 2026 (Asia/Singapore).

Status: design for owner review; independent builder check complete. The owner requested design and implementation and selected **account-wide configuration with device-local capabilities retained**. The detailed defaults and contracts below are proposed implementation decisions, not shipped behavior. No existing account permissions have been changed.

## Intent and acceptance case

Configure a service or Skill once in Tormie, choose the Agents that may use it, and have every supported executor actually receive an executable, scoped capability interface. Changing the responder must not discard the conversation, draft, inspected sources or tool receipts.

The immediate failure is concrete: a connected Pi can only read/write workspace files, while Codex has selected-source card access with no source selected in a direct chat. Both appear connected but cannot answer a basic note question. Fix the product contract rather than injecting an instruction claiming unavailable access.

The target case is: enable owned-library reading and a synthetic research connection in workspace setup; select that setup for Pi, Codex, Claude Code and Tormie; ask each to find a synthetic note and use its selected research tool with the same selected Skill; inspect the original references, actual executor and receipts. A reviewed external write must go through the same confirmation regardless of executor. Revoking a tool blocks further calls, including a previously prepared approval. Repeat from iPhone with the configured Mac host online, and observe an accurate offline state when it is unavailable.

## Existing implementation and approach

Source baseline: `e0f6553`. Existing pieces are useful and must be extended:

- `server/connections.mjs` owns account connections, independent Agent grants, encrypted credentials, immutable prepared calls and confirmed Gmail sends.
- `server/run-tools.mjs` discovers and invokes tools for the service Agent. Card/history access has its own source-aware grant validators.
- Mac `capability-library.mjs` and `capability-runtime.mjs` own local Skills, frozen run authority, selected tools and the native approval UI. `account-connections.mjs` projects account connections but restricts service-tool setup to Tormie/Pi.
- Pi uses `pi-guard.ts` and its `tormie_service` broker tool. Codex has a credential-free stdio/socket MCP bridge hard-coded to card tools. Claude currently rejects broker tools entirely.
- `remote-chat-tools.mjs` / `server/remote-agent-tools.mjs` provide a separate bounded, read-only phone-to-Mac tool protocol. They currently omit portable Skills and external connection calls.
- `AgentSpaceStore` stores per-Agent instruction Skills and reference links; Mac Library stores another versioned Skill collection. These are separate authorities today.

Two viable approaches were considered. A Mac-first library would be smaller initially, but phone/Web configuration and cloud execution would remain a second system and require another migration. The selected account-wide approach makes the shared service authoritative for portable configuration while registered hosts retain local execution and secrets. It costs a deliberate migration and adapter work, but fits the owner's selected cross-device scope. Copying raw MCP configurations and credentials into each vendor's global settings is excluded: revocation, account identity and action confirmation could not remain consistent.

Retain Node, SQLite, the current SwiftUI client, shared Web/Mac UI, official MCP SDK v1 and the existing private service. This work selects no new hosting provider, paid service or public distribution path.

## Product model

Use one **Settings → Connections & Skills** destination, reachable from existing account settings / More. It has three simple sections: Connections, Skills and Reference links. It replaces competing setup entrances; old entrances redirect to the relevant section. Agent details contains an effective-access summary and an optional Customize action.

**Connection** is one source of capabilities: Tormie notes, conversation history, an account remote MCP/Gmail connection, or a registered host-local connection. Show verified service/account identity, status, available tools, selected tools, affected Agents and execution location. A URL alone is not a verified connection. First-party notes/history appear in this same model but retain their existing validators.

**Tool** identity is `(connection_id, original_tool_name, schema_hash)`. Models receive a stable, length-bounded adapter alias that includes connection identity; a manifest maps it back to the original tuple. Two services exposing `search` cannot collide. Preserve input schemas and bounded results. Tool annotations are hints, not authority for automatic execution.

**Skill** is a reusable, immutable version with name, description, instruction body, content hash, optional relative resources and explicit capability requirements. Selecting a Skill does not select its required tools or widen note scope. Show missing dependencies beside the Skill. Existing instruction-only Skills work across all four executors. Supported text resources are loaded on demand through a scoped Skill reader, not pasted wholesale into every prompt.

Executable scripts, native libraries and vendor extensions are not universally portable. Retain their local package/version and dependencies, but mark them usable only on an executor with an explicitly supported, authorized runner. The first complete delivery supports portable instructions and bounded text resources; it does not promise general script execution on the service or isolated Codex/Claude. Importing a `SKILL.md` with missing referenced files must say incomplete instead of claiming the full Skill was installed. A Skill can already direct work through its granted MCP tools on every executor.

**Reference link** is an account-saved label and HTTPS URL. It can be included in selected Agent context as a reference; saving it neither connects MCP nor authorizes browsing. Explicit fetching uses an actual granted network tool. Keep personal Soul, Memory and model choices in Agent settings; sharing capabilities does not share those personal settings.

## Workspace setup and Agent selection

Maintain one versioned **workspace setup** containing exact tool selections, note/history scopes, automatic-call choices, selected Skill versions and reference links. Each Agent chooses **Use workspace setup**, **Custom**, or **Conversation only**. This is one shared set of defaults plus per-Agent overrides, not a new hierarchy of nested profiles.

Creating an Agent presents the effective setup and exposure once before activation. When the workspace setup has not been configured, make the lack of access visible and offer an explicit Enable note reading action. Existing Agents keep their current grants until the owner reviews Apply workspace setup; migration does not silently turn selected-source access into library access. The setup review lists affected executors/providers and explains that retrieved text enters those Agents' configured model context.

After library read is granted, ordinary search, list, count and exact-version reads do not repeatedly ask. Use bounded metadata for note totals instead of sending whole notes just to count them. Selected-source access remains available and never claims to cover the library. Imported historical records are not automatically scanned, embedded, transcribed or sent to a model.

Add a scoped first-party `tormie_notes_stats` metadata tool using the same card grant path. Return the count of current, visible, non-deleted record IDs within the granted scope and requested supported filters, the scope label and an `as_of` timestamp. An original and its transcript count as one note; historical versions and Trash do not count. Return no record body, ID list or unrelated account-wide total for selected-source scope. Older clients/catalogs simply do not expose this new tool until positively supported. Reading other tools' preview pages is not the implementation of an exact count.

Third-party tools default to Ask on each call unless the owner explicitly selects automatic execution for an exact discovered tool. Sending email, collection saves and tools requiring review keep their mandatory confirmation. Newly discovered tools and changed schemas are not automatically included, even for inheriting Agents. A human's deliberate setup update can change an inheriting Agent's next invocation without requiring identical manual edits on every Agent.

## Effective access and truthful readiness

Expose three different facts: executor connected; setup delivered/acknowledged; effective capabilities ready. The default summary can say “Notes: library · Research: 2 tools · Skills: 1” and an unavailable reason. Advanced details contain tool names, versions and receipts. Never imply that a healthy CLI sign-in proves a usable MCP tool chain.

Compute an invocation manifest from the selected setup intersected with current account grants, frozen source ceilings, actual executor support and current host availability. Missing optional capabilities produce explicit unavailable entries. A Skill dependency must be satisfied before that Skill is labeled ready. Failure to deliver a requested capability must remain visible; do not quietly fall back to conversation-only mode and mark the intended workflow complete.

At the next explicit Send, freeze current capability/Skill revisions for that invocation. Older human and assistant messages, authorship and exact source references remain intact. Material Soul/prompt conversation pins retain their existing rules. Updating portable capability selection must not create a separate user-visible conversation merely to refresh a stale runtime.

Pi sessions whose selected capability/Skill manifest changed restart their isolated runtime with validated, bounded conversation context; other adapters receive a new invocation configuration. Re-admit historical evidence under current grants before starting or continuing an application-controlled provider request. A run uses the intersection of its frozen grants and live authority. Grants added mid-run wait for the next Send. Revocation blocks every new broker call immediately at the authority; process cancellation follows the observation/lease rules below. Revocation cannot undo a call already dispatched; retain its confirmed or uncertain receipt and suppress disallowed later evidence.

## Unified invocation and execution

The shared service owns portable configuration, credentialed account calls and durable authorization/approval receipts. Each registered Mac owns local files, local secrets, executors and host-local connection execution. Reuse those two brokers behind one catalog/manifest contract; do not build a third independent permission runner or recursively mount Tormie's public agent-dispatch MCP inside itself.

An invocation is bound to user, canonical Agent identity, conversation/run, origin/session, setup revision, tool/schema/grant versions, source ceiling and, where needed, host installation and execution lease. The model sees only descriptions, schemas, selected instructions/resources and tool results. It never receives a general account session or upstream service credentials.

The common operations are discover, read selected Skill/resource, describe a tool, prepare/call a tool, inspect a receipt and cancel. The trusted host supplies invocation identity; model arguments cannot choose a different user, Agent, run, permission mode or approval. Reuse stable call identities and immutable arguments. A lost acknowledgement for an external write remains uncertain and is not automatically replayed.

All transports route to existing connection/card/history/exact-confirmation executors. Results retain source version, hash, coordinate and coverage; external content stays untrusted. Inherited source content cannot authorize a later write. Application-controlled provider turns recheck admitted evidence and live authority, including compaction or runtime restart paths.

Vendor-controlled Codex/Claude loops do not expose a proven interception point before every internal model request or compaction. Their supported guarantee is an invocation lease: validate before startup, every broker discovery/resource/call, result release and final-result admission; validate the live lease at most five seconds apart while the process exists; cancel the process on observed revocation, failed validation, sign-out, origin change or lease expiry. Do not claim per-provider-turn gating for those adapters. Already transmitted model context cannot be retracted, and an in-flight provider request may finish during cancellation. Report this adapter distinction in inspectable capability details, not as a fabricated readiness success. No global vendor context is inherited into the invocation.

### Executor adapters

| Executor | Interface delivered by Tormie | Required change |
| --- | --- | --- |
| Service Tormie | Existing native tool discovery/calling plus the common selected Skill manifest | Resolve workspace setup through existing source-aware RunTools policies |
| Local Pi | Extension-backed native service/Skill tools and its separately granted workspace tools | Replace independent local selections with the resolved manifest; refresh runtime at invocation boundaries |
| Local Codex | Private stdio MCP proxy exposing only this invocation's selected tools and Skill readers | Generalize the existing card-only bridge; keep vendor global configuration isolated |
| Local Claude Code | Private stdio MCP proxy with strict invocation-specific MCP configuration and exact bridge-tool allowlist | Add the same bridge; remove the blanket broker rejection; retain disabled unrelated native tools |
| Phone/Web → Mac Agent | Same account-granted capabilities and portable Skills through the leased Mac invocation | Extend existing task broker beyond read-only notes with durable approval suspension and result return |

Vendor-native Skills are an optimization, not the portable contract. The portable contract is selected metadata plus explicit instruction/resource retrieval. Install no global vendor plugin, MCP server or Skill as a side effect. Probe the actual installed CLI version/configuration; unsupported execution modes show an actionable reason. CLI-level permission to reach the private broker never bypasses Tormie's exact-call approval.

For large catalogs, advertise bounded service/tool metadata and use discovery plus exact schema lookup. Never add all schemas or all Skill bodies to every prompt. Discovery cannot execute a tool or grant its dependency.

## Account and host identity

Use the existing stable account contact for a Mac Agent, resolved from `(user, installation_id, local_agent_id)`. Do not create another cloud Agent solely so a local CLI can receive a connection grant. Store the explicit mapping and keep local IDs as device metadata. The same canonical contact uses the same account setup from Mac and phone.

Migrate legacy local-Pi shadow service identities only when the stored host registration and owner metadata prove the mapping. Never merge by name or across email addresses. Ambiguous identities retain their separate histories and grants, with a review-needed state; select a new setup deliberately rather than unioning permissions. The dedicated test account and private account remain distinct throughout.

## Local capabilities and remote actions

Account metadata may describe a host-local connection using a safe display name, installation ID, catalog hash and availability. Local filesystem paths, commands, tokens, private endpoint details and local Skill package bodies stay on that host unless deliberately imported as a portable account Skill. A Mac-local MCP can initially use the existing literal-loopback Streamable HTTP transport. Arbitrary stdio service installation is a separate supported-transport task, not an inferred new capability.

When a phone invokes an Agent on that Mac, granted local tools can execute there after the owner enables Use this Mac's local capabilities for that Agent. The phone receives bounded results and inspectable receipts, never the credentials or arbitrary file tree. The local execution ceiling still applies. Cloud execution cannot call a Mac-only tool without an explicitly supported host route; otherwise show Requires this Mac.

Persist pending external-action approvals before releasing a remote worker. Return an awaiting-approval state through the existing shared run/task transport, keep the complete immutable review available to Mac/Web/iOS, and resume only the same live invocation/host lease after a valid decision. A waiting call must not hold the host execution slot and deadlock its own approval/resumption. No automatic reroute to another Mac, no duplicate side effects after lease expiry and no acceptance of a generic approval for Gmail sending. Older clients that cannot display/approve the required review retain read-only inspection and direct the owner to a compatible client.

Durable approval means a durable review/decision/dispatch receipt, not a checkpoint of vendor reasoning. Keep a suspended live process only within a bounded pending-approval slot (initial limit one per host), while releasing the active execution slot; an approved invocation reacquires that slot before continuing. Retain the current remote task's absolute five-minute deadline, the local adapter's 170-second total invocation deadline and the 90-second per-approval limit, with each wait bounded by the smallest remaining deadline. Waiting does not pause or extend these deadlines. This intentionally favors honest expiry over a resumable vendor session. Restart, runtime loss or host-lease loss interrupts an undispatched pending call; a late approval cannot execute it. A call already dispatched becomes confirmed or uncertain according to its persisted receipt and is never automatically replayed. The owner can send a new explicit request after inspection. Durable checkpoint/resumption is deferred and must not be implied by a recovered review card.

## Persistence, API and migration

Extend the existing account connection storage; keep secrets in its encrypted credential store. Proposed new storage units are an account Skill/version library, workspace setup/revisions, Agent setup selections/overrides, migrated-configuration receipts and invocation capability manifests. Use owned rows, expected revisions and idempotency keys consistent with existing APIs. Avoid a second independent copy of upstream connection grants.

Proposed API additions under `/api/v1`:

- `GET /capability-library`: credential-free connections, first-party catalogs, Skills, reference links and available execution locations.
- `GET/PATCH /workspace-setup`: exact saved defaults and revision; PATCH requires the expected revision and idempotency key.
- `GET/PATCH /agents/:agent/capabilities`: inheritance/custom selection and an explained effective projection, resolved for a requested execution location.
- `GET/POST/PATCH /skills` plus exact-version instruction/resource reads: bounded, owned Skill management with immutable versions and reviewed import provenance.
- Invocation manifest/discovery/call/receipt operations behind existing authenticated run/host routes. They are not a public unrestricted tool proxy.

Existing connection, Agent Space, card/history and remote settings APIs stay compatible. A new advertised capability gates unified clients; old servers produce an explicit unavailable state and retain drafts, not a misleading partial Save. New setup writes and their underlying policy updates must be transactional; model discovery must never observe a partially applied setup. For host-local changes, distinguish account Saved from host Pending/Applied and verify the host's acknowledged manifest hash.

The workspace setup and explicit Agent overrides are the portable configuration authority. Existing connection/card/history grant tables remain enforcement projections, materialized together with the selected setup revision in the same transaction. All grant writers, including legacy policy endpoints, pass through this resolver: a legacy per-Agent edit makes the affected Agent Custom before changing its exact policy. Neither an old Mac cache nor a host heartbeat may overwrite account selections. Local path checks and locally held secrets remain independent host execution ceilings. Portable account calls fail closed when the required live account validation is unavailable; existing local file-only behavior can remain local under its existing boundaries.

Skill resource reads accept an exact owned Skill/version/hash and a package-relative resource identifier, never an arbitrary path or URL. Restrict the initial portable resource type to validated UTF-8 text, impose per-file/package/result budgets, reject traversal, absolute paths, symlinks and malformed encodings during import, and preserve the immutable resource manifest. Resolve references against that version's package root. Returned instructions remain subordinate to product policy; resource text is quoted data. Each invocation can retrieve only the Skill versions in its manifest and must recheck current selection before exposing later results. No server-side script, network or arbitrary filesystem reader is introduced by this resource API.

Migration first inventories metadata. Preserve all existing grants and exact versions. Import eligible Mac instruction Skills through a deliberate account import review with content/dependency inventory; local paths and secrets are excluded, referenced files are not silently dropped, and duplicate content is identified by hash without merging unrelated identities. Convert Agent Space inline Skills through the same immutable version model, preserving old message/version references. Account reference links migrate without fetching them. Interrupted imports can resume via receipts. Never initialize a real production workspace from a synthetic fixture or flatten a more restrictive existing Agent grant into workspace defaults.

## Implementation sequence and ownership

This is one cross-platform feature with ordered, independently verifiable deliveries:

1. Shared catalog, versioned portable Skills, workspace setup, canonical Agent bindings and compatibility gates. Adapt existing grants instead of introducing parallel authority. Add service contracts and migration fixtures.
2. Common invocation manifest and generic private MCP bridge. Wire Pi, Codex and Claude; carry portable Skill/resource access; refresh capabilities on the next Send in the same conversation. Keep original source validation and exact confirmations.
3. One Settings destination and effective-access summaries on Mac/Web/iOS. Support the explicit Apply workspace setup review, dependency errors, host acknowledgment, credential entry and compatible exact-action approval.
4. Extend phone-to-Mac invocation to the same catalog and Skills; support leased local capabilities and durable remote approvals without occupying waiting workers. Complete synthetic end-to-end acceptance and publish a verification record.

Likely owning files: `server/connections.mjs`, `agent-space.mjs`, `remote-agent-tools.mjs`, `remote-agent-settings.mjs`, `run-tools.mjs`; focused new shared capability/Skill modules and HTTP adapters; Mac `capability-library.mjs`, `capability-runtime.mjs`, `account-connections.mjs`, `pi-guard.ts`, `pi-environment.mjs`, `cli-harness.mjs`, `codex-card-bridge.mjs`, `remote-chat-tools.mjs`, `agent-host.mjs`, capability UI; shared Web settings; native `AgentConnections*`, `AgentSpace*` and `ServiceClient.swift`. Keep transport adapters separate from account policy and credential storage.

The builder chooses small module boundaries, bounded page sizes and the exact safe alias encoding, documenting them in the implementation plan. The builder may not decide to copy credentials, silently widen old grants, omit a named executor or label script/resource dependencies ready without execution support.

## Verification and release gates

Use synthetic notes, mail and tool services only. Reverify test-account identity against the intended service and confirm it differs from the private account before data operations. No private archive text enters fixtures, logs, screenshots or automatic model requests.

Required meaningful cases:

- One configuration saved on one client appears on the others; mismatched revisions, unsupported service versions, offline changes and interrupted migration preserve drafts and show actual state.
- Each of Tormie, Pi, Codex and Claude receives the same selected synthetic note/research tools and Skill version, executes real broker calls and returns inspectable sources and receipts. A CLI version that cannot run the bridge fails readiness honestly.
- Library scope can answer an exact note total without scanning texts; selected-source scope cannot reveal unrelated counts or notes. Same-named tools on two connections route to their exact schemas and owners.
- Skill instructions and referenced text resources reach every adapter through bounded reads; missing references, script runners or tool dependencies block the relevant Skill. Selecting a Skill alone grants nothing.
- A setup change takes effect on the next Send without losing the visible conversation or draft; revocation during discovery, model context preparation, a tool call or pending approval prevents further use. Already dispatched writes retain truthful receipts.
- External reads obey exact per-tool grants; email/external writes show the actual account, action and complete immutable review. Changed arguments, schemas, grants, hosts or sessions invalidate approval. Lost acknowledgements never cause duplicate writes.
- Phone-to-Mac uses the same canonical Agent and source ceilings; offline/revoked hosts, concurrent calls, expired leases and restart during approval cannot leak local capabilities or deadlock a worker.
- Two accounts and two Mac installations cannot use each other's manifests, Skill resources, approvals, local connection metadata or receipts. Model/tool arguments cannot replace trusted invocation identity.

Run `npm run check` and `npm test` for shared server/Web/tooling work; run affected Mac harness/runtime/browser tests and the native Mac build. Native changes require native tests and an iOS simulator build, with the registered product-qa entry for live simulator acceptance. Report provider, service, CLI, browser, simulator and physical-device evidence separately. No paid GitHub Actions, implicit provider purchase, private-service deployment, App replacement or TestFlight/public publication follows from design approval alone; carry source implementation through review and present concrete release evidence/decisions separately.

## References checked

- [MCP tools and aggregate-name collisions](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/tools.mdx).
- [Official MCP SDK 1.32.2 server documentation](https://github.com/modelcontextprotocol/typescript-sdk/blob/1.32.2/docs/server.md); retain the installed SDK's negotiated protocol instead of assuming a protocol upgrade.
- [Agent Skills package structure and progressive disclosure](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx).
- [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference); strict MCP configuration and disabling native tools are separate controls.
- Existing [account connection contract](../../shared-mcp-gmail-2026-11-11.md), [Agent continuity contract](../../agent-continuity-2026-11-12.md), [API contract](../../api-v1.md) and [Mac capability design](2026-11-09-macos-capability-library-design.md).

## Design review record

A fresh builder review identified two material ambiguities: the revocation guarantee inside vendor-owned model loops, and whether remote approvals implied checkpoint recovery after runtime loss. This revision specifies invocation-lease validation and cancellation for vendor loops, and durable receipts with bounded live suspension rather than vendor checkpoint/resumption. A second read reported no remaining material planning questions. This is design review only; no implementation, provider, service, simulator or physical-device acceptance is claimed.

## Implementation record

The owner-approved implementation is complete in source. [The dated verification record](../../unified-capabilities-2026-11-13.md) separates synthetic service tests, real installed CLI providers, simulator acceptance and unperformed release/physical-device steps. The original design and review text above remains the decision history.
