#!/bin/bash
set -euo pipefail
[[ $(id -u) == 0 ]]
cd /opt/getyak-ci
image_file=/opt/getyak-ci/worker-state.ext4
mount_point=/var/lib/getyak-ci/storage
mount_unit=$(systemd-escape --path --suffix=mount "$mount_point")
exec 9<>/run/getyak-ci/worker.lock
flock --nonblock 9
if [[ ! -f $image_file ]]; then
    available=$(df -Pk /opt/getyak-ci | awk 'NR == 2 {print $4}')
    if (( available < 20 * 1024 * 1024 )); then
        echo 'The Aliyun host needs 20 GiB free to reserve the worker disk.' >&2
        exit 1
    fi
    umask 077
    fallocate -l 8G "$image_file.new"
    mkfs.ext4 -q -m 0 -L getyak-ci "$image_file.new"
    mv "$image_file.new" "$image_file"
fi
install -d -m 0711 -o root -g root "$mount_point"
cat >"/etc/systemd/system/$mount_unit" <<UNIT
[Unit]
Description=Bounded disk for the getyak Actions worker

[Mount]
What=$image_file
Where=$mount_point
Type=ext4
Options=loop,noatime,nodev,nosuid

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now "$mount_unit"
mountpoint -q "$mount_point"
install -d -m 0700 -o getyak-ci -g getyak-ci "$mount_point/containers" "$mount_point/tmp"
