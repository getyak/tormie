# Tormie DSH profile

Decision, 2026-12-13. Applies to hosted built-in Tormie, not external Mac agents or the legacy provider path. The pinned SDK is 0.3.0-rc.1. Review the [official catalog](https://deepseek-harness.github.io/deepseek-harness/reference/config-catalog) against the installed version before any upgrade.

## Composition

Use the official SDK entry point with the minimal preset and a private per-attempt Cordis patch, not a global CLI installation. [Profile](../../server/dsh-profile.mjs) selects the optional plugins. [Runtime](../../server/dsh-runtime.mjs) owns isolation, model dispatch, compaction, tool allowlisting, session staging and the authenticated loopback broker. No plugin receives an account token or DeepSeek credential.

| Plugin or service | Decision and boundary |
| --- | --- |
| JSONL sessions, projection, token meter | Restore the last committed conversation checkpoint. A worker is disposable. Tormie retains authoritative originals, version checks and receipts. |
| compaction-basic | Use the SDK pressure model with the default one-million-token context. Summaries and overflow retries are internal. |
| compaction-tool-result-pruner | On compaction pressure, shorten text over 8,192 characters to a head of 4,096 and a tail of 1,024 plus a marker. Does not delete original evidence or trim every response. |
| time-context | Use a valid client time zone, otherwise the admitted workspace setting or UTC. Elapsed time comes from the session; a new session cannot infer a prior visit. |
| tool-todo | Allow one in-progress item in the active chat plan. A plan is neither a scheduler nor permission to execute a step. |
| tool-schedule | As of 2026-12-20, interactive Main can list, inspect, draft and revise [Main schedules](../dsh-schedules.md). The account service provides `ctx.schedule`. The owner enables a task in Tasks. |
| user-questions and tool-ask-user | Opt in only from an interactive signed-in client. Park the question in the run and release the worker. Only the originating login can answer or skip. No answer grants permission. |
| skill and tool-skill | Use the official catalog and loader with a private Tormie provider. Do not scan host directories. |
| mcp-client | One local proxy per admitted service. Use stable service and tool names with broker-side identity mapping. The worker never connects to the remote endpoint. |
| mcp-resources | Enable the three official resource tools when a resource operation has been granted. List, template discovery and text reads each require their own selection and pass through the ordinary call review and receipt path. |

## Connections in chat

Use the account inventory for connection questions. The executable tool list alone cannot distinguish a disconnected service from a connected service with no selected tools. Normal signed-in Tormie chat can propose setup or request access to an existing connection. The client opens an account-bound review from the saved request ID. The composer also accepts `/mcp` locally. Enter credentials only in the separate review form.

The native external schema allowance scales with input capacity. Other granted tools remain searchable. Connection and grant changes invalidate saved sessions. Running workers recheck authority before dispatch and before committing replies. The next turn rebuilds the tool list, without replaying unfinished actions. Reconnect a previously added service to discover newly supported resources. Binary resource bodies are omitted.

## Skills compatibility

The existing account editor, portable package format and pinned grants remain the source of truth. No bulk import or grant expansion. The worker requests only catalog metadata, then loads the selected body by name. Preserve Unicode display names in descriptions; normalize identifiers for DSH and disambiguate collisions. Enabled legacy Space instructions use the same registry instead of automatic prompt injection. Unselected drafts and unresolved portable dependencies are not executable.

Load versioned text resources through the broker. The native loader cannot execute scripts or grant tools. Tormie checks current authority and records portable Skill hashes. Existing external hosts and non-DSH engines keep their portable API; they do not run this plugin stack.

## Hosted goals

For example, send `/goal Check the June itinerary against these notes and have a reviewer verify the dates.` in interactive Tormie chat. The original message anchors the goal. Each run stores its plan, draft, questions, answers, reviewer results and up to 64 timestamped activity events. Only event kinds and times enter the activity view. Continuations, question batches and reviews have no cumulative count limit. Repeated unchanged plans stop and identical review material can reuse its authorized result.

A question releases the worker and clears the execution lease. The run holds its position in the conversation until the originating login answers, skips or the owner cancels. A new worker reconstructs the turn from the original, progress and existing receipts. If the checkpoint generation or scope changes, the service stops before another model request. An interrupted dispatch still goes through normal reconciliation.

The reviewer receives only the supplied excerpt (up to 12,000 characters). It has one request, up to 768 output tokens, no tools and no shared session. Cancellation propagates from the parent. The main Agent must check any findings against admitted evidence.

## Not enabled

| Plugin | Reason |
| --- | --- |
| goal, goal-round-driver | Require explicit background consent, stop conditions, cost limits and a durable owner for repeated execution. |
| session-reference | Raw session discovery could bypass account, workspace and source exclusions. Keep the existing conversation broker. |
| plan-mode | The bundled planning policy targets code changes. Todo is enough for visible progress; actual writes still require broker decisions. |
| tool-subagent, tool-subagent-control | Require child-specific grants, evidence inheritance, cancellation and a shared budget. |
| schedule | Keep the worker clock and host-wide store disabled. The Tormie service owns all delivery and history. |
| workflow-ptc | No model-supplied program execution in the hosted memory worker. |
| experimental-session-search, experimental-session-titles | Do not index private runtime logs or start additional title generation implicitly. |
| skill-filesystem, tool-fs, tool-working-directory, persistent-bash, persistent-pwsh, plugin-manager | No host discovery, shell access or runtime installation. |
| session-log-deepseek, plugin-package-inventory-deepseek | Do not upload private logs or inventories. |

## Acceptance

Use synthetic records and the real pinned SDK with a mock provider. Set `TORMIE_EVAL_DSH_NODE`, `TORMIE_EVAL_DSH_BIN` and `TORMIE_EVAL_DSH_ARTIFACT` before running `npm run eval:harness`. Also run the conversation browser tests. Verify Linux isolation on Linux and provider behavior separately before rollout.


For an optional paid model check, provide the same paths and a DeepSeek key via the environment, then run `TORMIE_EVAL_LIVE=1 node scripts/eval-goal-live.mjs`. It creates a disposable synthetic workspace and checks the active train, cancelled time, plan and independent review. It prints only pass flags, elapsed time and request count. This single scenario cannot establish general accuracy.
