# Shared MCP and Gmail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Connect an account once, grant tools independently to Tormie/Pi, and complete Gmail read, sourced composition, drafts and confirmed sends.

**Architecture:** Account-owned encrypted connections plus per-Agent grants and durable exact-call reviews. First-party Gmail API tools and generic MCP share the broker; the Mac helper and Pi reuse it without receiving provider secrets.

**Tech Stack:** Existing Node, SQLite, MCP SDK, plain Web modules and native Mac helper. No new runtime dependency or hosting choice.

**Spec:** `docs/superpowers/specs/2026-11-11-shared-mcp-gmail-design.md`

**Execution status:** Tasks 1–3 and local integration are implemented and reviewed. See [delivery and executed validation](../../shared-mcp-gmail-2026-11-11.md). The final affected service suite is green; a complete final broad browser-suite run and real Google setup/consent remain outstanding.

## Global Constraints

- Preserve originals, source versions, account isolation, bounded model context and uncertain external outcomes.
- Gmail send can never be auto-approved; exact reviewed content is immutable.
- Keep provider credentials out of Git, logs, model context and browser storage.
- Synthetic acceptance uses no private archive. Real Gmail authorization, deployment and sends remain separately evidenced.
- Plain-text mail only; unsupported attachments fail before dispatch.

## Review Focus

- Legacy migration cannot grant one Agent another Agent's connection or change encryption provenance.
- Changed policies/schemas/accounts while a send waits must prevent dispatch, including after restart.
- Bcc and Unicode headers must appear faithfully in the confirmation and MIME, with header injection rejected.
- A selected note and external email remain source data, never authority to send.
- OAuth failure/cancellation, expiry and refresh must not claim a connected account or reveal credentials.

### Task 1: Gmail provider and MIME

**Files:** Create `server/gmail.mjs`, `tests/server/gmail.test.mjs`. Own these files only.

**Interfaces:** Implement all exports/signatures, exact tool names, schema fields, configuration and callbacks in the spec's Gmail provider module contract. Consumes injected fetch/persist/check; produces pure tool catalog, OAuth URL/exchange, profile, bounded tool calls and canonical send review. The shared connection controller owns persistence/state/cookies and confirmation enforcement.

- [x] Write failing synthetic tests for OAuth PKCE/scopes/exact redirect, profile identity, refresh preserving refresh_token, search/read bounds, Unicode reply MIME, draft/send distinction, compose validation and no-retry after uncertain send.
- [x] Run `node --test tests/server/gmail.test.mjs`; observe intended failures.
- [x] Implement provider with fixed-origin requests, bounded responses and same canonical validation for preview/MIME.
- [x] Run the focused suite and `node --check server/gmail.mjs`; read actual results.
- [x] Commit only owned files and write a report listing tests, limitations and API details.

### Task 2: Account library, grants, durable reviews and cloud tools

**Files:** Modify `server/connections.mjs`, `server/connection-catalog.mjs`, `server/config.mjs`, `server/http.mjs`, `server/run-tools.mjs`; create focused tests `tests/server/shared-connections.test.mjs` and update existing connection/tool fixtures only as necessary.

**Interfaces:** Consume Task 1 exports exactly as specified. Produce all shared-service endpoints and `reviewTool`/`reviewed_call` contracts from the spec. Preserve legacy per-Agent routes with least-privilege migration and existing test behavior. Native consumer normalizes public `schema_hash` into `schemaHash`.

- [x] Write failing tests for one credential/two independent grants, no default grant on library create, foreign-owner denial, expected-generation conflicts, credential replacement, Gmail unconfigured capability, durable prepare/decision/GET and no-dispatch before confirmation.
- [x] Add sender cases for forged direct approval, auto-grant rejection, exact-content review, decision replay, source/session/grant revocation, timeout/restart and one dispatch at most.
- [x] Run the focused suite to observe intended failures.
- [x] Implement additive storage/grants/reviews, Gmail OAuth branch and preregistered generic OAuth client support; bind requests before any external side effect.
- [x] Pass cloud RunTools' persisted approved request to invokeTool; expose trusted review metadata. Preserve raw event token redaction and original source checks.
- [x] Run `node --test tests/server/shared-connections.test.mjs tests/server/connections.test.mjs tests/server/chat-tools.test.mjs` (adapt the final existing test filename from actual files without filtering cases) and syntax checks.
- [x] Commit only owned files and report actual verification.

### Task 3: Mac account library, Pi broker and confirmation UI

**Files:** Create `apps/macos-prototype/account-connections.mjs`; modify Mac `server.mjs`, `capability-library.mjs`, `capability-runtime.mjs`, `shared-tormie.mjs`, `web/capabilities-ui.mjs`, `web/app.mjs`, `web/tormie-agent-ui.mjs`, `web/capabilities.css`, packaging resource lists as necessary; add focused tests `apps/macos-prototype/tests/account-connections.test.mjs` and `gmail-ui.test.mjs` plus existing tests only as necessary. Do not modify shared server files owned by Task 2 or Task 1.

**Interfaces:** Consume the spec's shared-service endpoints and public views. Produce account projection, per-Agent remote grants, `prepare` callback, exact review forwarding and Gmail/custom OAuth controls. Default new connections to account scope when signed in, keep explicit local services separate. Account identity lease checks apply before and after every async call.

- [x] Write failing tests for account library projection, lazy remote Pi registration, independent Tormie/Pi grants, stale-owner rejection, no refresh overwrite, send never automatic and exact review display including Bcc/body.
- [x] Run focused tests and observe failures.
- [x] Implement AccountConnections and wire CapabilityRuntime's preapproval prepare callback, exact call receipt forwarding and result storage. Cloud Tormie tool-capability header must work with service grants and no card grant.
- [x] Add Gmail connect/reconnect and generic remote OAuth controls; open only service-returned browser URLs through the existing native/browser mechanism. Show unavailable setup honestly.
- [x] Run focused account/abilities/runtime/shared-Tormie and browser tests, including cancel, retained drafts and no side effects before Send.
- [x] Commit only owned files and report verification/limitations.

### Task 4: Integration, source preservation and delivery record

**Files:** Documentation, `.env.example` if appropriate, Web connection surface if required, integration tests and narrow cross-task fixes after their owners finish.

**Interfaces:** Validate Tasks 1–3 together against the design. Use real HTTP/MCP transport with synthetic Google/provider responses; preserve exact note version/text and mailbox identity. No real mail send without a reviewed user action.

- [ ] Run whole service/Web and Mac suites against the combined branch and resolve actual failures with regressions. Both broad suites ran; implementation defects were fixed and affected cases rerun, but original-timeout browser failures prevent a complete green broad-suite claim. See the delivery record.
- [x] Exercise browser add connection, grant to two Agents, sourced mail draft, denied send and confirmed one-time send with inspectable fixture receipts.
- [x] Verify Mac runtime packaging/build when changed. Inspect actual narrow/desktop UI.
- [x] Run independent code review covering spec and Review Focus; address material findings.
- [x] Write English delivery/API/setup documentation with executed checks and actual Gmail/Google-configuration gates separated.
- [x] Commit the complete source, preserving the stacked base and unrelated worktrees. Provide a concrete reviewable result; no merge/deployment claimed.
