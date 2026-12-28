#!/usr/bin/env bash
set -euo pipefail

work=${1:?Usage: verify-public-cli-candidate.sh OUTPUT_DIRECTORY [NATIVE_BINARIES_DIRECTORY]}
native_directory=${2:-}
mkdir "$work"
mkdir "$work/package"
prefix="$work/install"
version=$(node -p 'require("./packages/public-cli/package.json").version')
native_version=$(sed -n 's/^version = "\([^"]*\)"$/\1/p' packages/cli-rs/Cargo.toml)
test -n "$native_version"
tarball="$work/package/getyak-tormie-$version.tgz"

pack_arguments=("$work/package")
if [[ -n "$native_directory" ]]; then pack_arguments+=("$native_directory"); fi
node scripts/pack-public-cli.mjs "${pack_arguments[@]}" > "$work/package/pack.json"
node --input-type=module - "$tarball" > "$work/package/SHA256SUMS" <<'JS'
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';

const tarball = process.argv[2];
console.log(`${createHash('sha256').update(readFileSync(tarball)).digest('hex')}  ${basename(tarball)}`);
JS
npm install --global --prefix "$prefix" --cache "$work/npm-cache" --ignore-scripts "$tarball"
export PATH="$prefix/bin:$PATH"
test "$(type -P tormie)" = "$prefix/bin/tormie"
test "$(tormie --version)" = "tormie $native_version"
tormie doctor --json | node -e '
  const value = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  if (value.engine !== "rust" || value.path.state !== "ready") process.exit(1);
  process.stdout.write(JSON.stringify(value) + "\n");
'
test -x "$prefix/bin/tormie-mcp"
installed_package="$(npm root --global --prefix "$prefix")/@getyak/tormie"
test "$(node -p 'require(process.argv[1]).version' "$installed_package/package.json")" = "$version"
tormie mcp config | node -e 'const fs = require("node:fs"); const config = JSON.parse(fs.readFileSync(0, "utf8")); fs.accessSync(config.args[0]);'
platform="$(node -p '`${process.platform}-${process.arch}`')"
native="$installed_package/bin/$platform/tormie"
node scripts/eval-cli.mjs "$native"
node packages/cli-rs/tests/service-smoke.mjs "$native"
node packages/cli-rs/tests/knowledge-smoke.mjs "$native"
node packages/cli-rs/tests/data-tools-smoke.mjs "$native"
TORMIE_OPERATIONS_SMOKE_BIN="$native" \
TORMIE_TEST_PACKED_CLI_DIR="$installed_package" \
  node --test tests/server/cli-knowledge-grant.test.mjs tests/integration/public-cli.test.mjs \
    packages/cli-rs/tests/operations-smoke.mjs
