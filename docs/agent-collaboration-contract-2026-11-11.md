# Agent collaboration contract

Date: November 11, 2026. Status: implementation contract and synthetic local verification. This document does not establish a deployed service, a registered real Mac or a successful real provider request.

Tormie can discover other Agents in the same account, request approval of a bounded delegation and continue with its actual outcome. A source quotation is never authority to delegate. Account ownership, the original interactive session, exact source excerpts and target setup are checked independently.

## Model tools

`server/agent-collaboration.mjs` exports `AGENT_CONNECTION_ID = 'tormie-agents'`, `agentToolDefinitions` and `AgentCollaboration`. The constructor takes `{store, agents, config, runs = null, now = () => Date.now()}`. `setRuns(runs)` connects the existing runner. `start()` installs an unreferenced 500 ms reconciliation timer; `close()` stops it.

The existing `search_tools` flow discovers these four tools. Each definition has a stable schema hash and generation. Read actions are automatically permitted; delegate and cancel need the existing exact-arguments approval flow.

| Tool | Arguments | Result |
| --- | --- | --- |
| `tormie_agents_list` | None | Safe same-account metadata and current availability; no note or message content |
| `tormie_agent_delegate` | `target_id`, `prompt`, `sources` | `{delegation, pending:true}` with a durable ID; accepted is not completed |
| `tormie_agent_task_status` | `task_id` | `{delegation}` with actual state and a bounded reusable outcome |
| `tormie_agent_task_cancel` | `task_id` | `{delegation}`; running local cancellation remains requested until confirmed |

Calls use `invokeTool({user, agent, name, arguments, key, runId, session_hash, approved, signal})`. The caller supplies the original sign-in hash. It never enters a returned task or a Pi environment. Delegate/cancel require `approved:true`; discovery and other Agents' text cannot grant that authority.

Target IDs are `cloud:<accountAgentID>` or `host:<hostUUID>:<localAgentUUID>`. A cloud target must resolve in this account and differ from the originating Agent. Local Agents are registered explicitly and are not silently imported from another account or computer.

## Sources and limits

The delegation prompt is at most 8,000 UTF-8 bytes. `sources` contains at most twenty exact `{record_id,version,source_hash?,quote?}` references and may be empty for an explicit task consisting only of the prompt. This creates no original record and no fabricated human message.

Every selected source must appear in the originating run's explicitly supplied sources. Omitting a quote reuses the already admitted excerpt, never the whole original. An explicit shorter quote must be contained in that admitted excerpt. Source snapshots carry only ID, version, hash, exact quote and source coordinate; attachments and arbitrary original metadata are not transferred. The source envelope is limited to 24,000 bytes.

At most four live tasks belong to one account. The overall deadline is five minutes. Children use a distinct `delegation` run kind and cannot invoke collaboration tools, so there is one delegation layer. The target profile revision is frozen. Disabling, removing or changing a local Agent invalidates its queued work and makes already dispatched work uncertain. Saved target preferences are separate from authority to inspect other records.

## Mac protocol

This slice uses the Mac's existing interactive account session, already protected by its session vault. A host binding is pinned to its enrolling session hash. Another account cannot use the host ID; another sign-in in the same account must register a new host UUID. Both the host sign-in and original requesting sign-in must remain valid. This is not a general-purpose machine credential or a grant of native-session access to Pi.

All methods are synchronous. Their HTTP transport requires the normal authenticated interactive session and expected-account checks.

| Method | Payload | Response |
| --- | --- | --- |
| `registerHost(user,sessionHash,input)` | `{host_id,name,agents}` | `{host}` |
| `heartbeatHost(user,sessionHash,hostID,payload={})` | Optional replacement `{agents}` | `{host,cancel_task_ids}` |
| `claimTask(user,sessionHash,hostID)` | None | `{task:null}` or one exact task and execution lease |
| `completeTask(user,sessionHash,hostID,taskID,payload)` | `{lease_id,status,text?,error?,artifacts?}` | Sanitized task |
| `revokeHost(user,sessionHash,hostID)` | None | `{ok:true}` |

Each registered local Agent supplies `{id,name,revision,enabled,busy,ready?}`. IDs are UUIDs and revisions positive integers. `ready` defaults to true for compatibility; a live Mac with unavailable Pi supplies false. No executable paths, filesystem roots, runtime credentials or instructions are published in this registry.

`host` contains `{id,name,status,last_seen_at,agents}`. A heartbeat expires after 45 seconds. The directory distinguishes `offline`, `paused`, `unavailable`, `busy` and `online`; claimed durable work also makes the Agent busy. Account-hosted Agents report `available`, `busy` or `unavailable` based on configuration and actual runs, not an invented network presence.

A claimed task contains `{id,target_id,local_agent_id,agent_revision,prompt,sources,lease_id,deadline_at}`. Claim is atomic. A second claim cannot repeat the same task or dispatch another task to the same busy local Agent. The Mac persists its admitted task/lease and a result outbox before acknowledging outcomes. It uses the same lease to resend an unacknowledged result.

Allowed outcomes are `complete`, `failed`, `cancelled` and `uncertain`. Complete requires nonempty text up to 16,000 bytes. Interrupted execution is uncertain, never automatically rerun. Artifact metadata is restricted to `{id,name,size,sha256}` with a filename rather than a local path. No automatic file upload is authorized. Known local home paths and Tormie/Bearer credential patterns are redacted from returned free text. Arbitrary extension fields are rejected.

Full task inspection retains the confirmed result. Model status responses and parent continuations use a separate 5,000-byte projection, including JSON escaping, with explicit truncation and omitted-artifact counts. Unicode text is shortened only between complete code points.

Identical outcome resubmission returns the same task; altered outcomes and stale leases are rejected. A task that exceeded its deadline no longer accepts an apparent success. Queued expiry is a known non-dispatch failure; claimed expiry is uncertain and never requeued. Cancellation instructions are returned in authenticated heartbeats. The host reports `cancelled` only after local execution confirms stopping.

Claimed Mac work also has a persistent `stop_requested` flag independent of its result state and parent continuation. Losing the requesting session, a selected source, the target revision or the deadline makes the outcome uncertain and keeps returning the task ID in the host's cancellation list until the same host acknowledges its matching lease. Returning or cancelling the parent does not remove this stop request. The directory and claim gate continue treating that local Agent as busy until acknowledgement.

A terminal matching-lease response to a pending stop is only an acknowledgement that execution ended. It clears the flag and records `stop_acknowledged`; it does not restore the invalid result or consume late text, artifact metadata or error content. Repeated acknowledgements are harmless. An execution that finishes or fails while its parent is being cancelled can drain this same stop path without falsely becoming a usable successful result or duplicating the parent's continuation. Existing databases gain both flags additively; previously uncertain claimed tasks without a confirmed outcome are conservatively marked for stopping. Revoked host bindings return `host_revoked` and require the local host to stop its active work before deliberate recovery.

## Durable continuation

RunTools stores the delegation ID on the exact tool request, sets both request and parent run to `waiting_for_agent`, clears the parent's worker lease and returns. The parent must release its worker: holding it while waiting deadlocks the default one-worker runner.

`reconcile()` checks requesting session, parent, sources, target revision and child outcome. A completed account child or confirmed local result completes the matching original tool call, adds one typed `role:'tool'` result, sets `tool_state.resume=true`, makes the parent pending and wakes the runner. This transition and its resumed marker are atomic and repeatable. It does not append a human message. Failed, cancelled and uncertain task states remain distinct in the result; unsuccessful tool requests use `failed` so the model can explain the actual state without repeating an uncertain external action.

The parent can be cancelled while waiting. Queued child work stops before dispatch. Running Pi work receives a cancellation request; cloud cancellation uses the actual runner. Invalid authority stops cloud execution and prevents reuse of a generated result. Completed task status reads revalidate the evidence even after the parent resumed, so deleted sources cannot be reintroduced by reading a historical task result.

## Verification boundary

The dedicated collaboration suite uses temporary databases, invented accounts, synthetic source snippets and a controlled model transport. It covers host TTL and identity boundaries, exact excerpt transfer, approval, duplicate receipts/results, stale revisions and leases, cancellation, uncertain outcomes, source deletion, limits and periodic continuation. A real `RunService` integration executes discovery, exact approval, one cloud child and final parent continuation with concurrency set to one; the provider itself is controlled synthetic transport. This is service/process evidence, not a real provider, physical Mac or distribution claim.
