# Evaluating the notebook Agent

Run `node --test tests/tooling/agent-eval.test.mjs` offline. The tests use synthetic records. These modules read no credentials and do not select a paid destination. The programmatic interface requires an explicit transport.

## Private campaign

Use an owner-only directory outside the repository. Confirm origin, account ID, model project, budget and permission to process the chosen material before connecting a provider. Filter sensitive content before sampling. Never point a lane at a live workspace. Local replay databases contain **private originals and responses**. Restrict the parent directory and its backups, including SQLite journals. Keep them out of CI, version control, debug traces and shared reports.

Order inputs by original time with a stable tie-breaker. Give each version an opaque, unique reference. Freeze model, code, input, settings and evaluation date for each comparison. Each lane takes a prefix of history and then receives new captures one at a time. Seed records use save-only receipts. This operation never requests model work for the seed. Capture tests explicitly submit the later text as a new note in an isolated workspace. They do not change the import path.

The following synthetic example assumes the caller provides a private `dir`, a validated dollar ceiling `amount`, and `send(body, {id, signal})` returning the parsed Responses result with its usage. The sender should forward the request ID for accounting, reject redirects and disable implicit retries. No provider keys belong in this directory.

```js
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {Budget} from './ledger.mjs';
import {responsesAdapter} from './responses.mjs';
import {replayCaptures} from './replay.mjs';
import {judgeLane} from './judge.mjs';
import {report} from './metrics.mjs';

export async function evaluate({dir,amount,send,variant,compareTo}) {
  const rows = [
    {ref:'a',ts:'2026-01-01T01:00:00Z',body:'Synthetic history',tags:[]},
    {ref:'b',ts:'2026-01-02T01:00:00Z',body:'I plan to read the book North Quay.',tags:[]}
  ];
  const budget = new Budget(join(dir,'budget.db'),amount);
  try {
    const adapter = responsesAdapter({budget,variant,send});
    const stop = () => adapter.stop() || existsSync(join(dir,'PAUSE')) || existsSync(join(dir,'CANCEL'));
    const offset = 1;
    await replayCaptures({dir:join(dir,variant+'-'+offset),rows,variant,seed:1,offset,
      transport:adapter.transport,stop,onReceipt:({idx,feedback})=>console.log(idx,feedback)});
    if (!stop()) await judgeLane({dir,variant,offset,compareTo,asOf:'2026-01-03',judge:adapter.judge,stop});
    if (!stop()) return report({dir,variant,offsets:[offset]});
  } finally { budget.close(); }
}
```

For a mixed-model run, pass a stage map such as `models: {memory:'gpt-6.1-terra', library:'gpt-6-luna', feedback:'gpt-6-luna'}` to `responsesAdapter`. Omitted stages default to `gpt-6.2-sol`. Set `expected`, `judge` and `blind` explicitly when changing the rater. The reservation records its own model. Verify that the sender does not substitute a different one. Keep the stage map fixed on resume. When changing both prompts and models, report the combined difference and also compare the prompts on a fixed model.

On supported Responses models, `cachePrior:true` adds a [cache breakpoint](https://developers.openai.com/api/docs/guides/prompt-caching) after the earlier Memory observations. It preserves the entire input. Compare actual cache reads, writes and cost per checked card. Never treat cache reuse as authorization to use a withdrawn source. The ledger rejects unpriced cache lifetimes.

Pass `prepareOnly:true` to `replayCaptures` to load a historical prefix without a transport. Resume with the same inputs and a transport. The checkpoint advances after each save-only receipt. When sharing a process, finish opening large stores before starting timed provider work. Allow only one writer per lane. Use distinct non-overlapping offsets for concurrent lanes. Parallel prefixes reproduce earlier originals, but do not carry another lane’s generated state. Use one lane for a continuous cross-capture memory experiment. Run the baseline first, then a new variant with the same offsets and `compareTo` set to the baseline name. Run one judge per offset at a time. Changing the rubric or provider requires a separate campaign. The bridge buffers a text response before streaming to the feedback worker. Elapsed time measures completion of all three workers, so measure first-token latency separately.

Create PAUSE or CANCEL to stop scheduling work. In-flight calls may finish. Resume a paused job by removing PAUSE and submitting the same arguments. Inspect interrupted receipts and pending spend before retrying. A completed capture, verdict or pairing is reused. Transport failure or incomplete accounting halts the adapter. A crash after sending a request can still incur charges. The shared ledger retains that reservation. A new request needs its own reservation. A budget refusal in a concurrent lane can be temporary until other requests settle. Reconcile unknowns against provider receipts before releasing any hold. Review [the provider price schedule](https://developers.openai.com/api/docs/pricing) before using the Sol, Terra or Luna text-only estimates. It does not cover external tools, files, audio, images or other service tiers.

## Interpret the evidence

- Compare expected input count with checked, nonempty replies, Library readiness, Memory failures, judged rows and unlabeled rows. A ready job can correctly save nothing. Inspect written cases separately. A positive means at least one write per source. Agreement measures whether any action was expected. It cannot certify the identity, date, status, basis or truth of a specific item.
- The tool-free expectation pass sees only the original and dates. The grading pass sees the reply, execution state and saved items. Both return fixed labels. A model judging its own family can share its errors. Keep uncertain labels separate and review disagreements. Check whether private review candidates were promoted to stated facts. Never count tentative material as usable conversation context.
- Randomize A/B positions. Check order stability by reversing them. Keep a later time window for confirmation. Report usefulness and unsupported claims separately. Strong overall scores can conceal rare missed writes.
- Test link retrieval with disjoint text, duplicate originals and exact revisions. Check removal and restoration against **both** ends, search pages and memory consent. Test owner correction, one-turn exceptions, expiry and forgetting across fresh and resumed sessions. Verify each write against persisted state, including approval and retry. Run the actual conversation harness separately with `node scripts/eval-harness.mjs` where the pinned runtime is available.

Explicit incoming references follow the useful distinction in [Trilium backlinks](https://docs.triliumnotes.org/user-guide/note-types/text/links/backlinks). [QMD](https://github.com/tobi/qmd) offers a complementary approach to ranked discovery. Similarity alone cannot establish an authored link. [LangMem](https://langchain-ai.github.io/langmem/reference/tools/) separates memory operations, while [Graphiti](https://github.com/getzep/graphiti) tracks changing facts over time. Tormie retains its existing source versions, owner approvals, expiration and withdrawal rules. None of these comparisons require another copy of the notebook or a new external service.

## Retain an evaluation and report one person's usage

Keep the original authorized account and each isolated workspace in place. Use a separate private campaign directory for the next experiment. On the owner's machine, maintain an account index under `~/.local/state/tormie-agent-eval/` with a link to every run, its dates, the comparison viewer and the cost breakdown. Exclude this directory from public artifacts. Record whether the results are available in the app or only in the local viewer. Do not merge conflicting test histories into a live account.

After all workers stop, verify that the stage prefixes in the campaign ledger identify the intended run and every lane for that prefix. Call `retainCampaign` with a private source fingerprint matched to the verified identity. The function indexes workspaces already under that directory and pins their owner fingerprints, relative paths and aggregate usage in an owner-only `retained.json`. Repeating the operation verifies the index. A changed identity or usage fails the comparison. The index is not a backup of the databases. Preserve the directory, including any SQLite sidecars, under the owner's normal private backup policy.

```js
import {retainCampaign, forecast} from './usage.mjs';
const {usage}=retainCampaign({
  dir, captures:{candidate:[0,250]}, dialogues:{routine:[0]}
}, verifiedSourceFingerprint);
const day=forecast(usage.capture,10,usage.dialogues.routine,3);
```

Here the final replay occupies `candidate-0` and `candidate-250`. The dialogue workspace is `dialogues/routine-0`. Capture receipts must use the exact suffixes `.feedback`, `.library`, `.memory`. Dialogue prefixes are exclusive to the named scenario. A user turn can involve many model calls. The ledger has no lane ID, so keep variants and workloads on distinct stage prefixes. Never extrapolate the price of a whole benchmark to a user.

- Report campaign totals, time zone, settled and missing receipts, and estimates separately from actual charges or revenue. Cache hits are part of input tokens. A legacy ledger keeps its stored estimates.
- Divide the three capture workers' observed usage by unique checked cards, including silent outcomes. Exclude tuning runs, model grading, blind comparisons and separately replayed retries from the single-user estimate. Show input, output and costs by stage.
- For dialogues, divide model usage by completed user turns, including all tool calls. Show short and long conversations separately. Give a daily and monthly example with explicit activity and cache assumptions. Historical note dates measure activity, not the dates of API calls.
- Preserve one private comparison page across versions. Keep per-run results separate and accessible from the index. Use the source identifier and exact revision, not the note body alone, when joining records.

## Offline retrieval comparison

Run `node scripts/agent-eval/experience-replay.mjs` for a deterministic, synthetic diagnostic against the checkout's CardTools, People directory, feed keyword aliases, Library recall, Library Page content search, related-note People links, saved place associations, media type queries, relative capture filters, attachment filename matching, curated Memory matching and conversation search. It uses a disposable local store, no account credentials and no provider. Output includes the expected sources, ranked hits with versions and text layers, separate counts of note searches and directory lookups, People lookup outcomes, Library recall keys and conversation search outcomes. The saved-link checks cover both directions, restricted scope, an edited target and removal.

Each query gets at most three records. Count one hit per expected record per query. Compare literal and hybrid searches against two **assisted** conditions. One appends the results of manually supplied clues. The other checks a synthetic contact alias or a supplied film title and keeps the remaining literal terms. These are diagnostic conditions with different inputs and costs. They do not measure model performance or prove that a ranking change will generalize. Use held-out queries and controlled single-variable trials before shipping a retrieval change.

Auto and hybrid library search resolve an owner-saved People alias to its canonical name, and a canonical name back to its saved alias, when collection read access is enabled, the surface maps to one person and the occurrence aligns with whole word segments. They do not expand in literal mode, selected scopes, ambiguous aliases or substrings inside longer words.

On 2026-12-31 the synthetic fixture produced these deterministic counts (13 queries, 14 expected source records, 10 positive and 3 negative queries):

| Lane | Hits / expected | Complete positive queries | Extra returned records | Searches | Directory lookups |
| --- | --- | --- | --- | --- | --- |
| Literal | 5/14 | 3/10 | 0 | 13 | 0 |
| Hybrid before alias resolution | 7/14 | 5/10 | 0 | 13 | 0 |
| Hybrid with saved aliases and bilingual concepts | 13/14 | 9/10 | 0 | 13 | 0 |
| Hybrid with explicit expansions | 14/14 | 10/10 | 0 | 13 | 0 |
| Manual clue appended (assisted) | 14/14 | 10/10 | 6 | 20 | 0 |
| Verified directory/title clue (assisted) | 14/14 | 10/10 | 0 | 18 | 13 |

The script also reports per-lane call and credibility metrics: `toolCalls`, `modelCalls` (zero for these deterministic diagnostics), process-local latency, `all_versioned`, hit and returned `layers` (`original_text` or `derived_transcript`), hit and returned `kinds` (`literal`, `concept`, `alias`, `partial`, etc.) and `expansion_hits`. In the recorded run every returned reference was versioned. Hybrid hits were 10 original-text and 3 transcript hits, split into 5 literal, 3 concept and 5 alias matches. The expanded lane had 1 hit attributed to a supplied expansion phrase (its outer kind remains the matched lexical kind). The assisted lane returned 6 extra records; the verified lane used 13 directory lookups and 31 total tool calls. People lookups used 8 tool calls at about 1.4 ms mean in this process. Latency here is not a cross-machine benchmark.

The remaining automatic hybrid miss is the second language title for `千与千寻` (`Spirited Away`). Passing that explicit expansion phrase in the same search call returns it with no extra records or calls (14/14). The zero-term-overlap paraphrase `替换餐具的开销` is now covered by the local concept vocabulary. The expansions are supplied clues, not proof that a model will discover them. The assisted lanes use extra inputs or directory lookups and are not the same cost as an automatic query. The script also reports process-local latency; treat it as noisy and compare only on the same machine and warm state. This fixture is synthetic and small, so it is a regression diagnostic rather than proof of general retrieval quality.

### Semantic concept recall

Six paraphrase queries (sleep, rent and budgeting, medical visit, birthday gift, pet illness, interview preparation) check the local bilingual concept vocabulary with no model calls. Before the added concept groups and time-word anchor handling they matched none (0/6); now all six match with `match_kind: "concept"` (6/6, 0 extra). The zero-overlap query `替换餐具的开销` also now matches the ceramic-lid expense note via the expense, repair and tableware concept groups, raising automatic hybrid recall to 13/14. This is a deterministic curated vocabulary rather than embeddings; ambiguous single-word English aliases are avoided and literal mode is unchanged.

### People and Library recall

The same fixture runs eight People lookup queries (seven positive queries covering seven expected contacts and one negative query). Before the segmented fallback they found 4/7 expected contacts with 0 extra; now they find 7/7 with 0 extra. The fallback runs only when no entry contains the literal normalized query. Every segmented descriptive term, after dropping a small question-word set, must then appear in the person's title, summary or fields. Literal matches keep precedence and are not widened.

Library recall with an explicit alias term (`terms: ["小秋"]`) resolves to the canonical name when collection access is enabled and returns the same two expected original notes as the canonical-name query (2/2, 0 extra). Recalled evidence keeps exact source versions. The script records the current behavior; the smaller before counts were observed immediately before enabling the fallback and alias paths.

Library entry search is checked separately by tests: whitespace-separated query terms must all match across entry summaries, structured field values or linked entity names/qualifiers, and unambiguous People aliases resolve when collection access is enabled. A film entry whose `结尾` appears only in a structured field matches `夜王 结尾`; a contact alias `Jules` finds the `Juliet` entry for `Jules mint` and `Jules`, does not match `Jules coffee`, and stops resolving when collection access is off. Previously search matched one literal substring against summary and entity names only.

### Conversation search

Conversation search checks six queries (five positive expectations for one message or title, one negative query): exact phrase, spaced terms, punctuation, framed speech (`上次说的 预算 发布`), a title term split across words, and an absent term. Literal substring matching previously found only the exact phrase (1/5 expected); the current plan matching finds all five with 0 extra. Literal phrases still take precedence, every remaining meaningful term must occur, question fillers are ignored, and a short Chinese name is not split into independent characters. The account executor and local desktop reader use the same matching helpers from the shared conversation contract.

### Feed keyword aliases

The list/feed keyword search (`match: "keywords"`, used by Web/Mac Notes search) checks the saved alias query `小秋` against notes written with the canonical name `林知秋`. Before alias support only literal text matched (0/3); now `run`, `tea` and `voice` are all found (3/3, 0 extra). Both directions resolve when collections are readable, literal search mode stays strict, and the Notes revision key includes the resolved alias so a contact edit refreshes cached clients.

### Cross-time capture filters

Three relative-range checks use records captured 2026-09-01 through 2026-09-13 with a fixed local clock at 2026-09-20: `this_month` finds both `松柏桥` notes (2/2 expected keys, 0 extra), while `last_month` and `last_year` return no matches. Before these filters existed, a relative range was rejected as an unsupported filter. Search now resolves calendar-relative windows deterministically to half-open `captured_at` bounds in the stated IANA timezone (UTC default) and includes `resolved_bounds` in the response. Mentioned event dates remain distinct from capture dates. Relative windows cannot combine with explicit `captured_at` bounds or a conflicting timezone.

### Related notes across People

A related-note case starts from `林知秋第一次和我在松柏桥晨跑。` and expects `neighbor` (shared place word), `tea` and `voice` (both mention `林知秋`). Before contact-aware extraction, the Chinese name was dropped by segmentation and only `neighbor` was returned (1/3 expected); the seed now also contributes known People names and aliases, so `tea` and `voice` are found (3/3, 0 extra). The seed itself stays excluded. Selected scopes and disabled collection access do not consult the People directory.

### Library Pages content search

Five page-list queries cover a title match, an HTML body phrase (`报销流程`), a spaced multi-term HTML query (`预算 附件`), a blocks page phrase (`充电器`) and an absent phrase. Before this change only the title was searched, so only the title case matched (1/5 expected); the current list finds all four positive cases with 0 extra and returns a `match_excerpt` when the hit comes from content. HTML tags are stripped for matching and excerpts, and blocks content is flattened to its text and labels. Page bodies stay out of list metadata.

### Saved place associations

A note with no place name in its text (`今天散步很舒服。`) is associated with the saved place `银沙滩`. Text search alone returns no match (0/1); auto and hybrid note search now find it through `record_places` with `match_kind: "place"` while literal search and text matches stay unchanged. Results from another account are excluded, and the search cache signature includes the `record_place` change revision so a newly linked place is visible on the next query. This covers saved place rows, not unpersisted or legacy capture metadata.

### Media type queries

Four queries check pure media-type wording (`语音`, `照片`, `附件`) and a mixed query (`语音 咖啡`) against notes whose text has no media labels. The audio note, image note and attachment note previously returned no results (0/3); auto and hybrid search now return each with `match_kind: "media"` (3/3, 0 extra) based on record kind and attachment MIME type. The mixed query `语音 咖啡` returns nothing because the media note has no coffee clue, literal search only matches text, and another account's audio note is excluded. Queries that combine a media word with another clue now add a media-constrained fallback: `语音 带合照` finds the audio transcript and `照片 发票` finds the image note through its attachment filename (2/2 new positive cases; media lane 5/5 expected, 0 extra). Existing literal and alias matches keep precedence, so text notes that literally contain those words stay reachable. The same mixed fallback now applies to `tormie_notes_search`, the Web/Mac list keyword search (`store.listRecords`), the Mac local search model and local `/api/records/page`; literal matches still take precedence. Pure media vocabulary also recognizes `截图`, `截屏`, `录屏` and filler phrasing such as `带有`. The list evaluation adds `语音 带合照` and `照片 发票` to its media checks. The Web/Mac list keyword search uses the same media matcher: in the same fixture, `语音` returns the audio note and `照片` returns the image note (2/2 expected, 0 extra) where before both returned nothing. The Mac local/offline cache search and its local records page/search routes share the same helper, so cached notes behave the same without an account connection.

### Attachment filenames

Attachment filename matching checks three queries (two positive expectations for one note and one negative query): spaced filename terms (`发票 扫描`), the full filename (`扫描.pdf`) and an absent filename. The previous index and matcher ignored attachment names (0/2 expected); the current index finds both with 0 extra and reports `match_kind: "attachment"`. Literal and hybrid note search as well as the feed keyword filter use the same attachment column; `includeAttachments: false` scopes do not match attachment names. Existing stored indexes rebuild once under the `note-search-v3` marker. Text-like attachment content (plain text, Markdown, CSV, JSON, HTML/XML and similar extensions, bounded to 2 MB and 120k characters) is now extracted into a removable `asset_texts` derived layer and indexed; HTML tags are stripped and replaced derived text refreshes the affected note index. Text-based PDFs are also parsed for bounded derived text, including FlateDecode streams, literal and hex strings, and CID fonts with ToUnicode CMap mappings. Office Open XML documents (docx, xlsx, pptx) are extracted from their ZIP/XML parts into the same removable derived layer as `office-xml`, with per-entry and total decompressed bounds. Scanned PDFs and image pixels still require OCR; encrypted ZIP entries and legacy binary Office formats such as .doc/.xls/.ppt are not parsed. The offline attachment lane adds the `青柠罗勒` text-attachment and `mangrove` PDF-text cases and reports 4/4 expected hits with 0 extra. Attachment-kind search results also include a bounded `attachment_excerpt` around the matched filename or derived text so callers can inspect the attachment-side hit without reading the original bytes.

### Curated Memory search

Curated Memory matching checks five queries (four positive item expectations and one negative query): exact phrase, spaced terms, punctuation, a People alias and an absent term. The runtime previously matched only one literal full-string query (1/4 expected); it now finds all four with 0 extra. Matching uses the same literal-first term plan as conversation search, may resolve an unambiguous People alias when collection access is enabled, and never returns ineligible sources. The MCP reader shares the same query-plan helpers for its local curated Memory search; it does not resolve People aliases because that client only reads the Agent Space. When literal and alias matching both return nothing, the runtime falls back once to the local hybrid concept vocabulary (`trip 靠窗` finds the travel preference; the offline Memory lane reports 5/5 expected hits with 0 extra), while the local MCP reader retains its literal-term path.

### People aliases in account conversation history

Account conversation search now resolves an unambiguous owner-confirmed People alias in both directions when Collections access is readable. Two added cases (`小秋 桂花茶` finding the message written with `林知秋`, and `林知秋 取书` finding the message written with `小秋`) failed under the previous single query plan and now both match (2/2, 0 extra; conversation lane 7/7). Turning Collections off restores literal-only matching. The local desktop reader still uses one query plan without a People directory.

### Saved derived collections

Previously `tormie_collection_save` stored derived collections but exposed no read or search path. The new `tormie_saved_collections_search` and `tormie_saved_collections_read` card tools search titles, task text, grouping rationale and evidence previews, resolve unambiguous People aliases, page evidence with `next_evidence_offset`, and apply the granted card scope plus source visibility (deleted, excluded, other-account or out-of-scope sources hide the collection). The offline fixture added three positive cases (title `露营`, grouping rationale `炉具` and alias `小秋`) and one negative case: 3/3 expected with 0 extra, and the read round trip passed. Read results are bounded and explicitly derived. Search and read results report `sources_changed` (with `changed_source_count` when true) if any source note version advanced after the saved revision, while the derived preview remains from the saved exact revision. Callers still verify originals with `tormie_notes_read`. In the offline fixture the ferry source is updated before reading the saved collection: read reports `sources_changed: true` and `changed_source_count: 1` while still returning the saved old preview, and the read check passes. Saved collection search also falls back once to local hybrid concepts when literal and alias queries find nothing (`trip 装备` finds a collection whose task contains `出行装备`); the saved-collection lane adds that case and reports 4/4 expected hits with 0 extra.

### Conversation time windows

Conversation search now accepts optional ISO `since` (inclusive) and `until` (exclusive) timestamps with an explicit timezone, and `query` is optional when a window is supplied. A dated search bounds matched message created time (account `created_at` or local message `at`) and omits title-only previews. The offline fixture added three cases: an in-window query, an out-of-window query and a window-only query with no keywords. The lane now reports 9/9 expected hits, 9 complete positive queries and 0 extra; without the range filter the out-of-window message would be returned, and the previous schema required a query. The local Mac reader implements the same bounds, cursor bindings include the selected window, and existing saved conversation-search grants are migrated from the previous schema hash (`5842a7f0…`) so they do not require re-review.

### Relationship clues

Owner-confirmed People relationships now act as an additional one-way alias surface when the relationship phrase is distinctive and resolves to exactly one person. For example, `跑友 松柏桥` resolves `跑友` to `林知秋` and finds the morning-run note, while `跑友` alone finds the three notes associated with that person. Generic relationship words (`同事`, `朋友`, friends/colleagues/classmates) and ambiguous relationships (two contacts sharing the same phrase) stay ordinary query terms; literal mode and Collections-off behavior are unchanged. Because `aliasQueryPlan` consumes the shared People directory, the same relationship resolution is available to note search, list keyword search, conversation search, curated Memory, Library recall and saved-collection search. Offline evaluation adds three cases (a relationship plus content clue, a relationship-only query and a generic relationship that must not expand): 4/4 expected hits with 0 extra, while People 7/7 and feed alias 3/3 stay unchanged. Library Pages list search now consumes the same People directory: a page containing `林知秋` is found by alias `小秋` or relationship `跑友`. The page lane adds those two cases plus a local concept fallback case (`trip 充电器`) and reports 7/7 expected hits with 0 extra.

### Place clues

Saved place associations now combine with content clues and natural place phrasing. For a query that embeds a saved place name plus other terms (`银沙滩 散步` or `在银沙滩散步`), note search first keeps ordinary literal and alias matching, then adds a fallback requiring both the saved place association and the remaining clue. A place name surrounded only by navigation words (`在银沙滩`) resolves as a pure place query with `match_kind: "place"`. The fallback is limited to library-scope auto/hybrid searches, respects other accounts and literal mode stays strict. Offline evaluation adds two cases alongside the exact place query: the place lane is 3/3 expected hits with 0 extra while media 5/5, relationships 4/4, hybrid 13/14 and expanded 14/14 stay unchanged. Place and media constraints also combine: queries such as `银沙滩 照片` or `银沙滩的照片` return place-linked notes of that media kind even without a textual clue, and adding `海边` narrows by the remaining clue while literal mode stays strict.

Structured Collections entry search now also resolves saved People aliases and relationships. A film entry summarized `林知秋推荐的电影` is found by `林知秋`, `小秋` or `跑友`, while a mixed non-matching query stays empty and Collections-off restores literal-only behavior. Collections entry search also falls back once to local hybrid concepts when literal, multi-word and alias matching return no entries; a book summary containing `生日` and `伴手礼` matches `birthday souvenir` with `match_kind: "concept"`. Offline evaluation adds five structured-collection cases (original name, alias, relationship, concept and a negative query): 4/4 expected hits with 0 extra while Library recall remains 2/2.

### Default auto fallback

`tormie_notes_search` in its default `auto` mode now falls back once to the local hybrid concept path only when the literal/alias/place/media plan returns no items. The fallback result reports `fallback_from: "auto"` and `effective_mode: "hybrid"`; explicit `literal` stays strict, and cursor continuation transparently finds the hybrid signature. The offline evaluation adds an `auto` lane using default arguments: expected-hit recall rises from literal 5/14 (3/10 complete) to 13/14 (9/10 complete, 0 extra), matching the explicit hybrid lane with 13 tool calls, 0 model calls and every returned source versioned. Process-local mean latency is 2.26 ms for auto versus 10.68 ms for explicit hybrid because only zero-hit queries pay the second conceptual query; this is not a cross-machine benchmark. The prior note-search schema hash is accepted so existing saved grants do not require re-review.

### Scorecard metrics

The script now emits a top-level `scorecard` and adds derived fields to every main lane: `recall` (expected hits / expected items), `precision` (expected hits / returned items), `complete_rate` (positive queries with every expected item found), `negative_clean_rate` (negative queries returning nothing), `extra` (unexpected returned items), tool/model call counts, and per-call process-local latency p50/p95 (`latency_ms.samples` records how many calls were timed). Source credibility remains explicit via `all_versioned` plus layer/kind distributions in `metrics`. One baseline run: exact recall 0.3571 / precision 1 / complete 0.3; auto and hybrid recall 0.9286 / precision 1 / complete 0.9 with 0 extra and 0 model calls; expanded recall 1 / precision 1 with 13 calls; assisted recall 1 / precision 0.7 (6 extra) with 20 calls; verified recall 1 / precision 1 with 31 calls. Latency percentiles are noisy on this small in-process fixture (for example expanded has one timed query and hybrid has a cold first query), so they serve only as same-machine regression signals, not production performance claims.

### Conversation concepts

Account conversation search now evaluates the shared local hybrid concept matcher when literal, segmented, alias and time-window plans find no matching message or title (for example `budgeting release` finds a message containing `预算` and `上线`). Concept matches use the same bounded scan, evidence inspection and cursor behavior as direct matches. The offline conversation lane adds a `budgeting` concept case and reports 10/10 expected hits with 0 extra. The local Mac conversation reader now shares the same concept vocabulary in a direct-then-concept per-row fallback (see below).

### Shared concept vocabulary and MCP/local fallback

The local bilingual concept vocabulary moved to `apps/web/retrieval-concepts.mjs`, a leaf shared-domain module registered in `apps/web/desktop-assets.json`, the shared-domain delivery checks, preview/offline delivery and Mac packaging. `server/card-search.mjs` keeps its span-producing `matchConceptLayer` using the same `conceptQuery`, while `packages/mcp/reading-tools.mjs` and `apps/macos-prototype/local-conversation-reader.mjs` reuse `conceptQuery` and `conceptTextMatches`, so there is one concept vocabulary instead of per-client copies.

`tormie_memory_search` keeps literal and segmented matching first and falls back once to concept matching only when direct matching returns no items. For example `budgeting` finds a Memory item containing `预算` with its preview starting at code point 0, while `budgeting coffee` stays empty because the stated anchor `coffee` is missing. The Mac local conversation reader applies direct-then-concept matching per row (the same policy as the account conversation executor), keeps its 128-position scan bound and cursor behavior, and still reports title or message previews with source references; `lessons learned` can find a title containing `复盘`. `tests/server/public-mcp-scopes.test.mjs` covers the Memory fallback (12/12 tests), `apps/macos-prototype/tests/conversation-history-pi.test.mjs` covers local concept and anchor behavior (8/8 tests), and `tests/server/card-retrieval-quality.test.mjs` checks that the shared boolean matcher agrees with the service `matchConceptLayer` on sample queries (39/39 tests in that file).

Change verification in the temporary worktree: `tests/tooling/shared-domain.test.mjs` (4/4), `tests/tooling/shared-desktop.test.mjs` (4/4), `tests/server/public-mcp-scopes.test.mjs` (12/12), `tests/server/card-retrieval-quality.test.mjs` (39/39), `tests/server/card-tools.test.mjs` (39/39), `tests/server/conversation-tools.test.mjs` (13/13), `tests/server/memory-search.test.mjs` (1/1), `apps/macos-prototype/tests/package-runtime.test.mjs` (4/4), `apps/macos-prototype/tests/conversation-history-pi.test.mjs` (8/8), plus the combined Library/HTTP/MCP integration/Mac conversation test run (83/83) all passed. `npm run check` passed. Offline `experience-replay.mjs` metrics are unchanged: exact 5/14 (3/10 complete), auto 13/14 (9/10 complete, 0 extra), hybrid 13/14, expanded 14/14, concepts 6/6, Memory 5/5, Conversations 10/10, Pages 7/7, saved collections 4/4. The full `npm test` suite, browser interaction tests and simulator/device acceptance were not run. `tests/tooling/shared-domain.test.mjs` now strips comments and string literals before checking shared modules for DOM globals, avoiding a false positive on the existing media word `document` in `note-filter-terms.mjs`.

### List keyword concept fallback

Notes list keyword search now applies the shared concept vocabulary only after direct exact, People alias, place, media and spelling matches return no records. `server/store.mjs` exposes a progressive `concept` stage for `search_order=exact_first` with the same cursor scope and `total:null`, while non-progressive list search keeps its numeric total and cursor. `apps/web/mac-note-search-model.mjs`, Mac `/api/records/search` and `/api/records/page`, and Mac online search (`match=keywords`) use the same direct-first rule. `conceptQuery` also ignores a shorter alias contained inside a longer matched phrase (for example `spending` inside `spending plan`) so one query does not require an unrelated second concept group.

Before this change, a synthetic list search for `budgeting` against notes containing `预算` returned 0 records on both the service list and Mac offline model. After the change, the new `feedConcepts` lane reports `budgeting` -> the rent note (`记账`), `see a doctor` -> the medical note (`诊所`/`挂号`), `sleep quality` -> the sleep note (`失眠`), and `budgeting coffee` -> 0 (stated anchor missing): three positive queries fully found with 0 extra. Tests now cover list direct priority, anchor behavior, transcript/asset matching, non-progressive pagination and exact→spelling→concept cursor paging in `tests/server/note-search.test.mjs` (8/8), Mac model matching/excerpts/highlighting in `tests/web/mac-note-search-dates.test.mjs` (4/4), and cached `/api/records/page` plus `/api/records/search` endpoints in `apps/macos-prototype/tests/note-cache-search.test.mjs` (1/1). Related verification in this change: `tests/server/card-retrieval-quality.test.mjs` (39/39), `tests/server/card-tools.test.mjs` (39/39), `tests/server/conversation-tools.test.mjs` (13/13), `tests/server/memory-search.test.mjs` (1/1), `tests/server/library-pages-search.test.mjs` (2/2), `tests/tooling/shared-domain.test.mjs` (4/4), `tests/tooling/shared-desktop.test.mjs` (4/4), `apps/macos-prototype/tests/package-runtime.test.mjs` (4/4), `apps/macos-prototype/tests/account-api-service.test.mjs` (2/2), combined `http`/`record-feed-revision`/`library` (54/54), and `npm run check` passed. Offline `experience-replay.mjs` scorecard and lanes remain unchanged (exact 5/14, auto/hybrid 13/14, expanded 14/14, concepts 6/6, Memory 5/5, Conversations 10/10, Pages 7/7, saved collections 4/4, Media 5/5, feed alias 3/3, feed media 4/4). Browser interaction tests, Mac UI end-to-end tests and simulator/device acceptance were not run.

### Library search concepts

`Library.search` now falls back once to the shared concept vocabulary only when direct query terms and People aliases return no entries. The fallback runs over entry summaries, structured field values and linked entity names; it preserves the existing cursor signature/revision check and account scope, and marks only those entries with `match_kind: "concept"`. Direct results and People alias results remain preferred and unmarked. `Library.recall` retains its documented literal `terms`/question contract.

Synthetic tests in `tests/server/library.test.mjs` add concept, anchor, pagination, direct-priority, Collections-off and cross-account cases: `sleep quality` finds the `最近总是失眠` observation while `sleep quality coffee` stays empty; `换工作` returns only the direct `已经换工作` entry while `job search` pages both career-change entries with `match_kind: "concept"` (24/24 tests, Library suite). Related verification: Library pages/integration/HTTP/shared-domain combined tests (68/68), `npm run check`, and offline `experience-replay.mjs` unchanged (libraryRecall alias/literal 2/2, feedConcepts 3/3, concepts 6/6, Memory 5/5, Conversations 10/10, auto 13/14). Browser, Mac UI end-to-end, simulator/device and full `npm test` were not run. `POST /library/search` documentation now describes the concept fallback and `match_kind`.
