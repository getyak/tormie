# ADR 0001: one shared service, immutable originals and bounded adapters

Status: agent-selected implementation decision under the owner's explicit request to run backend and database at `https://smile-m4-minimac-mini.tail25e61f.ts.net/`. This is separate from the previous scaffold-only stage. No paid service or unrelated DayPage resource is changed.

## Context and selection

The existing Supabase configuration points to an inactive DayPage project. The owner selected their Mac mini for Tormie's backend and database. Retain plain Web for future Web/macOS reuse and native SwiftUI on iOS. Use a small Node service with SQLite WAL, full synchronous commits and one write authority for this initial single-host deployment. API clients depend on versioned JSON, not the SQLite layout. A later multi-node deployment would require a separate store/migration decision.

Alternatives considered: resume/reconfigure the DayPage Supabase project (wrong project boundary), provision a separate cloud project (owner selected their host instead), or keep independent local demo stores (cannot meet cross-platform synchronization). SQLite is an intentional backend choice for this request, not a side effect of scaffolding.

## Record, session and run boundaries

- One canonical Tormie UUID; external provider subjects are separate identities. An email string alone is not identity proof. Account linking requires a current session and a verified OAuth return. Sessions/API tokens are hashed at rest; secrets stay server-side. Native secrets use Keychain. Browser sessions use HTTP-only cookies and origin checks.
- Records retain original text, original HTML, source ID/hash, timezone, tags and owned original assets. Explicit edits append revisions. Captured timestamps and import source timestamps retain their distinct meaning. A record reference carries a version and a validated snapshot, never today's body substituted under an old ID.
- Each mutation, immutable revision, idempotency receipt and sync event commits in one SQLite transaction. A committed per-user cursor makes pull resumable; retries do not duplicate. Clients partition caches and outbox by backend origin plus UUID and discard late results after account generation changes.
- AI is a replaceable provider adapter inside a bounded durable run. Capture commits before AI work. Imported history is never automatically dispatched to a model. Context summaries are derived, bounded and source-aware; all original messages remain retained. Cancellation, eligibility and attempt ownership are rechecked before output publication. No DSH default tools, coding agent, telemetry or session-log egress is enabled.

## Research compatibility

The frozen architecture-v1 contracts remain proposals and are not overwritten. `docs/api-v1.md` is the active delivery API. Adopt v2's immutable revisions, explicit derived context and committed publication boundary in the implementation; scope broader Memory confirmation/grants/deletion graphs as future work, not silently implied support.

| Existing proposal | Active delivery meaning | Consumer / check |
| --- | --- | --- |
| RecordRevision, source hash | Durable immutable text/HTML revision per account | Store, Web/iOS exact-reference tests |
| SourceSpan with explicit coordinate | Version plus exact quote snapshot; optional UTF-8 byte span | API source validation; Unicode regression |
| Claim confirmation graph | Not implemented by brief feedback | Product UI must call it an AI reply, not confirmed Memory |
| Sync operation and revision receipts | Idempotency key plus expected version, committed cursor | Retry/conflict/cross-user tests |
| Durable run with publication eligibility | Bounded attempts, original source manifest, cancellation gate | Context/provider/run restart tests |
| Deletion/permission closure | Narrow account ownership and record tombstone; full graph remains open | No claim of complete provider/offline-copy deletion |

## Recovery and verification

Keep the database and assets in an owner-private data directory outside Git. Backups and readable exports are separate: a backup captures the database plus original assets and must be restore-tested. Do not treat a text export as an asset backup. Never delete offline obligations as cache cleanup.

Deployment is Tailscale-private unless the owner separately authorizes public exposure. Preserve existing services/routes. Do not claim end-to-end encryption, full device acceptance, production durability under power loss or completed Google/Apple provider setup without the corresponding evidence.
