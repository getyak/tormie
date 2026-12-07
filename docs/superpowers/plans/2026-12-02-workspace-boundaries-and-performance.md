# Workspace boundaries and performance implementation plan

**Goal:** Remove unnecessary synchronization and duplicate workspace ownership while preserving originals, recoverable drafts, account boundaries and supported clients.

**Architecture:** Keep the shared API and SQLite. Give each conditional read, final reply and client session a single authoritative lifetime. Separate provider transport behavior from the operation that commits a run.

**Baseline:** `dc07814b` on the current remote main branch.

## Work order

1. Make the Notes revision depend on record-visible events and Library revision. Use the service's own covering index. Test ordinary chat progress, record/version changes, voice state, Library state, restores, ownership and restart.
2. Publish a completed assistant message after its run and evidence are bound, in the same transaction. Exercise standard, approved and remote completions and loss/replay boundaries. Coalesce repeated stream snapshots while maintaining the existing sync cursor contract and the latest live output.
3. Share desktop startup between Web and Mac when the service confirms support. Retain the compatible entrance for older self-hosted services and the previous IndexedDB recovery contract. Test delayed configuration, editable drafts, account changes and replay.
4. Consolidate iOS session invalidation and task cancellation, then remove verified unused native and Web declarations. Exercise relaunch, owner switch, stale requests and queue/draft persistence. Keep the synthetic entry points.
5. Reduce repeated provider transport handling and make test injection follow production execution. Preserve consent, evidence validation, per-attempt ownership, exactly reviewed tools and cancellation.
6. Make account erasure and migrations' ownership rules explicit. Verify two synthetic accounts on an upgraded schema, absence of deleted content and intact peer content.
7. Independently review consequential diffs. Compare the same representative synthetic workloads on service, desktop Web, Mac and iOS, with the current shared simulator and account permissions. Check Apple Watch and CLI where their integration is affected. Report actual latency, frame intervals, error and test counts, environments and any unobserved stages.

## Review focus

- A note deletion or restored original, a voice-job transition, or a Library-only mutation must invalidate the Notes result.
- A live reply must remain readable during streaming and at reconnect, with one correctly attributed final message.
- Old delivery items need their original account, key and exact original after browser upgrades and retries.
- Existing provider-specific behavior, history, approvals, trace metadata and retry rules are preserved.
- A deleted account's related rows, files and derived data must be covered without touching another account.
