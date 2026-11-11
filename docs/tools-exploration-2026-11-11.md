# Tormie tool assessment

Date: November 11, 2026. Assessment of source implementation, not a declaration that every capability is deployed. This follows the owner's request for Agent collaboration, DeepSeek search and exploration of remaining tool gaps.

## Delivered direction

The recommended product direction retains Tormie as the default conversational Agent while letting people select another Agent directly. The product owns original records, provenance, permission checks and durable task outcomes. Owned Agents use different executors behind this interface. Choosing a local Agent directly still routes through the app; using Tormie to coordinate is an explicit, observable alternative rather than a mandatory extra model call. This recommendation does not change the current default identity or configuration by itself.

The current implementation adds these discoverable model tools to the existing approval runner:

| Tool | Behavior | Permission |
| --- | --- | --- |
| `tormie_agents_list` | Same-account cloud Agents and registered Mac Pi contacts, actual recent presence, readiness and busy/paused state | Metadata read under the authorizing interactive session |
| `tormie_agent_delegate` | Submit an exact task and admitted source excerpts; wait without occupying a worker; continue only after a typed terminal result | Review exact target, prompt and selected sources |
| `tormie_agent_task_status` | Read a durable task receipt and its confirmed, failed, cancelled or uncertain outcome | Same originating Agent and account |
| `tormie_agent_task_cancel` | Request stopping; preserve the difference between requested stopping and confirmed outcomes | Review exact task |
| `web_search` | Public web search through the independent DeepSeek API, with inspectable source URLs and dates | Explicit server enablement and review of exact queries |
| `web_fetch` | Read one public page through the DeepSeek Fetch API; return bounded Markdown and requested URL | Review exact URL |

The service also retains `search_tools`, the eight existing card tools and external MCP connections. Card tools cover literal search, exact reads, time ranges and terms, related candidates, grouping previews, bounded context and reviewed derived-collection saves. Existing semantic/hybrid options honestly fall back to literal matching; they do not establish vector retrieval.

Mac delegation uses the selected Pi contact's existing instructions, workspace and tool grants. It receives only explicit source excerpts, never the parent conversation or its credentials. Delegated Pi work cannot use the full-card tools to expand an excerpt to a whole record or library. Source references are revalidated before dispatch and each model/service-tool turn. Files stay local; outcome receipts carry artifact metadata and hashes.

Cloud delegates use a separate conversation and an explicit invocation kind. No user message is fabricated. A cloud child has no tools and cannot delegate recursively in this slice. Both service and Mac polling release their execution slot while the parent waits, including when configured concurrency is one.

## Remaining gaps, in order

| Priority | Capability | Existing foundation | Recommended next step |
| --- | --- | --- | --- |
| 1 | Inspect and correct compiled Memory | Versioned Agent space and curated Memory with sources; manual editing | Read the exact Memory version, propose a correction with sources, and save only the reviewed proposal. Rebuild affected interpretations without editing originals. |
| 1 | Search prior discussions | Conversations, paginated messages and bounded historical context | Add bounded conversation search and exact-message reads. Do not automatically dump all history into every Agent or web query. |
| 1 | Read and deliberately share generated artifacts | Local immutable previews, file hashes and task outcome metadata | Add exact artifact inspection and a separate reviewed upload action. A local filename is not a synchronized file. |
| 1 | Explicit media tools | Original attachments, transcription service and selected-image analysis | Expose purpose-specific transcription/attachment tools under current account and source permissions, with original and derived text separately inspectable. |
| 2 | Real semantic recall | Search interface and derived indexes, currently literal fallback | Add a rebuildable semantic index with observable coverage, deletion propagation and retrieval evaluation before claiming semantic matching. |
| 2 | Model-assisted schedule management | Existing paused-by-default task scheduler | Let a model prepare a schedule proposal; require review of prompt, timezone and enablement before activation. |
| 2 | Cross-device task and artifact continuity | Account service and new host task ledger | Build phone/Web host-management surfaces and explicit artifact transport. Current source support requires both updated service and an available Mac helper; no released mobile acceptance is claimed. |
| 3 | Additional local executors | Codex/Claude installation discovery | Add execution adapters and test cancellation, consent, result identity and restart separately. Finding an executable is not proof that its Agent works. |

A useful next case is: select reading records, ask Tormie to find a current public reference, inspect citations, delegate a bounded draft to an available local Agent, then explicitly save or share its confirmed result. Each step should display its source and actual executor. The first slice supplies the collaboration and web mechanisms; it does not claim the whole product journey has shipped.

## Web source and cost boundary

The [official Search and Fetch contract](https://api-docs.deepseek.com/guides/search/) supplies independent raw JSON APIs and standard DeepSeek bearer authentication. No extra DSH process or model call is required. This implementation uses the hosted Fetch API; DSH's default local HTTP fetch is a different backend. Returned page content is external data and cannot authorize tools or change Memory by itself.

Search and Fetch are each priced at $0.75 per 1,000 successful requests in that dated official contract. A three-query search can make three billable requests. No new provider account, subscription or billing setting is created. The new feature is disabled until `TORMIE_WEB_SEARCH_ENABLED=true` and a valid server-only `DEEPSEEK_API_KEY` are supplied. Existing model configuration alone is not live search acceptance.

Implementation contracts: [Agent collaboration](agent-collaboration-contract-2026-11-11.md) and [DeepSeek web retrieval](dsh-web-search-2026-11-11.md). The [dated verification record](agent-tools-verification-2026-11-11.md) distinguishes executed checks from provider, deployment and device acceptance.
