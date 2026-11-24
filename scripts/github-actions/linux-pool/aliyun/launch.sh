#!/bin/bash
set -euo pipefail
case "$1" in
    job|cleanup)
        name=${!#}
        [[ $name =~ ^getyak-aliyun-[a-f0-9]{12}$ ]]
        ;;
esac
if [[ $1 == cleanup ]]; then
    if [[ $(systemctl show getyak-ci-worker -p Description --value) == "$name" ]]; then
        systemctl stop getyak-ci-worker
    fi
    exec systemd-run --quiet --pipe --wait --collect --unit="$name-cleanup" \
        --uid=getyak-ci -p TasksMax=40 -p RuntimeMaxSec=30s \
        /opt/getyak-ci/worker.sh cleanup "$name"
fi
description="getyak-ci-$1"
if [[ $1 == job ]]; then
    [[ $# == 4 && $2 == getyak/roamorrow && $3 =~ ^getyak-linux-[0-9]+-[0-9]+-gitleaks$ ]]
    description=$name
fi
[[ $(nft --stateless list table inet getyak_ci | sha256sum | cut -d' ' -f1) == "$(cat /opt/getyak-ci/egress.sha256)" ]]
[[ $(awk '$1 == "memory" {print $4}' /proc/cgroups) == 1 ]]
case "$1" in
    import|build|identify|probe|job) ;;
    *) exit 2 ;;
esac
available=$(awk '$1 == "MemAvailable:" {print $2}' /proc/meminfo)
if (( available < 1179648 )); then
    echo 'Aliyun has less than 1152 MiB available for an isolated CI job.' >&2
    exit 1
fi
exec systemd-run --quiet --pipe --wait --collect --unit=getyak-ci-worker --description="$description" \
    --uid=getyak-ci -p MemoryAccounting=yes -p MemoryLimit=1050M \
    -p CPUQuota=150% -p TasksMax=224 -p RuntimeMaxSec=45min \
    /opt/getyak-ci/worker.sh "$@"
