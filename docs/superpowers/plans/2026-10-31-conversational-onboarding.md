# Conversational Onboarding Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for integration and superpowers:dispatching-parallel-agents for the independent native and connection modules. Steps use checkbox syntax for tracking.

**Goal:** Guide first-time users in Chat, persist onboarding across clients, connect real remote MCP services, and retain deliberate workspace navigation.

**Architecture:** Add account-owned onboarding state and agent-owned remote MCP connections to the existing shared service. Native and Web consume the same APIs, with compact guidance inside the existing conversation. Connection credentials stay outside chat/model context; discovery and deliberate tool invocation have explicit user actions.

**Tech Stack:** Existing Node/SQLite, MCP SDK, vanilla Web and SwiftUI; no framework or hosting change.

**Spec:** `docs/superpowers/specs/2026-10-31-conversational-onboarding-design.md` (owner requested implementation).

## Global Constraints

- English-first product copy and repository documentation; preserve unrelated dirty changes.
- First use opens Chat; completed/skipped fresh sessions open Records; foreground returns preserve active work.
- Ordinary chat replies do not become records. Save originals before claiming storage success.
- Connections are optional. No model/ASR/history scan or external write on connect.
- Use synthetic data for tests and screenshots; no private archive or live credential use.
- Local implementation only; no deployment or TestFlight publication.

## Review Focus

- Delayed former-account responses cannot reroute or mutate the new account.
- An existing account, fresh installation or deleted library must not be mistaken for a new user.
- Failed/replayed save and completion requests retain drafts and cannot duplicate records or rewind completion.
- Remote MCP endpoints, OAuth discovery/redirects and tool metadata cannot expose private network resources or credentials.
- OAuth cancellation, expired access, revoked connections and empty capabilities must remain honest, recoverable states.

## Shared interfaces

`GET /onboarding` returns `{onboarding:{version,status,step,first_record_id,updated_at}}`. Status is `active|completed|skipped`; steps are `welcome|record|connections|finish`. `PUT /onboarding` accepts `{expected_version,step?,status?,first_record_id?,restart?}` with Idempotency-Key. Pre-existing accounts are migrated to completed; new accounts start active. Completion is acknowledged, versioned and terminal unless deliberately restarted.

`GET /agents/:agent/connections` returns `{connections:[{id,name,url,status,auth_type,tools,updated_at,error?}]}`. `POST` accepts `{name,url,auth:{type:'none'|'bearer'|'oauth',token?}}` and returns `{connection,authorization_url?}`. `POST /agents/:agent/connections/:id/connect` retries discovery/authorization. `DELETE /agents/:agent/connections/:id` disconnects and removes usable credentials. `POST /agents/:agent/connections/:id/call` accepts `{name,arguments,approved:true}` and returns `{result}` for a deliberate invocation. OAuth completion is `GET /connections/oauth/callback`; the route is state-protected and returns a credential-free completion page. Clients refresh connection status after returning from the authorization browser.

## Tasks

### Task 1: Shared onboarding and entry contract

Files: create `server/onboarding.mjs`, `tests/server/onboarding.test.mjs`, `tests/server/onboarding-http.test.mjs`; integrate `server/http.mjs`.

- [x] Write and observe failing tests for legacy migration, fresh accounts, version conflict, replay, terminal completion, owned original references and interactive-session restrictions.
- [x] Implement `OnboardingStore.get(user)` and `.save(user,input,key)` and session-only routes/capability flags. Use account rows at migration, never record count, to distinguish pre-existing accounts.
- [x] Run focused tests; then the repository checks after integration.

### Task 2: Agent-owned MCP connections

Files: create `server/connections.mjs` and focused tests; parent integrates HTTP dispatch.

- [x] Write and observe failing tests against a real local synthetic MCP server with explicit test-only network configuration, plus ownership, secret redaction, revoked access and SSRF regressions.
- [x] Export `createConnectionRoutes({store,agents,config,fetchImpl})` with async `handle(request,response,{path,method,session,origin,url,json,data,key}) -> boolean`, and optional `.close()`. Enforce interactive sessions internally; handle only connection paths, including its state-protected callback.
- [x] Implement bounded remote HTTPS discovery, authenticated credential storage, actual capability status, OAuth where compatible, safe retry/disconnect and deliberate bounded tool calls. No automatic model dispatch or history reads.
- [x] Run connection tests and report exact supported authentication/transport scope.

### Task 3: Native conversational onboarding and connections

Files: native onboarding/connection model and views, `WorkspaceStore.swift`, `LiveWorkspace.swift`, Agent-space Connections entry, native tests and build/test inclusion where needed.

- [x] Write and observe failing policy/wire/model tests for new/legacy/complete routing, account changes, completion without forced page change, deliberate save and connection secret exclusion.
- [x] Consume shared APIs through focused types, preserve existing drafts/reading layout, and present brief staged Tormie guidance in the real Chat surface. Reuse existing capture actions for an explicit first record.
- [x] Present optional remote MCP action cards and real connection management/discovery/authorization; expose deliberate tool invocation with visible scope/result. Keep credential entry separate from chat.
- [x] Handle owned `tormie://conversation` entry intents, foreground continuation and deliberate guide restart; document notification delivery separately.
- [x] Run native checks and simulator build; use synthetic local-service UI evidence when possible.

### Task 4: Web integration, verification and delivery

Files: focused Web onboarding/connection modules, `workspace.mjs`, `workspace-layout.mjs`, CSS as needed, browser tests, API/design/delivery documentation.

- [x] Write and observe failing tests for account-scoped session routing and real service first-use/completion/connection flows.
- [x] Add compact staged guidance inside Chat, explicit first-record saving, optional connection management and credential-safe authorization return. Maintain existing browser-local demo behavior.
- [x] Run `npm run check`, `npm test`, native checks and simulator build. Inspect fresh desktop/mobile output, complete a synthetic first-use flow, and run an independent security/correctness review.
- [x] Record actual results and remaining third-party/device gates. Leave changes reviewable without merging, deploying or publishing.

## Execution rulings

- Work in the current feature checkout: its uncommitted Agent module and native capture changes are required inputs and must remain intact. Do not relocate or commit unrelated changes.
- No confirmed catalog exists. Begin with user-added remote MCP services instead of advertising unimplemented named connectors. Local stdio execution remains out of scope.
- The owner explicitly said to implement after reviewing the design; proceed without another design/plan approval round.
