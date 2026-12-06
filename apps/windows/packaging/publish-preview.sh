#!/usr/bin/env bash
set -euo pipefail

tag=$1
artifacts=$2
[[ "$tag" =~ ^windows-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
repo=${GITHUB_REPOSITORY:?}
source_sha=$(git rev-parse HEAD)
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
git merge-base --is-ancestor "$source_sha" origin/main

channel_ref=refs/heads/windows-downloads
channel_parent=$(git ls-remote origin "$channel_ref" | cut -f1)
if [[ -n "$channel_parent" ]]; then
  git fetch --no-tags origin "$channel_ref"
  published_tag=$(git show "$channel_parent:windows-x64.json" | jq -er .tag)
  if [[ "$published_tag" != "$tag" && "$(printf '%s\n' "$tag" "$published_tag" | sort -V | tail -1)" != "$tag" ]]; then
    echo "Windows download already points to $published_tag."
    exit 1
  fi
fi

trusted_digest=$(cut -d ' ' -f1 "$artifacts/SHA256SUMS.txt")
if [[ "$tag" == "${published_tag:-}" ]]; then
  [[ "$(git show "$channel_parent:windows-x64.json" | jq -er .source)" == "$source_sha" ]]
  trusted_digest=$(git show "$channel_parent:windows-x64.json" | jq -er .sha256)
fi
[[ "$trusted_digest" =~ ^[a-f0-9]{64}$ ]]

if ! gh release view "$tag" --repo "$repo" > /dev/null 2>&1; then
  gh release create "$tag" --repo "$repo" --verify-tag --prerelease --latest=false \
    --title "Tormie for Windows ${tag#windows-v} Preview" \
    --notes "Per-user preview installer for Windows 11 x64. Includes the .NET runtime. This preview has no publisher signature. Source commit: $source_sha." \
    "$artifacts/Tormie-Windows-x64-Setup.exe" "$artifacts/SHA256SUMS.txt"
fi

gh release view "$tag" --repo "$repo" --json isDraft,isPrerelease |
  jq -e '.isDraft == false and .isPrerelease == true' > /dev/null

verified=$(mktemp -d)
trap 'rm -rf "$verified"' EXIT
gh release download "$tag" --repo "$repo" --pattern Tormie-Windows-x64-Setup.exe \
  --pattern SHA256SUMS.txt --dir "$verified"
digest=$(sha256sum "$verified/Tormie-Windows-x64-Setup.exe" | cut -d ' ' -f1)
[[ "$digest" == "$trusted_digest" ]]
[[ "$(tr -d '\r' < "$verified/SHA256SUMS.txt")" == "$digest  Tormie-Windows-x64-Setup.exe" ]]
curl -fsSLI --retry 3 --max-time 30 \
  "https://github.com/$repo/releases/download/$tag/Tormie-Windows-x64-Setup.exe" > /dev/null
if [[ "$tag" == "${published_tag:-}" ]]; then
  exit 0
fi

blob=$(jq -nc --arg tag "$tag" --arg sha256 "$digest" --arg source "$source_sha" \
  '{tag: $tag, sha256: $sha256, source: $source}' | git hash-object -w --stdin)
tree=$(printf '100644 blob %s\twindows-x64.json\n' "$blob" | git mktree)
parents=()
if [[ -n "$channel_parent" ]]; then parents=(-p "$channel_parent"); fi
commit=$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit-tree "$tree" "${parents[@]}" -m "Publish Tormie $tag download")
git push origin "$commit:$channel_ref"
