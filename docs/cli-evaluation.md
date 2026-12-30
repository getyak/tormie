# Terminal and Agent acceptance

Run `npm run eval:cli` against the locked Rust build, or pass an already built executable with `node scripts/eval-cli.mjs /absolute/path/to/tormie`. The probe uses a disposable home and synthetic text, strips credentials, and prints a single JSON report. Compare cold process p95 on the same host and architecture. A latency observation is diagnostic. Correctness failures stop the run.

| Property | Release criterion | Evidence |
| --- | --- | --- |
| Discovery | Every unique command has a matching schema, effect and permission list. JSON help agrees. Compact output fits 12 KiB. | Offline probe and Rust discovery tests |
| Inputs | Exact original bytes survive file, pipe and argument capture. No model call on capture. Invalid flags fail before authorization. | Offline probe, Rust CLI fixtures and synthetic service tests |
| Answering | One explicit question creates one run. Reuse a stable key, check the returned ID and never post again on a poll error. | Rust CLI fixtures |
| Retrieval | Exact references, gaps, filters and recovery data survive context assembly. Markdown quotes all returned data. | Rust fixtures and knowledge smoke |
| Spaces | All nine actions map to their declared effects, grants and version checks. The CLI payloads match the service contracts. | Offline probe, knowledge smoke and CLI page schema test |
| MCP | Check the default tool list separately from approved scopes. Test wrong workspace, revoked access, write confirmation, idempotency and tool pagination. | Public MCP scope, integration and packed stdio tests |
| Mac | A competing command remains untouched. A recognized standalone install can switch and restore. Links, Skill and bundled MCP resolve in a staged app. | Mac package and Terminal integration tests, release validation |
| Distribution | Verify executable architecture for all five binaries, clean package installation, package integrity and published beta tag. | CLI candidate and release workflows |

A command description advertises syntax. An authenticated status check establishes the live workspace and permissions. Run service fixtures with an isolated account and synthetic inputs only. The offline probe cannot establish delivery, provider output, production access or application update behavior.

The offline probe also checks short JSON diagnostics (`schema_version: 1`, no inline help), safe field-level parse errors that never echo input values or unknown field names, explicit `minItems` for seed and reference lists, the bounded `context --pages` schema, and flags-schema boundaries aligned from matching payload fields. Fake-service Rust tests cover scope denial metadata, bounded page continuation with the 20-reference limit and shared recovery input plus page cursors, semantic reference deduplication, small-budget multi-page output, the short-lived service capability cache (existing directory permissions preserved, expiry, no directory symlink or directory-descriptor-following reads), long-cursor budget fallback (`walk_next_cursor`), early budget preflight before search/build, consistent recovery hints when limits combine, bounded FIFO-safe cache reads (same-origin regression with timeout), and opt-in timing on success and failure phases with explicit `ok` semantics.

The checks use [MCP tool discovery and schemas](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), [Agent Skills progressive disclosure](https://agentskills.io/specification), and [Windows PE image headers](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format). The terminal keeps structured data on stdout, separate from diagnostics. See the [GitHub CLI formatting guide](https://cli.github.com/manual/gh_help_formatting) for a comparable machine-readable interface.
