# Source consolidation — November 12, 2026

Status: source integration and local verification. This record does not establish a deployed service, installed Mac build, physical-device acceptance or Apple distribution.

The owner requested that outstanding Tormie pull requests, remote branches and local uncommitted changes be committed and integrated. The audit started with 29 worktrees and preserved all 69 initial local/remote heads under `refs/codex-preserved/consolidation-20261112/`. Existing worktrees and historical branches are retained. All demonstrations and network fixtures used disposable synthetic data.

## Integration and historical coverage

| Work | Resolution |
| --- | --- |
| Rich card retrieval, `5dc1be5` | Integrated source snippets, frozen metadata, typed parameters, bounded batch reads and continuation, Chinese/spelling matching, and legacy MCP compatibility. See [retrieval verification](card-retrieval-quality-2026-11-12.md). |
| Shared Agent continuity, `7eec085` | Integrated with retrieval and local Codex tools. PR #65 was independently merged as `52527ef` during the audit; the consolidation retains that published main. |
| Scoped local Codex tools, `26ae1d8` and later `8f36613` | Integrated the exact local tool bridge alongside the remote RPC scope wrapper. PR #66 was independently merged as `7b023a7`; its tree equals `8f36613`. The composed explicit tool allowlist also supports the shared catalog's existing list/evaluation tools without broadening user grants. |
| Product-flow fixes, `c0b4218` | Already present in the composed source; ancestry retained without restoring older code. |
| Reading-led share templates, `3681af7` | Integrated the renderer, eight templates, original-copy behavior and licensed Chinese fonts. |
| Uncommitted quiet Mac navigation/tag hierarchy | Committed the original worktree's 14 files as `8eb8a11`, then integrated. Both existing documentation additions were retained. |
| Card sessions, `326aa64` | Composed the actual feature delta from `530eefd`, preserving later continuity, delegation, Gmail review, remote Agent routing and rich retrieval. Conversation context/history and remote publication fences are exercised by synthetic regressions. |
| Concurrent inline citations, `67909e9` and `fbdbcae` / PR #68 | Preserved stable working copies as `d714659` and `8b2a69a`, then incorporated the author's actual commits and reviewed design record `e541ade`. Exact-version previews, authoritative saved citation catalogs and inspected-history proofs compose with the current context fences. |

Older branches often appear unmerged to Git because the repository uses squash merges. Restoring their full trees would undo later fixes. The audit checked their source and successor commits rather than interpreting ancestry as missing functionality:

- The earlier integration tree `fcdfe1f` exactly equals merged PR #59's `fb0bf8b`, covering 22 local feature heads.
- `get-379` / PR #22 was superseded by merged PR #24 (`38988d2`). Research content is identical; later specification differences record authorization and supersession.
- `get-393`, `get-394` and `get-395` / PRs #34–36 were imported by merged PR #38 (`8635fc2`). Remaining differences are later capture, Watch, ASR, configuration and delivery changes, with no residual patch to restore.
- Published release/receipt branches match their corresponding merged PR trees: #1, #3–6, #14–17, #54, #56, #59 and #61–64. The old cross-platform PR #57 is covered by the subsequent integration. Closed superseded PRs were not reopened.

## Composition fixes

The consolidated runtime retains per-tool response budgets and cancellation signals together. Local Codex sessions receive their native exact-source MCP bridge; remote sessions keep their constrained JSON tool protocol. Source selection, live grants, account ownership, frozen versions and write authority remain independently checked.

Independent review reproduced an older MCP polling bypass: raw run reply/error previews were exposed without current message-evidence attestation, even when the local tool allowlist was narrower than its upstream token. Run polling now returns status and saved IDs only. Reading a completed answer uses the existing evidence-checked history route and its separate source/Memory grants. Both narrow and full local grant configurations have a synthetic regression; human-facing historical HTTP views remain available.

Local history eligibility now checks the target answer's runtime generation. Retired tool receipts remain visible but cannot permanently contaminate a clean answer after an explicit context reset. The regression retains three generations and verifies that dependencies in the target generation are still enforced. The expanded capability catalog also retains execution-availability flags in the bounded MCP/CLI manifest; future truncation is explicit.

The native host suite exposed a reproducible Swift 6.3 allocator abort while opening remote Agent settings. The crash stack ended in `swift_task_dealloc` / `asyncLet_finish_after_task_completion`; compiling the same source with whole-module optimization also crashed. The two settings reads now use sequential awaits with the same generation/cancellation checks. The unchanged seven-test remote settings fixture passes with this fix. This matches the upstream [Swift compiler issue #87481](https://github.com/swiftlang/swift/issues/87481); no test or permission check was disabled.

## Verification

The consolidation through `46e1b2d` has the following local evidence. The later citation-preview composition has its additional checks recorded separately below; earlier runs do not establish acceptance for changes made after those runs.

| Check | Observed result |
| --- | --- |
| Repository syntax, TypeScript, resource and document-link checks | Passed |
| Full Mac suite after integration repairs | 565 passed, zero failures or skips |
| Full service/Web/tooling/Agent suite | 1,175 passed, two failures and one skip out of 1,178. Both failures are the same obsolete Web navigation assertion and its enclosing integrated test. The restored Trash entry was present; the expected navigation array omitted it. |
| Corrected integrated Web/Mac parity recheck | 11 passed, zero failures; exact originals, v1/v2, binary bytes, drafts, account transitions and shared state remain checked |
| Native host suite and simulator application build | Both passed; no physical-device or distribution claim |
| Public website tests and production build | 32 tests passed; build passed |
| Optional contract validator; runner, native-summary and signing utility checks | 5, 6, 3 and 5 checks passed respectively |
| MCP run-preview and fresh-context history regressions | Reproduced before fixes; complete affected files passed 12 and 7 checks respectively |

The full Mac invocation before repairs had 557 passes and eight failures. Seven were obsolete navigation expectations following the approved More menu; one timed out in browser startup during extreme host contention. The corrected navigation and unchanged inline-edit cases passed targeted rechecks, followed by the clean 565-case invocation above. No timeout was increased and original/version/ownership assertions were retained. Browser waits now observe actual restoration/resize completion where required.

The service suite's one skipped check requires an unavailable owner-private resident source. Synthetic local tests do not replace that private environment, provider or deployed-service evidence. The two failing full-suite counts above are retained as observed; the passing 11-case recheck does not retrospectively make that full invocation a clean pass.

## Concurrent citation work and final combined gate

The citation author continued working during the audit. Two coherent source snapshots were preserved without overwriting that checkout; the second snapshot cut off at November 12, 23:56 Singapore time. The subsequent official source commits and their independent scope regression were also incorporated. A fresh 32-worktree inventory found no outstanding edits outside this consolidation's two report files.

Review found and repaired the following composition seams:

- Permission scopes carry only exact record IDs and versions; coordinate/hash stay in the read arguments. Browser and Mac previews are checked against an actual disposable service, including old originals/transcripts, foreign accounts, wrong hashes and late sign-out.
- Both canonical cloud and Mac card-connection names are recognized. Successful batch `items` become inspected evidence; omitted or metadata-only reads do not.
- Fresh runtime generations retain their own read proofs. Earlier messages remain visible without lending retired receipts to a new answer.
- Citation proof is separate from the broader permission/grounding dependency manifest. Explicit empty catalogs remain empty through history, summaries, replies, remote send/claim/publication and all five rendering paths. Saved replies use their authoritative catalog; streaming and genuinely legacy responses retain their separate fallback behavior.

The final citation composition passed 161 focused service/host/tooling checks, 22 citation rendering/interaction checks and five post-repair rendering rechecks. The independent author-scope regression passed both affected service/HTTP tests. The retained Mac HTTP fixture uses the real service rather than replacing it with a permissive mock. TypeScript, chat bundling, syntax/resources/links and the complete Mac application compilation/packaging passed on the combined parent tree. The packaged bundle contains the new citation and conversation modules. No Swift, Codex-bridge or local-history-reader change was introduced by this final citation delta, so the earlier native and broader Mac results retain their stated source scope.

The final complete service/Web/tooling/Agent invocation used Node 22.22.0 and the repository CI's serial concurrency/deadline settings: **1,216 tests, 1,215 passed, zero failed and one existing unavailable-private-environment skip**. This invocation covers the combined citation changes, independent author scope regression and all preceding retrieval/context/navigation repairs.

PR #68 was independently merged during final verification as `6979560`. Its tree exactly matches the incorporated author head `c6b6ec2`; only the author's later delivery documentation differed from the already integrated `fbdbcae` source. Both the parallel delivery record and this source integration's separate verification were retained. Incorporating that published main changed no tested source code. This consolidation itself performed no deployment, app installation, provider call or Apple distribution.

GitHub-hosted checks are not substituted for local evidence. Commits and the consolidation PR use the repository's existing `[skip ci]` convention to maintain the owner's zero-dollar GitHub Actions constraint. No billing, branch-protection or runner setting was changed. No release tag, service deployment or TestFlight submission is part of this operation.
