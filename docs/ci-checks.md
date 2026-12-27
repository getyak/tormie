# Service and Web checks

The [workflow](../.github/workflows/check.yml) keeps one required status called `check`. Look at the plan summary first. It records the scope, number of files per job, or the PR run reused for a squash.

| Change | Checks |
| --- | --- |
| Add or modify only files in the [test inventory](../scripts/test-files.mjs) | Static checks, CI contracts and the changed tests. Changes to the terminal suite also run the pseudo-terminal smoke test. |
| Only add or modify Markdown in docs or the root README, AGENTS, CLAUDE or DESIGN | Static checks and CI contracts. Combining those documents with test changes keeps the focused tests. |
| Product source, helpers, dependencies, CI, deletions, renames, uncertain comparisons or manual dispatch | Static checks, CI contracts, all test files and the terminal smoke test. |
| Push to main | Reuse a successful PR only when the proof below matches. Otherwise run the full workflow. |

Compare the PR merge checkout to its first parent with rename detection disabled. This includes the complete diff and makes a rename visible as a deletion. Only narrow the selection when both parents match the event. A malformed checkout or plan fails the check.

The full run schedules service tests, integrations and tooling, and six Web groups on separate Ubuntu runners. Each group runs its files serially to avoid contention between browser fixtures. The [planner](../scripts/ci/plan.mjs) assigns the largest estimated files first. Estimates come from [a serial run](https://github.com/getyak/tormie/actions/runs/52122218291) and source size for other files. They affect placement only. The [partition test](../tests/tooling/ci-plan.test.mjs) compares the union with the local inventory, including the Mac transcript review fixture. Keep platform-specific suites on their native hosts.

## Reuse after a squash

The final successful PR gate records the actual parent commit and Git tree in its step name. A single-parent push to main can reuse the result only when its previous commit is that parent, the commit belongs to a merged same-repository PR, and the successful check workflow for the exact PR head has a matching gate and successful step. A different tree or base, unavailable API, cancelled job or missing proof triggers a new run. No executable artifacts are downloaded for reuse. A manual dispatch always executes the full suite.

## Verification

- Run `node --test tests/tooling/ci-plan.test.mjs` to check selection, partitioning, failure handling and reuse.
- Run `npm run check` and `npm test` for a complete local run. Use the shared Mac for the full suite.
- A failed shard can be rerun using GitHub's failed-job retry. Each shard reports its test files and elapsed time. The final gate rejects unexpected skipped, failed or cancelled jobs.
- Follow [local native checks](testflight.md#local-native-checks) for native changes. This workflow does not sign, publish or authorize any release. The independent Windows, website and CLI release gates retain their triggers.
