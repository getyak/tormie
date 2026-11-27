# Notes filtering and AI retrieval

## Desktop interaction

Keep the search field at the top of account Notes on Web and Mac. Filter the existing card feed in place so the capture editor stays mounted. The field accepts keywords or natural questions. Local Unicode normalization and word segmentation extract searchable terms. Every extracted term must match the note's body, transcript or tags. The selected tag path and capture date range intersect with the keyword filter. Date fields use the device's calendar and an exclusive next-day boundary.

Clear search or press Escape in the field to restore the underlying tag and date view. Restore its loaded depth and scroll position when returning to the same scope. Continue to use normal card actions. Ask AI opens the existing conversation beside Notes on wide screens and below on narrow screens. It prepares an editable question, preserves an existing chat draft, and sends only through the regular composer. No batch of visible cards is automatically attached.

This borrows conjunctive content, tag and capture-date filters from [Memos Views](https://usememos.com/docs/usage/views). Signed-out demos, the separate On this Mac archive and the existing iPhone presentation keep their current entry points.

## Retrieval

- P0. Add a shared search strategy for entitled cloud, Pi and MCP agents. Start with the original question, refine after reviewing candidates, verify exact originals and cite versions. Reserve lookups for personal knowledge questions and report evidence gaps.
- P0. Index normalized active note bodies, tags and transcripts in SQLite FTS5. The trigram index covers longer substrings and an explicit Han pair column handles two-character matches. Very short or unsuitable patterns use scoped verification. Maintain a rebuildable index, remove rows as originals enter Trash, and keep the old service writable during rollback. Selected historical context continues to search its immutable revisions.
- P0. Hybrid combines indexed lexical matches with local bilingual concept matches. It can use a lower-ranked partial match for longer questions. Concept coverage follows the in-repository vocabulary. This approach adds paraphrase and cross-language recall without sending the archive to an embedding service or introducing a model runtime. It does not promise arbitrary semantic similarity.
- P1. Route entity and event-time questions to the existing, separately granted Library recall. Exact note date filters cover capture, creation or update time. Event-date evidence retains its distinct provenance and uncertainty.
- P1. Rerank using match class, phrase evidence, body evidence and position. Stable capture-time and ID tie-breakers keep pagination deterministic. A result keeps its exact saved version, text layer and executable read arguments.
- P1. Dispatch up to three discovered, automatically permitted note searches per cloud tool turn. Each result has a share of the available input budget. Approved external actions and writes still execute individually. Index queries run on the service's shared SQLite connection. The bounded, short-lived cache holds ranked coordinates, keyed by account, grant, query, filters, exclusions and the record change sequence. Response evidence is resolved against live authority and exact saved versions.

The existing scope model applies throughout. UI filtering is a signed-in owner read. Agent discovery excludes denied sources, and exact reads and model dispatch use the existing permissions. Search and date semantics do not change original note bytes or frozen citations.

## Acceptance

Verify the feature on synthetic data in the browser at wide and narrow widths and in the Mac WebKit account surface. Cover query, keyboard, date, tag, clear, card actions, editor geometry, unsent draft, Ask AI and responsive layout. Verify Chinese and mixed-language ranking, live index updates, backfill, older Mac service behavior, grant continuity, exclusions and bounded parallel tool results in the service tests.
