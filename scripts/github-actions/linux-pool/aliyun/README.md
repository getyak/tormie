# Aliyun Linux runner pilot

This worker accepts one reviewed Roamorrow secret-scanning job at a time. The
Mac controller checks the PR and GitHub run before sending any registration
token. The Ubuntu x64 container repeats the identity check before checkout. The
runner uses an exclusive job label and GitHub removes it after the job.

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
rules, then `launch.sh import` and `launch.sh build`. Run
`launch.sh identify` and write the resulting `sha256:...` image ID to a
root-owned `/opt/getyak-ci/image.id`. The probe and runner start that ID.
After a reboot, rerun the setup before using the worker.

Before the canary, call `launch.sh probe` with reachable host-local and
Tailnet endpoints to check that the container cannot reach them. Confirm the
deny counters advance under the dedicated account. The transient job unit
limits the whole process tree to 1050 MiB, 1.5 CPU cores and 224 tasks.

Set `GETYAK_LINUX_CI` to the approved PR head and rerun the Secret Scanning
workflow. From the Mac controller, pass the PR number, run ID, attempt,
job ID, head, base and merge SHA to `pilot.py`. It verifies the test result,
removes the owned job container and verifies the runner registration is gone.

A production rollout on this shared host needs bounded worker disk storage,
validation for every job type and an unattended dispatcher. This pilot keeps
manual approval tied to a specific PR revision.
