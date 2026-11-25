# GetYak Linux CI workers

Use the pool for individual Linux checks in Tormie, Leafhour and Roamorrow. Set `GETYAK_LINUX_CI` to the exact reviewed PR head SHA to run a pilot. Tormie's separate `GETYAK_LINUX_CI_MAIN` switch is reserved for its main-only Aliyun controller. Leafhour and Roamorrow require further validation before enabling routing for the whole repository. Remove the applicable variable to restore hosted routing on new runs. In-flight jobs keep the labels already assigned to them.

Use the existing external-storage admission and host audit. Install a checksum-verified Lima 2.3 release in the pool directory and create a stopped Ubuntu base from `ubuntu-ci.yaml`. Each job starts a separate clone with host filesystem sharing, loopback access and SSH-agent forwarding disabled. For the Leafhour x64 path, build `Dockerfile.amd64` with `--platform linux/amd64` in the base guest and tag it `getyak-ci-amd64:ubuntu24`. It mounts the guest Docker socket and same-path workspace inside that VM. It uses a separate non-root account in the x64 container. Store official runner archives and the corresponding repository Actions runner-download API data under `packages/` in the registered pool directory.

```sh
python3 scripts/github-actions/linux-pool/pool.py \
  --pool /path/to/registered-external-pool \
  --lima-alias /path/to/short-external-vm-root \
  --repo tormie
```

Use explicit selection of the reviewed run, attempt and job during the pilot. The Mac pool uses the shared heavy-job queue. The GitHub job label binds its run, attempt and slot. A pre-job hook checks the event against the approved repository and head. Registration credentials stay out of the worktree and the guest VM is discarded after the job. Retain the external listener log and verify the original GitHub job before rolling each repository out. Keep Mac pool PR execution under explicit approval until merge-SHA admission and LAN and Tailnet isolation are verified. Public repositories and release jobs are outside the scope of the pool.

The Roamorrow Go and PostGIS jobs enable Google's Docker Hub cache in their disposable VM's Docker daemon. The workflows still use the original pinned image digests. The mirror configuration is discarded with those VMs.
