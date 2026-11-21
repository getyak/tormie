# Shared Mac heavy-job pilot

GET-600 covers Tormie, Leafhour, and Roamorrow on the shared Mac mini. The local launcher gives their enrolled builds, simulator regressions, and local CI one execution slot. Source changes, lightweight checks, hosted runners, and services retain their existing entry points.

## Local usage

Use the normal `dev-ios-session run` and `dev-external-run` commands from a checkout whose `origin` is one of the three pilot repositories. An installed shim hands these invocations to the common queue. The existing iOS helper still owns device selection and closeout. `agent-qa build <project>` also joins the slot. Existing temporary storage registration, mount checks, and audits continue to run from the external job helper.

Use an explicit project and kind for commands launched outside a checkout, or when starting a full local CI run:

```sh
dev-heavy-run run --project tormie --kind ci --task GET-NNN-ci -- \
  dev-external-run GET-NNN-ci -- python3 /path/to/reviewed/runner_operator.py <arguments>
dev-heavy-run run --project leafhour --kind simulator --task GET-NNN-ui -- \
  dev-external-run GET-NNN-ui -- dev-ios-session run -- <existing test command>
dev-heavy-run run --project roamorrow --kind xcode --task GET-NNN-build -- \
  dev-external-run GET-NNN-build -- dev-ios-session run -- <existing build command>
```

For local Actions CI, enroll the reviewed runner operator before registration and keep it enrolled until runner teardown. A host invocation inside that runner can join its verified ancestor's slot. Its simulator phases still use the existing device lock. Keep the approved private repo, workflow/run identity, and runner guard in place. One queue job should represent one serial workload. Invoke native tools through the managed entry points. A raw tool invocation or independently registered runner can bypass enrollment and breaks the pilot's control over start times. The queue checks for already-running legacy native work and local CI before it will start another job.

The queue reports a wait once per blocker change. `--wait SECONDS` defaults to six hours and `--wait 0` provides a nonblocking check. Exit 75 means the workload was not admitted. The current pause marker, Data free space below 10 GiB, and critical memory pressure are checked after acquiring the slot. The original external tool does its full existing checks again when it is in the command. Waiters contend for the next available slot; submission order is not guaranteed.

## Host installation and rollback

Run the standard host audit, confirm the approved change, and use `python3 install.py install`. The default install waits for an idle host. During a controlled rollover, `python3 install.py install --drain-existing` enrolls new jobs immediately while they wait for detected legacy work. It snapshots the exact active legacy process identities so those jobs can finish their already-admitted work. The installer still requires the queue slot itself to be idle. It keeps byte-exact copies of the original executables in `~/.local/lib/dev-heavy-run/upstream` and atomically switches their entry points. It does not change the simulator lock, edit a runner or restart services. Roll back from an idle slot with `python3 install.py rollback`. The rollback preserves telemetry and restores the original executable bytes. For a historical acceptance probe that hardcodes and pins the original helper, wait for an idle maintenance window, roll back, verify the pinned byte digest, run the historical reproduction, and reinstall after it finishes.

## Evidence

`dev-heavy-run status` shows the current owner and waiting requests. The private JSONL ledger under `~/.local/state/dev-heavy-run` records queue waits, admission, resource observations, declines and command outcomes. Use a shareable task label. The ledger does not include command arguments, environment values or test output. When the current Git origin matches the project, the ledger records its revision. The repeat counter flags repeated named Xcode starts on that revision. Distinct build settings or a retry can still explain a repeat. A process exit is not a release, hosted CI, or product acceptance receipt.

```sh
dev-heavy-run report --since '<pilot start with UTC offset>' --until '<pilot end with UTC offset>'
```

The report uses a half-open time interval. A started job with no recorded finish is visible separately. Evaluate a seven-day window with workload counts, wait and gate results. Cross-check memory interruptions against host ops evidence. Queue data alone cannot establish the cause of an interruption or cover out-of-band builds.
