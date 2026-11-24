# GetYak Linux CI workers

The pool handles the existing Linux checks in Tormie, Leafhour and Roamorrow. Repository variable `GETYAK_LINUX_CI` accepts an exact reviewed PR head SHA for commissioning and `enabled` for ordinary same-repository PR and main runs. Delete the variable to restore the normal hosted route. Existing runs retain their original workflow definition.

Use the existing external-storage admission and host audit. Install a checksum-verified Lima 2.3 release in the pool directory and create a stopped Ubuntu base from `ubuntu-ci.yaml`. Each job starts a separate clone with host filesystem sharing, loopback access and SSH-agent forwarding disabled. For the Leafhour x64 path, build `Dockerfile.amd64` with `--platform linux/amd64` in the base guest and tag it `getyak-ci-amd64:ubuntu24`. It mounts the guest Docker socket and same-path workspace inside that VM. It uses a separate non-root account in the x64 container. Store official runner archives and the corresponding repository Actions runner-download API data under `packages/` in the registered pool directory.

```sh
python3 scripts/github-actions/linux-pool/pool.py \
  --pool /path/to/registered-external-pool \
  --lima-alias /path/to/short-external-vm-root \
  --repo tormie
```

One-shot service picks the oldest eligible queued Linux job. A persistent service uses `--watch` and the shared Mac heavy-job queue. The GitHub job label binds its run, attempt and slot. A pre-job hook checks the event against the approved repository and head. Registration credentials stay out of the worktree and the guest VM is discarded after the job. Retain the external listener log and verify the original GitHub job before rolling each repository out. Do not use this worker for public repositories, releases or job definitions outside the scope in `pool.py`.
