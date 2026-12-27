import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { inventory } from './plan.mjs';

// Pass paths as arguments, never shell source. Fail rather than silently invoking
// Node's default discovery if a matrix cell is empty or malformed.
const files = JSON.parse(process.env.TEST_FILES);
const allowed = new Set(inventory());
if (!Array.isArray(files) || !files.length || new Set(files).size !== files.length ||
    files.some(file => !allowed.has(file))) throw new Error('Invalid test selection');
console.log('Running', files.length, 'files:', ...files);
const started = Date.now();
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    files.length + ' test file(s) · ' + Math.round((Date.now() - started) / 1000) + 's · exit ' + process.exitCode + '\n');
}
