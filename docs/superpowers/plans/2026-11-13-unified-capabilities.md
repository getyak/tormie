# Unified Capabilities Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans task by task. The owner explicitly authorized direct implementation and cross-device verification; no further plan approval is required.

**Goal:** Let Tormie, Pi, Codex and Claude actually call account-configured tools and read selected portable Skills from the same account setup across Mac, Web and iPhone.

**Architecture:** Account setup and Agent overrides resolve into one invocation manifest; existing grant tables are transactional enforcement projections. Vendor adapters expose a private scoped broker rather than copying provider credentials. Host-local files/services remain bounded by their existing host permissions.

**Tech Stack:** Existing Node 22+, SQLite, MCP SDK 1.32.2, shared Web/Mac UI, SwiftUI.

**Spec:** `docs/superpowers/specs/2026-11-13-unified-capabilities-design.md` (owner approved November 13).

## Global Constraints

- Preserve original inputs, source versions, inspected evidence and drafts.
- Account setup changes never silently widen an existing Agent's access.
- Reuse existing connection/card/history validators and mandatory exact-action reviews.
- Secrets stay in account/host credential stores, never model inputs or vendor global configuration.
- Portable Skills cover versioned instructions and bounded UTF-8 resources; unsupported scripts/dependencies remain unavailable.
- Use synthetic data only; verify account isolation before live test-workspace operations.
- Keep current 300s remote / 170s CLI / 90s approval deadlines; no uncertain external-write replay.
- No paid CI, service deployment, App replacement or distribution implied.

## Review Focus

1. Inheritance changes and legacy grant writes cannot diverge from their enforcement projections.
2. Duplicate tool names, stale schemas and revoked Skill versions must not cross identities or leak evidence.
3. CLI cancellation, MCP startup failure and bounded approval waiting must retain truthful receipts.
4. Remote host/contact mapping, restart and account changes must not reuse another execution lease.
5. Old clients/servers, partial sync and unavailable dependency states must preserve drafts and avoid false success.

## Shared interfaces and ownership

`setup = {connections:[{id,tools:string[],autoApprovedTools:string[],scope?:'selected'|'library',allowCollectionSave?:boolean,schemaHashes:Record<string,string>,allowHostLocal?:boolean,catalogHash?:string,hostCatalogHash?:string,hostCatalogRevision?:number}],skills:[{id,version}],links:[{id,label,url}]}`. Logical built-in IDs are `tormie-cards` and `account-conversations`; map to existing server policy IDs internally.

`GET /capability-library -> {library:{connections,skills,links}}`; connection definitions use existing Mac names `inputSchema`, `schemaHash`, `requiresConfirmation` and include `generation`, `status`, `location`. Skills expose immutable `{id,version,name,description,instructions,requires,hash,resources:[{path,hash}]}` metadata.

`GET/PATCH /workspace-setup -> {revision,setup}`; PATCH takes `{expected_revision,setup}`. `GET/PATCH /agents/:id/capabilities` uses `{expected_revision,expected_workspace_revision?,mode:'workspace'|'custom'|'none',setup?}` and returns `{revision,mode,setup,manifest}`. Public PATCH writes require a stable payload-bound Idempotency-Key; workspace inheritance also requires the exact reviewed workspace revision. An unconfigured legacy Agent is Custom with its current exact grants. Changing defaults affects only explicit workspace inheritors.

`manifest = {agent_id,revision,setup_revision,mode,connections:[{id,name,kind,location,status,generation,tools:ToolDefinition[],autoApprovedTools,scope,allowCollectionSave,grantRevision?}],skills:SkillVersion[],links,unavailable:[]}`. Invocations freeze the manifest; live authority is rechecked. `GET /agents/:id/capabilities` is metadata only; selected-source refs enter admission separately.

Portable Skill creation/update takes `{name,description,instructions,requires,resources:[{path,text}]}` and expected version on update. Resource reads take exact owned `{id,version,hash,path?,offset?,limit?}`, return bounded text/continuation, and verify the selected manifest. No arbitrary paths/URLs.

Generic bridge consumes `{directory,connections,skills,runId,broker,onEvent,onCancel}`. Broker operations are `context-check`, `describe`, `call`, `skills-list`, `skill-read`; trusted invocation identity is attached by the host. External aliases map exactly to `(connectionId, original name)`; retain builtin card tool names. Keep existing card-only exports backward compatible.

Task ownership: Task 1 owns shared service configuration, Skills, grant projections, HTTP/config gates and service Tormie integration. Task 2 owns generic MCP/CLI/Pi adapter transport and its tests, not Mac server integration. Task 3 owns remote execution protocol, server remote tool broker, host scheduling and tests; request HTTP construction changes through Task 1. Root owns Mac account projection/runtime/server integration, settings UI, native/Web integration and final acceptance. Do not overwrite another owner's files; coordinate boundary edits.

### Task 1: Account configuration and selected portable Skills

**Files:** new `server/capability-library.mjs`, `server/skill-library.mjs`, route helper; modify `server/http.mjs`, `connections.mjs`, card/history grant writers, `runs.mjs`, `run-tools.mjs`, `card-tools.mjs`; tests under `tests/server/`.

**Interfaces:** Produces the shared HTTP DTOs above and an owned library/resolver available to run and remote brokers. Existing grant writers route through resolver hooks; account updates and policy projections commit atomically. Provide metadata-only `tormie_notes_stats`.

- [x] Write failing owned-library, setup CAS/inheritance, legacy override, duplicate-name, Skill resource bounds/revocation and scoped count tests.
- [x] Run the new tests and observe RED.
- [x] Implement library/versioned setup and Skills; materialize exact existing policy tables, preserve old grants and stable canonical remote contacts, advertise capability support.
- [x] Route service Tormie Skill discovery/reads through selected versions and tool discovery; retain source evidence and mandatory confirmations.
- [x] Run affected service tests GREEN; record exact commands/results and commit owned files.

### Task 2: Actual Pi, Codex and Claude capability transports

**Files:** generic bridge module, compatibility `codex-card-bridge.mjs`, `cli-harness.mjs`, `pi-guard.ts`, `pi-environment.mjs`, focused Mac tests, optional shared alias helper under `packages/capabilities/`.

**Interfaces:** Consumes manifest connections/Skills and host broker above. Produces generic private MCP tools, Skill list/read, backward compatible card exports, both Codex and Claude configurations and <=5s lease validation/cancellation. Does not change account authority or Mac server route ownership.

- [x] Write failing actual SDK stdio/socket tool-and-Skill tests with two same-named services; assert no upstream credentials, revoked reads and exact cancellation.
- [x] Run tests RED.
- [x] Generalize the existing credential-free bridge; connect Codex and Claude through strict private configuration, selected tool allowlist, disabled unrelated native tools and truthful terminal result handling.
- [x] Register Pi Skill access and selected service tools; carry versions and resource reads without globally installing packages.
- [x] Run affected bridge, CLI, Pi and cancellation tests GREEN; commit owned files and record installed CLI limitations explicitly.

### Task 3: Cross-device tool/Skill use and approvals

**Files:** `server/remote-agent-tools.mjs`, `remote-agent-chat.mjs`, `apps/macos-prototype/remote-chat-tools.mjs`, `agent-host.mjs`, focused server/Mac remote tests.

**Interfaces:** Consumes the account resolver/Skill library and current connection executor. Extends existing task discovery/calls to selected Skills and external tools while retaining host session/lease binding. Pending exact-action review persists; only the same live runtime can continue. Coordinate shared constructor wiring with Task 1 and Mac server wiring with root.

- [x] Write failing remote synthetic research tool + Skill resource flow, cross-account isolation, revocation and approval restart/expiry tests.
- [x] Run RED, then extend the broker with existing connection prepare/decision receipts and frozen/live manifest checks.
- [x] Release active execution capacity while approval waits; bound one suspended runtime per host, reacquire capacity before continuing, keep all existing deadlines.
- [x] Preserve inspected source references, final grounding, uncertain writes and offline states across phone/Web invocation.
- [x] Run affected remote tests GREEN and commit owned files; communicate the constructor and approval DTOs to root.

### Task 4: Mac account projection and invocation refresh

**Files:** `apps/macos-prototype/account-capabilities.mjs`, `server.mjs`, `capability-runtime.mjs`, `account-connections.mjs`, `capability-library.mjs`, tests.

**Interfaces:** Fetches the account resolver, maps local contacts to canonical account IDs without creating cloud shadow Agents, preserves host-local ceilings, freezes the next Send's manifest. Dispatches bridge/Pi Skill operations through account validation. Same visible conversation, refreshed isolated runtime.

- [x] Write failing account projection/canonical identity, old-server, same-conversation next-Send refresh and revoked resource tests; observe RED.
- [x] Implement cached metadata projection with live validation, no cache-to-server overwrites and no credentials in adapter arguments.
- [x] Connect both CLI adapters and Pi to Task 2 transport; preserve selected-source scope and history revalidation.
- [x] Run focused runtime/account/server composition tests GREEN and commit.

### Task 5: One configuration destination on Mac, Web and iOS

**Files:** new shared Web capability settings module/styles, existing settings/router/connection surfaces; native capability models/view/API, tests; Mac asset admission/package manifests.

**Interfaces:** Consumes library/setup/selection HTTP DTOs. Displays effective tools, selected Skill versions/dependencies, host availability and Saved/Pending/Applied states. Existing entrances open the same destination; legacy clients retain compatible grants.

- [x] Write failing settings flow tests for workspace selection, per-Agent Custom/Conversation-only, CAS error retention and missing dependencies.
- [x] Implement account setup and Skill/resource import/create/update review, reference links, explicit affected-Agent apply review and metadata summaries.
- [x] Integrate native settings and complete exact-action review compatibility; preserve drafts on unsupported service/failed save.
- [x] Inspect desktop/narrow states, keyboard interaction and source/draft continuity; run affected browser/native tests and builds, then commit.

### Task 6: Whole-feature acceptance and review

**Files:** synthetic integration acceptance under `tests/integration/`, verification record, approved design status and API/structure docs.

- [x] Run full `npm run check`, `npm test`, affected Mac suite/native bundle build and native iOS tests/simulator build; capture logs outside Git.
- [x] Use actual installed Pi/Codex/Claude with a synthetic service and selected Skill, verifying real tool receipts; service Tormie gets the same synthetic selected workflow. No private notes enter providers.
- [x] Use product-qa for Tormie simulator; test same configuration and execution from iPhone/Web to Mac, offline host, revoked permission and an exact reviewed synthetic external action.
- [x] Obtain fresh whole-branch review; reproduce and fix material findings with meaningful tests.
- [x] Record executed versus blocked checks accurately, commit final source/docs and provide concrete reviewable release status. Deployment/distribution remains a separately authorized operation.

## Pre-flight decisions

- Task 1's camelCase portable manifest deliberately matches existing Mac capability descriptors; only HTTP grant adapters translate old snake_case policy fields.
- Task 2 preserves card-only exports for existing tests/clients while adding generic transport; no implicit broad capability grant.
- Task 3 receives the resolver through explicit construction; no import cycle from HTTP or separate permission cache.
- Root integrates after component tests; a frozen run and current account selection must both permit access.
- User authorized execution of the approved design; implementation continues without another plan-approval pause.

## Final delivery

All implementation tasks above are complete. See [the dated implementation and verification record](../../unified-capabilities-2026-11-13.md) for final totals, real-provider evidence, the resolved review findings and release boundaries. Execution uses the existing service/Mac brokers; bounded serial read batches reduce CLI cold starts without adding grants or extending deadlines.
