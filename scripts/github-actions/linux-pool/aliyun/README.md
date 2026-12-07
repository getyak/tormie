# Aliyun Linux runner pilot

This worker accepts one job at a time. The pilot covers Roamorrow secret scans
and schema parity, Leafhour CI planning, catalog, release contracts and the aggregate gate,
and Tormie service and Web checks. The Mac controller verifies the GitHub run
before sending a registration token. The Ubuntu x64 container repeats the
identity check before checkout. Each registration uses a job-specific label
and is removed after the job.

The Aliyun host needs Podman, crun, slirp4netns and fuse-overlayfs from its signed
distribution repositories. Deploy the root-owned files in this directory to
`/opt/getyak-ci` and stage `guest-runner.sh` as `run.sh`, alongside
`job-guard.py` and `pre-job.sh`. Stage the GitHub Actions Linux x64 runner
as `runner.tar.gz` after checking the GitHub runner release checksum.

Stage the Ubuntu 24.04 x64 root filesystem as `ubuntu-noble-x64-rootfs.tar.gz`.
It is the Ubuntu image layer
`sha256:8e8df94085bf9af8de500d2042195f1819a4c381b7f3be2a6b920cab65039050`
from x64 manifest
`sha256:9a04f13b3f80ef056361e30868593b1cfd2279fe19e4081cb93a90bf56819d6a`.
Check the staged checksum before importing.

On the host, run `setup.sh` to initialize the dedicated account and egress
rules. Enable `getyak-ci-network.service` to reapply the rules after reboot.
Run `storage.sh` to reserve and mount the worker's 8 GiB filesystem before
running `launch.sh import` and `launch.sh build`. Run
`launch.sh identify` and write the resulting `sha256:...` image ID to a
root-owned `/opt/getyak-ci/image.id`. The probe and runner start that ID.
For an existing pilot image, `launch.sh migrate` copies its pinned ID
into the bounded store. The launcher fails if the store is unmounted.

Before the canary, call `launch.sh probe` with reachable host-local and
Tailnet endpoints to check that the container cannot reach them. Confirm the
deny counters advance under the dedicated account. The transient job unit
limits the whole process tree to 1050 MiB and 1.5 CPU cores. It allows up to
224 tasks, or 512 for the Tormie check running both browser engines.

Stage the official `gitleaks_8.30.1_linux_x64.tar.gz` in `/opt/getyak-ci`.
The worker verifies the release checksum before exposing that single public
file read-only to the container. The workflow repeats checksum verification.

For Leafhour planning and Roamorrow schema parity, stage the official Node
v22.23.5 Linux x64 and Go 1.25.14 Linux amd64 archives and run
`seed-leafhour-tools.sh`. It verifies
both release hashes and publishes a read-only runner tool cache. The official
actionlint 1.7.12 Linux amd64 archive can also be placed in that cache.
Leafhour checks its published digest before running it.

For Tormie, run `launch.sh build-browser` to add the Ubuntu dependencies
for Playwright 1.64.1 and the FFmpeg executable for voice tests. Pin `launch.sh identify-browser` in
`/opt/getyak-ci/chromium-image.id`. Stage the matching Linux x64 Chromium,
headless shell, WebKit and FFmpeg releases in the bounded store's `chromium-cache`.
Their directories must contain the completion markers from Playwright. Run
`launch.sh probe-browser` to check runtime libraries before the GitHub job.

Set `GETYAK_LINUX_CI` to the approved PR head and rerun the corresponding
workflow. From the Mac controller, pass the PR number, run ID, attempt,
job ID, head, base and merge SHA to `pilot.py`. It verifies the test result,
removes the owned job container and verifies the runner registration is gone.

Run the Tormie controller under a local login with GitHub and Tailscale
access. Keep `GETYAK_LINUX_CI_MAIN=enabled` for the current `main` check.
Use `GETYAK_LINUX_CI=enabled` to route private, same-repository PR checks to
disposable workers after the controller is installed. An exact head in
`GETYAK_LINUX_CI` enables a one-PR trial.

The controller verifies each queued PR against the current open PR and its
merge commit. If the PR changes the check workflow, review it and write its
exact head to the mode-0600 `approved-pr-head` file beside the installed
controller. Repository variables only select the route. Remove the local
approval after the run. A job already queued for a
self-hosted label needs an available controller and does not change its label
when a variable is changed. Push a new revision to supersede a stale PR run.

Leafhour and Roamorrow continue to use the manual pilot for the selected
jobs until their remaining job types have been verified.
