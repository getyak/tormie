import { spawnSync } from 'node:child_process';

const testFiles = [
  'tests/tooling/*.test.mjs',
  'tests/web/*.test.cjs',
  'tests/web/*.test.mjs',
  'tests/server/*.test.mjs',
  'tests/importer.test.mjs',
  'tests/integration/agent*.test.mjs',
  'tests/integration/client-parity.test.mjs',
  'apps/macos-prototype/tests/single-workspace.test.mjs',
  'tests/integration/conversation-tools.test.mjs',
  'tests/integration/product-eval.test.mjs',
  'tests/integration/public-cli.test.mjs',
];

// Node parses test runner options before the first file argument.
const result = spawnSync(process.execPath, [
  '--test', '--test-concurrency=2', ...process.argv.slice(2), ...testFiles,
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
