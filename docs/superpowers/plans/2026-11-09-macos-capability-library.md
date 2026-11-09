# Mac Capability Library Implementation Plan

> **For agentic workers:** Use the existing worktree and the shared contracts in the spec. Independent MCP client and pure UI modules may be implemented in parallel; root owns store/server/runtime integration and packaging. Final fresh review is required.

**Goal:** Implement reusable Skills and service connections with per-Agent authority in the runnable Mac prototype.

**Architecture:** Account-bound resource library plus immutable Skill versions and explicit Agent bindings. A local broker exposes approved MCP tools to isolated Pi sessions without exposing external credentials. Pure UI renderers preserve the capture surface.

**Tech Stack:** Existing Node ES modules, AppKit/WKWebView, Pi RPC and installed MCP TypeScript SDK. No new framework or database.

**Spec:** `docs/superpowers/specs/2026-11-09-macos-capability-library-design.md`.

## Global Constraints

- English-first UI; quiet existing paper/sage visual language.
- Preserve originals, exact source versions, owner leases and immutable running configurations.
- No automatic activation/dispatch, global Harness edits, cross-account sharing or credential persistence in JSON.
- Real connection readiness only; no fake OAuth/mobile/support claims.

## Review Focus

- An account switch while a secret save, discovery, approval or call is pending cannot publish or execute into the new account.
- Library edits never change an Agent's pinned Skill version or an existing conversation.
- Current revocation intersects frozen grants; stale/duplicate decisions cannot dispatch a tool again.
- Saved external metadata/results cannot reflect credentials into snapshots, messages or screenshots.
- Capture drafts and keyboard focus survive configuration navigation and stale asynchronous form completion.

### Task 1: Resource library and bindings (root)

**Files:** create `capability-library.mjs`, `tests/capability-library.test.mjs`; modify local-store/server.
**Interfaces:** initialize/migrate per-store library, public projection, immutable Skill create/update/import, set Agent abilities with expected revision, resolve/freeze a profile and derive dependency state.

- [x] Write/run failing tests for per-Agent isolation, pinned versions, dependencies, stale writes, migration and missing/moved local Skill.
- [x] Implement library, bounded validations, safe projections and APIs; no dispatch on save.
- [x] Run focused unit/HTTP tests; include in the integrated delivery commit.

### Task 2: Actual MCP client (independent worker)

**Files:** create `mcp-service.mjs`, `mcp-network.mjs`, `tests/mcp-service.test.mjs` only.
**Interfaces:** `MCPService({secretStore,networkOptions?,fetchImpl?})`; `validate(connection)`; `discover(connection,{signal,isCurrent})`; `call(connection,{name,arguments,expectedSchemaHash,signal,isCurrent})`; credentials via injected `secretStore.read(connection)` returning `{token?}`. Return safe bounded tools and results; throw generic redacted errors. Caller owns state, grants, receipts and secret writes.

- [x] RED tests using real synthetic MCP HTTP server, missing auth, reflection, timeout, redirect/private target, schema drift and abort.
- [x] Implement real installed-SDK client and network boundary; no account/private files or UI.
- [x] Focused tests GREEN; report API and evidence, no commit.

### Task 3: Pure UI surfaces (independent worker)

**Files:** create `web/capabilities-ui.mjs`, `web/capabilities.css`, `tests/capabilities-ui.test.mjs` only.
**Interfaces:** `libraryPage(state,view)`; `abilitiesPage(state,agentId)`; `capabilityModal(state,modal)` returning `{title,body,footer}`; all dynamic content escaped. Use `data-cap-action` actions and explicit IDs/versions; root integrates event handlers and forms.

- [x] Render shared Skills/Connections lists, usage labels, immutable version updates, per-Agent selection, dependency repair, service tool grants and exact tool approval modal.
- [x] Test unsafe content, distinct scopes/versions, missing dependency and disabled/busy states.
- [x] Check English copy, narrow layout, focus/reduced-motion styles; report contracts, no commit.

### Task 4: Pi broker and final integration (root)

**Files:** server, pi-guard, new `capability-runtime.mjs` if needed, app.mjs/icons/index, meaningful HTTP/runtime tests.

- [x] RED tests for MCP per-Agent grant enforcement, explicit decision, revocation, duplicate calls and account switch.
- [x] Integrate real run-bound tool bridge, immutable profiles, selected Skill materialization and active approval state.
- [x] Integrate pure UI and forms; preserve owner-bound drafts and source state.
- [x] Run all prototype tests; include in the integrated delivery commit.

### Task 5: Bundle, actual use and review (root)

**Files:** build/package tooling and delivery/design documentation.

- [x] Package backend SDK dependencies into the local App, preserving current runtime/account settings.
- [x] Run npm check/test and focused prototype suite; open the updated Mac bundle with a synthetic-only note filter.
- [x] Use Library -> create Skill -> enable on a named Pi -> explicit synthetic record -> actual result/file; verify second Agent is unaffected and version updates are explicit.
- [x] Verify a real isolated synthetic MCP service through HTTP and Pi; do not connect private third-party accounts for testing.
- [x] Fresh review, fix concrete findings with regressions, save actual screenshots, remove QA-only startup filter and commit.
