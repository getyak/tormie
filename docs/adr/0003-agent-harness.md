# ADR 0003 · A shared harness for account and device agents

**Incremental implementation · 2026-12-13.** Baseline at 51e84aad. This extends [the shared service](0001-shared-service-and-client-boundaries.md) and [the shared Agent module](0002-shared-agent-module.md). The [reference](../agent-harness/README.md) models the broader target below.

The first release shares packaged prompt defaults, keeps ordinary chat independent of retrieval and centralizes remembered decisions in the account broker, including Mac-hosted account calls. Existing workspace files, versioned memory, Skills, grants and run receipts remain authoritative. For untyped MCP tools a remembered choice is limited to identical normalized arguments on that contract. The system does not infer a business target from parameter names. Managed new-note creation can be remembered separately. Exact email confirmation remains mandatory. Native clients that omit the new field keep their one-call decision. Local and account conversations now use the same bundled Mac ACP adapter for Codex, Claude and Pi. The scoped account tool protocol and the local capability broker retain separate authority. A different tool or changed arguments still require a fresh decision.

### Execution and memory ownership

The [hosted DSH profile](0004-tormie-dsh-profile.md) owns the built-in loop. A device task uses [AgentSession](../../apps/macos-prototype/acp-session.mjs) and the [bundled adapter](../../apps/macos-prototype/mac-acp-agent.mjs). Only the adapter translates a turn to vendor CLI or Pi RPC. The Mac retains the operation broker, workspace and dispatch receipts. A local Pi thread can resume its own session. An account task starts isolated, renews its lease and never borrows local history. External temporary ACP adapters have no local broker. ACP transports the turn. MCP and Skills provide capabilities within that turn.

The [shared operation contract](../../packages/capabilities/action-operation.mjs) matches exact normalized arguments and decisions scoped to one task. The account owns durable account grants. Local tool settings already store the per-tool choice, so a temporary decision never changes those settings. The admission check runs again before dispatch. The temporary ACP chat remains text-only.

A reply cites the selected Memory item's content hash and Agent. Opening an old reply reads the cited version even if current wording changed. Correct and Forget use the live item revision and Space version together, through the existing Space head. This invalidates the account's DSH checkpoints. The next workspace read reconciles MEMORY.md. Forget removes the live item from future recall and retains the original notes, historical versions and prior replies for inspection. It does not erase independent copies of a fact in those notes.

## Decision

Keep one owner for each task and **one owner for each model loop**. Use one prompt compiler, one operation policy and one result protocol across all execution paths. Leave model choice, tool selection, search strategy and language to the agent. A client may ask for isolated input or constrain a search. It does not have to classify a message before sending it.

The owner controls the run, including cancellation, reconciliation and delivery. A model may request actions but never mint permissions or certify effects. A native host may run the model or tool on behalf of the owner. No second model loop inspects the prose to decide whether to replace it with a product message.

## Why change

The shared conversation flag in [runs.mjs](../../server/runs.mjs) enables note grounding even when a turn only asks for translation. [context.mjs](../../server/context.mjs) steers the words of a greeting. [note-grounding.mjs](../../server/note-grounding.mjs) checks the output against a phrase list and can replace it. On Mac, [remote-chat-tools.mjs](../../apps/macos-prototype/remote-chat-tools.mjs) may request another model round based on the presence of read tools. [remote-agent-tools.mjs](../../server/remote-agent-tools.mjs) and [remote-agent-chat.mjs](../../server/remote-agent-chat.mjs) then separately judge the answer. More access can result in more forced work.

A valid note version establishes provenance only. A note about storing coffee does not establish where its author traveled. Qualify individual claims and keep provenance separate from the ability to answer. Keep validating the data the host admits, the targets it mutates and the source links it displays.

## Ownership and interfaces

~~~text
Client → submit(intent) → RunCoordinator ← cancel / decide / recover
                              │
                 ContextCompiler + CapabilityCatalog
                              │
                    ExecutionAdapter ↔ Model
                              │ proposed invocation
                     ToolBroker.prepare
                              │
               Policy.evaluate → review if needed
                              │
                 ToolBroker.dispatch → service or device
                              │ evidence + receipt
                RunCoordinator → event log → clients
~~~

| Boundary | Input → output | Single responsibility |
| --- | --- | --- |
| RunCoordinator | actor, intent, idempotency key → run and events | Own task state and transactionally admit messages, operations and receipts |
| ContextCompiler | selected profile snapshot, allowed facts, task state → messages, manifest | Budget, version and order inputs, preserve trust and source coordinates |
| CapabilityCatalog | actor, agent, host → descriptors, lazy schemas and pinned methods | Discover what can be invoked here, even if it may require a decision |
| ExecutionAdapter | compiled context and capability interface → text, artifact, invocation, end | Translate native calls or legacy envelopes, without business-specific approval or reply rewriting |
| ToolBroker | invocation → canonical operation → receipt | Host-owned target resolution, preview, effects, dispatch and reconciliation |
| Policy | resolved operation, live grants, actor, lease → run, ask, deny or unavailable | Decide whether this operation may start, and return an explanation code |
| Delivery | event sequence, actual operation states → views and sync | Stream narrative, keep review, citations, artifacts and receipts distinct |

**Reuse existing boundaries.** The account owner runs inside the current Node service and SQLite writer. A local-only Mac task owns an equivalent journal on that device without uploading the thread. An account task executed on Mac still belongs to the account service. While offline, cached knowledge is usable within existing local boundaries. Queued account effects wait until their latest authority can be checked.

For direct provider calls the coordinator drives the tool loop. For DSH, ACP or Pi with its own loop, the adapter supplies broker-backed tools and observes the loop. The provider is never asked to approve its own actions. Only paths whose actual actions go through the broker may offer Tormie's managed grant guarantees. Keep vendor-direct tools out of managed sessions if they cannot be mediated. Preserve deliberately separate local configurations.

## How one turn works

1. A request enters with the current author, immutable message ID, conversation, chosen agent, text and optional versioned references. A selected reference is evidence, never a user turn. A request to replace an edit has an exact base version. A retry keeps the admitted actor, scope and recipient.
2. Resolve one effective instruction snapshot. Compile the material needed now, give the adapter small descriptors and load larger tool definitions only when needed. The [prompt contract](../agent-harness/README.md#prompt-contract) specifies the layers. A new user message may steer work, change the output format or cancel it without being forced into research mode.
3. Accept text immediately. An answer with no action and no personal claim can finish without a retrieval call or approval. For a lookup, return passages, dates, coverage and limitations. Empty, denied, temporarily unavailable and ambiguous results remain distinguishable. Do not replace the whole answer. Offer clarification only where it changes the result.
4. For an action, prepare the exact targets and effects without committing them. A tool may have multiple effects. Ask once about uncovered effects, continue independent work, and resume only the pending operation. See [the decision contract](../agent-harness/README.md#decision-contract).
5. Final delivery keeps the narrative, the artifact and operation receipts separate. An edit can be shown immediately while its save is pending. The UI derives "Saved", "Sent" or "Delivered" from evidence supplied by the executor. A pending review stays visible with the turn. No operation is inferred from a sentence in the model response.

## State and cross-device protocol

Keep [API v1](../api-v1.md), the existing sync cursor and message outbox. Proposed new fields are additive and capability-negotiated. A legacy approve means **once**. A client that cannot show the target or scope should hand off the review. A caller token cannot elevate itself to the account owner's authority.

| Record | Durable identity and essential fields |
| --- | --- |
| Run | workspace, run, root task, agent, protocol revision, attempt, lease, current status, cancellation |
| Input manifest | profile revision, instruction hashes, selected resources and versions, admitted spans, omissions, tool contract versions |
| Operation | run, operation ID, canonical effect set and targets, exact request digest, base revisions, dispatch nonce and outcome |
| Review | request ID, operation, immutable preview revision, allowed choices, state, deciding actor |
| Grant | principal, scope, origin, connector identity, contract revision, effects and resource restrictions, lifetime, source decision, last use, revocation |
| Event | run, increasing sequence, kind and reference. Keep transient text in a latest snapshot. Persist consequential changes, not every token. |

Use separate state machines. A waiting action does not block independent steps. Task states map onto the existing run statuses. An operation can be prepared, waiting, dispatching, confirmed, declined, failed, cancelled or uncertain. A late receipt can settle an uncertain effect without resuming the model. Durable records should reference existing encrypted or account-bound content where possible and avoid copying user bodies into telemetry.

**Dispatch transaction.** Revalidate actor, live authorization, host, preview and target versions. Atomically consume any once-only decision, reserve the operation and persist the dispatch nonce before external I/O. Deduplicate concurrent answers to the same review. After revocation the next launch must recheck even in a running vendor session. An already dispatched effect may finish. Reconcile with the provider key or receipt before any repeat. When status cannot be determined, show an uncertain result. Do not promise exactly-once external effects.

**Cancellation.** A standalone stop in the active conversation is a control message. Handle it before queueing model work, including Writing, research and pending approvals. Quoted text, note content and a draft being edited cannot trigger this control. Cancel downstream work, invalidate pending decisions and reject stale publish attempts. Preserve unsent content.

## Alternatives and trade-offs

| Option | Advantage | Problem |
| --- | --- | --- |
| Continue product-specific loops | Smallest immediate change | Each host reimplements prompts, approvals and completion rules |
| Move all execution into the service | One execution environment | Breaks offline use and native agents, encourages nested vendor loops |
| Shared contracts with local execution | Portable behavior and existing provider support | Requires adapter conformance tests and a separate durable owner for local-only runs |

The third option keeps personal materials local where selected and lets new capabilities use MCP, a Tool or a Skill. A new device primitive, authentication mechanism, effect class or provider protocol can still require host code. No service split is needed.

## Migration with an exit at every stage

| Slice | Move or remove | Required evidence before switching |
| --- | --- | --- |
| 1. Prompt assembly | Move product behavior out of [personality.mjs](../../server/personality.mjs) string replacement and [context.mjs](../../server/context.mjs) mode fragments into versioned sections. Use [workspace snapshots](../../server/agent-workspace.mjs). Retain existing feedback brevity and isolated-message boundaries. | Compare synthetic message manifests and wire budgets for direct, DSH and Mac. No role escalation or second copy of a profile. |
| 2. Reply ownership | Remove forced greeting, automatic retrieval for ordinary turns and adapter-level output replacement together, including old Mac clients behind a negotiated revision. Keep note evidence inspection, explicit research coverage and source validation. | Greeting, translation and unsaved draft pass without Notes. Deliberately ungrounded personal claims never get a verified-fact label. Update the old forced-retrieval assertions in [product eval](../../tests/integration/product-eval.test.mjs) and [Mac tests](../../apps/macos-prototype/tests/remote-chat-tools.test.mjs). |
| 3. Effects | Replace overlapping decisions in [run-tools](../../server/run-tools.mjs), [remote tools](../../server/remote-agent-tools.mjs) and [local runtime](../../apps/macos-prototype/capability-runtime.mjs). Compare decisions without issuing duplicate calls. | Parity for account and Mac, a second device approving the same call, reconnect, withdrawal, mutation conflicts and unknown outcomes. |
| 4. Clients | Serve one effective policy, one preview and one outcome through the existing chat and settings paths. Web/Mac, Swift, Windows and CLI consume the same fixtures. Watch can hand off to iPhone. | A user can inspect, narrow and revoke a grant on a different device. A repeated delivery does not create another write. |
| 5. Business packages | Migrate writing, history and research methods one at a time. Reuse [portable skills](../../server/skill-library.mjs) and [workspace bindings](../../server/workspace-capability-bindings.mjs). | Add a calendar connector and a planning Skill with no coordinator, policy or generic UI changes. |

Keep existing explicit denials and restricted agents. Do not convert old tool-wide approvals into broader write grants. Version each run, compare decisions on synthetic traffic first, then switch new runs per account. Rollback changes new admissions only. Do not replay operations, undo revocations or send private prompts to another model for comparison.
