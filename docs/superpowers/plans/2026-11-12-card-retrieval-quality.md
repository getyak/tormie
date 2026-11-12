# Card Retrieval Quality Implementation Plan

> **For agentic workers:** Implement natively in this session, following test-driven development and verification before completion. The owner approved the preceding review and explicitly requested direct implementation without another approval step.

**Goal:** Give Agents rich, exact, bounded search evidence and batch reads, including multilingual lexical recall and spelling tolerance.

**Architecture:** Keep the existing eight shared card tools and account/version authority. Separate deterministic lexical matching and source metadata projection from CardTools orchestration; search never indexes, calls a provider or transcribes. Shared HTTP/MCP/cloud paths use the same implementation and a bounded output budget.

**Tech Stack:** Existing Node/SQLite, Intl.Segmenter, Zod/MCP, node:test; no dependencies added.

**Spec:** Owner-approved review and follow-up in this chat; implementation details and verification recorded in docs/card-retrieval-quality-2026-11-12.md.

## Global Constraints

- Preserve originals, derived layers, account grants, immutable versions, hashes, deletion/revocation and selected-version scope.
- Keep single-read compatibility. Batch requests are exact-version references and fail closed if any member is unauthorized or invalid, including omitted members.
- No embeddings, automatic ASR, inferred event dates or private archive use. Tests use synthetic records only.
- Rich outputs remain structurally bounded with exact excerpt offsets, explicit metadata omissions and executable continuations.

## Review Focus

- Unicode normalization expansion/contraction must map matches to original codepoint coordinates.
- Very small budgets and oversized tags/attachments must not skip evidence, lose continuations or imply completeness.
- Batch omissions must not bypass scope validation, model-turn revalidation or hash checks.
- Similar text in another account, version or text layer cannot increase lexical recall or leak metadata.
- Search pagination must preserve relevance order and bind mode/sort/query/filter/data/policy revision.

### Task 1: Exact rich evidence and batch reads

Files: server/card-tools.mjs, server/card-evidence.mjs, tests/server/card-retrieval-quality.test.mjs.
- [x] Write failing tests for late snippets, exact historical metadata, typed schemas and batch reconstruction/denials.
- [x] Run the new tests and confirm expected missing-feature failures.
- [x] Implement bounded allowlisted metadata, exact match coordinates/read hints, metadata-only reads and batch continuations.
- [x] Run focused existing and new tests.

### Task 2: Multilingual lexical retrieval

Files: server/card-search.mjs, server/card-tools.mjs, tests/server/card-retrieval-quality.test.mjs.
- [x] Write failing cases for CJK segmentation, short words, adjacent Latin transpositions, exact-before-fuzzy ranking and filter/scope isolation.
- [x] Implement auto/fuzzy modes with Intl segmentation and conservative Damerau distance. Keep literal behavior and explicit unavailable semantic fallback.
- [x] Add relevance/time sorting, scoped counts and stable query-bound paging; never invent synonyms.
- [x] Run focused tests including Unicode, layer and paging cases.

### Task 3: Shared adapters, verification and documentation

Files: server/card-tool-routes.mjs, server/run-tools.mjs, packages/mcp/index.mjs, apps/macos-prototype/card-connection.mjs, adapter tests and delivery docs.
- [x] Add failing HTTP/MCP/cloud tests for rich batch results and continuation through the actual shared transport.
- [x] Increase only rich search/read bounded results to 10,000 bytes and preserve first-party structured results end-to-end; other tools retain existing budgets.
- [x] Run npm run check, npm test and relevant Mac card connection tests. Review changed files; preserve unrelated work. Full browser timeouts and their rechecks are explicitly recorded in the delivery document.
- [x] Record actual verification and unverified deployment gates, commit only task-owned files.
