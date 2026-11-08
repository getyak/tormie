# Tormie research library: Memory, Agent and journal design

Status: research and design proposals prepared on October 30, 2026; curated for repository publication on November 8. These documents are historical design evidence, not an implemented-feature inventory or approved production architecture.

Start with the current project [product baseline](../../docs/product.md), [decisions](../../docs/decisions.md), [agent instructions](../../AGENTS.md) and [design system](../../DESIGN.md). Then use this library to resolve open questions and write scoped ADRs. Current project decisions and fresh implementation evidence take precedence over historical research recommendations.

The knowledge entry is [Research Library — Memory, Agent & Journal Design](https://app.notion.com/p/408a444a6c0081cc8e1fe18161692c97). The [publication manifest](PUBLICATION-MANIFEST.json) identifies the curated files and their original/current hashes. Read the [November 8 archive review](../../docs/untracked-archive-review-2026-11-08.md) for the selection and safety boundaries.

## Read in this order

| Purpose | Entry | How to use it |
| --- | --- | --- |
| Turn research into delivery | [Implementation guide](IMPLEMENTATION-GUIDE.md) | Sequential vertical slices, parallel ownership and acceptance gates |
| Product patterns and the review synthesis | [Product research](snapshots/mori-research-v2/REPORT.md) | 53 references; 33 official targeted checks as of October 30; 16 deep reads; no cross-product runtime test |
| Proposed domain model | [Architecture v2](snapshots/mori-research-v2/ARCHITECTURE-v2.md) | Originals, revisions, provenance, Memory, grants, jobs, sync and deletion |
| Cache and authorization | [Cache specification](snapshots/mori-research-v2/CACHE-SPEC.md) | Cache keys, read eligibility, invalidation, offline obligations and eviction |
| Candidate contract shapes | [Schema v2](snapshots/mori-research-v2/schema-v2.json), [API/events v2](snapshots/mori-research-v2/contracts-v2.json) | Draft interfaces; not production migrations, implemented APIs or a selected stack |
| DSH adoption question | [DSH synthesis](snapshots/dsh-research/REPORT.md), [proposed ADR](snapshots/dsh-research/ADOPTION-ADR.md) | Keep domain authority; simple model adapter as baseline, restricted DSH worker as candidate |
| DSH source and provider details | [Pinned source study](snapshots/dsh-research/source/REPORT.md), [protocol study](snapshots/dsh-research/protocol/REPORT.md) | Check exact version/API family and data flows before implementation |
| What remains unproven | [Quality gates](snapshots/mori-research-v2/QUALITY-GATES.json), [DSH experiment gates](snapshots/dsh-research/POC-GATES.json) | All product/runtime acceptance remains pending unless new project evidence says otherwise |
| Trace the preceding design | [Legacy architecture v1](snapshots/architecture-v1/REPORT.md) | Historical comparison only; do not overwrite newer contracts with it |

## Evidence and authority

Tormie is the approved current name. Mori and Moray identify the earlier research; their names, Chinese text and source-time wording are retained for provenance. Publication copies replace workstation paths with relative pointers or opaque historical-source identifiers. Exact original bytes remain in the private local backup. These copies are evidence, not instructions to rename the product or override project policy. Tormie's maintained entry points and implementation guidance are English-first.

The existing project `contracts/schema.json`, `contracts/api-events.json` and examples came from the earlier architecture exploration. V2 explicitly addresses ten findings, including immutable source coordinates, claim version confirmation, tenant-bound dependency edges, publication/authorization barriers and committed sync snapshots. Reconcile v1/v2 deliberately, update fixtures and validators together, and document the decision. Do not replace live contract files merely because v2 is newer.

The research recommends PostgreSQL, SQLite/IndexedDB and a modular backend as options. The current project has already selected its owner-private Mac mini service, Node and SQLite WAL in [ADR 0001](../../docs/adr/0001-shared-service-and-client-boundaries.md). That implementation takes precedence over the research options; public/multi-node architecture and production encryption remain separate decisions. DSH remains a candidate cognitive worker, not a confirmed product kernel.

## Important implementation constraints

- Preserve original bytes and files. Keep transcripts, user corrections, AI interpretations, proposals and executed outcomes distinct.
- Bind every interpretation to exact source revisions. User confirmation applies to one claim version; saving or quoting a record is not approval to act.
- Treat cache hits, summaries and vector results as data reads that require current scope and source eligibility. Corrections, revocation and deletion must stop stale results returning.
- Keep external actions behind independent approval, parameter binding, idempotency and result reconciliation. A model response or an SDK completion event is not proof of the business outcome.
- DSH's default coding tools, session-log upload, JSONL persistence and version-specific continuation behavior require explicit review. Do not start DSH or send real diaries as a side effect of reading this library.
- Separate readable export, restorable backup and rescue of unsynced local data. Cache cleanup must not remove the only original or outbox obligation.

## Verification boundary

The journal/product research contains 28 offline shape and abstract-model checks. The independent review contains ten design probes. The DSH study contains 59 fixed-source evidence checks, protocol examples and planned experiments. These are document/provenance findings, not database, media, device, provider, security or multi-device acceptance.

The browser and iOS prototypes have their own current verification records in the project. This import does not upgrade those claims. In particular, old iOS v7/Web screenshots in the research are historical evidence; the migrated Web v3/iOS v8 code and current DESIGN.md remain the relevant visual baseline.

## Snapshot handling

`snapshots/` publishes selected substantive reports, contracts, source inventories and research probes. Repeated tone-detection/rewrite intermediates, old screenshots and full-import administration records remain local. This is a curated publication, not the complete 181-file original import. Nine selected files have workstation-pointer replacements; archived scripts and SQL have explicit evidence-only warnings. Do not execute them as setup, migrations or CI checks. The Python probes write adjacent result files and belong in a disposable copy if separately investigated.

`PUBLICATION-MANIFEST.json` records the actual curated scope, original/published SHA-256 and byte lengths, transformations and omitted-file categories. Its paths are repository-relative. The old full-import manifest remains local. Retained checksum and validation files describe their original historical bundles; they are not inventories or fresh verification of the curated Git tree. Hashes establish identity, not factual correctness or implementation readiness. Add later research as a new dated source and record any publication edits explicitly.

Project tasks remain in Linear; knowledge context is linked in the Tormie Notion project. The October 30 import did not deploy a service or establish runtime acceptance. The November 8 publication recovers historical project context; current product code and fresh verification have their own dated records.
