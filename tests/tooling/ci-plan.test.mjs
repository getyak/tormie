import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inventory, plan, readDiff, resolvePlan } from '../../scripts/ci/plan.mjs';
import { proof, verifiedRun } from '../../scripts/ci/reuse.mjs';

const files = inventory();
const changed = (file, status = 'M') => ({ file, status });
const mac = 'apps/macos-prototype/tests/transcript-review.test.mjs';
const terminal = 'tests/server/terminal-chat.test.mjs';
const web = 'tests/web/conversation-layout.test.cjs';
const flatten = result => result.jobs.flatMap(job => job.files).sort();

test('full matrix partitions the canonical npm test inventory once and keeps the terminal gate', () => {
  const full = plan(files);
  assert.equal(full.mode, 'full');
  assert.deepEqual(flatten(full), files);
  assert.ok(files.includes(mac));
  assert.equal(full.jobs.filter(job => job.terminal).length, 1);
  assert.ok(full.jobs.every(job => job.files.length > 0));
  const shards = full.jobs.filter(job => job.name.startsWith('Web '));
  assert.equal(shards.length, 6);
  assert.ok(shards.every(job => job.browsers));
  const heavyweight = ['conversation-layout', 'desktop-application', 'account-conversation', 'desktop-transitions'];
  assert.equal(new Set(heavyweight.map(name => shards.findIndex(job =>
    job.files.includes('tests/web/' + name + '.test.cjs')))).size, heavyweight.length);
  assert.deepEqual(plan(files), full);
});

test('focused plans execute the edited test, including browser-backed Mac fixtures', () => {
  const isolated = plan(files, [changed(mac)]);
  assert.equal(isolated.mode, 'focused');
  assert.deepEqual(flatten(isolated), [mac]);
  assert.ok(isolated.jobs[0].browsers);
  const mixed = plan(files, [changed(mac), changed(web, 'A'), changed(terminal), changed('docs/testflight.md')]);
  assert.deepEqual(flatten(mixed), [mac, web, terminal].sort());
  assert.equal(mixed.jobs.filter(job => job.terminal).length, 1);
  assert.deepEqual(plan(files, [changed('docs/release notes.md')]), { mode: 'docs', jobs: [] });
});

test('deletions, renames, helpers, workflow edits and unknown diffs retain full coverage', () => {
  for (const changes of [[], [changed(web, 'D')], [changed(web, 'T')], [changed(web, 'R100')],
    [changed(mac), changed('apps/web/transcript-review.mjs')], [changed('tests/helpers/voice.mjs')],
    [changed('.github/workflows/check.yml')], [changed('package-lock.json')]]) {
    assert.equal(plan(files, changes).mode, 'full');
  }
  const git = (...args) => {
    assert.ok(args.includes('--no-renames'));
    return 'D\0docs/old.md\0A\0docs/a\tb.md\0M\0tests/weird\nfile\0';
  };
  const diff = readDiff('old', 'new', git);
  assert.deepEqual(diff, [changed('docs/old.md', 'D'), changed('docs/a\tb.md', 'A'), changed('tests/weird\nfile')]);
  assert.equal(plan(files, diff).mode, 'full');
  assert.throws(() => readDiff('old', 'new', () => 'M\0'));
});

const sha = '1'.repeat(40), before = '2'.repeat(40), head = '3'.repeat(40), tree = '4'.repeat(40);
const repository = 'example/repo';
const commit = (parents, diff = 'M\0' + mac + '\0') => command => {
  if (command === 'rev-list') return [sha, ...parents].join(' ');
  if (command === 'rev-parse') return tree;
  if (command === 'diff') return diff;
  assert.fail('Unexpected git command');
};
const pr = { pull_request: { base: { sha: before }, head: { sha: head } } };

test('only a known PR merge base can narrow the suite, manual runs remain full', async () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_SHA: sha };
  assert.equal((await resolvePlan(pr, env, commit([before, head]), files)).mode, 'focused');
  for (const parents of [[], [before], [head, before]]) {
    assert.equal((await resolvePlan(pr, env, commit(parents), files)).mode, 'full');
  }
  const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' };
  assert.equal((await resolvePlan({}, manual, commit([before]), files)).mode, 'full');
  await assert.rejects(resolvePlan(pr, { ...env, GITHUB_SHA: head }, commit([before, head]), files));
});

test('main reuses only an exact successful same-repository PR for the tested base and tree', async () => {
  const repo = { full_name: repository };
  const merged = { merged_at: 'today', merge_commit_sha: sha, base: { ref: 'main', sha: before }, head: { sha: head, repo } };
  const run = { id: 7, event: 'pull_request', path: '.github/workflows/check.yml',
    status: 'completed', conclusion: 'success', head_repository: repo, head_sha: head };
  const step = { name: proof(before, tree), conclusion: 'success' };
  const gate = { name: 'check', conclusion: 'success', steps: [step] };
  function attempt(p = {}, r = {}, j = {}) {
    const responses = new Map([
      ['/commits/' + sha + '/pulls', [{ ...merged, ...p }]],
      ['/actions/workflows/check.yml/runs?event=pull_request&head_sha=' + head, { workflow_runs: [{ ...run, ...r }] }],
      ['/actions/runs/7/jobs', { jobs: [{ ...gate, ...j }] }],
    ]);
    return verifiedRun({ repository, before, sha, tree, get: path => responses.get(path) });
  }
  assert.equal(await attempt(), 7);
  for (const overrides of [[{ merged_at: null }], [{ merge_commit_sha: head }], [{ base: { ref: 'main', sha: head } }],
    [{ head: { sha: head, repo: null } }], [{}, { conclusion: 'failure' }], [{}, { head_sha: before }],
    [{}, { event: 'push' }], [{}, {}, { conclusion: 'skipped' }], [{}, {}, { steps: [] }],
    [{}, {}, { steps: [{ ...step, name: proof(before, head) }] }],
    [{}, {}, { steps: [{ ...step, name: proof(head, tree) }] }],
    [{}, {}, { steps: [{ ...step, conclusion: 'cancelled' }] }]]) {
    assert.equal(await attempt(...overrides), undefined);
  }
});

test('unverified pushes run everything and a confirmed squash schedules no duplicate tests', async () => {
  const env = { GITHUB_EVENT_NAME: 'push', GITHUB_SHA: sha };
  const resolve = (old, run) => resolvePlan({ before: old }, env, commit([before]), files, async () => run);
  assert.equal((await resolve(head, 7)).mode, 'full');
  assert.equal((await resolve(before, undefined)).mode, 'full');
  assert.deepEqual(await resolve(before, 7), { mode: 'reuse', base: before, tree, jobs: [], run: 7 });
});

test('the shard runner rejects empty, duplicated and non-canonical input', () => {
  for (const bad of [[], [web, web], ['--test-only'], ['../other.mjs']]) {
    assert.throws(() => execFileSync(process.execPath, ['scripts/ci/run-tests.mjs'], {
      env: { ...process.env, TEST_FILES: JSON.stringify(bad) }, stdio: 'pipe',
    }), /Invalid test selection/);
  }
});

test('a real two-parent merge emits an executable focused matrix for a Mac test and documentation', t => {
  const root = mkdtempSync(join(tmpdir(), 'tormie-ci-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = (...args) => execFileSync('git', ['-c', 'user.name=CI Fixture', '-c', 'user.email=ci@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd: root, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-qm', 'Synthetic base');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'topic');
  for (const file of [mac, 'docs/test guide.md']) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), 'Synthetic diff\n');
  }
  git('add', '.');
  git('commit', '-qm', 'Edit test and docs');
  const topic = git('rev-parse', 'HEAD');
  git('switch', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Synthetic PR merge', 'topic');
  const event = join(root, 'event.json');
  writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: topic } } }));
  const output = join(root, 'output');
  execFileSync(process.execPath, ['scripts/ci/plan.mjs'], { env: {
    ...env, GIT_DIR: join(root, '.git'), GIT_WORK_TREE: root, GITHUB_SHA: git('rev-parse', 'HEAD'),
    GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: join(root, 'summary'),
  } });
  const fields = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')));
  assert.equal(fields.base, base);
  assert.equal(fields.tree, git('rev-parse', 'HEAD^{tree}'));
  assert.equal(fields.mode, 'focused');
  const { include } = JSON.parse(fields.matrix);
  assert.equal(include.length, 1);
  assert.deepEqual(JSON.parse(include[0].files), [mac]);
  assert.equal(include[0].browsers, true);
  assert.equal(include[0].terminal, false);
});
