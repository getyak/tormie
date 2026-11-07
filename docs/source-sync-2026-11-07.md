# November 7 source integration

Date: November 7, 2026, Asia/Singapore. Status: source integration; no service deployment or native publication.

## Reconciled source

The local primary checkout was still on the historical `codex/release-0.1.3` branch at `0220820`. Its 54 modified tracked files and 301 untracked source/research files were independently backed up before switching to the current remote main at `923d6ed`. The original tracked changes also remain in a local safety stash. Other worktrees and existing local branch histories were preserved. The separate `codex/native-continuous-reading-20261103` branch retains its dated performance work and was pushed unchanged for preservation. Its viewport/publication model predates later outbox, Watch and composer changes; its historical results do not establish compatibility with the present mainline, so this integration does not merge that experiment.

The integration restores previously implemented conversational onboarding, per-Agent remote MCP connections and reviewed chat tools, clickable record tags, and connection-key backup/restore support. Changes were reconciled against the original base instead of replacing newer main files. Existing offline originals, Watch capture, sharing, session renewal, product feedback, curated Memory provenance and message reactions retain their current implementations. Regressions cover remote tool discovery/execution and one atomic message reaction in the same requested reply, persisted tool reasoning across approval/restart, approval recovery beyond the recent terminal window, and valid normal replies containing an empty tool-call array. Independent review reproduced the latter three failures before their fixes; a separate reviewer confirmed the source and passing regressions, and a targeted independent Codex follow-up found no confirmed regression.

Research snapshots, local exports, temporary artifacts, credentials and private records are excluded from the source change. Historical delivery reports are labeled by their original date; their old test/deployment receipts are not fresh acceptance of this combined source. No release version or tag is changed.

## Verification and limits

The complete `npm test -- --test-concurrency=1` run passed: 464 tests, 463 passed and one optional private-resident-overlay test skipped because the exact resident source is unavailable on this worker, with zero failures. `npm run check` and `git diff --check` passed. Frozen proposal validation passed five checks; runner-policy, native-summary and signing helper suites passed 6, 3 and 5 tests respectively, and the internal-distribution suite passed 3 tests. The complete `npm run test:ios` script passed: 941 counted Swift checks across 36 reported batches, three Python fixture tests and the additional unnumbered assertion suites. A separate final-source feature replay passed 94 onboarding/MCP/tag checks against the final reviewed server, after validating 118 unchanged native source/test/script fingerprints. The final arm64 iOS 26 Simulator build also passed after native-source reconciliation. All application tests use disposable synthetic data; no personal account or imported archive is used.

The latest pre-integration main Actions run, [42320604314](https://github.com/getyak/tormie/actions/runs/42320604314), stopped before any job step because the Actions budget prevented further use. This integration does not change billing, workflow routing or paid capacity. A local result is not a hosted check.

Service activation, live-provider/MCP acceptance, third-party OAuth/PAT login, TestFlight distribution, physical-device behavior and comprehensive accessibility acceptance are separate from source verification.
