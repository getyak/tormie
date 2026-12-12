#!/usr/bin/env bash
set -euo pipefail

spec='@getyak/tormie@beta'
prefix="$RUNNER_TEMP/cli-install"
registry='https://registry.npmjs.org/'
for attempt in 1 2 3 4 5 6; do
  if [[ "$(npm view "$spec" dist.integrity --registry "$registry" --prefer-online --fetch-retries=0 --fetch-timeout=15000)" == "$EXPECTED_INTEGRITY" ]]; then
    break
  fi
  if [[ "$attempt" == 6 ]]; then exit 1; fi
  sleep 5
done
npm install --global --prefix "$prefix" --cache "$RUNNER_TEMP/cli-npm-cache" \
  --ignore-scripts --registry "$registry" "@getyak/tormie@$EXPECTED_VERSION"
export PATH="$prefix/bin:$PATH"
installed_package="$(npm root --global --prefix "$prefix")/@getyak/tormie"
test "$(node -p 'require(process.argv[1]).version' "$installed_package/package.json")" = "$EXPECTED_VERSION"
test "$(type -P tormie)" = "$prefix/bin/tormie"
test "$(tormie --version)" = "tormie $EXPECTED_NATIVE_VERSION"
tormie doctor --json
test -x "$prefix/bin/tormie-mcp"
tormie mcp config | node -e 'const fs = require("node:fs"); const config = JSON.parse(fs.readFileSync(0, "utf8")); fs.accessSync(config.args[0]);'
