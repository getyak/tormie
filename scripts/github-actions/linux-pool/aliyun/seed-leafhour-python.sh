#!/bin/bash
set -euo pipefail
[[ $(id -u) == 0 ]]
cd /opt/getyak-ci
exec 9<>/run/getyak-ci/worker.lock
flock --nonblock 9

version=3.12.16
archive=python-3.12.16-linux-24.04-x64.tar.gz
digest=dec61ed20cd3e71143f1642ef9966945dea8ae4f3e96b306205a710da4f2191a
printf '%s  %s\n' "$digest" "$archive" | sha256sum --strict --check
test ! -e tool-cache/Python
stage=$(mktemp -d /opt/getyak-ci/.python-stage.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
chmod 0755 "$stage"
target="$stage/Python/$version/x64"
install -d -m 0755 "$target"
tar --no-same-owner -xf "$archive" -C "$target"
test -x "$target/bin/python3.12"
ln -s ./bin/python3.12 "$target/python"
ln -s python3.12 "$target/bin/python"
ln -s python3.12 "$target/bin/python312"

# Check the cached binary and pip inside the same Ubuntu worker image before
# exposing the completion marker to actions/setup-python.
image=$(cat image.id)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
storage=/var/lib/getyak-ci/storage
runtime=/run/getyak-ci
/usr/sbin/runuser -u getyak-ci -- env XDG_RUNTIME_DIR="$runtime" TMPDIR="$storage/tmp" \
    /usr/bin/podman --cgroup-manager=cgroupfs --root "$storage/containers" \
    --runroot "$runtime/storage" --storage-driver overlay \
    --storage-opt overlay.mount_program=/usr/bin/fuse-overlayfs \
    run --rm --pull=never --runtime=crun --cgroups=disabled --network none \
    --cap-drop=all --security-opt=no-new-privileges \
    --volume "$stage/Python:/opt/getyak-python:ro" "$image" bash -ec '
        root=/opt/getyak-python/3.12.16/x64
        # The setup-python action adds the installation lib directory.
        export LD_LIBRARY_PATH="$root/lib"
        python="$root/bin/python"
        "$python" -c "import ssl, venv, sys; assert sys.version_info[:3] == (3, 12, 16)"
        "$python" -m pip --version
    '
install -m 0644 /dev/null "$target.complete"
mv "$stage/Python" tool-cache/Python
