# Built-in Tormie implementation plan

> Execute inline; use a fresh read-only review after implementation. The owner has requested the runnable integration in the existing prototype.

Goal: add the real signed-in account Tormie alongside local Pi and verify an explicit synthetic card reply.

Spec: [design](../specs/2026-11-10-macos-tormie-agent-design.md).

- [x] Add failing adapter tests for account discovery and native real-transport acceptance, exact-source requests, stable identities, failure/cancellation and stale account leases; implement `shared-tormie.mjs`.
- [x] Integrate discovery and cloud execution in the existing store/server without changing Pi authority. Verify cloud readiness is independent of Pi and unsynced records cannot lose their original.
- [x] Add a compact account-specific profile, companion identity and editable invitation. Show actual service setup versions; keep local abilities separate.
- [x] Run prototype/repository checks, fresh review, package the native preview, and accept a synthetic-only real-service flow. Leave normal account browsing unfiltered.

Ruling: real-service acceptance required a separate one-condition provider-parser compatibility fix. A guarded derivative of the existing private release was staged, the live database was snapshotted, no active shared runs were present, and the previous release was retained. The active service changed no model, credentials or database schema. Synthetic parser and native provider checks passed afterward.
