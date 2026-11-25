#!/bin/bash
set -euo pipefail
case "$1" in
    job|cleanup)
        name=${!#}
        [[ $name =~ ^getyak-aliyun-[a-f0-9]{12}$ ]]
        ;;
esac
if [[ $1 == cleanup ]]; then
    unit="getyak-ci-worker-$name.service"
    if [[ $(systemctl show "$unit" -p LoadState --value) != not-found ]]; then
        systemctl stop "$unit"
    fi
    exec systemd-run --quiet --pipe --wait --collect --unit="$name-cleanup" \
        --uid=getyak-ci -p TasksMax=40 -p RuntimeMaxSec=30s \
        /opt/getyak-ci/worker.sh cleanup "$name"
fi
unit=getyak-ci-worker
description="getyak-ci-$1"
task_limit=224
if [[ $1 == job ]]; then
    [[ $# == 4 && $3 =~ ^getyak-linux-[0-9]+-[0-9]+-([a-z-]+)$ ]]
    case "$2:${BASH_REMATCH[1]}" in
        getyak/roamorrow:gitleaks|getyak/roamorrow:schema-parity|getyak/leafhour:changes|getyak/leafhour:catalog-sources|getyak/leafhour:ios-release-contracts|getyak/leafhour:gate|getyak/tormie:check) ;;
        *) exit 2 ;;
    esac
    unit="getyak-ci-worker-$name"
    description=$name
    if [[ $2 == getyak/tormie ]]; then
        task_limit=512
    fi
fi
[[ $(nft --stateless list table inet getyak_ci | sha256sum | cut -d' ' -f1) == "$(cat /opt/getyak-ci/egress.sha256)" ]]
[[ $(awk '$1 == "memory" {print $4}' /proc/cgroups) == 1 ]]
case "$1" in
    import|build|identify|migrate|probe|build-browser|identify-browser|probe-browser|job) ;;
    *) exit 2 ;;
esac
storage=/var/lib/getyak-ci/storage
read -r device filesystem options < <(findmnt --noheadings --mountpoint "$storage" -o SOURCE,FSTYPE,OPTIONS)
[[ $device =~ ^/dev/loop[0-9]+$ && $filesystem == ext4 ]]
[[ ,$options, == *,nodev,* && ,$options, == *,nosuid,* ]]
[[ $(losetup --noheadings --output BACK-FILE "$device") == /opt/getyak-ci/worker-state.ext4 ]]
if (( $(df -Pk "$storage" | awk 'NR == 2 {print $4}') < 1024 * 1024 )); then
    echo 'The bounded worker disk has less than 1 GiB free.' >&2
    exit 1
fi
[[ $(awk '$1 == "SwapTotal:" {print $2}' /proc/meminfo) == 0 ]]
available=$(awk '$1 == "MemAvailable:" {print $2}' /proc/meminfo)
if (( available < 1179648 )); then
    echo 'Aliyun has less than 1152 MiB available for an isolated CI job.' >&2
    exit 1
fi
exec systemd-run --quiet --pipe --wait --collect --unit="$unit" --description="$description" \
    --uid=getyak-ci -p MemoryAccounting=yes -p MemoryLimit=1050M \
    -p CPUQuota=150% -p TasksMax="$task_limit" -p RuntimeMaxSec=45min \
    /usr/bin/flock --nonblock /run/getyak-ci/worker.lock /opt/getyak-ci/worker.sh "$@"
