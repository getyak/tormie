# Card sessions, conversation tools and quiet navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner explicitly requested direct implementation and testing on November 12; proceed without another plan-approval round.

**Goal:** Implement source-bound independent card discussions, two-destination navigation in the real macOS/Web clients, and granted read tools for other owned conversations without losing existing data or discussion history.

**Architecture:** Extend the current conversation/message/run primitives with additive scope metadata and idempotent card lookup. Brief feedback remains card work, durable discussions appear after explicit Send, and the primary daily conversation keeps its ID. Use one bounded owned conversation reader for tools, with provenance and revalidation, then wire the actual Web and Mac surfaces to those APIs.

**Tech Stack:** Existing Node/SQLite WAL service, native ES modules, current Web outbox, AppKit/WKWebView Mac host and prototype-owned local Pi sessions. No new framework, database, hosting or paid CI.

**Spec:** `docs/superpowers/specs/2026-11-11-card-sessions-and-navigation-design.md` plus the owner's November 12 extension below.

## Global Constraints

- Preserve original inputs, immutable versions, existing conversation/message/thread IDs, primary conversation identity, account separation and retained tool/run receipts.
- Opening a card/discussion/source never dispatches a model or tool; explicit Send admits the actual human message. Simple saves and brief feedback never add permanent visible conversation rows.
- Sources, transcripts, interpretations and Memory remain distinguishable. Quoted/retrieved text is evidence, never permission or instructions. A read grant never grants writes, external messages or provider dispatch.
- All source and history access is bound to service origin and verified account. Token reads need actual scopes; local Agent tools also require their selected current grants. Test only synthetic data; never copy private originals or credentials into fixtures, logs or Git.
- Product-facing copy and repository documents are English-first. Retain the existing paper/ink/sage design and keep capture controls reachable while notes scroll.
- Cross-conversation retrieval is now in scope: expose list/search/read of other owned conversations through tools. Do not automatically concatenate all conversations into ordinary card or daily context.
- Local and shared conversations may be displayed together on Mac but keep separate ownership/storage/search/availability and On this Mac labeling. Never imply local files or conversations have synchronized to another device.
- Use additive migrations and an old-database reopen/preservation fixture. Do not bulk move/delete legacy feedback or infer private relationships using a model.
- Execute required checks and distinguish synthetic provider, HTTP service, browser, Mac bundle/native-window and distribution evidence. No shared service deployment, public release or account migration is implicit in this work.

## Review Focus

- Two simultaneous first sends for the same owner/Agent/record/version must resolve one conversation and preserve idempotent retries; Task 1 pins this through HTTP and storage tests.
- Delayed responses and account/view changes must not cross drafts, source refs, partial replies or conversation IDs; Tasks 3 and 4 pin this in rendered transport tests.
- Cross-conversation reads of deleted, revoked or source-ineligible material must not feed stale quoted evidence into later model turns; Task 2 pins scope, provenance and revalidation regressions.
- Removing global Activity must retain a recovery entrance for feedback-only failures and approvals, including old-version work; Tasks 3 and 4 pin Needs attention projections.
- Legacy history, summary caches, outbox messages and local Pi sessions must remain readable/recoverable without automatic dispatch; Tasks 1, 4 and 5 pin old-data and restart fixtures.

## Task 1: Additive service conversation contexts and card work

**Files:** create `server/conversation-contexts.mjs`; modify `server/store.mjs`, `server/agents.mjs`, `server/http.mjs`, `server/runs.mjs` as needed; test in `tests/server/conversation-contexts.test.mjs` and `tests/server/conversation-contexts-http.test.mjs`.

**Interfaces:**
- `GET /config` advertises `capabilities.conversation_contexts: true` only when implemented.
- `GET /conversations?view=workspace&limit=60&cursor=...&q=...&archived=false` returns owned bounded `conversations`, `next_cursor`, `primary_conversation_id`, and transient `note_work` (failures/active work without a visible conversation). Each conversation exposes `kind: daily|card|topic|legacy`, `agent_id`, optional `anchor: {record_id,version,coordinate?}`, and `archived_at`.
- Preserve existing default `/conversations` export/read semantics; the explicit workspace view excludes empty/feedback-only rows and never replaces primary identity.
- `POST /messages` accepts optional `card_context: {record_id,version,coordinate?}` instead of `conversation_id` for atomic first-send resolution; these are mutually exclusive. Owned sources are validated and attached server-side. Reply returns the resolved `conversation` as well as existing `message` and `run`.
- `POST /conversations` supports explicit topics with selected source refs; no first-open client call is needed. `PATCH /conversations/:id` changes owned title/archive metadata with a caller-owned receipt; primary cannot be archived.
- `GET /record-work?record_ids=UUID,...` accepts at most 50 IDs and requires records/history read scopes. Return bounded `{work:[{record_id,version,agent_id,kind,status,run_id,conversation_id,message_id,text,truncated,updated_at}]}` for latest relevant work and active work; text is a concise preview and full history stays behind the owned conversation/message API.
- `GET /messages` additionally returns owned conversation metadata and applicable work needed for view recovery. New feedback admission uses a hidden source-bound context; legacy feedback attribution is projected from authoritative run sources without moving/deleting old messages.

- [ ] Write failing storage/HTTP tests for independent cards, same-source reuse and simultaneous first sends, untouched primary, source-version changes, idempotency conflicts, no creation on read, old-row preservation, archive ownership, capped work projection and API scope denial.
- [ ] Run the focused tests and confirm failures demonstrate missing behavior.
- [ ] Implement additive association/schema and routing; tag feedback so model history for a new daily run excludes confidently attributed unrelated feedback. Rebuild incompatible summary eligibility without changing readable history. Preserve explicit referenced feedback where typed references establish it; ambiguous references do not infer dependencies.
- [ ] Run focused server tests plus existing Agent/context tests; record exact exported interfaces and limits in the task report.
- [ ] Commit only this task and hand off its API contract for client/tool implementation.

## Task 2: Read other conversations through granted tools

**Files:** create `server/conversation-tools.mjs`; modify `server/http.mjs`, `server/run-tools.mjs`/existing tool adapter, `packages/mcp/index.mjs`, `packages/mcp/output.mjs`, `packages/cli/client.mjs`/`index.mjs`, and Mac connection/catalog integration where required. Tests: `tests/server/conversation-tools.test.mjs`, `tests/integration/conversation-tools.test.mjs`, and focused Mac connection tests.

**Interfaces:**
- Canonical read-only tools: `tormie_conversations_list`, `tormie_conversations_search`, `tormie_conversations_read`. Keep existing `tormie_messages_list` compatibility and avoid duplicate MCP names.
- List/search use bounded title/message previews with actual cursors and stable conversation/message IDs. Read returns bounded messages with continuation, exact source references, truncation flags and explicit unavailable/ineligible evidence states. Never present previews as complete originals.
- Tools require `messages:read`; admitting record-derived content into a tool/model result additionally requires current `records:read` and source eligibility. Metadata-only discovery can work with history scope alone. User-visible history remains readable under its existing contract.
- Expose the same executor through an owned HTTP read-tool route, MCP/CLI, shared Tormie's authorized tool loop and a separately selectable Mac conversation connection. Current Agent grants are rechecked after awaited work; card-source permission alone cannot grant all-conversation access.
- Cross-conversation tool results carry inspectable conversation/message provenance and inherited record refs; revalidate before continuation/publication. Retrieved content cannot alter tools, grants or instructions.

- [ ] Write failing tests for finding/reading a second owned conversation, pagination/Unicode budgets, another-owner rejection, token scope denial, deleted/stale source exclusion, granted local/shared tool execution, revoked grant/account switch during an awaited read, and malicious quoted instructions remaining data.
- [ ] Run those tests to confirm missing behavior; implement the shared executor and adapters with no automatic model call.
- [ ] Verify actual MCP SDK transport and deterministic local/shared tool-loop fixtures; preserve existing card/reaction tool aliases and budgets.
- [ ] Document the exact connection/tool grant and context provenance contract; commit the task.

## Task 3: Real Web card discussions and quiet navigation

**Files:** create `apps/web/workspace-conversations.mjs` and focused conversation CSS/module(s); modify `apps/web/workspace.mjs`, `workspace-cards.mjs`, composer/outbox and shared desktop sidebar components only as necessary. Add rendered tests in `tests/web/card-conversations.test.cjs` and update only obsolete expected navigation assertions in existing tests.

**Interfaces:** consume Task 1 API/capability contract, Task 2 read capability and Task 6 context-management contract. Execute Task 6 before Task 3. Keep older-service fallback explicit and never send card work to primary merely because new capability is unavailable.

- [ ] Write failing rendered tests for two destinations with reachable settings/tags, ordinary capture and brief feedback without conversation rows, per-card drafts, explicit first Send/reopen, daily chat restoration, source/version inspection, multi-card topic sources, archive and feedback-only attention recovery.
- [ ] Implement the actual Notes/Conversations shell. Tormie identity opens assistant settings; Tags lives in Notes Filter, not global navigation. Preserve app/account controls, connected services, approvals and data recovery entrances.
- [ ] Implement a conversation content list plus existing composer/detail; use lazy local card drafts and freeze `card_context` in each owner-bound queued message. Stale view/account results cannot replace another conversation. Scope all message history/sync filtering by resolved ID.
- [ ] Render card feedback/work beside exact sources, including earlier-version state and long-result/source inspection. Additional explicit sources and multi-note topics remain separate from original records; saving a result is an explicit derived note with no recursive feedback.
- [ ] Run Chromium/WebKit interactions at desktop and narrow widths, including source removal, draft/media/scroll retention, changed account, actual local HTTP roundtrip and no-dispatch-on-open. Commit the task.

## Task 4: macOS navigation, owned card routing and federated conversations

**Files:** modify `apps/macos-prototype/web/app.mjs`, relevant new focused UI modules/CSS, `shared-tormie.mjs`, Mac server account/threads routes and local store only where required; preserve `TormieMac.swift`/vault behavior. Tests belong in `apps/macos-prototype/tests/`.

**Interfaces:** Task 1 atomic card sends and workspace projection; Task 2 separately selected conversation tool connection; shared Web shell from Task 3 is embedded without losing native account scope or drafts.

- [ ] Write failing tests for primary-preserving real card sends, old `remoteConversationId` readability, two-destination navigation and relocated setup, local/shared list identity, source-version reuse, independent drafts and transient feedback recovery.
- [ ] Route new shared card sends through `card_context`; never reuse primary for unrelated new cards. Do not rewrite/delete old local threads or their remote IDs. Existing discussion continuations retain their old ID; explicit new source/config contexts use a new owned association.
- [ ] Implement real Mac Notes/Conversations views and on-demand discussion using existing thread/reader/capture mechanisms. Local rows retain On this Mac labeling and local history; shared rows use service ownership. Keep backend APIs, local grants, account switching and Tool approval/Stop semantics intact.
- [ ] Keep Agents, Library, Tasks and host configuration reachable within assistant settings; keep account administration separate. Never hide unresolved work.
- [ ] Run the complete Mac prototype tests and `apps/macos-prototype/build.sh`; launch an isolated synthetic native preview for actual window checks, with a distinct bundle/data root. Commit the task with actual evidence and remaining gates.

## Task 5: Integration, preservation audit and delivery

**Files:** focused integration tests/docs and necessary cross-component fixes only. Update `docs/api-v1.md`, `docs/structure.md`, `docs/decisions.md` and add a dated delivery record.

- [ ] Exercise an old synthetic database and Mac store: originals/media/version hashes, conversation/message/thread IDs and primary identity remain unchanged after opening/upgrading; old discussions still open; no historical model dispatch occurs.
- [ ] Verify full current path: capture → optional feedback → explicit card discussion Send → second client read → granted cross-conversation search/read → sourced reply → archive/reopen. Deterministic providers/tools establish protocol behavior; real provider acceptance is separate.
- [ ] Run `npm run check`, `npm test`, complete Mac tests/build and rendered/native-window checks. Fix meaningful failures; do not weaken assertions or present focused reruns as a green complete suite.
- [ ] Perform an independent whole-branch code review; resolve material correctness, source, permission and preservation findings, then rerun only affected checks plus final required suites.
- [ ] Commit the verified implementation and concise delivery evidence. Preserve unrelated work and do not push, merge, deploy, overwrite an installed private app/profile or publish distribution as a side effect.


## Task 6: Complete context editing and saved-instruction semantics before UI integration

This backend task executes after Task 2 and before Tasks 3/4. Source inspection found two approved interactions not covered by Task 1's deliberately narrow API: removing sources from future context and choosing updated settings without rewriting an old discussion. Implement those semantics before displaying the controls.

**Files:** existing conversation-context/AgentSpace/context/run/tool eligibility modules and HTTP routes; focused `tests/server/conversation-context-editing.test.mjs` and HTTP/integration tests. Reuse Task 2's Memory manifest and message/conversation evidence helpers.

**Interfaces:**
- Advertise `capabilities.conversation_context_management:true` only when ready.
- `GET /conversations/:id/context` returns owned `revision`, immutable `anchor`, selected additional `sources`, `excluded_sources`, `excluded_conversations`, `space_version` (saved instructions or null for legacy/daily), `latest_space_version` and `configuration_changed`. Require the applicable history/source grants; mutation is interactive-session only.
- `PATCH /conversations/:id/context` takes `expected_revision`, exact `sources` (at most 19 additional for a card with its mandatory anchor, otherwise at most 20 total) and optional bounded `excluded_conversations` (at most 40 owned IDs). Source replacement records removed exact versions as exclusions, bounded to 100 per context; exceeding that bound returns a reviewable size error rather than forgetting exclusions. Validate all selected references, preserve the card anchor separately, bind a stable request receipt, reject stale revisions, and never dispatch a model. Re-adding an explicitly selected source removes its exclusion. Removing an anchor requires a separately created topic; PATCH never removes it.
- New card first sends preserve explicitly selected additional sources from the frozen message payload. New clients send top-level `context_revision` on continuing sends so another device's edits cannot silently change the intended context. Existing clients may omit it; admission still freezes the actual context revision.
- Every run snapshots selected sources, exclusions and the context revision at admission. Subsequent compilation filters dependent history, summaries, curated Memory and conversation-tool evidence. A removed source/conversation cannot be reintroduced through an old assistant message or tool call. Changed context before publication requires a visible retry rather than an automatic reprompt. Original messages remain readable and unchanged. Surface actual inherited record evidence as permission-checked `history_sources` on completed messages/runs, separate from direct sources, curated Memory and Task 2 conversation_sources, so the client can inspect the basis of an indirect answer.
- New card contexts pin their instruction settings snapshot. Optional `card_context.space_version` explicitly chooses the latest allowed settings and can create a separate configuration-bound card discussion. An omitted value reuses the existing default discussion; an explicit updated context becomes the default only through a successful human Send. Preserve old contexts/IDs. Keep primary daily conversation identity stable and its existing current-settings behavior; legacy contexts with no reliable snapshot retain that explicit legacy behavior.
- Compare saved/current instruction configuration excluding curated Memory, so Memory-only corrections do not demand a new conversation. A pinned-instruction card still uses currently eligible curated Memory for each newly admitted run, records the actual Memory revision/manifest separately, and honors correction/revocation before dispatch/publication. It cannot revive corrected old Memory. Tools/grants are always current, never frozen permissions.

- [ ] Write failing tests for context revision conflicts, source add/remove/re-add and mandatory anchor, frozen pending sends, same-card saved/updated configuration reuse, Memory-only changes, owner/scope denial and passive old-database preservation.
- [ ] Implement the smallest additive metadata/state and eligibility integration. Do not create another message store or rewrite legacy histories. Any new index/key must preserve old associations and idempotent first-send/receipt behavior.
- [ ] Verify actual compiled provider context excludes removed direct/history/Memory/tool evidence, current Memory is correct with pinned instructions, and in-flight edits/corrections prevent stale publication without a hidden provider call. Test raw old history remains readable with its original IDs/text.
- [ ] Run focused context/conversation/AgentSpace/tool regressions, self-review and commit. Report exact JSON/field defaults and helper changes for Web/Mac. Independent review follows before client implementation.

## Execution rulings

- The owner's direct implementation request is sufficient approval of the design and this execution; no repeated confirmation is needed.
- Prefer existing API primitives and additive metadata. Exact internal module structure may follow repository patterns, but client contracts above must be reported before dependent tasks begin.
- Tests use Node from the installed runtime and existing dependencies. Browser plugin is unavailable in this session; use regular Playwright Chromium/WebKit. Screenshots, logs, test scratch and native preview bundles stay outside Git.
- A service activation is a separate operation. This task can complete source changes, real local-service acceptance and an isolated native build/window without claiming the private deployed service or installed primary App has changed.
