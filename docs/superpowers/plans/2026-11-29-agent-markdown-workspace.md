# Agent Markdown Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Give each Agent the approved Markdown workspace layout, verified per-turn delivery and owner-reviewed external proposals.

**Architecture:** A versioned server document store and scoped routes supply one manifest and bounded file selection. Adapters use that contract during invocation and Agent Space uses it for owner edits and review. Scheduled work, portable Skills and credential-bearing tools retain their existing service authority.

**Tech Stack:** Node.js 22, SQLite, shared desktop JavaScript, SwiftUI, Rust CLI, MCP and standalone Codex CLI.

**Spec:** [Agent Markdown Workspace](../specs/2026-11-29-agent-markdown-workspace-design.md).

## Global Constraints

- Seven reserved root documents, four directories, and a 200-line bound for the rendered `MEMORY.md`.
- Existing account and record boundaries, immutable revisions, no credential export, and no automatic external effects.
- Read and propose permissions are distinct and bound to the specific recipient, Agent and path; only the owner can commit.
- All runtime evidence uses synthetic accounts and content. Verify the standalone runner separately from the built-in adapter.

## Review Focus

- Cross-account reads and broad legacy scopes must not resolve private workspace files.
- Concurrent edits and duplicate proposal approval must preserve exactly one reviewed outcome.
- Cached or replayed runtime input must lose ineligible sources after revocation.
- Old Agent Space writes must preserve newly introduced documents and pinned discussions.
- A legacy heartbeat or bootstrap import must remain inert until its explicit lifecycle action.

## 1. Documents and proposal ledger

**Files:** `server/agent-workspace.mjs`, `tests/server/agent-workspace.test.mjs`.

**Interface:** `AgentWorkspace({store, agents})` with `snapshot(user, agent, revision?)`, `context(user, agent, options)`, `commit(user, agent, input, key)`, `propose(user, agent, actor, input, key)`, `proposals(user, agent, actor?)`, `review(user, agent, id, input, key)`, and `bootstrap(user, agent, input, key)`. `input.changes` contains `op`, `path`, `content` for creates or replacements, and matching `base_hash` for existing files. Snapshot file metadata contains `path`, `revision`, `hash`, and UTF-8 byte count. Context adds bounded `instructions`, `data`, and a manifest.

- [x] Write and run failing tests for migration, all reserved paths, round-trip, 200-line Memory, duplicate approval and concurrent edits.
- [x] Implement the versioned store, validated imports, bounded context, bootstrap state, and atomic proposal review.
- [x] Run `node --test tests/server/agent-workspace.test.mjs` and commit the store and tests.

## 2. Authorization and transport

**Files:** `server/agent-workspace-routes.mjs`, `server/http.mjs`, `packages/cli-rs/src/operations/workspace.rs`, `packages/mcp/index.mjs`, `tests/server/agent-workspace-http.test.mjs`.

**Interface:** `GET /agents/:id/workspace/context`, `GET /agents/:id/workspace/files`, `POST /agents/:id/workspace/proposals`, and owner endpoints at the same prefix for snapshots, commits, proposal review, bootstrap, and grants. External credentials use dedicated scopes and are bound to the grant record. File continuation must stay bound to the same authorized path and revision.

- [x] Write and run failing route and client tests for independent grants, off-agent access, revocation, and proposal-only writes.
- [x] Implement owner routes and isolated credentials; add CLI and MCP calls that exercise those routes.
- [x] Run the focused Node tests and Rust checks for the affected commands, then commit.

## 3. Invocation, runtime adapters, and lifecycle

**Files:** `server/runs.mjs`, `server/context.mjs`, `server/conversation-contexts.mjs`, `server/remote-agent-chat.mjs`, `server/agent-tasks.mjs`, `apps/macos-prototype/server.mjs`, and focused tests in their existing suites.

- [x] Write and run failing tests for run snapshots across edits, selected versions, feedback context, next-turn Mac delivery, and heartbeat pause on changed definitions.
- [x] Wire the per-run document manifest, retained-session refresh, existing heartbeat scheduler and automatic journal path. Preserve legacy behavior until workspace enrollment and existing grant ceilings.
- [x] Run focused server and Mac tests and commit.

## 4. Agent Space and independent runner acceptance

**Files:** `apps/web/agent-workspace.mjs`, `apps/ios/AgentSpaceViews.swift` and its model/client, `scripts/tormie-workspace-codex.mjs`, `docs/api-v1.md`, and regression/acceptance coverage.

- [x] Write and run failing owner workflow tests for file editing and external diff approval. Add a runner regression that validates per-turn refresh and avoids persisting credentials.
- [x] Add owner document, import/export, proposal and lifecycle controls. Wrap standalone Codex CLI invocation with a fresh scoped context read before each send.
- [x] Verify with a disposable service and synthetic identities that standalone Codex reads the initial revision, reads a changed revision on its next turn, proposes an exact change, and sees it only after owner approval. Run web/server checks.
- [ ] Complete the simulator build and native regression under the shared iOS session.

## Verification on 2026-11-30

- Implementation commit `84911fb3` passed `npm run check`.
- The final focused service and Mac regression passed 138 cases. Chromium and WebKit regression passed 46 cases.
- A rebuilt Rust CLI passed its scoped read, journal search, and pending proposal integration test.
- Standalone Codex CLI 0.163.0 passed three live turns against a disposable synthetic Tormie service. It read the initial Soul, refreshed after an owner edit, submitted a pending proposal, and read the approved revision. Revocation stopped further reads.
- The initial full `npm test` recorded 1,864 passed, 30 failed, and 24 skipped. The affected suites passed in focused reruns after fixes. A second full-suite result is outstanding.
- The iOS 26 SDK type-check passed for the new UI and service client. The complete simulator build and native test suite could not start in the shared queue.
- Copying raw host verification logs to the evidence volume failed with `ENOSPC`. The subsequent cleanup removed this task's temporary output. The checked-in tests and this summary record the available evidence.
