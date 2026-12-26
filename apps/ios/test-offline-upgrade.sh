#!/bin/bash
# Run through the usual native test session with the prior local commit as $1.
set -euo pipefail
cd "$(dirname "$0")"
revision="$(git rev-parse --verify --end-of-options "${1:?Pass the earlier iPhone commit}^{commit}")"
work="$(mktemp -d "${DEV_ARTIFACT_DIR:-${TMPDIR:?}}/offline-upgrade.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
sources=(InterfaceLanguage.swift InterfaceCatalog.swift LiveCore.swift ChatMedia.swift ServiceClient.swift MediaPreviewCore.swift)
mkdir "$work/previous"
for source in "${sources[@]}"; do
  git show "$revision:apps/ios/$source" > "$work/previous/$source"
done
echo "S-06 writer: $revision"
harness="$PWD/Tests/OfflineUpgradeTests.swift"
(
  cd "$work/previous"
  xcrun swiftc -D PREVIOUS_CLIENT -whole-module-optimization "${sources[@]}" "$harness" -o "$work/write-outbox"
)
"$work/write-outbox" "$work/synthetic"
echo "S-06 reader: $(git rev-parse HEAD)"
xcrun swiftc -whole-module-optimization "${sources[@]}" "$harness" -o "$work/read-outbox"
"$work/read-outbox" "$work/synthetic"
