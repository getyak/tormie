# Agent Markdown Workspace

Status: proposed design for review, 2026-11-29. The owner selected account-managed versions with automatic external reads and proposal-only external writes. The behavior below is a design, with implementation and deployment tracked separately.

## Outcome and approaches

Give each Tormie Agent a workspace with portable Markdown files. Owners can edit it in Tormie, export a directory, and review imported changes. The built-in Agent and attached Mac Agents receive the same documented context for their own workspace. Independently hosted Agents can retrieve the authorized subset at the start of each turn and submit file changes for review. Notes, transcripts, conversation history, and generated workspace content keep distinct identities and provenance.

| Approach | Tradeoff |
| --- | --- |
| Account-managed revisions with a portable directory | Selected. Gives Web, Mac, and iPhone one committed version, supports live external reads, and provides one review and conflict boundary. Local edits enter through import or proposals. |
| A local directory as the canonical workspace | Makes editor and Git workflows direct. Mobile access and scheduled work depend on host availability or synchronization, and concurrent edits need a second conflict model. |

The directory is a per-Agent document model. It excludes arbitrary local roots, executable setup, provider credentials, and automatic external publication. A runtime and its Agent are separate concepts. A named Pi, Codex, or Claude Code Agent gets its own workspace. Selecting the same logical Agent from another device uses the same workspace.

## File contract

Every new workspace exposes all seven root files and all four directories. An empty entry can be exported with a starter template. The service creates revisions through explicit saves and lifecycle operations, rather than by opening the editor or listing a directory.

| Path | Content | When it is read or run |
| --- | --- | --- |
| `AGENTS.md` | Owner-authored operating instructions and priorities. Existing Agent Space Prompt is seeded here. | Every eligible Agent invocation. |
| `SOUL.md` | Owner-authored character, tone, and behavioral boundaries. Existing Soul is seeded here. | Every eligible Agent invocation. |
| `IDENTITY.md` | Name, role, style, and emoji. An optional validated front matter block supplies profile fields used by the product UI. The profile editor and Markdown editor update the same fields. | Every eligible Agent invocation. |
| `USER.md` | User's chosen name, form of address, and stable preferences. Starts empty, with no inference from imported notes. | Every eligible invocation with access to the user profile. |
| `MEMORY.md` | Curated long-term memory, seeded from eligible existing Agent Space Memory. Each saved entry has a stable ID, author, revision, and optional verified source references. | Every eligible invocation with memory access. The rendered file has a hard limit of 200 lines, including metadata and source markers. |
| `HEARTBEAT.md` | Human-readable recurring instructions and a small validated task manifest. Tasks identify a stable key, prompt, schedule, time zone, and optional exact source selections. Initial schedules use the existing daily and weekly recurrence types. | Read by the owner or an explicitly authorized reader. The scheduler executes only an enabled task and its confirmed revision. |
| `BOOTSTRAP.md` | One-time setup guidance for choosing identity and preferences, and an introduction to permissions. | Only during the first-run setup flow while it is pending. |
| `memory/YYYY-MM-DD.md` | A dated log, split into attributed entries with optional verified sources. Dates use the Agent workspace's configured time zone. | On demand by date or by relevance. Historical dates are never silently remapped after a time-zone change. |
| `skills/<slug>/SKILL.md` and resources | Portable Skills and supported text resources. Each selected version retains its existing immutable package identity. | List permitted Skill metadata and read resources on demand. |
| `tools/` | Markdown notes and credential-free descriptors for selected tools. Descriptors reference existing tool or connection IDs. Tool secrets and authorization remain in the existing broker. | Inspect a descriptor or discover a granted tool when needed. |
| `blogs/` | Private Markdown drafts and Agent outputs, with attribution and revisions. | On demand. Publication uses the destination's separate action and review. |

All paths use normalized UTF-8 text. Import validates paths, sizes, schemas, and duplicates before any change. Traversal, symlinks, absolute paths, case collisions, unsupported file types, archive expansion beyond limits, and embedded credentials in tool descriptors are rejected. Markdown code blocks and links are text. The importer never executes a script, installs a Skill, creates a connection, or makes a network request based on Markdown contents. Preview reports validation errors and omitted entries before applying a change.

The run context has per-file and total budgets in addition to the 200-line Memory limit. Readers receive complete stored content through bounded reads. An invocation keeps file boundaries and whole memory entries, gives each mandatory file a defined allocation, and records omitted content. Explicitly selected message and source context retains its own budget. Carrying a source reference requires rechecking that the reader can access that version. A revoked or deleted source removes dependent memory entries from future context and exports.

The root paths and directory names are reserved. Removing a root document resets its content to the workspace default while leaving the path present. Removing `IDENTITY.md` resets descriptive fields and retains a valid display name. Removing `BOOTSTRAP.md` leaves completion state intact. An empty `HEARTBEAT.md` pauses all tasks managed by that file. Directory entries under `memory/`, `skills/`, `tools/`, and `blogs/` can be removed individually. Removing a Skill or tool descriptor withdraws that workspace reference through its owning service. It does not delete an account library item or credential.

## Storage, editing, and migration

Use the existing account service and SQLite. Agent Space is the owner-facing entry point. Add a workspace document store keyed by account, stable Agent ID, and path, with immutable document versions and an atomic workspace head. Each head references the selected document versions and the current bindings to existing Skill, tool, and task services. Journal entries have stable IDs so concurrent appends can be deduplicated. Revisions record author, time, operation, and source evidence. Version contents get the same account, source-retention, private deletion, and export protections as existing Agent Space.

Map existing Prompt, Soul, Profile, and curated Memory to their corresponding files with an idempotent migration. Those fields and their Markdown surfaces become projections of the same values. Legacy API reads preserve their response shape. Legacy writes update only the legacy fields they own, so a client cannot erase journal, blog, or bootstrap state through an old update. Existing profile fields with no Markdown equivalent remain in Agent Space. Existing pinned Agent Space versions remain resolvable for historical card discussions. Keep current Skill selections, grants, and scheduled tasks. An existing Agent never starts another onboarding session or schedule merely because a workspace was migrated.

For Mac Agents, bind the workspace to the canonical same-account contact rather than a host session. Seed the Markdown fields from reviewed Mac settings once. After opt-in and migration, the account owns the document values and the Mac continues to own the executable, model selection, local directory, and device permissions. Legacy edits to migrated document fields use the account revision precondition. Device-specific settings continue through the existing acknowledgement path. A stale device acknowledgement cannot overwrite a committed account document.

Owner edits and imports use an expected revision and an idempotent operation key. Import previews show added, changed, and deleted paths, and apply a confirmed set in one transaction. An absent file in an import is preserved unless deletion is explicitly selected. Conflicts preserve the proposed text and show base, current, and proposed versions. Restore creates a new revision. Restoring metadata or files never reactivates a schedule, grants a tool, or resets bootstrap completion. Export returns an explicit selected snapshot, with the named layout and a version manifest that contains no credentials. Previously exported files are under the recipient's control.

Include a versioned `workspace.manifest.json` in exports. It maps file hashes and structured Memory and journal sections to stable IDs, attribution, enabled state, and eligible source revisions. Owner-only exports can include a separate manifest section for disabled and overflow Memory items, so the visible `MEMORY.md` remains within 200 lines. The owner can edit those retained entries in Agent Space and select which entries appear in the loaded summary. Import matches manifest entries to file sections and previews changed or ambiguous entries. Plain Markdown without a manifest imports as owner-authored text with fresh entry IDs and unverified sources. Source references from another account remain unverified text until the owner links a source in the destination workspace. Imported metadata cannot authenticate authorship or grant access. Partial exports omit both ineligible content and its metadata.

## Invocation context

Build one server-owned context bundle and use it across runtimes. Its manifest states the account and Agent binding, invocation purpose, selected workspace revision, paths and file revisions, originating grants, and included and omitted sections. The service generates trusted structure around the contents. Product rules and actual tool permissions govern execution. Owner-approved `AGENTS.md` and `SOUL.md` contribute instructions. Profile facts, Memory, journals, retrieved content, and Agent outputs enter as labeled data. An owner can inspect the manifest and run outcome without a second copy of private content being logged.

Within approved workspace instructions, `AGENTS.md` governs operating priorities and behavior. `SOUL.md` supplies personality and tone within those rules. `IDENTITY.md` supplies display identity. The live request defines the immediate task within the applicable product and workspace boundaries. Neither instruction ordering nor a Markdown edit changes tool permissions. A pinned version preserves historical instructions. The snapshot's Skill, tool, and task references still require their live owning service to authorize execution.

| Invocation | Context behavior |
| --- | --- |
| Main chat and Notes Ask AI | Use the latest committed workspace head at admission and the existing shared main conversation context. Ask AI adds its note research instruction. |
| Card and topic discussions | Pin `AGENTS.md`, `SOUL.md`, and `IDENTITY.md` to the reviewed discussion revision. Read `USER.md` and `MEMORY.md` from the head selected at run admission, under current grants. Preserve the exact card anchor and separate history. Offer an explicit path to adopt newer saved instructions. |
| Brief card insight | Load the five baseline files within a smaller budget and the exact selected card version. Use the existing brief response mode without importing main or card discussion history or expanding note and tool access. |
| Scheduled tasks and delegation | Load the workspace selected for the target Agent. Carry only the task input, permitted sources, and any explicit handoff. A disabled or changed grant can prevent execution. |
| Plain search, transcription, and opening a card | Continue through their existing non-Agent paths. |

Freeze document revisions at admission. Record both the current head and the optional discussion instruction revision in the manifest. A concurrent edit becomes visible to the next admitted run. Retries reuse the frozen selection and revalidate eligibility and grants before loading private content or publishing a result. A source that is unavailable or whose access was withdrawn is omitted or causes the run to stop when required by the task. For a legacy pinned discussion that lacks a Markdown revision, use its migrated pinned equivalent and expose the difference in the manifest. Never retroactively attach a commit to an older run.

## External Agents

### Agents launched by Tormie

Tormie attaches the authorized context through the adapter's prompt or instruction channel. Built-in Tormie receives the bundle through the normal Run and DeepSeek Harness path. Pi, Codex, and Claude Code receive it through their existing adapters when answering a local chat or remote phone turn. Pi also receives it for supported delegated work. Remote delivery binds the bundle to the active same-account host, Agent, and execution lease before content leaves the service.

Deliver the bundle on every invocation. A reused Pi process must support replacing the workspace context on a turn. When that is unavailable, or a previous vendor session retains a changed or revoked context, start a new runtime session and rebuild eligible conversation history under the existing provenance checks. Retain the Tormie conversation ID, message authorship, and tool broker. Keep the workspace bundle out of vendor session persistence, local directories, and process logs. An enrolled Mac Agent reports an unavailable workspace when it cannot refresh authorization. Continue without workspace content only when the owner selected that fallback. Existing local-only Agents retain local chat until enrolled.

### Independently run Agents

Expose a scoped context endpoint, a bounded file reader, and a proposal endpoint through the authenticated Tormie API, CLI, and MCP. Provide a portable setup Skill and a documented invocation contract for external runners. An integration either registers a per-turn loader or invokes a wrapper that fetches context before calling the external runner. An MCP-only integration must be configured to call the loader before every turn. Runs started outside an installed connector or wrapper have no automatic call to Tormie. Use a standalone Codex CLI installation as the first independent acceptance target, separate from Tormie's embedded Codex adapter. Demonstrate that two sends in the same logical conversation receive the correct versions before and after an owner edit. Preserve the logical conversation across rebuilt runner sessions if the runner cannot replace prior context.

Each external grant binds a verified account, selected Agent, allowed paths or path classes, recipient, and explicit read or propose operations. `USER.md`, curated memory, journal files, and source-bearing content are individually selectable. Read and propose grants are independent. Credentials on the client are passed through existing protected authentication, never embedded in the exported workspace or returned with tools. Live refresh rechecks grants every turn. If Tormie is unavailable, the connector reports the failure and can continue only when explicitly configured to continue without workspace context. No private cached snapshot is reused silently. A manually exported archive is an explicit offline alternative.

### Service and transport contract

Use the following route and operation families as the planning contract. Owner operations require the interactive account session. External operations accept a credential bound to one recipient and Agent workspace, with filtered responses even when the credential has both operations.

| Operation | Contract |
| --- | --- |
| `GET /agents/:id/workspace/context` | Fetch the current authorized core and manifest for the integration's next turn. Return a snapshot revision and selection identifier. A caller cannot select a different Agent, purpose, or wider path list by changing request fields. |
| `GET /agents/:id/workspace/files` | List authorized paths and metadata or read a bounded portion of a path at the selected revision. Keep continuation bound to the grant, path, and content hash. Recheck current eligibility on every page. |
| `POST /agents/:id/workspace/proposals` | Submit exact `create`, `replace`, or `delete` operations with a base revision, rationale, and an idempotency key. Return proposal ID and status. External status access is limited to that recipient's own proposals. |
| Owner editing, import, and review | Use the same manifest and revision preconditions. The owner can preview and commit an exact diff, or inspect, reject, or resolve a proposal. These writes use the existing interactive account and idempotency model. |

The CLI exposes these as context, file, and proposal commands under the Agent workspace operation. The MCP server exposes equivalent distinct read and propose tools. App and independent-runner consumers use the structured manifest to place approved instructions and quoted data in the appropriate channels. Authentication and unknown or denied paths use the service's existing error and identity boundaries. One account-wide token with an existing legacy scope does not receive a new workspace grant implicitly.

## Changes proposed by Agents

Internal and external Agents use the same proposal ledger. Each proposal carries the actor identity, target Agent, allowed paths, expected base revision and file hashes, exact candidate changes, rationale, and verified evidence references when available. A proposal can create, replace, or remove documents under its granted paths. It cannot commit a revision, change account permissions, enable a task, or publish a blog. Use request IDs to deduplicate retries. Validate ownership, sources, paths, and grant revisions before admitting the proposal. Return a receipt without echoing unrelated file content.

Agent Space shows a diff with source links, author, and status. The owner can approve, edit and approve, reject, or rebase a stale proposal. Approval requires the reviewed proposal version and the expected workspace head. An unrelated intervening edit can be previewed on the new head when the target hashes still match. A touched target requires an explicit rebase or owner edit. Approval applies the reviewed text to the allowed revision in one transaction. Recheck source eligibility and authorization at approval, and keep conflicts visible. Repeated approval cannot create a second revision.

Soul, identity, operating instructions, user preferences, and curated memory change through an owner edit or approved proposal. Offer separately enabled automatic journaling through Tormie's own run path. Start with completed, opted-in chat or card discussion turns. Append attributed, source-linked entries to the date file determined at admission, deduplicated by workspace and originating run. A derived summary stays linked to its source rather than changing the recorded conversation. Importing an archive neither schedules a sweep nor promotes entries into `MEMORY.md`. Long-term consolidation proposes a diff when requested or when the owner enables a task for it. External Agents can propose journal appends and blog drafts. Their proposals share the same review flow.

## Bootstrap and heartbeat lifecycle

New workspace creation seeds a pending bootstrap state. The first setup flow lets the user save identity and preferences, or skip and keep defaults. Pending sessions resume after interruption. A durable completion receipt makes completion idempotent across devices. Keep `BOOTSTRAP.md` available for editing and export after it is consumed. Existing configured Agents migrate with bootstrap complete. When explicitly requested, an owner can start a separate setup review for an existing Agent. Bootstrap cannot run arbitrary code, connect accounts, or grant tools.

Parse a designated fenced JSON block in `HEARTBEAT.md` into previewable definitions. The prose remains owner guidance and each task uses the explicit prompt in its definition. Reuse the existing durable scheduler and Run receipts. Each definition starts paused, including imported definitions. Explicit enable binds the reviewed definition revision. A changed definition pauses the affected task pending review. Removed definitions disable future runs. Existing independent scheduled tasks retain their existing lifecycle. Bound each occurrence to one active run, preserve time-zone and missed-run behavior, and record failures without a retry storm. The first release executes heartbeat tasks on service-hosted Agents. Mac and independent Agents can read and propose changes to the document under their grants. An owner can explicitly choose a service-hosted task runner for a definition prepared by an external Agent, with the runner's grants checked at execution. Check consent and all necessary grants at execution. Reviewed task limits govern note reads and tool calls. Scheduled output is available in task history and can propose a journal or blog change.

## Delivery and verification

1. Add the versioned documents, migration, schema validation, owner edit and import/export, manifest, and proposal ledger. Include all seven root files and four directories in the first user-facing workspace.
2. Wire context admission across built-in main chat, search, card discussion, brief feedback, and supported scheduled work. Adapt separately the Mac Pi, Codex, and Claude Code paths, including retained sessions and remote delivery.
3. Add external grant management, CLI/MCP reads and proposals, and the pre-turn connector contract. Ship the standalone Codex CLI adapter with setup and verification instructions.
4. Connect bootstrap, heartbeat, journal behavior, and source-aware Memory to the same revision model. Add owner editing, review, and run inspection to Agent Space on Web, Mac, and iPhone. Release the feature after all requested file and directory behaviors work, with individual rollout switches for recovery.

Acceptance uses synthetic workspaces, sources, and connector accounts. Verify all paths round-trip, original notes and task schedules survive migration, and old clients and historical Agent Space revisions still behave. Check privacy across accounts and Agents, revoked sources, file limits, duplicate and conflicting edits, immutable revisions, and interrupted import, approval, bootstrap, or task execution. For each Agent runtime, capture which files and hashes reached consecutive turns after an edit. Verify main and search history sharing, card history isolation, brief-feedback source limits, and no automatic effects from retrieval or draft proposals. Verify the external connector receives fresh authorized context, fails cleanly with expired access, and can propose a change that only takes effect after owner approval. Report provider and native-device acceptance separately.
