#!/bin/bash
set -euo pipefail
[[ $(id -un) == getyak-ci ]]
export XDG_RUNTIME_DIR=/run/getyak-ci
cd /var/lib/getyak-ci
podman=(/usr/bin/podman --cgroup-manager=cgroupfs)
network=slirp4netns:allow_host_loopback=false,enable_ipv6=false
image=localhost/getyak-ci:ubuntu24-x64
if [[ $1 == probe || $1 == job ]]; then
    image=$(cat /opt/getyak-ci/image.id)
    [[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
fi
case "$1" in
    identify)
        exec "${podman[@]}" image inspect --format '{{.Id}}' "$image"
        ;;
    import)
        exec "${podman[@]}" import /opt/getyak-ci/ubuntu-noble-x64-rootfs.tar.gz \
            localhost/getyak-ci:noble-8e8df94085bf
        ;;
    build)
        exec "${podman[@]}" build --network "$network" --pull=never \
            --volume /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem:/run/bootstrap-ca.pem:ro \
            --tag "$image" /opt/getyak-ci
        ;;
    cleanup)
        "${podman[@]}" rm --force --ignore "$2" >/dev/null
        test -z "$("${podman[@]}" ps -aq --filter "name=^$2$")"
        ;;
    probe)
        exec "${podman[@]}" run --rm --pull=never \
            --runtime=crun --cgroups=disabled --network "$network" --cap-drop=all --security-opt=no-new-privileges "$image" bash -ec '
                test "$(id -un)" = runner
                test "$(uname -m)" = x86_64
                test ! -e /run/docker.sock
                test ! -e /run/secrets
                test ! -e /root/.ssh
                test -z "${SSH_AUTH_SOCK:-}"
                curl -fSs --max-time 15 https://api.github.com/meta >/dev/null
                python3 -c "
import socket
import sys
for endpoint in sys.argv[1:]:
    host, port = endpoint.rsplit(\":\", 1)
    try:
        connection = socket.create_connection((host, int(port)), timeout=3)
    except OSError:
        continue
    connection.close()
    sys.exit(f\"Unexpected connection to {endpoint}\")
" "$@"
                echo "Ubuntu x64, GitHub HTTPS, and network isolation probes passed."
            ' bash "${@:2}"
        ;;
    job)
        name=$4
        trap '"${podman[@]}" rm --force --ignore "$name" >/dev/null' EXIT
        "${podman[@]}" run --rm -i --name "$name" --pull=never \
            --runtime=crun --cgroups=disabled --network "$network" --cap-drop=all --security-opt=no-new-privileges "$image" bash -ec '
                IFS= read -r policy
                umask 077
                printf "%s\n" "$policy" > /opt/gha-task/policy.json
                exec bash /opt/gha-task/run.sh "$@"
            ' bash "${@:2}"
        ;;
    *) exit 2 ;;
esac
