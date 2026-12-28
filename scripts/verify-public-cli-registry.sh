#!/usr/bin/env bash
set -euo pipefail

prefix="$RUNNER_TEMP/cli-install"
registry='https://registry.npmjs.org/'
node scripts/wait-public-cli-registry.mjs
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
