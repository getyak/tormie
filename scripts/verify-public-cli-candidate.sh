#!/usr/bin/env bash
set -euo pipefail

work=${1:?Usage: verify-public-cli-candidate.sh OUTPUT_DIRECTORY}
mkdir "$work"
mkdir "$work/package"
prefix="$work/install"
version=$(node -p 'require("./packages/public-cli/package.json").version')
tarball="$work/package/getyak-tormie-$version.tgz"

node scripts/pack-public-cli.mjs "$work/package" > "$work/package/pack.json"
node --input-type=module - "$tarball" > "$work/package/SHA256SUMS" <<'JS'
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename} from 'node:path';

const tarball = process.argv[2];
console.log(`${createHash('sha256').update(readFileSync(tarball)).digest('hex')}  ${basename(tarball)}`);
JS
npm install --global --prefix "$prefix" --ignore-scripts "$tarball"
export PATH="$prefix/bin:$PATH"
test "$("$prefix/bin/tormie" --version)" = "tormie $version (npm beta)"
"$prefix/bin/tormie" doctor --json
test -x "$prefix/bin/tormie-mcp"
TORMIE_TEST_PACKED_CLI_DIR="$prefix/lib/node_modules/@getyak/tormie" \
  node --test tests/server/cli-knowledge-grant.test.mjs tests/integration/public-cli.test.mjs
