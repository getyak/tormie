#!/bin/bash
set -euo pipefail
[[ $(id -u) == 0 ]]
cd /opt/getyak-ci
exec 9<>/run/getyak-ci/worker.lock
flock --nonblock 9
stage=$(mktemp -d /opt/getyak-ci/tool-cache.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
chmod 0755 "$stage"

seed() {
    local tool=$1 version=$2 archive=$3 digest=$4
    local target=$stage/$tool/$version/x64
    printf '%s  %s\n' "$digest" "$archive" | sha256sum --strict --check
    install -d -m 0755 "$target"
    tar --no-same-owner --strip-components=1 -xf "$archive" -C "$target"
    test -x "$target/bin/$tool"
    install -m 0644 /dev/null "$target.complete"
}

seed node 22.23.5 node-v22.23.5-linux-x64.tar.xz \
    cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
seed go 1.25.14 go1.25.14.linux-amd64.tar.gz \
    a21ae5633a269bcd7e90cf767e48225633795e99d831742cbf3397064fee7712
test ! -e /opt/getyak-ci/tool-cache
mv "$stage" /opt/getyak-ci/tool-cache
