# Shared product delivery plan

> Historical record, recovered November 8, 2026. This document preserves its original dated plan or delivery claims. Tasks, architecture assumptions and verification counts below describe that earlier iteration; the [current decisions](../../decisions.md) and current implementation take precedence.

Goal: deliver real account-scoped capture, imported records, conversations, bounded AI/voice and Agent clients through one service on the owner's Mac mini.

Spec: `docs/user-stories.md`, `docs/api-v1.md`, `docs/adr/0001-shared-service-and-client-boundaries.md`.

## Ownership

- Integration owner: `server/`, `scripts/serve.mjs`, deployment, shared API, acceptance and final review.
- Web agent: `apps/web/`, `design/workspace.css`, Web integration tests; plain Web/macOS foundation.
- iOS agent: `apps/ios/`; Keychain, origin/account cache/outbox, live UI and native tests.
- Import/Agent agent: `packages/importer/`, `packages/cli/`, `packages/mcp/`, focused tests; private source content never in Git.

## Steps

- [x] Implement and test durable records/revisions/idempotency/sync cursor/account isolation before importing private data.
- [x] Implement hashed sessions, email auth and explicit OAuth linking; test identity failures with synthetic providers, separately record real provider readiness.
- [x] Integrate paginated live Web and native clients with account generation fencing, truthful offline states and source inspection.
- [x] Preflight and import the full flomo ZIP with original media; reconcile counts/hash/idempotency; no historical model dispatch.
- [x] Implement bounded durable AI runs/context summaries, original audio retention and transcription with synthetic provider checks.
- [x] Implement scoped CLI/MCP and a resumable harness against the same service.
- [x] Deploy an isolated service on the selected host without disturbing existing routes; verify independent clients against that service.
- [x] Measure latency and Web rendering with realistic volume, fault injection and separate native/device limits.
- [x] Run independent review, fix material findings, record implemented/tested/provider/device gates and remaining blockers.

## Delivery gates

Local implementation and named automatic checks are complete. Real Google/Apple sign-in is still blocked by missing client configuration; physical-device UI/microphone/frame validation remains unverified while the Mac is locked. These acceptance gates are open, even though their protocol/client implementations exist. See `docs/delivery-2026-10-30.md` for the evidence ledger.
