# Temporary CI on the shared Mac

The ordinary service/Web and native workflows still select GitHub-hosted workers. A repository administrator can temporarily route a single reviewed, same-repository private PR to dedicated one-job runners when hosted execution is unavailable. This executes real GitHub Actions jobs; no check result is written manually. A macOS service/Web result is macOS evidence, not an Ubuntu result.

## Service and Web operator

On an Apple Silicon host with the shared Mac pilot tools installed, run this from a trusted checkout of the operator. Review the exact same-repository PR head, current main base, test-merge tree, and workflow before opening a runner. Obtain the three full SHAs from GitHub's PR and test merge ref. Select the failed service/Web run for that head and confirm its job was blocked by the budget before running any step. The reviewed run must already contain the per-PR route in its workflow. For older runs, update the PR against main after the route lands or use the existing manual route below.

```sh
dev-heavy-run run --project tormie --kind ci --task GET-419-check -- \
  dev-external-run GET-419-check -- python3 scripts/github-actions/run_temporary_check.py \
    --pr <number> --run <run-id> --head <head-sha> --base <base-sha> \
    --workflow-sha <test-merge-sha>
```

The operator creates `TORMIE_LOCAL_CHECK_ROUTE_PR_<number>` with an exact PR/head/base key and a random one-job label. GitHub creates that variable atomically. Other operators and the legacy route map keep their entries. The independent pre-job guard binds the chosen run, attempt, test merge SHA and job identifier before checkout. The standard check verifies the PR head checkout and runs its normal tests. The temporary worker processes one job and uses a fresh working directory and an allowlisted environment. The Mac login home is required for the synthetic Keychain test. The operator disables inherited Git and npm user configuration and gives the job the usual file creation mask inside its private workspace.

Pass `--runner-archive /absolute/path/to/official-package.tar.gz` to reuse a cached download. The operator verifies it against the repository runner API checksum before extracting it and leaves the original archive in place. If the external launcher times out auditing a large registry, finish `dev-storage-guard audit`, reserve the same heavy queue slot, recheck resources and the private volume, and use a freshly registered `dev-storage-guard new-artifact` directory as `DEV_ARTIFACT_DIR`.

For a slow network, pass `--cache-dir` pointing at an owner-controlled subdirectory inside a registered external artifact. It holds private Node and npm caches across reviewed runs. Seed it only from trusted tool installations. Install the repository’s Playwright Chromium beforehand for the Mac login user, or point `--browser-cache` at a trusted installation. The workflow launches the selected Chromium and clicks a synthetic button before testing, without updating that installation. The per-PR route allows 30 minutes for the same checks on slower local workers.

The external artifact contains the listener log and `result.json` with the actual GitHub conclusion. Check results come from the workflow itself. A product test failure is reported as a failure. If cleanup was interrupted, use the runner name printed at startup and the exact PR variable name to check GitHub, and remove those resources only after verifying their ownership. The hosting Mac is shared and the guard does not isolate arbitrary code. Use fully reviewed code from the private repository. See [GitHub runner security](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners).

## Existing manual routes

The legacy route requires **all** of `TORMIE_LOCAL_CI_HEAD`, `TORMIE_LOCAL_CI_BASE`, `TORMIE_LOCAL_CI_PR` and the job's JSON label array (`TORMIE_LOCAL_CHECK_RUNNER` or `TORMIE_LOCAL_NATIVE_RUNNER`). Missing metadata, another head/base, a fork or another event keeps the original hosted route. These variables are temporary operating state, not committed credentials.

Service/Web jobs also support concurrent task-owned entries in the optional `TORMIE_LOCAL_CHECK_ROUTES` JSON object. Each exact `PR_NUMBER:HEAD_SHA:BASE_SHA` key maps to a JSON-encoded label array, for example `{"90:FULL_HEAD_SHA:FULL_BASE_SHA":"[\"UNIQUE_ONE_JOB_LABEL\"]"}`. A match retains the private, same-repository PR checks and the independent run/attempt policy below. It takes precedence over the legacy shared route for that exact tuple; other jobs keep their existing selection. The checkout validation takes head/base directly from the PR event. Add and later remove only the owned map entry, preserving other entries and the legacy variables. No persistent runner or manually written check result is implied.

Before registration, independently review the exact source and resolve the two workflow run IDs/attempts from GitHub. Copy `scripts/ci/runner_guard.py` outside the checkout with an owner-private JSON policy containing repository, the exact positive PR number, exact head/base, allowed workflow SHAs and a `runs` map from actual run ID to its attempt and workflow path. A private pre-job hook invokes that fixed copy/policy. The guard rejects other event payloads, PRs, workflows, refs, commits, runs or attempts before checkout/user steps. The runner downloads action packages before this hook; it is **not a machine sandbox**. Use only reviewed trusted source in this private repository.

On the shared Mac pilot, submit the reviewed runner operator to [the heavy-job queue](../scripts/ci/mac-heavy/README.md) **before registration**. Acquire the slot for the full operator lifecycle, including the wait for the Actions job and exact-runner teardown. The example below wraps the operator and keeps its normal external artifact registration. Keep route preparation and trusted source review ahead of this command. Schedule separate one-job operators separately.

```sh
dev-heavy-run run --project tormie --kind ci --task GET-NNN-ci -- \
  dev-external-run GET-NNN-ci -- python3 /path/to/reviewed/runner_operator.py <arguments>
```

Register the current official, checksum-verified runner with `--ephemeral`, `--no-default-labels`, `--disableupdate` and one job-specific random label. Start one runner at a time with a minimal environment, the fixed `ACTIONS_RUNNER_HOOK_JOB_STARTED` hook and no signing/provider/administration credentials. Do not install a service. Each registration processes one job and is automatically removed. Preserve diagnostics outside Git, verify server removal and discard its local registration credentials before another registration.

Self-hosted native checks go through `scripts/ci/shared_native.py`. It verifies the exact checkout and base and allocates a registered artifact. The phone smoke checks, full iPhone UI suite, and Watch UI suite run in serial `dev-ios-session` sessions. The session manager closes task-owned simulator boots and preserves borrowed devices. The checks use the existing device pool, a unique synthetic phone QA bundle and one compiler job. The existing owner-authorized acceptance reason is recorded without deleting the host marker. No real account, ASR input, signing key or release upload is used.

When the shared host is paused, the task-specific authorized reason must be supplied in the temporary `TORMIE_LOCAL_CI_REASON` variable. An empty reason stops native work. This variable is removed with the temporary route. The integrated iPhone suite contains 67 tests, with 63 mandatory passes and at most four explicitly optional live-service skips. Product Eval Case 4 runs separately with its browser-backed cross-client fixture. Watch requires all four cases.

Remote Actions cache/artifact billing is separate from runner compute. The temporary route disables remote npm cache and keeps complete native evidence in the registered owner-private artifact, reporting actual results in the job log. The hosted artifact-upload path is unchanged. Preserve the local evidence before reclaiming completed build products.

After execution, read GitHub's actual runner ID, executed steps and conclusions for the latest reviewed head. Passing local commands alone are insufficient. Remove the task-owned transient variables or map entry and any owned server registration, verify their absence, preserve other tasks' configuration and unique evidence, and reclaim only the task's inactive rebuildable files. A rerun must have a newly verified policy; do not leave an offline runner or permanent fallback enabled. Repository gates and device/provider acceptance remain distinct.

Sources: [GitHub ephemeral runners](https://docs.github.com/en/actions/reference/runners/self-hosted-runners#ephemeral-runners-for-autoscaling), [runner hook implementation](https://github.com/actions/runner/blob/v2.338.2/src/Runner.Worker/JobExtension.cs#L272-L287), [security boundaries](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners), [billing](https://docs.github.com/en/actions/concepts/billing-and-usage).


## Extending to other repositories

Keep the enrollment and evidence contract common, while choosing runners that match each workflow's platform and dependencies. Leafhour's Web workflow needs Linux x64 Vale, native PostgreSQL tools and Docker for Linux AMD64 runtime validation. Roamorrow's Linux jobs use separate PostgreSQL service containers. Validate those jobs in a dedicated Linux x64 guest or host with its own Docker daemon. Start with one private repository and one reviewed job, then prove its existing gate still waits for every selected check before enabling broader routing. Keep native testing in the Mac queue with the managed simulator lock, and validate platform-specific differences before adopting Apple Silicon for jobs written for Intel. Signing and publishing use their dedicated release paths.
