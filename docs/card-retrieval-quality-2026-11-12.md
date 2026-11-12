# Rich card retrieval and exact batch reads

Status: local source implementation, November 12, 2026. The owner requested richer evidence for Agent judgment, including match-centered snippets, dates/source metadata, typed inputs, batch reads, Chinese keyword recall and spelling tolerance. This is not service deployment or app distribution.

## Search

`tormie_notes_search` defaults to `mode: "auto"`: normalized literal matching first, Chinese word segmentation when needed, and conservative Latin token spelling matching. `literal` retains exact normalized substring/all-term behavior. `fuzzy` enables the same deterministic multilingual lexical path explicitly. `semantic` and `hybrid` still report `effective_mode: "literal"`, `semantic_available: false` and `fallback_reason: "semantic_unavailable"`. No synonyms, embeddings, model requests, historical index or ASR are created.

```json
{
  "query": "Tormei",
  "mode": "auto",
  "filters": {
    "tags": ["Research"],
    "captured_at": {"gte": "2026-11-01T00:00:00+08:00", "lt": "2026-11-08T00:00:00+08:00"},
    "timezone": "Asia/Singapore"
  },
  "sort": "relevance",
  "limit": 8
}
```

The schema describes the actual filter fields and bounds. Date timestamps are absolute, `gte` inclusive and `lt` exclusive. All supplied tags must match; parent paths include descendants. `timezone` controls reported calendar values, not reinterpretation of absolute bounds. The existing `tormie_notes_on_date` still resolves calendar dates, IANA zones and DST with UTC as its explicit default. Mentioned event dates are not inferred or confused with capture/creation/modification dates.

Auto mode uses `Intl.Segmenter` for Chinese keywords, retaining short words such as 工作. Explicit literal queries do not acquire a segmentation limit. Spelling tolerance applies only to Latin alphanumeric tokens of 4–64 characters: at most one edit for 4–7 characters, two for longer tokens, including adjacent transposition. Short strings, tokens outside that Latin grammar and Chinese characters are not silently spell-corrected. Exact source references always retain strict ID/version/hash validation. Segmentation excludes a small explicit navigation/filler-word list but retains negations. `query_info.terms` exposes the actual terms, with truncation flags for unusually long related-source terms. These are lexical candidates, not semantic recall guarantees.

Exact matches rank ahead of segmented or misspelled matches. Search defaults to relevance for nonempty queries and capture-descending for filter-only browsing; `captured_desc` and `captured_asc` are explicit alternatives. Scores describe deterministic ranking, not calibrated confidence. A text-layer hit wins a tie against a tag-only hit on another layer. Originals and attached transcript terms cannot be combined into a fabricated single-layer excerpt.

Results retain `ref`, `preview`, `coordinate`, `range_codepoints`, `captured_at` and `text_truncated`. They add:

- `match_details`: the query term, actual matched source text, match kind, original Unicode codepoint range and whether the hit is in text or a tag. Tag ranges address the named tag, not the body. Details have explicit count truncation.
- `read_args`: executable exact-version/hash/layer read parameters beginning near the relevant passage.
- `metadata`: allowlisted frozen source context described below.
- `coverage`: authorized eligible revisions, strictly filtered revisions, matching revisions, indexing availability and whether pagination is exhausted. Exhaustion is not proof that all semantically related notes were found.

Snippets center on an actual text hit and re-center when shrinking. Unicode normalization coordinates map back to the immutable original, including astral characters, compatibility ligatures, composed marks and compatibility Hangul. Optional metadata/read hints may be omitted under a tiny budget; `omitted_fields` identifies each omission. Exact refs, source ranges and cursors take precedence.

Cursors bind account, grant generation, data revision, literal/expanded term boundaries, mode, sort and filters. Each continuation starts after the last returned revision, including multiple versions with the same record/time. A record edit invalidates existing cursors with a restart error rather than silently changing a result snapshot. Message/run bookkeeping does not invalidate a cursor, so persisting a tool turn cannot break the next page.

## Source metadata

Search and exact reads project only an allowlist from the requested saved revision:

- `captured_at`, `created_at`, `updated_at`, record kind, tags and their total/truncation.
- Stored timezone and provenance. A recorded timezone without a provenance flag stays `unspecified`; a default UTC value is not claimed to be a known original timezone.
- `display_timezone`, its source (`query`, `stored_metadata`, `fallback`) and local calendar representations of the three absolute timestamps. The absolute timestamps remain unchanged.
- Capture source label, available original/transcript layers, whether a transcript is derived and its recorded provider.
- Bounded attachment ID/name/type/size metadata, attachment totals/truncation and `attachments_read: false`. No original bytes, storage paths, arbitrary account metadata or administration links are returned.

Metadata is evidence about a saved source, not an interpretation, endorsement or instruction. `updated_at` belongs to the requested version, not the live newest record. Imported capture time can predate Tormie creation time. Unknown provenance remains unknown.

## Exact reads and batch continuation

Existing `{record_id, version, source_hash?, coordinate?, offset?, length?}` reads remain supported. `metadata_only: true` reads context without source text. Full reads add `next_read` when more text exists; the exact `ref` plus `next_offset` remains sufficient when a tiny budget omits the convenience hint.

```json
{
  "requests": [
    {"record_id": "<exact ID>", "version": 1, "offset": 0, "length": 4000},
    {"record_id": "<exact ID>", "version": 3, "coordinate": "derived_transcript", "length": 4000}
  ]
}
```

A batch accepts 1–20 requests, mutually exclusive with a top-level single reference/chunk. Every member, hash, selected-version scope, text layer, metadata-only flag and range is validated before budget-based omissions. An unauthorized or invalid member fails the whole call without returning partial evidence. Existing per-turn evidence validation follows all successful arguments, including members omitted from the result.

The result contains `items`, `coverage`, `truncated` and executable `next_requests`. Pass `{requests: previous.next_requests}` to continue. Each item retains its own exact ref, ranges and text truncation. Remaining partial and unvisited requests stay in input order. Metadata-only continuations carry `metadata_only: true` inside each request so replay never starts reading text. Metadata-only batches page whole rich metadata rather than silently dropping it and declaring completion. Overlarge batches under deliberately tiny budgets fail with an actionable smaller-batch error.

## Adapter budgets and compatibility

The two enhanced tools have a shared adapter output budget of 10,000 UTF-8 JSON bytes. The other eight tools in the composed catalog retain 4,000 bytes. Direct executor tests can request a smaller structural budget. HTTP, shared cloud tools and MCP use the same executor; first-party cloud results remain structured and bypass raw JSON clipping. MCP separately verifies its complete text-plus-structured envelope against 32 KiB. Context-wide model admission limits remain in force.

MCP's existing `q`-only compatibility path retains `records`, `total`, legacy cursors and its 1,000-character limit; use `query` for the richer fuzzy contract. Mixed legacy `q` and modern query/filter/mode/sort arguments are refused instead of silently ignoring filters. Pure legacy `id` reads retain their existing shape. Supplying `metadata_only`, `source_hash` or `length` with `id` canonicalizes to shared exact reads and honors those constraints; ambiguous IDs/batches are refused. No token scope or account grant is enlarged.

## Verification

See the final check results recorded below after execution. All acceptance data are synthetic, in temporary isolated databases. No live account content, private archive, provider, deployed service, signed app or physical-device acceptance is claimed.

Executed local checks:

| Check | Observed result |
| --- | --- |
| `npm run check` | Passed JavaScript syntax, JSON, local resources, document links and TypeScript/build preparation |
| Focused card retrieval, adapters and voice-layer suite after final paging fix | 67 passed, 0 failed |
| Complete server/tooling/Agent integration suite after final paging fix | 519 passed, 0 failed, 1 existing skip: owner-private resident source unavailable on this worker |
| Mac card connection and capability UI adapter tests | 24 passed, 0 failed |
| Account-context browser recheck | 9 passed, 0 failed |

The baseline full `npm test` run observed a browser click timeout in `user_context_mismatch clears the current private workspace`. The first feature full run exposed the new tiny-budget regression (fixed and reverified), plus browser timeouts in `record read failure can be retried in the affected region`, `webkit: settings sections and close remain usable at native minimum and enlarged text`, `phone navigation stays compact and top capture precedes readable cards`, and `short keyboard-width navigation has distinct non-overlapping primary targets`. A further full run observed a click timeout in `aged interactive sessions renew; browser reload and actual Mac helper restart restore original account and common UI`, also failing its parent integrated Web/Mac acceptance test. These browser files do not exercise fuzzy matching; their standalone recheck results are recorded below. No browser assertion or timeout was weakened.

A synthetic local sampling exercise created 1,000 temporary records of approximately 2.3 KB each. Literal, spelling (`reflectionz`) and Chinese (`想换工作`) searches each reported 1,000 matching revisions, returned six structurally bounded rich results and retained a continuation. Samples ranged from 61 ms to 3,006 ms while the browser suite was also running; these are observations under contention, not a deployment latency guarantee. Search still scans authorized frozen revisions without a persistent historical index. An index for larger libraries remains a separate improvement.

Final browser follow-up: sequential rechecks of `tests/integration/client-parity.test.mjs`, `tests/web/polish-integration.test.cjs`, `tests/web/quiet-settings.test.cjs` and `tests/web/quiet-workspace.test.cjs` passed all 37 tests. The final full `npm test` invocation completed with 994 passed / 2 failed / 1 skipped (997 total); its two failures were the timed-out integrated browser child and parent described above, subsequently passing in the 37-test recheck. Accordingly, the full invocation is not reported as a clean pass. The account-context baseline timeout separately passed 9/9. Final source/authority checks, including cloud cursor replay after run persistence, passed the complete 519-test service/tooling/Agent suite plus its one existing unavailable-private-source skip. No deployed/provider/native-device claim is inferred from these checks.

The subsequent [combined source consolidation](source-consolidation-2026-11-12.md) passed its complete Node 22 suite with 1,215 passes, zero failures and one unavailable-private-environment skip. That later result includes these retrieval changes together with the other integrated features; it does not change the historical counts above.
