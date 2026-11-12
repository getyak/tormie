# Agent tools verification — November 11, 2026

Status: local source implementation and verification completed. No production service, installed Mac app, TestFlight release or public distribution was activated.

## What ran

| Check | Actual result |
| --- | --- |
| `npm run check` | Passed: JavaScript/JSON, entry resources, document links and guidance |
| Final `npm test` | 558 cases: 557 passed, zero failures, one existing environment skip |
| Mac suite with `--test-concurrency=2` | 173 passed, zero failures or skips |
| Final affected Mac host/account/card regressions | 24 passed after narrowing account requests to built-in tools |
| Focused service collaboration plus process/web integration | 29 passed |
| `bash apps/ios/test.sh` | Completed successfully, including native ownership, source, account, chat-tool and HTTP fixtures |
| `bash apps/ios/build.sh` | Simulator app build and ad-hoc signing completed successfully |
| Independent source review | Material findings corrected and rechecked; no unresolved Critical or Important findings |
| `git diff --check` | Passed |

The existing skipped test needs an exact owner-private resident service overlay that is unavailable on this worker. Its skip is not provider or deployment acceptance.

The first simultaneous Mac suite run passed 172 cases and failed the existing 100 ms MCP timeout test's assertion that the fixture had received exactly one call; the fixture observed zero. No MCP transport code was changed. The subsequent complete suite with bounded concurrency passed all 173 cases. This initial failure remains distinguished from the successful rerun.

## End-to-end evidence

The Mac integration starts the actual shared HTTP application and a separate actual Mac helper process, with invented account credentials, a synthetic original and a fake Pi executable implementing the RPC protocol. It verifies authenticated host registration, model tool discovery, current Agent metadata, exact user approval, local task claim, Pi execution, persisted result acknowledgement, parent model continuation and source ID/version preservation. One user message remains one user message: no delegated human message or original record is fabricated. Pi receives the explicit task and source excerpts, not the native session or provider key.

The service integration uses the actual `RunService` and tool runner with concurrency one. It verifies that the child receives the exact delegated prompt, runs in a separate conversation, and releases/resumes the parent without a worker deadlock. A first-use delegated conversation cannot become a custom Agent's later default chat.

The web integration uses the actual DeepSeek adapter and actual discovery/approval runner against controlled transport. Search and fetch are separately approved. Source URL, title, publication date and retrieval metadata remain inspectable and enter the parent continuation. The synthetic private-context marker is absent from outgoing retrieval requests. Provider contract tests cover fixed endpoints, safe errors, malformed/oversized bodies, cancellation, timeout and input/output bounds.

Recovery regressions cover same-account reauthentication, session/owner separation, revoked hosts, receipt persistence before local admission, duplicate completion, changed source/revision, stopped-parent races and persistent stop requests after an uncertain outcome. Late text/artifacts cannot revive an invalid task. Result projection is bounded including Unicode and JSON escaping. Mac account requests freeze `builtin_tools_only:true`; external MCP discovery and previously loaded external tool execution are rejected under that scope.

## Acceptance limits

- The model transport and Pi executable in these tests are synthetic. There was no authenticated request to the real DeepSeek Search/Fetch API, no new billable provider call and no private history processing.
- The feature requires an updated service and available updated helper. Search discovery remains disabled until the operator sets `TORMIE_WEB_SEARCH_ENABLED=true` with an existing server-only DeepSeek key. No credential or production environment was changed here.
- The native result is tests plus a Simulator build. It does not establish a newly installed Simulator app, interaction with a physical device, or Apple distribution.
- Normal local Pi conversations/files remain local; task outcome text and restricted artifact metadata return through the delegation ledger. No artifact upload or phone/Web host-management UI is claimed.
- Codex and Claude Code remain discovery-only local executor candidates in this slice. No new runner or external account integration was installed.

See the [tool assessment](tools-exploration-2026-11-11.md), [collaboration contract](agent-collaboration-contract-2026-11-11.md) and [web contract](dsh-web-search-2026-11-11.md).
