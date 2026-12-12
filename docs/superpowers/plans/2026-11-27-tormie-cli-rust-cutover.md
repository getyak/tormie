# Tormie Rust CLI cutover

**Goal** — Ship one Rust implementation of the Tormie CLI and preserve the documented behavior of the Mac and source commands. The npm package should run the same Rust binary with the existing public knowledge grant.

**Architecture** — Keep the shared API and MCP contracts. Rust owns command parsing, credentials, transport, response shaping, and local import/export. Installers and bundles ship a Rust executable. The `tormie-native` name may point to the same executable during the transition.

## Migration

- [x] Compare the old executable against synthetic fixtures for overlapping note and exact-source reads.
- [x] Port exact-source search/read, browse, date/related/terms/stats, context, Memory, Library, and versioned attachments. Preserve server policy, continuation, and provenance.
- [x] Port conversations, messages, runs, sync, token administration, and explicit connection/tool proposals. Verify that ordinary reads and message saves never call a provider.
- [x] Port flomo import, export, and the diagnostic harness. Check offline preview, duplicate preservation, partial retries, original checksums, and failed output cleanup.
- [x] Preserve account and script workflows in Rust, including explicit session credentials, Mac account approval, browser device approval, and output and exit codes. Remove the compatibility process and old runtime installation routes.
- [x] Verify standalone delivery and clean installation on macOS arm64. Exercise the installed command families against isolated fixtures and use the accepted binary for the local cutover.
- [ ] Run the hosted target matrix and approve distribution of the aggregate candidate.

## Acceptance cases

| Workflow | Required assertions |
| --- | --- |
| Discovery | Every documented command resolves offline. Help and schema expose required scope, effects, and accepted options. Unknown or ambiguous input exits 2 before a request. |
| Authorization | Environment, stdin, and saved credentials are intentionally selected. Origin, account, and scope pinning hold across requests. Expiry, account mismatch, revocation, and interrupted device polling leave no reusable stray grant. Public grants keep their search/read boundary. |
| Capture | Whitespace and Unicode originals survive exactly. Captured time, creation time, timezone and location remain distinct. Omitted metadata, multiline stdin, and owned attachments work. |
| Bulk and destructive actions | Successful JSONL rows have stable receipts after loss of response. Failed and pending rows are identifiable. Future delete commands require an explicit ID/version list, a dry run, and per-row reconciliation and restore checks. Foreign or stale targets cannot change. |
| Knowledge | Search returns replayable exact reads. Compare record/version/hash/coordinate, partial ranges, Unicode continuation, filtering, agent scope, and byte budgets. Disabled Memory or deleted sources cannot leak through cached references. |
| Files | Old versions download only their own bytes. Validate hash and size before publishing. Failed transfer or existing destination leaves no corrupt or overwritten file. |
| Conversations and tools | Save-only operations remain provider-free. Explicit Agent runs and proposals retain permission and idempotency checks. Use fake providers and synthetic accounts. |
| Installation | Standalone Rust CLI works without a legacy command. Test shell lookup, aliases, Mac packaging, the npm package on declared platforms, and upgrade from a verified old installation. |

Baseline performance should compare equivalent authenticated results on the same fixture and build mode. Measure launch, search/read latency, large imports, and streamed file transfers separately. Record p50/p95 and peak memory. Run functional checks independently of machine-dependent timing budgets.
