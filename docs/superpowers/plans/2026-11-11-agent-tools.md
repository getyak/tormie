# Agent collaboration and web tools implementation plan

> **For agentic workers:** Use native execution for integration, with independent implementation of the service collaboration and web provider adapters and a fresh whole-change review.

**Goal:** Let Tormie discover and delegate to owned Agents, collect confirmed results, and research public web sources through DeepSeek Search/Fetch.

**Architecture:** Built-in adapters reuse durable tool discovery/approval. Account-bound Mac hosts pull tasks; delegated cloud runs use an explicit invocation kind. Waiting parents release workers and resume once after a confirmed result.

**Tech Stack:** Existing Node, SQLite, native Mac helper, Pi RPC and Web/SwiftUI clients. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-11-11-agent-collaboration-and-web-design.md`

## Global constraints

Preserve original versions and authorship. Use synthetic tests, account-bound sessions, explicit task approval, bounded source sharing, one delegation level and uncertain-outcome recovery. Keep secrets and local artifact contents outside model inputs and Git. Deployments remain separate.

## Review focus

Account/session changes must revoke admission. A single worker must complete a child while its parent waits. Replayed results must resume once. Deleted sources and changed target grants must prevent dispatch/result admission. A disconnected Mac must not cause automatic repetition of uncertain file writes.

### Task 1: Durable collaboration service

Files: `server/agent-collaboration.mjs`, `tests/server/agent-collaboration.test.mjs`.

- [x] Write and observe failing tests for TTL, session ownership, idempotency, source subsets, stale targets and result reconciliation.
- [x] Implement `AgentCollaboration` adapter and host registration/heartbeat/claim/completion methods; return a durable task receipt from delegation.
- [x] Verify targeted tests and document protocol.

### Task 2: DeepSeek web tools

Files: `server/web-search.mjs`, `server/config.mjs`, `tests/server/web-search.test.mjs`.

- [x] Observe failing contract and boundary tests.
- [x] Implement `WebSearchTools` with fixed official endpoints, reviewed inputs, safe errors and bounded source-bearing output.
- [x] Verify provider-fake tests; document real-provider acceptance separately.

### Task 3: Model runtime and HTTP integration

Files: `server/run-tools.mjs`, `server/runs.mjs`, `server/http.mjs`, integration tests.

- [x] Write failing model→discovery→approval→delegate→child→continuation tests at concurrency one and web-tool provider tests.
- [x] Integrate adapters, `delegation` invocation kind, waiting state, cancellation/restart reconciliation and capability discovery.
- [x] Verify existing model, source and approval regressions.

### Task 4: Account-bound Mac host and client state

Files: `apps/macos-prototype/agent-host.mjs`, `server.mjs`, `shared-tormie.mjs`, focused Mac tests; existing Web/native waiting-state handling where required.

- [x] Write failing outbound host, recovery, source-version, account-change and concurrent cloud/Pi tests.
- [x] Register enabled Pi contacts, send heartbeats, claim approved tasks, freeze exact sources, execute through existing Pi runtime, and persist completion outbox.
- [x] Make cloud waiting independent from the local Pi queue; preserve existing user-selected conversations and captures.
- [x] Verify synthetic end-to-end service/Mac execution.

### Task 5: Review and evidence

- [x] Run repository check/tests and Mac suite; run native tests/build if Swift changes.
- [x] Review implementation independently, fix material findings and rerun affected checks.
- [x] Document implemented tools, ranked gaps and precise remaining deployment/provider/device gates.
