#!/bin/bash
set -euo pipefail
version=2.10.1
digest=1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27
output="${1:?Provide a fresh output directory on the build volume}"
if [[ -e "$output" ]]; then
  echo 'Sparkle output must not already exist.' >&2
  exit 1
fi
temp=$(mktemp -d "${output}.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
curl -fsSL --retry 3 --max-time 180 "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz" -o "$temp/sparkle.tar.xz"
printf '%s  %s\n' "$digest" "$temp/sparkle.tar.xz" | shasum -a 256 -c -
mkdir "$temp/distribution"
tar -xf "$temp/sparkle.tar.xz" -C "$temp/distribution"
test -f "$temp/distribution/Sparkle.framework/Sparkle"
mv "$temp/distribution" "$output"
