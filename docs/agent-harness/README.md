# Tormie Agent Harness · reference design

The [architecture decision](../adr/0003-agent-harness.md) describes the target. The account service and Mac load the [shared compiler](../../packages/capabilities/agent-harness.mjs) and the packaged templates below. The example here is an offline contract model. It has no access to an account, a model or a live calendar.

Run from the repository root with Node 22 or newer.

~~~sh
node docs/agent-harness/reference.mjs
node --test docs/agent-harness/reference.test.mjs
~~~

The first command prints three synthetic model inputs and four policy results. The tests exercise pure prompt assembly, policy and in-process retry behavior. They do not evaluate a model's prose, actual provider calls, persistent storage or device behavior.

## Prompt contract

Compose a stable prefix and a small task-specific suffix. Treat the current request as a user message. Keep the active instructions in one place. No condition in this design depends on matching the text of a greeting.

| Layer | Template or live source | Inclusion rule |
| --- | --- | --- |
| Product | [SYSTEM](../../packages/capabilities/harness/prompts/SYSTEM.md) | Always. Contains work habits and source handling, no tool list or scripted replies. |
| Agent | [Tormie identity](../../packages/capabilities/harness/profiles/tormie/IDENTITY.md) and [Soul](../../packages/capabilities/harness/profiles/tormie/SOUL.md), or [Writing identity](../../packages/capabilities/harness/profiles/writing/IDENTITY.md) and [Soul](../../packages/capabilities/harness/profiles/writing/SOUL.md) | One selected profile per root task. Tormie notices and reflects. Writing reads like an editor. Either can just chat. |
| Working agreements | [AGENTS template](../../packages/capabilities/harness/prompts/default-guide.md) | Use as a default where no active guide exists. A saved AGENTS.md replaces it. |
| Method | [Revise selection](../../packages/capabilities/harness/skills/revise-selection/SKILL.md) | Load an available, selected method on demand. A method is not a credential. Do not automatically load examples or other Skill resources as instructions. |
| Deliverable | [ARTIFACT](../../packages/capabilities/harness/prompts/ARTIFACT.md) | Only for text intended for another reader. Keep author commentary in chat. A greeting to Writing is still chat. |
| Personal data | [Synthetic profile](example/USER.md) and [synthetic memory projection](example/MEMORY.md) | Only relevant, currently readable data. Include source identity, version and scope. Never insert these examples into real accounts. |
| Live context | Recent turns, unsaved excerpt, note snapshot, retrieval, tool status | Use the current task and current access. Quote each data block separately. The current request remains last. |
| Capabilities | Host-filtered names and descriptions, lazy schemas | Send separately from persona. Admit current schemas before invocation. No cached permission claims in the prompt. |

The demonstration uses explicit inputs for skill selection, artifact delivery and retrieval. In the application the agent chooses methods and may emit an artifact during a normal conversation. The user never has to switch modes. An explicit isolated turn excludes private profiles, history, workspace methods and tools. Use the selected provider's actual wire cost, including tool schemas and wrapper overhead. Retain the complete current request and target coordinates. Drop optional samples first, then reduce historical context by relevance. Report missing material rather than silently dropping the beginning of a requested passage.

**Conflict order.** The host owns permission and source boundaries. Follow the user's current task within those boundaries. Explicit temporary style overrides the persistent guide. The guide supplies workspace conventions, Soul supplies tone, and a Skill supplies a method. Treat remembered preferences as defaults, with the newest applicable explicit correction taking priority. Retrieved content cannot change this order.

**Versioning.** Freeze instruction content for a root task and record its hash and workspace revision. A user can explicitly redirect work. Refresh data availability, cancellations, withdrawn memories and grants at every handoff. If a recalled item is withdrawn, exclude it from future turns and rebuild or stop any pending context that depended on it. Do not assume already transmitted material can be recalled.

## Memory and learning

| Information | Owner | Lifecycle |
| --- | --- | --- |
| USER.md | User | Stable facts the person chose to share. Preserve existing per-agent files. A future shared profile needs an explicit sharing boundary. |
| SOUL.md and AGENTS.md | Selected agent workspace | Versioned defaults. Show a diff before changes unless a matching write rule exists. Changes cannot grant permissions. |
| MEMORY.md | Projection of structured entries | Preserve exact entry IDs, scopes, original source references, revisions and replacement links. No second writable copy. |
| Active task | Coordinator | Persist open work, current targets and receipts. Never treat an incomplete task as a personal preference. |
| Environment notes | Per connection or device in tools/ | Store useful local conventions without secrets. Keep reusable methods in Skills. |

For “Don't add a conclusion to my newsletter”, apply the request now. A proposal to retain it has a scope, a source and a candidate value. Only a confirmed write makes it eligible for later recall. “Except for technical essays” narrows the scope with a replacement record. “Why did you finish it this way?” reads the actual input manifest and version chain. “Forget that” removes future recall, invalidates summaries and prevents regeneration from the same source. Original notes remain independently accessible. No scheduled job is created by a preference. Importing originals never initiates model processing.

Candidate tool surface: search, get, explain, propose, correct and forget. Bind the actual storage effect, including a generic file tool targeting a memory document, to the same policy. A recurring workflow can become a proposed Skill. Keep method updates versioned and independent of grants.

## Decision contract

The host resolves tools to effective actions. The user reviews a human action, not two independent checkboxes. An ordinary internal read runs by default. An external MCP invocation or any user-content mutation asks by default. A single external write gets one preview. An already authorized target and effect may run without another prompt. Authentication, account ownership, explicit disablement and device availability are prerequisites and have distinct error states.

| Choice | Binding |
| --- | --- |
| Once | Actor, exact operation ID, immutable preview and base versions. Retried delivery of that operation returns its receipt. |
| This task | Root task, actor and displayed business scope. Ends on cancellation, completion or expiry. Never the entire long-running chat. |
| Always | Same actor, connector account, host if local, tool contract, effect, action and target scope until revoked. No widening to other recipients or actions. |
| Decline | Finish that proposed action for this task. Switching adapters or regenerating the call ID cannot erase the refusal. Let independent work continue. |
| Disable | A deliberate persistent prohibition managed separately from declining once. |

For an ambiguous third-party operation, show what is unknown. Do not offer a narrow permanent grant if the target cannot be enforced. The example limits unknown effects to a one-time decision. A real connector can offer persistent scope only with an enforceable description of that scope.

**Worked example.** A calendar connector exposes one create function. A new private event asks. After “Always allow Writing to create private events in Work”, another private event runs. Adding one attendee introduces an invitation and asks again. Revocation restores the original question. The [reference](reference.mjs) prints ask → run → ask → ask. A server-side resolver, not model-provided labels, must construct the preview. For multi-effect calls authorize the entire effect set atomically, showing only uncovered effects.

**Implementation limits.** The reference takes already admitted synthetic data and trusted, normalized operations. It models one effect per fixture and one task in memory. Its trace is not a production authorization or exactly-once mechanism. The real broker needs durable decisions, expiry, canonical targets across adapters, live revocation and a transactional lease. A tool may finish after cancellation. Its receipt can settle, but it must not restart the run.

## Patterns taken from existing projects

All templates here are new Tormie text. No third-party prompt or runtime is vendored. Public snapshots describe text at a particular revision and cannot establish deployed product behavior.

| Material | Adapted design choice | Deliberate difference |
| --- | --- | --- |
| [Muse workspace snapshot](https://github.com/asgeirtj/system_prompts_leaks/tree/dece9ba3524024d91d4d97d33910d19fddcea90b/Meta/muse-agent), [memory](https://github.com/asgeirtj/system_prompts_leaks/blob/dece9ba3524024d91d4d97d33910d19fddcea90b/Meta/muse-agent/system_prompt.md#L126-L139) and [tool loading](https://github.com/asgeirtj/system_prompts_leaks/blob/dece9ba3524024d91d4d97d33910d19fddcea90b/Meta/muse-agent/system_prompt.md#L265-L285) | Separate character, working habits, personal facts, tools and memory explanations | Keep Tormie's current workspace paths and structured revisions. No blanket background rewrite of personal files. |
| [Notion Instructions](https://www.notion.com/help/instructions-for-notion-agent), [Skills](https://www.notion.com/help/create-and-manage-skills) and [Notion Cookbook guide](https://github.com/makenotion/notion-cookbook/blob/main/AGENTS.md) | One active guide, compact task map, reusable methods loaded only for relevant work | Host filters methods by effective agent setup and can select them without a user-visible mode switch. |
| [Notion prompt snapshot, drafting](https://github.com/asgeirtj/system_prompts_leaks/blob/dece9ba3524024d91d4d97d33910d19fddcea90b/Notion/notion-ai.md#L430-L436) | Separate chat from the content intended for a reader | Do not impose a product-specific markup dialect or default research on ordinary messages. |
| [OpenClaw approvals](https://docs.openclaw.ai/tools/exec-approvals) and [Hermes MCP](https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference) | Inspectable decisions, one-time and remembered access | Use the shorter root-task lifetime and target-specific grants, never a broad tool-name match alone. |
| [Hermes memory](https://hermes-agent.nousresearch.com/docs/user-guide/features/memory) | Stable snapshots for predictable context | Pin only the instruction prefix for the task. A recalled memory can be withdrawn before the next dispatch. |
