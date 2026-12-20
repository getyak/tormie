# Web approvals

Implemented in source for interactive account chat on Web and Mac, December 16. Deployment and provider verification are separate.

## What the owner approves

Previously the exact receipt hash doubled as a saved web rule. A change to a date, term, order or URL path meant another approval. Separate the operation receipt from a reusable decision. Leave old approvals and old clients bound to the original arguments. Only a new explicit decision can widen that scope.

| Request | What a repeat decision covers |
| --- | --- |
| Built-in public search | Different terms for this account, Agent, provider and tool contract |
| Built-in page retrieval | Other paths on the same requested origin, including scheme and effective port. A subdomain needs its own decision. The provider does not attest final redirects. |
| Note context, referenced links, drafts or other tools' outputs in this run | No broader web grant. Keep exact review semantics. |
| Connected tools | Existing exact contract and arguments, subject to the connection and host. A connector named web_search cannot inherit built-in trust. |
| Sending mail and destructive operations | Single confirmation when required by the tool policy. Existing independent note-creation consent remains separate. |

Search terms can contain model-generated text. An ongoing search permission lets the Agent send new terms to DeepSeek. The context exclusions reduce unintended sharing but cannot prove the provenance of every word from conversation history. Choose Ask to inspect every query. A saved permission cannot enable a disabled tool.

## Decision and dispatch

1. The service verifies session, owner, live policy and schema. The adapter validates the requested public target. The original call retains its exact digest.
2. A stored Never blocks the tool, including verbatim user terms. An exact refusal in this run wins over reuse. A task choice covers the current run. Explicit Ask and expired grants bypass previous exact web approvals and the verbatim shortcut. Otherwise an eligible ongoing rule can cover new terms or paths.
3. Commit the approval with the request receipt. Recheck the frozen call and current grant on resume and before provider dispatch. Changing a setting cannot recall an already sent request.
4. Both Settings and the conversation inspector use the same account list. The list omits search strings for reusable scopes. Exact receipts remain with the run. Edits require a revision and an idempotency key.

## Reference implementations

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/capability-seams.md) separates the interactive decision from the [execution guard](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/tools/README.md). The [pinned Tormie profile](adr/0004-tormie-dsh-profile.md) uses disposable workers. Keep policy in the authenticated service shared with the legacy runtime. No runtime plugin installation or model-facing permission editor is needed.

The community [oh-my-dsh suite at 37b6671](https://github.com/LaplaceYoung/oh-my-dsh/tree/37b66715ce55f1ad7669f12d73c7a56763e90eeb/plugins) supplies the vocabulary and separates pending reviews, serialization and exact change bindings. Its in-process memory and serialized rules need a durable host. The grace plugin handles unanswered requests. Tormie's temporary permission instead expires an explicitly issued grant and resumes asking. Live account and tool grants set the ceiling. Advisory injection checks and sandbox intent declarations cannot grant execution.

[OpenCode's web search permissions](https://opencode.ai/docs/websearch) also separate tool authorization from the content of one search. Tormie limits page retrieval to a specific requested origin and keeps the original terms visible on each review.
