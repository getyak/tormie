#!/bin/bash
set -euo pipefail

usage() {
  printf 'Usage: %s <booted-simulator-UDID> [--performance|--composer|--memory]\n' "$0"
  printf 'Default: five functional tests. --composer: typing, emoji and attachment flow only.\n'
  printf '%s\n' '--performance: only the five-iteration scrolling test.'
  printf '%s\n' '--memory: add, verify and forget a personal memory in Library.'
  printf 'Uses a disposable 5000-note synthetic service on loopback port 4197; AI is disabled.\n'
}
if [[ $# -lt 1 || $# -gt 2 ]]; then usage >&2; exit 2; fi
simulator_udid="$1"
mode="${2:-functional}"
if [[ "$mode" != functional && "$mode" != --performance && "$mode" != --composer && "$mode" != --memory ]]; then usage >&2; exit 2; fi
if [[ ! "$simulator_udid" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]; then
  printf 'Pass the UDID of an already booted disposable iOS simulator.\n' >&2
  exit 2
fi

ios_dir="$(cd "$(dirname "$0")" && pwd)"
repo_dir="$(cd "$ios_dir/../.." && pwd)"
for tool in node xcodegen xcrun xcodebuild lsof; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    printf 'Required tool is missing: %s\n' "$tool" >&2
    exit 1
  fi
done
if lsof -nP -iTCP:4197 -sTCP:LISTEN >/dev/null 2>&1; then
  printf 'Port 4197 is already in use. No process was stopped or changed.\n' >&2
  exit 1
fi
xcrun simctl list devices booted --json | node -e '
const fs = require("node:fs");
const id = process.argv[1].toLowerCase();
const devices = Object.values(JSON.parse(fs.readFileSync(0, "utf8")).devices).flat();
if (!devices.some(device => device.udid.toLowerCase() === id && device.state === "Booted")) {
  console.error("The requested simulator is not booted; no simulator was started or erased.");
  process.exit(1);
}' "$simulator_udid"

mkdir -p "$repo_dir/.local/interaction-ui"
run_dir="$(mktemp -d "$repo_dir/.local/interaction-ui/run.XXXXXX")"
ready_file="$run_dir/fixture-ready.json"
service_pid=""
cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if [[ -n "$service_pid" ]]; then
    # This PID is the direct child launched below, never a process found by port.
    if [[ "$(ps -o ppid= -p "$service_pid" 2>/dev/null | tr -d ' ' || true)" == "$$" ]]; then
      kill -TERM "$service_pid" 2>/dev/null || true
    fi
    wait "$service_pid" 2>/dev/null || true
  fi
  printf 'UI evidence: %s\n' "$run_dir"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# No personal service origin, token, provider credential or environment file is
# inherited by the fixture. Its own process creates and removes one temp DB.
env -i PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" TORMIE_AI_PROVIDER=none \
  "$(command -v node)" "$ios_dir/Tests/seed-interaction-fixture.mjs" "$ready_file" \
  >"$run_dir/fixture.log" 2>&1 &
service_pid=$!
for ((attempt = 0; attempt < 120; attempt++)); do
  if ! kill -0 "$service_pid" 2>/dev/null; then
    cat "$run_dir/fixture.log" >&2
    exit 1
  fi
  if [[ -f "$ready_file" ]]; then break; fi
  sleep 0.5
done
if [[ ! -f "$ready_file" ]]; then
  printf 'Synthetic fixture did not become ready within 60 seconds.\n' >&2
  exit 1
fi

xcodegen --spec "$ios_dir/Tests/InteractionUI/project.yml" --project "$run_dir" --quiet
test_app="${TORMIE_UI_APP:-$ios_dir/build/Tormie.app}"
if [[ -z "${TORMIE_UI_APP:-}" ]]; then
  TORMIE_BUNDLE_IDENTIFIER=com.tormie.prototype bash "$ios_dir/build.sh"
fi
if [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$test_app/Info.plist")" != com.tormie.prototype ]]; then
  printf 'The UI runner requires the separate com.tormie.prototype app.\n' >&2
  exit 1
fi
xcrun simctl install "$simulator_udid" "$test_app"
# This runner is for a disposable synthetic simulator. Preflight its photo
# permission so a leftover system prompt cannot intercept paging/typing tests.
# First-permission behavior is a separate acceptance flow.
xcrun simctl privacy "$simulator_udid" grant photos com.tormie.prototype

test_args=()
if [[ "$mode" == --performance ]]; then
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testScrollingPerformance)
elif [[ "$mode" == --memory ]]; then
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testLibraryMemory)
elif [[ "$mode" == --composer ]]; then
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testPagingAndComposerDuringSync)
else
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testInterfaceLanguageSwitchAndUndo)
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testReadingAndInteractivePaging)
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testWorkspaceMenuDestinations)
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testAgentSpaceAndAccountSettingsRemainDistinct)
  test_args+=(-only-testing:TormieInteractionUITests/WorkspaceInteractionUITests/testPagingAndComposerDuringSync)
fi
derived_data="${TORMIE_UI_DERIVED_DATA:-$run_dir/DerivedData}"
xcodebuild test \
  -project "$run_dir/TormieInteractionUI.xcodeproj" -scheme TormieInteractionUI \
  -destination "platform=iOS Simulator,id=$simulator_udid" \
  -derivedDataPath "$derived_data" -resultBundlePath "$run_dir/InteractionUI.xcresult" \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO "${test_args[@]}" \
  2>&1 | tee "$run_dir/xcodebuild.log"
