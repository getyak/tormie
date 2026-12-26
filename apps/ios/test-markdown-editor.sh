#!/bin/sh
set -eu
cd "$(dirname "$0")"
[ "$#" -eq 1 ] || { echo 'Usage: test-markdown-editor.sh <booted-simulator-UDID>' >&2; exit 1; }
TORMIE_WRITING_TMP="$(mktemp -d)"
trap 'rm -rf "$TORMIE_WRITING_TMP"' EXIT INT TERM
TORMIE_WRITING_ARCH="${TORMIE_SIMULATOR_ARCH:-$(uname -m)}"
xcrun --sdk iphonesimulator swiftc -parse-as-library \
  -target "$TORMIE_WRITING_ARCH-apple-ios26.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  InterfaceLanguage.swift InterfaceCatalog.swift ChatMarkdown.swift RecordTags.swift MarkdownEditor.swift \
  Tests/MarkdownEditorTests.swift -o "$TORMIE_WRITING_TMP/writing-tests"
codesign --force --sign - "$TORMIE_WRITING_TMP/writing-tests"
xcrun simctl spawn "$1" "$TORMIE_WRITING_TMP/writing-tests"
