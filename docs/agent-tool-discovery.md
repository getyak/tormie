# Tool discovery and recall

Hosted Tormie chooses the first tools from the run’s admitted capabilities. The owner’s current message can promote a requested service or tool family. An attachment, a saved note, a model-generated query or an external result cannot grant access. Discovery is local and does not contact a provider.

## Model entry points

The following table assumes a signed-in client with chat tools, the standard Notes grant and a configured web provider. It lists the base selection before any promotion. A client may also support image analysis, note review, follow-up questions, answer views, reactions or schedules.

| Entry point | Initially supplied |
| --- | --- |
| Main and topic chat | `search_tools`, `web_search`, `web_fetch`, `tormie_notes_search`, `tormie_notes_read` and `tormie_notes_stats` |
| Note discussion and explicit Deep Reflection | Main set plus `tormie_notes_related` |
| Open Notes question | Discussion set plus `tormie_notes_on_date`, `tormie_notes_list` and `tormie_notes_word_links` |
| Analysis of a fixed result set | Supplied passages, discovery and web tools. Additional Notes operations still use the original membership. |
| Proactive review | Discussion set. The same catalog opens on demand. A session-bound request returns `needs_interactive_approval` without dispatch. |

A narrower grant may supply list or word tools in place of search. When the owner specifies a literal topic the service may prefetch matching passages and word links. A follow-up, an open question and an explicit reflection let the Agent choose its first lookup. A selected reference day keeps its explicit date lookup.

`search_tools` accepts a short query, an exact name or an available namespace. Browse without a query and follow `next_offset` with the same parameters. A service overview lists connected names. Search by a service name to page through its tools. The eligible catalog includes Notes, analysis, Memory, conversations, Library, workspace, Spaces, collections, references, Agents, connection setup and connected services. Each uses its existing permission checks. Tools such as saved-link fetch also require a handle from the preceding list operation.

DSH supplies `tormie_call_tool` from the start. A single discovery result includes the input schema. For a group, inspect a chosen name with `inspect_only` before supplying `arguments_json`. DSH uses its native Skill mechanism. The legacy transport adds discovered schemas to later requests, lets earlier pages fall out under context pressure and retains `load_tool_namespace` for compatible callers.

A user who disables a tool, revokes a source or selects conversation-only mode keeps that choice. A client restricted to built-ins cannot acquire an external connection through discovery. Message-only chat, scoped terminal tokens, legacy brief feedback, calendar summaries, scan workers and custom background tasks retain their own authorization contracts. Scheduled proposals and drafts still require their existing review paths.

## Automatic reviews

A new automatic review starts with the triggering version and its review instructions. The owner’s card grants determine the searchable history. Earlier records can be evidence without becoming triggers. Review enrollment, AI consent and separate reflection permission remain unchanged. A saved note cannot promote a service by naming it. Older queued reviews keep their original scope.

The review may discover and use authorized local reads, including Memory, conversation history with automatic read permission, Library, Spaces, collections, workspace files, selected Skills and reference labels. It inherits the discussion’s source and conversation exclusions. A review has no interactive session. Web, connected services, setup, delegation, mutations and reads requiring confirmation return a non-execution receipt. The review can continue with other evidence or stay quiet. No interactive request is queued by that receipt. Client controls such as follow-up dialogs still require an interactive client.

## What to retrieve

Consider a synthetic note about losing control of personal information. A useful reply might identify the tension between public accountability and consent. If the fragment already makes the point, a review may stay quiet. If a past example could change the reply, try a school directory, an old username or a later request to remove a profile. Search those periods independently and check the original and subsequent corrections. A recent note sharing only “feeling” provides no evidence for the connection.

When related notes are inferred from a seed, common framing words alone cannot establish a link. Rarer clues receive more weight within the eligible candidate set, counting duplicate text once. An explicit search for the same common words is still valid. A proactive review respects discussion exclusions and checks them again before continuing.

When a chat has an explicit note source, the initial selection also includes `tormie_notes_related` if granted. For a request for saved links or backlinks, supply `seeds` with exact record IDs and versions and `saved_only: true`. Leave query and expansions out. Each result has `match_kind: "saved_link"` and a `connections` array. Its zero-based `seed_index` and `kind` identify a manual connection, outgoing link, current incoming mention, parent or child. A manual connection can pin an older version. Two different connected cards with identical text can both appear. A connection grants no access. If the user also wants similar notes, search separately and describe those as suggestions.

For capture, retrieval and long-task checks see the [private replay guide](../scripts/agent-eval/README.md).

## Reading a search result

For hosted search and related notes, the service checks both grants before including verified text. With read permission, a full layer has `exact_text: true` and its text is in `preview`. Cite it directly. This counts as an inspected version without adding a read call. A search-only grant keeps the previous preview contract.

The service reserves space for a ranked page, then spends unused space on longer notes. A hosted page can use up to 32 KiB including metadata, subject to available model context, parallel calls and prefetch budgets. A split card keeps the hit in the preview, with the opening and ending on the same item. Adjacent sections merge. Each range is a half-open interval in Unicode code points. To fill a gap [a,b), read the same version and layer with offset a and length b minus a, following continuations as needed. Reaching the last character alone does not establish full coverage. Tight budgets can leave only a hit and reference. Partial previews require a verified read for citation.

An eligible full layer or an explicit read can receive a historical citation number in a proactive review. The triggering version owns the discussion and the schedule regardless of citation order. Capture time, described event time and the author’s view today can all differ.

## Inspection

`metrics.initial_tool_count` counts the definitions in the first model request. `metrics.tool_activity` reports the scene and counts in the run’s tool ledger. `prefetched` counts host-initiated reads, `discovery` counts discovery calls, and `requested` counts other assistant calls recorded in the ledger. `completed` counts successful request receipts, including prefetch. These counts overlap. Native UI events and inline operations do not all produce request receipts. Read `tool_requests` for operation arguments, status and results. No query text, excerpts or credentials are added to these metrics.

## Design references

[Codex tool search](https://github.com/openai/codex/blob/main/codex-rs/core/src/tools/handlers/tool_search.rs) separates discovery from execution. [LangGraph BigTool](https://github.com/langchain-ai/langgraph-bigtool/blob/main/langgraph_bigtool/graph.py) selects tools during a conversation. Tormie uses a stable DSH entry point and expandable legacy schemas. Exact names and paginated namespaces keep authorized operations reachable even when lexical ranking misses the owner’s wording.

## Product questions

Signed-in Tormie Chat can discover [product help](product-help.md) under `product`. A question such as “你现在支持多少个端？” promotes `tormie_help` directly. Its public content is shared with the website. The capabilities topic also returns a private projection of this run’s admitted operations.
