# Tormie implementation guide

Historical planning guide from October 30, 2026, recovered November 8. Statements about the original request describe that earlier handoff and grant no new authorization. Current [decisions](../../docs/decisions.md), [ADR 0001](../../docs/adr/0001-shared-service-and-client-boundaries.md) and [delivery evidence](../../docs/delivery-2026-10-30.md) take precedence. Research slices below are design questions to reconcile with the live clients and service, not a list of missing implementation.

Use this research to build small, testable slices in Tormie. Keep the product's records, permissions and durable state authoritative; AI produces candidates that the product validates. Choose implementation technology through explicit decisions, rather than inheriting a research example.

The current request authorizes local design and implementation. Earlier research-only restrictions do not cancel that authorization. Deployment, production migrations, account administration and sending real private records are outside this handoff. Start with labeled synthetic fixtures and deterministic adapters. Apply existing authorization to any external provider use and cost.

## 1. Establish what each source means

| Status | Owning source | How to use it |
| --- | --- | --- |
| Accepted product intent | [Product baseline](../../docs/product.md), [confirmed decisions](../../docs/decisions.md) | Preserve originals; distinguish transcripts, interpretations, proposals and outcomes; keep capture separate from sending; provide inspectable sources and correction. Tormie is the approved name and English is the primary product language. Product intent is not an implemented feature list. |
| Agent proposal or working default | [Current design baseline](../../DESIGN.md), [existing contract package](../../contracts/README.md), research architecture and DSH ADR | Evaluate and record acceptance, revision or rejection. The private service already selects Node and SQLite WAL on the Mac mini. Research alternatives, public hosting and production encryption need their own decisions. |
| Historical prototype | Web v3 and SwiftUI iOS v8 alternate demos, as described by the product baseline | Useful earlier interaction evidence. Their simulated behavior does not establish runtime acceptance; default clients now use the real shared API and have separate delivery records. |
| Verified behavior | A named check with its revision, environment, result and limitations | Research reports include schema and abstract-model checks. These do not prove a live database, device, provider or production system. This guide did not run the prototypes or verify application behavior. |

Read [AGENTS.md](../../AGENTS.md) before edits. Follow current `DESIGN.md` for new screens; historical screenshots, including iOS v7, do not supersede it. Mori, Moray, Jotvale and Midge remain historical names in evidence, not names for new Tormie copy.

Start with the [research report](snapshots/mori-research-v2/REPORT.md), [architecture v2](snapshots/mori-research-v2/ARCHITECTURE-v2.md), [cache specification](snapshots/mori-research-v2/CACHE-SPEC.md), [DSH report](snapshots/dsh-research/REPORT.md) and [proposed adoption ADR](snapshots/dsh-research/ADOPTION-ADR.md). Keep [architecture v1](snapshots/architecture-v1/) as historical evidence. V2 corrects v1 mechanisms; it is neither a migration nor permission to replace Tormie's existing contracts wholesale.

## 2. Resolve the contract boundary before implementation

The integration owner should compare the actual `contracts/` files with the frozen v2 schema and contracts. This guide has not performed a field-level comparison. Produce a compatibility table: existing field/state, v2 change, product reason, consumers, migration or adapter, and test. Preserve compatible examples; version incompatible meanings. Keep legacy references explicitly unverified when their exact historical source cannot be proved. Never bind an old reference to today's body because its record ID matches.

Write short ADRs covering these decisions. Each needs context, alternatives, chosen scope, consequences, compatibility, failure recovery and acceptance tests. Mark each `Proposed`, `Accepted`, `Superseded` or `Rejected`; distinguish owner-confirmed intent from agent-selected technical defaults.

| ADR | Decisions to make |
| --- | --- |
| Records and recovery | Immutable revisions, media ownership, local durability, export/restore, account partitioning, source coordinates and legacy import. |
| Sync and publication | One write authority, conflict recovery, commit-ordered events, stable snapshots/cursors and an atomic publication boundary. Evaluate the v2 tenant-barrier proposal against the selected store. |
| Permission, deletion and cache | Exact versus standing grants, recipients and purposes, outbound gate, retention, deletion closure, offline copies and the encryption claim the implementation can actually support. |
| Memory and correction | Claim revisions, evidence, confirmation, temporal validity, human edits and immediate exclusion of stale derivations. |
| Backend runs and adapters | Durable jobs, bounded attempts, cancellation, receipts, side-effect reconciliation and replaceable model/worker interfaces. Decide model and harness separately. |

The research's Postgres, IndexedDB, Redis, SQLite examples and numeric budgets remain research proposals or examples. They do not supersede the selected Node/SQLite WAL private service or create service promises. A contract validator proves shapes and examples, not runtime isolation or recovery.

## 3. Keep these invariants in every slice

**Save before interpretation.** A successful save follows durable local storage. ASR, OCR, model quotas and worker failure cannot block saving or exporting the original. Report text saved locally, original uploaded, downloaded here and processing complete as separate facts. Never evict unsynced operations, drafts or the only original as cache data.

**References identify exact versions.** Human edits append revisions and retain prior versions. Transcripts retain their media parent and identify machine generation versus human correction. Source spans declare their coordinate system: original UTF-8 bytes, a separate normalized-text revision, media time or page coordinates. Cross-platform Unicode offsets must not be treated as interchangeable. Referencing a version creates unsent context; reopening it reuses that context. Only an explicit send creates a user message.

**Confirmation is versioned.** Memory is derived and rebuildable. Keep `proposed/confirmed/rejected` separate from current eligibility such as `live/stale/contested/withdrawn`. Confirmation binds the exact claim revision, content and evidence set. A changed source cannot inherit confirmation silently. Preserve the original wording of uncertain dates; distinguish when something was true from when it was recorded. A one-turn style request must not become a permanent preference. Background compilation cannot overwrite a saved human interpretation.

**Permission follows all source leaves.** Resolve each run's allowed revisions, purpose, recipient and scope version. A summary, quote, prior reply, attachment or tool parameter may contain source data too; expand its dependencies before use. A grant for an exact revision does not automatically cover a new transcript or correction. Derive account identity from authenticated execution context, never from model-supplied owner fields. Treat retrieved content as data, not executable instructions.

**Cache cannot restore permission.** Validate current account/session generation, source eligibility and policy/deletion versions on reads, before outbound dispatch and before publication. Cache keys partition owners and bind relevant versions, but keys, TTLs and invalidation broadcasts are insufficient on their own. Index hits are candidates, not authorized results. Private HTTP `no-store` and application-managed offline copies need separate handling. Support read-your-writes after correction or deletion, including when a replica lags.

**Delete first removes eligibility.** Freeze the deletion scope and dependency manifest before losing source links. Immediately prevent new reads, outputs and outbound use; then clean derived Memory, copied conversation content, indexes, worker input/continuation, export staging and media according to policy. Coordinate shared-asset reference checks with garbage collection. An offline edit must not resurrect a tombstone. Explain offline-device and provider-retention limits; revocation cannot recall bytes already sent. Do not claim complete deletion or end-to-end encryption without evidence.

## 4. Implement in vertical slices

Complete each slice's user flow and failure checks before widening scope. Start with local fixtures; exercise the selected real persistence and concurrency mechanisms before claiming their guarantees.

| Order | User-visible slice | Acceptance evidence |
| --- | --- | --- |
| 0 | Contract reconciliation and a shared synthetic scenario set | Compatibility table and ADRs identify adopted versus open changes. Web and native fixtures agree on revisions, Unicode spans and event meaning. No silent contract replacement. |
| 1 | Capture text and one media original; recover and export | Process interruption, quota failure and processor failure retain the confirmed original or give an honest failed-save state. A rescue package includes unsynced data. A separate restore drill checks bytes, hashes, attachments and relationships. |
| 2 | Edit a record; inspect old versions; reference it in conversation | Previous versions reopen exactly. Reopening the same version does not duplicate reference context. Selecting or quoting never sends. Human transcript correction leaves audio unchanged. |
| 3 | Isolated accounts and resumable sync | Late account-A results cannot enter account B. Lost acknowledgments and retries do not duplicate records. Concurrent commits cannot be skipped by a cursor. Snapshot pagination, conflicting edits and offline deletion recover without overwriting a conflict branch or reviving deleted content. |
| 4 | Inspect scope, correct a candidate Memory, revoke access and delete | Use a fake compiler first. Correction immediately excludes the stale result even while rebuild is delayed. Cached summaries cannot bypass revocation. Delete versus cache-fill, stale publication and shared-asset GC races pass. |
| 5 | Request an interpretation with sources through a durable backend run | A scoped adapter produces a candidate; the domain layer validates and publishes it. Interruptions, duplicate events, cancellation and budget exhaustion leave an inspectable state. No interpretation is auto-confirmed. Capture and export still work with the model unavailable. |
| 6 | Continue the conversation; optionally accept one follow-up | Context is rebuilt from currently allowed sources. Replies keep authorship and exact citations. Follow-up remains proposed until accepted; completion, rejection or cancellation prevents a revived job from notifying. Outbound action remains a separate inspectable intent. |
| 7, optional | Compare a restricted DSH worker with a simple adapter | Same synthetic sources, model settings, tools and budgets. Adopt only after all integrity/privacy gates pass and repeatable task benefit outweighs runtime complexity. Failure can return to the baseline without importing DSH logs as Memory or replaying unknown actions. |

## 5. Put the business loop in the product

The durable loop is: save original → enqueue optional work → freeze current allowed inputs → run a bounded attempt → validate candidate → atomically publish eligible output → accept correction or confirmation → perform only accepted follow-up → record its actual outcome.

The domain layer owns records, revisions, grants, Memory status, conversation, runs, events and receipts. A worker receives a fixed input manifest and returns candidates. Before publication, recheck source heads, scope, policy/deletion versions and attempt ownership; commit the artifact, complete dependencies, current pointer and event atomically. A late result from a superseded attempt cannot publish.

Keep jobs outside the UI session and network calls outside state transactions. Persist lease/fencing information, bounded retries, timeouts, cancellation and cost limits. Cancellation or revocation first blocks further broker dispatch and output publication, then stops work. The ongoing product conversation is not one endless provider or harness session. Sensitive protocol continuation has a separate scoped lifetime and deletion path; it is not factual Memory or ordinary logs.

An action proposal must identify exact parameters, tool version, destination/account and expiry. Approval of those details is distinct from permission to read a record. After dispatch, a lost receipt can mean `unknown`; reconcile using provider idempotency or readback rather than blindly retrying. Keep `provider_accepted` distinct from `readback_verified`. Local implementation authorization does not authorize sending user messages or performing real external actions.

DSH is an optional implementation behind this boundary. If explored, pin the recorded release/commit, plugin/configuration hashes and protocol; recheck upstream changes before adoption. Use one tenant and bounded attempt per worker. Remove session-log upload, telemetry, shell, arbitrary filesystem access, dynamic plugin installation and unapproved MCP from its preset. Do not mount a private vault, share a host environment or give the worker database-write credentials. Allowlist domain tools and full outbound payloads; a tool name alone does not prove scope. The [DSH ADR](snapshots/dsh-research/ADOPTION-ADR.md) remains proposed until evaluated in Tormie.

## 6. Divide work without splitting responsibility

One integration owner maintains shared contracts, ADR status and slice acceptance. After the contract gate, a data/recovery agent can own persistence and sync; Web and native agents can own their respective surfaces against the same fixtures; a Memory/run agent can own candidates and publication; a verification agent can build independent failure scenarios. DSH work starts only after the adapter boundary is stable and should stay isolated from those modules. Assign distinct files and interfaces; coordinate shared-contract edits through the integration owner.

Each task should state its slice, owned paths, dependencies, accepted inputs, prohibited authority, tests and handoff evidence. Finish with the changed revision, commands actually run, results, synthetic fixtures used and material unverified behavior. For relevant Tormie changes, run `npm run check` and `npm test`; run native core tests and a simulator build for native changes, and the optional validator for contract changes. Verify fresh desktop/phone states against current `DESIGN.md`, including keyboard, large text, error states and source-version reopening. Simulator checks do not establish physical-device behavior.

Treat original loss, cross-account disclosure, new outbound use after the revocation gate, deleted-record resurrection and duplicate external effects as release blockers. Passing a schema check or improving a visual score cannot compensate for them. The [quality gates](snapshots/mori-research-v2/QUALITY-GATES.json) and [DSH PoC gates](snapshots/dsh-research/POC-GATES.json) are test-planning inputs; record every unrun gate as unrun.
