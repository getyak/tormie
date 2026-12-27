import { execFileSync } from 'node:child_process';
import { appendFileSync, globSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { testFiles } from '../test-files.mjs';
import { lookupPush } from './reuse.mjs';

// Approximate seconds from the serial Linux run #52122218291. These estimates
// affect placement only. A new file is always included in the full suite.
const seconds = {
  'account-conversation.test.cjs': 109,
  'account-onboarding-integration.test.cjs': 38,
  'account-records-settings.test.cjs': 21,
  'agent-workspace.test.cjs': 21,
  'capability-settings.test.cjs': 30,
  'card-composer.test.cjs': 35,
  'card-conversations.test.cjs': 51,
  'conversation-layout.test.cjs': 258,
  'desktop-application.test.cjs': 155,
  'desktop-transitions.test.cjs': 102,
  'notes-filters.test.cjs': 41,
  'outbox.test.cjs': 50,
  'sharing.test.cjs': 50,
};
export function inventory() {
  const files = testFiles.flatMap(pattern => {
    const matches = globSync(pattern);
    if (!matches.length) throw new Error('Missing tests for ' + pattern);
    return matches;
  });
  if (new Set(files).size !== files.length) throw new Error('Duplicate test selection');
  return files.sort();
}

// Schedule the longest files first. Keep each file and its fixtures in one process.
export function splitWeb(files, count = 6) {
  const bins = Array.from({ length: Math.min(count, files.length) }, () => ({ load: 0, files: [] }));
  const weighted = files.map(file => ({
    file, weight: seconds[file.slice('tests/web/'.length)] ?? Math.max(1, statSync(file).size / 1300),
  }));
  for (const { file, weight } of weighted.sort((a, b) => b.weight - a.weight)) {
    const next = bins.reduce((a, b) => a.load <= b.load ? a : b);
    next.files.push(file);
    next.load += weight;
  }
  return bins.map(bin => bin.files.sort());
}

const docs = /^(?:docs\/.+|README|AGENTS|CLAUDE|DESIGN)\.md$/;
export function plan(files, changes) {
  // Narrow only plain additions and modifications. A rename, deletion, helper,
  // config or unknown path can affect other files and must keep full coverage.
  const selected = Boolean(changes?.length) && changes.every(({ status, file }) =>
    (status === 'A' || status === 'M') && (files.includes(file) || docs.test(file)));
  const tests = selected ? files.filter(file => changes.some(c => c.file === file)) : files;
  const mode = !selected ? 'full' : tests.length ? 'focused' : 'docs';
  const jobs = [];
  function add(name, list, browsers = false, terminal = false) {
    if (list.length) jobs.push({ name, files: list, browsers, terminal });
  }
  const web = tests.filter(file => file.startsWith('tests/web/'));
  const service = tests.filter(file => file.startsWith('tests/server/'));
  const other = tests.filter(file => !web.includes(file) && !service.includes(file));
  add('Service', service, false, Boolean(selected && service.includes('tests/server/terminal-chat.test.mjs')));
  add('Integration and tools', other, true, !selected);
  splitWeb(web, selected ? Math.min(6, Math.ceil(web.length / 8)) : 6)
    .forEach((list, i) => add('Web ' + (i + 1), list, true));
  return { mode, jobs };
}

export function readDiff(base, head, git) {
  const fields = git('diff', '--name-status', '-z', '--no-renames', base, head, '--').split('\0');
  if (fields.pop() !== '' || fields.length % 2) throw new Error('Invalid Git name-status output');
  const result = [];
  for (let i = 0; i < fields.length; i += 2) result.push({ status: fields[i], file: fields[i + 1] });
  return result;
}

export async function resolvePlan(event, env, git, files, lookup = lookupPush) {
  const [head, ...parents] = git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ');
  const tree = git('rev-parse', 'HEAD^{tree}').trim();
  const base = parents[0] || 'none';
  const full = () => ({ base, tree, ...plan(files) });
  if (head !== env.GITHUB_SHA) throw new Error('Checkout differs from the triggering commit');
  if (env.GITHUB_EVENT_NAME === 'push' && parents.length === 1 && event.before === base) {
    const run = await lookup({ before: base, sha: head, tree }, env);
    if (run) return { mode: 'reuse', base, tree, jobs: [], run };
  }
  if (env.GITHUB_EVENT_NAME !== 'pull_request' || parents.length !== 2 ||
      event.pull_request?.base?.sha !== base || event.pull_request?.head?.sha !== parents[1]) return full();
  return { base, tree, ...plan(files, readDiff(base, head, git)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const { mode, base, tree, jobs, run } = await resolvePlan(event, env, git, inventory());
  const matrix = JSON.stringify({ include: jobs.map(job => ({ ...job, files: JSON.stringify(job.files) })) });
  appendFileSync(env.GITHUB_OUTPUT, 'mode=' + mode + '\nbase=' + base + '\ntree=' + tree + '\nmatrix=' + matrix + '\n');
  const details = run ? 'Verified PR run ' + env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY + '/actions/runs/' + run
    : ['Static checks and CI contracts', ...jobs.map(j => j.name + ' · ' + j.files.length + ' file(s)')].join('\n\n');
  appendFileSync(env.GITHUB_STEP_SUMMARY, '### Test plan · ' + mode + '\n\n' + details + '\n');
  console.log(mode, jobs.map(j => [j.name, j.files.length]), run ?? '');
}
