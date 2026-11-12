# Agent continuity implementation plan

> **For agentic workers:** Use the existing session to implement the shared routing and integration; independent native UI, remote-settings transport and contained evaluation modules may be delegated under the parallel-agent workflow. Finish with a fresh whole-branch review.

**Goal:** Open Agent settings directly, select the next responder without changing the conversation, and give Agents a source-linked note-reading and calculation interface.

**Architecture:** Add an explicit account-owned shared conversation marker while retaining legacy Agent-specific histories. Freeze each run's responder and persist actual assistant authorship. Reuse account tool grants and the outbound Mac transport for safe settings updates and note tools; evaluation uses a separate contained JavaScript engine with finite budgets.

**Tech stack:** Existing Node/SQLite service, Web modules, native SwiftUI clients and Mac outbound host; a verified contained evaluation runtime where needed.

**Spec:** `docs/superpowers/specs/2026-11-12-agent-continuity-design.md`

## Global constraints

- Approach A: chat avatar directly opens the selected Agent Space; a stable roster inside Space supports inspection and explicit Continue.
- Same account and conversation retain messages, draft, selected source versions and actual authors. Existing private and testing accounts remain separate.
- Device-local responder/draft selection cannot redirect another device's pending input. No historical conversation merging.
- Product text/docs are English-first. Secrets, private originals and screenshots stay out of Git. Acceptance uses new synthetic content only.
- No historical archive/model sweep, automatic ASR, arbitrary computer-file access or implicit write/delegation permission.
- Hosted CI spend remains zero; do not push release tags. Preserve the original checkout's unrelated 11 navigation files.

## Review focus

- A stale Agent/account response must not replace a newer conversation, draft or Space.
- Switching while a run is active must not relabel or re-execute it.
- An offline or re-enrolled Mac must not apply a settings command twice or falsely acknowledge a pending change.
- Full-note pagination and code result coverage must report omissions instead of claiming completeness.
- Eval input, output and execution budgets must hold for loops, large objects, hostile note text and revoked sources.

## Task 1: Shared conversation and authored messages

**Files:** `server/agents.mjs`, `server/store.mjs`, `server/http.mjs`, `server/runs.mjs`, `server/remote-agent-chat.mjs`, `server/config.mjs`; new `tests/server/conversation-continuity.test.mjs`.

**Interfaces:** `AgentModule.sharedConversation(user)` returns the existing primary conversation, marked as shared. `GET /conversation` returns `{conversation}`. Requests explicitly carrying this ID may use any owned responder. Messages return optional `agent_id`/`agent_name`; existing Agent conversation routes keep legacy history behavior. Capability: `shared_agent_conversation`.

- [ ] Add failing tests for two owned responders in the same marked conversation, unrelated-account rejection, legacy binding preservation, fixed historical authors and frozen in-flight responder.
- [ ] Run the new tests and verify the intended failure.
- [ ] Add additive shared marker/participant storage, migration-safe author projection and the authenticated route; freeze authors when completing local/cloud replies.
- [ ] Run the new and existing Agent/remote-chat/history regressions. Record exact results.

## Task 2: Acknowledged remote Agent settings

**Files:** new `server/remote-agent-settings.mjs`, relevant `server/agent-collaboration.mjs` metadata validation, `apps/macos-prototype/agent-host.mjs`; new service/Mac tests. Root owns `server/http.mjs` route integration and Mac server callbacks if required.

**Interfaces:** `RemoteAgentSettings({store,agents,hosts})` reads an owned remote contact's safe Space projection, enqueues expected-revision updates and offers host-bound claim/complete methods. GET/PUT `agents/:id/space` uses the same Space wire contract, adding `pending_update` when not acknowledged. Host actions use `agent-hosts/:host/settings/claim` and `.../settings/:command/result`; provider secrets and paths are never projected.

- [ ] Add failing tests for projection, exact expected revision, offline pending state, account/session/installation isolation and duplicate result receipts.
- [ ] Implement safe metadata and a durable update queue; only the authoritative Mac revision confirms application.
- [ ] Apply only whitelisted settings when that Agent is idle, with a persisted command receipt before acknowledgement. Retain conflicts and drafts.
- [ ] Run focused service and host tests; hand root the exact route/constructor signatures and passing evidence.

## Task 3: Native direct Space and persistent roster

**Files:** `apps/ios/AgentSpace*.swift`, `LiveWorkspace.swift`, `WorkspaceStore*.swift`, service DTOs and focused native tests.

**Interfaces:** Consume capability `shared_agent_conversation`, `GET /conversation`, message `agent_id`/`agent_name`, and existing/remote Space DTOs. Freeze the send target in each pending outbox item. Remote pending updates remain pending until acknowledged.

- [ ] Add failing core tests for direct avatar routing, same conversation/draft/refs across Agent changes and original reply authorship.
- [ ] Implement approach A using the approved local study: visible stable roster in Space, offline gray, inspection separate from Continue. Remove the chat-page rotating strip.
- [ ] Separate inspected Agent from current responder and make shared conversation state independent of responder. Retain compatibility with services lacking the capability.
- [ ] Run native core/store tests and simulator compilation; root performs final integrated UI acceptance.

## Task 4: Mac/Web continuity and settings inspector

**Files:** relevant `apps/web/account-conversation.mjs`, `agent-workspace.mjs`, workspace modules/styles, `apps/macos-prototype/web/shared-workspace-host.mjs`, `account-api.mjs` and bridge modules.

**Interfaces:** Same shared-conversation route and author fields. Retain the mounted history/composer while opening settings; expose the same account roster with truthful status and per-runtime fields.

- [ ] Add focused browser regressions for avatar→Space, inspect/Continue, mounted history and pending draft survival.
- [ ] Wire a shared roster/selection controller into existing client surfaces and route safe remote settings through the account allowlist.
- [ ] Verify narrow width, keyboard navigation, offline selection and historical message labels in Chromium/WebKit.

## Task 5: Contained note evaluation

**Files:** new `server/note-eval.mjs` and bounded runtime helper; `package.json`/lockfile only if a verified runtime dependency is necessary; `tests/server/note-eval.test.mjs`. Root owns CardTools/RunTools integration.

**Interfaces:** Export `evaluateNotes({code,notes,signal,...limits})` yielding a JSON-safe derived result with explicit processed/input counts and limits. Notes are admitted exact snapshots; eval never receives service credentials or an ambient host API. Use a distinct runtime, not Node `vm` as a security boundary.

- [ ] Verify the runtime from primary documentation and add failing tests for actual arithmetic/transformation, infinite loops, memory/output limits, forbidden host/network access and hostile data strings.
- [ ] Implement finite source/input/output/CPU/memory limits and cancellation in a contained engine. No host files, child processes or general imports.
- [ ] Run tests with real code execution; report the verified guarantees and any remaining limits to root.

## Task 6: Shared note tools, grounding and integrated acceptance

**Files:** `server/card-tools.mjs`, `run-tools.mjs`, `context.mjs`, `remote-agent-chat.mjs`, related Mac capability transport and tests; product delivery documentation.

**Interfaces:** Preserve existing note tools and explicit grants; add discoverable full-note listing and `tormie_eval`. New remote note calls use a task-bound capability through the service broker, never an account credential in Agent input. Grounded turns retain exact evidence receipts and clear no-evidence outcomes.

- [ ] Add failing tests for all-note pagination, date/related reads, eval exact sources, revoked evidence, discovery/delegation availability and both local/cloud tool transports.
- [ ] Integrate existing CardTools with contained evaluation and bounded dataset coverage. Preserve lexical fallback labeling rather than claiming an unimplemented semantic index.
- [ ] Enforce source retrieval/revalidation before note-based claims and retain inspectable evidence and actual Agent authors.
- [ ] Run `npm run check`, `npm test`, relevant Mac/native suites and simulator build. Perform an actual same-conversation multi-Agent round trip using new synthetic notes in the verified testing workspace.
- [ ] Obtain fresh whole-branch review, resolve material findings and document source/service/simulator/device/distribution boundaries separately. Commit only reviewed project files.
