# Agent mentions and card tools

Status: proposed design requested by the owner on November 10, 2026. This document does not claim implemented mention routing, date filters, semantic search, clustering or a unified cloud/local tool grant. No original records were read for this design, no historical model/index job was dispatched and no service was changed.

## Intent and current foundation

Keep the product easy to write into while making its owned cards useful to Agents. A person chooses a recipient with @, asks a normal question, and can inspect which exact notes supported the response. Tools provide reliable retrieval and bounded evidence; the selected Agent reasons about meaning and writes the response. A saved topic is a derived collection of original references, never a rewrite or silent merge of originals.

Existing foundations:

- `packages/mcp/index.mjs` exposes `tormie_notes_search`, `tormie_notes_list` and exact-version `tormie_notes_read`. Search returns bounded previews; read uses Unicode-code-point chunks and source versions. Results respect a 32 KiB serialized envelope.
- `server/store.mjs` currently searches literal original text/tags with SQL LIKE and hierarchical tags. It orders/pages by capture time; this is not an arbitrary date-range query or semantic index.
- `server/context.mjs` compiles bounded context, distinguishing current explicit sources, earlier references, derived history and account Memory. This is the existing context boundary to extend.
- `server/agents.mjs` resolves owned identities, configurations and conversations. Original records are the account's shared pool, while Agent settings/conversations remain separate.
- The Mac prototype currently selects capture recipients with a picker and uses explicit invitations/per-record threads. It has no structured @ mentions. Local Pi and shared Tormie use different execution adapters.

## 1. Recipient interaction

Typing @ in an authored composer opens a compact picker with avatar, name, execution location and availability. Names and tools must not compete with the actual text. The first selected mention establishes the recipient; subsequent messages keep that visible recipient until the person changes it. The composer always shows who receives the next send.

Examples:

> @Tormie Find notes about Agent configuration from November 9 and combine the useful evidence with this card.
>
> @Pi Use this context to draft a Markdown outline in my workspace.

The first request searches the authorized note scope; the second explicitly shares only the selected context pack with Pi. It does not copy Tormie's whole conversation, Memory or credentials.

### Structured routing

A selected mention carries a stable owned Agent ID; display text is not authority. A proposed authored-message envelope is:

```json
{
  "text": "@Tormie Find related notes for this card.",
  "recipient_agent_ids": ["tormie"],
  "mentions": [{"agent_id":"tormie","display":"Tormie","range_utf16":[0,7]}],
  "sources": [{"record_id":"<owned-record-id>","version":1}],
  "dispatch_mode": "single",
  "idempotency_key": "<stable-send-id>"
}
```

Ranges refer to the exact authored text, end-exclusive, using zero-based UTF-16 offsets for editor interoperability. Validate range/text consistency, owned IDs and source versions at admission. Preserve the authored original; routing metadata and any cleaned model-facing request are separate. Renaming a contact does not retarget an old draft. Deleting a mention chip removes its recipient selection; switching to Save only removes dispatch intent without rewriting the stored original text.

Only a selected/confirmed mention in this composer can route a send. Email addresses, fenced/inline code, pasted quotations, historical card bodies, tool results and AI replies containing @ do not invoke an Agent. Typing, selecting or reopening a card does not send anything. The save action states Save & ask Tormie when dispatch is selected; ordinary Save only remains available.

### Existing conversations and multiple recipients

In a card discussion, @Pi starts or reopens Pi's own thread for the same exact card version. A visible recipient strip says Reply to Pi and Based on this card vN. Tormie's discussion remains available separately. Other Agents' messages become context only through an explicit share/handoff action.

For multiple selected recipients, show the exact names and require the deliberate mode Ask separately. Each Agent gets an independent run, result and authority; one failure does not erase another result. Do not silently start an Agent group, all-to-all conversation or recursive agent calls. Handoffs label assistant output separately from the person's original source.

Offline or unavailable Agents remain identifiable with a clear status. Keep the draft and offer another recipient; never silently route to Tormie. Phone-to-Mac dispatch remains a separate implementation dependency, not implied by a mention UI.

## 2. Tool catalog

Maintain one owned query/evidence implementation behind internal tools, HTTP and MCP adapters. All names below are proposed except the existing literal search/read tools. The date tool is a convenience wrapper around the same search filters, not a second query engine.

| Tool | Purpose and principal input | Output and limits |
| --- | --- | --- |
| `tormie_notes_search` | Extend existing search with query, literal/semantic/hybrid mode, normalized filters and cursor. | At most 20 owned previews, reduced further for the adapter envelope; exact refs, match reasons, actual cursor, selected strategy and index coverage. Do not label a top-k result as exhaustive. |
| `tormie_notes_read` | Existing exact original-version chunk read; extend with consistent evidence metadata. | Original text or a clearly labeled derived transcript, version/hash, Unicode-code-point range and truncation/next offset. Read attachments through separate explicit capabilities. |
| `tormie_notes_on_date` | Calendar date or range, IANA timezone and date field. | Same preview shape as search, plus exact resolved inclusive-start/exclusive-end bounds. Capture date is distinct from a date merely mentioned in text. |
| `tormie_notes_terms` | Exact selected card refs; maximum number of terms; language hint. Deterministic/local candidate extraction. | Literal key terms/entities, source spans and ranking method. No invented synonyms or claim of a complete semantic understanding. |
| `tormie_notes_related` | Seed exact refs, task/query, optional Agent-proposed query expansions and filters. | Diverse candidate refs, lexical/semantic match evidence, excluded/self/duplicate counts and coverage. Similarity is not agreement, identity or proof. |
| `tormie_groups_preview` | Candidate refs and Agent-proposed group titles/members/rationales, or an explicitly available deterministic clustering strategy. | A temporary validated grouping with member refs, duplicates, unassigned items and explicitly labeled inferred titles/relationships. No original mutation or persistent tag assignment. |
| `tormie_context_build` | Task, validated group/candidate refs, explicit pinned originals and available UTF-8 byte budget. | Bounded evidence pack: exact snippets, source refs, time coverage, truncation, omissions and limitations. It does not call a second hidden model or turn a generated summary into an original. |
| `tormie_collection_save` | A reviewed grouping/context draft, title, expected revision and stable request identity. | A new versioned derived collection and source links. Save only when requested; do not merge, delete, rewrite or retag original cards. |

### Keywords, concepts and meaning

Separate literal words from the Agent's interpretation. `tormie_notes_terms` can find terms such as "Agent", "approval" and "context" with inspectable occurrences. The Agent can infer a concept such as "delegating authority" and propose expansions such as "permission" or "human review". That inference carries its supporting card refs and remains editable. It is not an original quote or a dictionary-level equivalence.

Use an instruction Skill, Card research, to orchestrate:

1. Read the selected original and optionally extract literal terms.
2. Identify task-relevant concepts, entities, negations and possible query expansions in the current Agent turn.
3. Search with literal and explicitly available semantic signals; do not require every candidate to share a keyword.
4. Read the best candidates before asserting their relationship.
5. Propose groups and distinguish same topic, duplicate, later update, supporting evidence and opposing view.
6. Build bounded evidence and write a sourced response; offer a collection preview if useful.

The existing shared run loop allows at most eight actual tool calls and twelve model turns. A normal seven-call pass can use one search, up to three read calls, one related lookup, one group preview and one context build. Reuse a seed snapshot only when its exact version and completeness have been verified. Reading a seed, another chunk or a later page consumes another call; a read call is not the same as a whole card. Literal-term extraction may use the eighth call only when the other steps fit; otherwise it replaces another step. Tool discovery also consumes model-turn budget. Return inspected evidence plus explicit gaps when budget ends, rather than promising to read every hit or raising limits silently. Save-topic is a later explicit action rather than an extra hidden call.

The initial implementation should not hide a separate model invocation inside an innocent-looking read tool. If reusable semantic annotations are later persisted, treat them as derived artifacts keyed by record version, analysis/model version and provenance, with a correction path. Do not register one orchestration tool named "do everything" that bypasses the normal run/approval/budget controls.

## 3. Search, date and evidence contracts

### Shared query filters

```json
{
  "query":"Agent configuration",
  "mode":"hybrid",
  "filters":{
    "captured_at":{"gte":"2026-11-09T00:00:00+08:00","lt":"2026-11-10T00:00:00+08:00"},
    "timezone":"Asia/Singapore",
    "tags":[],
    "kinds":["text"]
  },
  "limit":12,
  "cursor":null
}
```

This is a synthetic request example, not a search of the owner's records. Resolve yesterday/last week using the send timestamp and the person's selected timezone, then freeze the bounds; a queued run crossing midnight must not change its meaning. Display the interpreted dates. Capture, creation and modification date fields are explicit. If mentioned-date analysis is unavailable, do not represent a capture-date query as a search for events described in the notes.

Literal, tag and date filters use the existing SQLite service. Start with normalized multilingual literal queries and bounded previews. Add a versioned semantic index only after explicit indexing/provider choices. If unavailable, return `effective_mode: literal` and `semantic_available: false`; never silently claim semantic recall.

Index responses distinguish eligible versus indexed current card revisions. Edits invalidate current-version index entries and latest-version caches; they do not revoke an existing historical source revision. Deletion and permission changes remove currently ineligible entries. A global multi-account vector pool must not expose another account's IDs, counts, snippets or ranking evidence. Apply owner/visibility constraints before candidate exposure and revalidate exact refs when building context. Cache and cursor identity bind account, Agent policy generation, normalized query and index/data revision.

### Evidence preview

```json
{
  "ref":{"record_id":"<owned-id>","version":3,"source_hash":"<verified-hash>"},
  "preview":"<bounded exact original excerpt>",
  "coordinate":"original_text",
  "range_codepoints":[18,90],
  "text_truncated":true,
  "matched_terms":["Agent"],
  "match_kind":"literal",
  "inferred_relations":[]
}
```

Tool ranks/similarity scores are retrieval measures, not calibrated probabilities of truth. Show the match evidence and an optional Agent explanation rather than a percentage claiming correctness. If "automatically reply to every card" and "do not automatically reply to every card" both match, preserve the disagreement and time ordering; do not average them into one preference.

### Context pack

`context_build` produces a transient derived evidence object with task, seed refs, selected refs/snippets, optional proposed groups, time coverage, byte budget/usage, omitted candidates, truncation and known gaps. Default serialized evidence budget: 4,000 UTF-8 bytes, including the evidence envelope, capped further by the target adapter and remaining input budget. The existing compiler still counts the complete prompt, tool schemas, results and history. No fixed token estimate is represented as exact tokenizer accounting.

The current cloud RunTools formatter converts results larger than 6,000 bytes into a clipped 4,000-byte text preview, which would destroy structured evidence. New first-party adapters must shrink/page results structurally before reaching that formatter. The MCP wrapper separately caps the entire serialized result at 32 KiB. Compute the effective cap per adapter before constructing the response; never assume an MCP-sized result will fit cloud chat. A smaller response preserves exact refs, preview truncation, actual cursor and omission metadata. If a full pack is larger, return a run/owner-bound pack handle with a bounded page/manifest; continued reads consume the normal call budget. Do not cut raw JSON or discard candidates while advancing a cursor past unseen items. Adaptive page size must yield a cursor immediately after the last item actually returned.

Pinned current originals take priority, but insufficient space is explicit. Remove redundant previews, preserve useful time/position diversity, and include contrary evidence when actually found. Do not fabricate an opposing view to satisfy a quota. Candidate discovery does not mean every found card enters model context. An edited original may still be read through its frozen historical version while that revision exists and the account/Agent remains authorized. Never substitute its latest text into an old reference. Deletion, lost authority or a missing revision blocks subsequent reuse; a saved pack cannot resurrect it. Expired pack handles must be resolved again under current authority.

A saved collection freezes membership, source versions and derived presentation. New matches appear as update suggestions; they do not silently alter the saved view. Collection writes use separate derivative permissions plus source-read authority, expected revisions and payload-bound identities. They do not require or imply permission to rewrite originals.

## 4. Authority and adapters

Library offers a first-party Tormie cards connection. Each Agent chooses specific tools and scope: selected cards, selected view/collection, or the owned library. @ chooses a recipient, not new read/write permissions. Granting library-wide access to a local/personal Agent explicitly explains that retrieved text can enter that Agent's configured model context. Do not interrupt for every read after the relevant scope is granted.

Cloud Tormie exposes owned first-party card tools through its run-tool registry and existing context controls. Local Pi accesses them through a run/account-bound broker adapter. Reuse query/evidence logic behind MCP for other clients; do not mount the product's own MCP dispatch tool back into itself, expose a general login session to Pi, or recursively call `tormie_agent_run` from a card tool. The current stdio MCP server is not automatically compatible with the Mac preview's HTTP-only service connection UI.

Read operations may reuse the existing SQLite/tag query facilities within the granted scope. Transient term analysis uses only the authorized material and does not persist a historical corpus index. Any new historical batch index, including a local non-model index, requires a separate explicit indexing choice; read scope alone does not authorize that job. Model analysis is visible Agent work. Saving collections, persistent annotations, original edits, external writes and broad provider indexing have distinct authorization. In particular, granting read scope does not authorize uploading the existing private archive to an embedding/model provider. No automatic historical ASR, model enrichment, new Memory or full-library embedding job follows from adding this feature.

For cloud and local Agents, intersect the frozen run grant with current account/Agent/tool policy. Revoke pending reads and revalidate packs when policy changes. Keep semantic/index capability availability visible rather than simulating success. Imports and quoted tool results never start a run.

## 5. Quiet UI and execution example

Keep the composer lightweight: recipient chip, current-card reference chip and send action. No toolbar containing eight technical tools. An optional activity row says Finding related notes → Reading selected originals → Organizing context. Expand it for actual queried dates, scope, terms, candidates read/omitted and tool receipts.

The result can show a compact related-note strip and temporary topic groups. Each preview opens its exact original. Actions are View sources, Use this context and Save topic. Removing a candidate adjusts the derived selection, not the source. Scope/counts must distinguish searched candidates, inspected cards and final cited evidence.

Example, with synthetic quantities only:

- The person asks Tormie to compare this card with November 9 notes about Agent configuration.
- The Agent reads the selected version, proposes terms/concepts and resolves the calendar bounds.
- Search yields a bounded candidate page; related retrieval can expand the topic only inside those requested bounds.
- The Agent reads a smaller relevant subset, checks differences and proposes a grouping.
- Context build compiles selected evidence within budget; Tormie responds with citations and a topic preview.
- The person explicitly asks Pi to create a local outline from that context. Pi receives only that shared pack and its own existing file permissions.

## 6. Delivery order and acceptance

Phase 1: structured @ routing, exact-version source reuse, existing literal search/read, date filtering, first-party card scope and bounded context build. This already makes questions such as "what did I write yesterday?" useful without a semantic indexing project.

Phase 2: optional semantic retrieval, explicit query expansions, diversity/deduplication, temporary groups and visible index coverage. Preserve sensible literal operation when indexing is disabled or incomplete.

Phase 3: reviewed collection saves, explicit cross-Agent context handoff and optional corrected semantic annotations. Phone dispatch remains separately gated by the existing paired-host work.

Acceptance includes: literal @ in a quote/email never dispatches; contact renames do not change recipients; multi-recipient sends stay independent; unavailable Pi retains the draft; local/cloud grants do not leak across Agents/accounts; edits refresh current indexes while valid frozen historical references remain exact, and deletion/revocation/missing revisions block future reuse; repeated retrieval does not inflate evidence; date boundaries survive timezone/DST/midnight; semantic failure reports real fallback/coverage; contradictory statements are not merged; the newest original remains intact; selected evidence fits the actual context budget; collection retries do not create duplicate derived objects; private historical data never reaches a provider without the corresponding explicit operation.

## Implementation entry points

Proposed implementation units, not new existing modules: add an owned `server/card-tools.mjs` executor that reuses Store queries and source validation; extend `server/run-tools.mjs` with first-party discovery/dispatch and structural output bounds; extend `server/context.mjs` for evidence-pack admission. `packages/mcp/index.mjs` wraps the same executor/contracts rather than duplicating search. The Mac composer adds structured mention selection; its server adapter preserves owned Agent routing, sources and receipts. Local Pi uses the run-bound broker to reach only granted card tools. Existing iPhone/Web clients can adopt the same recipient/source envelope later.

Builder check: a fresh static review identified and resolved the current 6,000-byte cloud formatter boundary, historical-version validity after edits, explicit consent for new local indexes, and exact chunk/page/discovery call accounting. The review accessed no real account data and triggered no model/index jobs.
