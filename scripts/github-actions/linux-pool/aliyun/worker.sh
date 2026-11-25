#!/bin/bash
set -euo pipefail
[[ $(id -un) == getyak-ci ]]
export XDG_RUNTIME_DIR=/run/getyak-ci
cd /var/lib/getyak-ci
old_podman=(/usr/bin/podman --cgroup-manager=cgroupfs)
storage=/var/lib/getyak-ci/storage
export TMPDIR=$storage/tmp
podman=("${old_podman[@]}" --root "$storage/containers" --runroot "$XDG_RUNTIME_DIR/storage"
        --storage-driver overlay --storage-opt overlay.mount_program=/usr/bin/fuse-overlayfs)
network=slirp4netns:allow_host_loopback=false,enable_ipv6=false
image=localhost/getyak-ci:ubuntu24-x64
browser_image=localhost/getyak-ci:chromium1248-webkit2370-x64
tool_cache=/opt/getyak-ci/tool-cache
browser_cache=$storage/chromium-cache
if [[ $1 == probe-browser || ( $1 == job && $2 == getyak/tormie ) ]]; then
    image=$(cat /opt/getyak-ci/chromium-image.id)
elif [[ $1 == probe || $1 == job ]]; then
    image=$(cat /opt/getyak-ci/image.id)
fi
if [[ $1 == probe* || $1 == job ]]; then
    [[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
fi
case "$1" in
    migrate)
        pinned=$(cat /opt/getyak-ci/image.id)
        [[ $pinned =~ ^sha256:[a-f0-9]{64}$ ]]
        if ! "${podman[@]}" image exists "$pinned"; then
            "${old_podman[@]}" save --format oci-archive "$pinned" | "${podman[@]}" load
        fi
        "${podman[@]}" tag "$pinned" "$image"
        ;;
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
    build-browser)
        base=$("${podman[@]}" image inspect --format '{{.Id}}' "$image")
        [[ sha256:${base#sha256:} == "$(cat /opt/getyak-ci/image.id)" ]]
        exec "${podman[@]}" build --network "$network" --pull=never \
            --file /opt/getyak-ci/Containerfile.chromium --tag "$browser_image" /opt/getyak-ci
        ;;
    identify-browser)
        exec "${podman[@]}" image inspect --format '{{.Id}}' "$browser_image"
        ;;
    probe-browser)
        exec "${podman[@]}" run --rm --pull=never --runtime=crun --cgroups=disabled \
            --network none --cap-drop=all --security-opt=no-new-privileges \
            --volume "$browser_cache:/opt/getyak-browsers:ro" "$image" \
            bash -ec '
                /opt/getyak-browsers/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell --version
                /opt/getyak-browsers/webkit-2370/pw_run.sh --headless --version
            '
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
        case "$2" in
            getyak/roamorrow)
                if [[ $3 == *-schema-parity ]]; then
                    test -x "$tool_cache/node/22.23.5/x64/bin/node"
                    options=(--volume "$tool_cache:/opt/getyak-tools:ro"
                             --env PNPM_CONFIG_NETWORK_CONCURRENCY=8
                             --env PNPM_CONFIG_FETCH_TIMEOUT=180000)
                else
                    cache=/opt/getyak-ci/gitleaks_8.30.1_linux_x64.tar.gz
                    digest=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
                    printf '%s  %s\n' "$digest" "$cache" | sha256sum --check --status
                    options=(--volume "$cache:/opt/gha-cache/${cache##*/}:ro")
                fi
                ;;
            getyak/leafhour)
                test -x "$tool_cache/node/22.23.5/x64/bin/node"
                test -x "$tool_cache/go/1.25.14/x64/bin/go"
                options=(--volume "$tool_cache:/opt/getyak-tools:ro" --env GOFLAGS=-p=2)
                ;;
            getyak/tormie)
                test -x "$tool_cache/node/22.23.5/x64/bin/node"
                for browser in chromium-1248 chromium_headless_shell-1248 ffmpeg-1013 webkit-2370; do
                    test -f "$browser_cache/$browser/INSTALLATION_COMPLETE"
                done
                options=(--volume "$tool_cache:/opt/getyak-tools:ro"
                         --volume "$browser_cache:/opt/getyak-browsers:ro"
                         --env PLAYWRIGHT_BROWSERS_PATH=/opt/getyak-browsers
                         --env TORMIE_LOCAL_CI_USE_INSTALLED_CHROMIUM=1)
                # A controller may stage the approved shallow Git source for
                # one exact label when HTTPS fetch from this worker is unstable.
                source_mirror="/opt/getyak-ci/tormie-source/$3/source.git"
                if [[ -d "$source_mirror" ]]; then
                    [[ -f "$source_mirror/refs/heads/ci" && -f "$source_mirror/ci-system.conf" && ! -L "$source_mirror" ]]
                    options+=(--volume "$source_mirror:/opt/getyak-source.git:ro"
                              --env GIT_CONFIG_COUNT=2
                              --env GIT_CONFIG_KEY_0=url.file:///opt/getyak-source.git.insteadOf
                              --env GIT_CONFIG_VALUE_0=https://github.com/getyak/tormie
                              --env GIT_CONFIG_KEY_1=protocol.file.allow
                              --env GIT_CONFIG_VALUE_1=always
                              --env GIT_CONFIG_SYSTEM=/opt/getyak-source.git/ci-system.conf)
                fi
                ;;
            *) exit 2 ;;
        esac
        name=$4
        trap '"${podman[@]}" rm --force --ignore "$name" >/dev/null' EXIT
        "${podman[@]}" run --rm -i --init --name "$name" --pull=never \
            --runtime=crun --cgroups=disabled --network "$network" --cap-drop=all \
            --security-opt=no-new-privileges \
            --volume /opt/getyak-ci/job-guard.py:/opt/gha-task/job-guard.py:ro \
            "${options[@]}" "$image" bash -ec '
                IFS= read -r policy
                umask 077
                printf "%s\n" "$policy" > /opt/gha-task/policy.json
                exec setsid --fork --wait bash /opt/gha-task/run.sh "$@"
            ' bash "${@:2}"
        ;;
    *) exit 2 ;;
esac
