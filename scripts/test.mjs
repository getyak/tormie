import { spawnSync } from 'node:child_process';
import { testFiles } from './test-files.mjs';

// Node parses test runner options before the first file argument.
const result = spawnSync(process.execPath, [
  '--test', '--test-concurrency=2', ...process.argv.slice(2), ...testFiles,
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
