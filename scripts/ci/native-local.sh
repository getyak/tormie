#!/usr/bin/env bash
# One suite per guarded session. Use the same clean worktree and artifact for all five.
set -euo pipefail
cd "$(dirname "$0")/../.."
suite=${1:-}
profile=primary
case "$suite" in
  contracts|acceptance|workspace|cross-client) ;;
  watch) profile=watch ;;
  *) echo "Usage: $0 contracts|acceptance|workspace|cross-client|watch" >&2; exit 2 ;;
esac
root=${DEV_ARTIFACT_DIR:?Provide an absolute managed artifact directory}
device=${IOS_SIMULATOR_ID:?Run inside dev-ios-session}
[[ "$root" == /* && -d "$root" && -n "${DEV_IOS_SESSION_ID:-}" && "${DEV_IOS_PROFILE:-}" == "$profile" ]] ||
  { echo "Expected a $profile session and an existing artifact directory." >&2; exit 2; }
dev-ios-session is-owner --profile "$profile" --udid "$device" --reason "Tormie $suite"
head=$(git rev-parse HEAD)
echo "Native suite=$suite head=$head device=$device"
check_checkout() {
  local changes
  changes=$(git status --porcelain --untracked-files=all)
  [[ -z "$changes" && "$(git rev-parse HEAD)" == "$head" ]] ||
    { echo 'Use the same clean checkout throughout verification.' >&2; exit 2; }
}
check_checkout
if [[ ! -e "$root/native-head" ]]; then
  (set -C; printf '%s\n' "$head" > "$root/native-head")
fi
[[ "$(<"$root/native-head")" == "$head" ]] ||
  { echo 'Use a fresh artifact for a different commit.' >&2; exit 2; }
xcrun simctl bootstatus "$device" -b
case "$suite" in
  contracts)
    export TORMIE_EXTENSION_BUILD_ROOT="$root/extensions"
    bash apps/ios/test.sh
    python3 apps/ios/Tests/InteractionAudit/test_runner.py
    python3 scripts/release/test_ios_signing.py
    node --test scripts/release/internal-distribution.test.mjs
    bash apps/ios/build.sh
    bash apps/ios/verify-extensions.sh
    bash apps/ios/test-keychain.sh "$device"
    bash apps/ios/test-markdown-editor.sh "$device"
    bash apps/ios/test-voice-tracking.sh "$device"
    ;;
  watch)
    sh apps/watch/test.sh "$root/watch-host"
    sh apps/watch/check-types.sh
    python3 apps/watch/Tests/run-ui.py --artifact "$root" --device "$device" --phase local
    ;;
  *)
    : "${TORMIE_QA_BUNDLE:?Set a unique com.tormie.qa.* simulator test bundle}"
    mkdir -p "$root/ui"
    tests=(--suite "$suite")
    if [[ "$suite" == cross-client ]]; then
      npm run build:chat
      tests=(--only testPRODUCT04CrossClientSync)
    fi
    python3 apps/ios/Tests/InteractionAudit/run.py --inside-session --artifact "$root/ui" \
      --source-ref "$head" --phase "local-$suite" --device "$device" --fresh-app "${tests[@]}"
    ;;
esac
check_checkout
echo "Passed $suite at $head"
