#!/bin/bash
set -euo pipefail
[[ $(id -u) == 0 ]]
test -x /usr/bin/podman
if ! id getyak-ci >/dev/null 2>&1; then
    useradd --user-group --home-dir /var/lib/getyak-ci --create-home --shell /sbin/nologin getyak-ci
fi
uid=$(id -u getyak-ci)
awk -F: '$1 == "getyak-ci" && $3 >= 65536 { found=1 } END { exit !found }' /etc/subuid
awk -F: '$1 == "getyak-ci" && $3 >= 65536 { found=1 } END { exit !found }' /etc/subgid
install -d -m 0700 -o getyak-ci -g getyak-ci /var/lib/getyak-ci /run/getyak-ci
if [[ ! -e /run/getyak-ci/worker.lock ]]; then
    install -m 0600 -o getyak-ci -g getyak-ci /dev/null /run/getyak-ci/worker.lock
fi
install -d -m 0755 -o root -g root /opt/getyak-ci
install -d -m 0700 -o getyak-ci -g getyak-ci /var/lib/getyak-ci/.config/containers
install -m 0600 -o getyak-ci -g getyak-ci /dev/null /var/lib/getyak-ci/.config/containers/mounts.conf
checksum=/opt/getyak-ci/egress.sha256
if nft list table inet getyak_ci >/dev/null 2>&1; then
    test -s "$checksum"
else
    nft -f - <<RULES
table inet getyak_ci {
  chain egress {
    type filter hook output priority -10; policy accept;
    meta skuid $uid ip daddr { 100.100.2.136, 100.100.2.138 } udp dport 53 accept
    meta skuid $uid ip daddr { 100.100.2.136, 100.100.2.138 } tcp dport 53 accept
    meta skuid $uid fib daddr type local counter reject
    meta skuid $uid ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4 } counter reject
    meta skuid $uid ip protocol tcp tcp dport != {80, 443} counter reject
    meta skuid $uid ip protocol != tcp counter reject
    meta nfproto ipv6 meta skuid $uid counter reject
  }
}
RULES
fi
actual=$(nft --stateless list table inet getyak_ci | sha256sum | cut -d' ' -f1)
if [[ -f $checksum ]]; then
    [[ $actual == "$(cat "$checksum")" ]]
else
    umask 022
    printf '%s\n' "$actual" >"$checksum"
fi
