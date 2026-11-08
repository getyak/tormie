import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sourceSyncRelease = '20261108-resident-main-source-sync';
const supportedReleases = ['20261107-sessions-reactions', '20261107-web-session-recovery', sourceSyncRelease];
const requested = process.env.TORMIE_PRIVATE_SERVICE_RELEASE;
const release = requested || supportedReleases.at(-1);
assert.ok(supportedReleases.includes(release), 'Only an explicitly reviewed integration may use private source.');
const manifestPath = join(root, 'ops/private-service/releases', release + '.json');
const metadata = JSON.parse(readFileSync(manifestPath, 'utf8'));
const patch = join(root, 'ops/private-service/releases', metadata.patch);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const safePath = value => typeof value === 'string' && value.length > 0 && !value.startsWith('/')
  && !value.includes('\\') && value.split('/').every(part => part && !['.', '..', '.git', '.private', 'node_modules', '.env'].includes(part));

for (const checkedRelease of supportedReleases) {
  const checkedMetadata = JSON.parse(readFileSync(join(root, 'ops/private-service/releases', checkedRelease + '.json'), 'utf8'));
  const checkedPatch = join(root, 'ops/private-service/releases', checkedMetadata.patch);
  test('the private-service overlay ' + checkedRelease + ' binds safe patch paths to exact before/after hashes', () => {
    assert.equal(checkedMetadata.patch, checkedRelease + '.patch');
    assert.equal(digest(readFileSync(checkedPatch)), checkedMetadata.patch_sha256);
    assert.match(checkedMetadata.baseline_manifest_sha256, /^[0-9a-f]{64}$/);
    assert.match(checkedMetadata.candidate_manifest_sha256, /^[0-9a-f]{64}$/);
    const paths = checkedMetadata.changes.map(change => change.path);
    assert.equal(new Set(paths).size, paths.length);
    for (const change of checkedMetadata.changes) {
      assert.ok(safePath(change.path));
      if (change.baseline_sha256 !== null) assert.match(change.baseline_sha256, /^[0-9a-f]{64}$/);
      assert.match(change.candidate_sha256, /^[0-9a-f]{64}$/);
    }
    const headers = [...readFileSync(checkedPatch, 'utf8').matchAll(/^\+\+\+ b\/(.+)$/gm)].map(match => match[1]);
    assert.deepEqual(headers.sort(), paths.sort());
    assert.equal(checkedMetadata.source_files_after, checkedMetadata.source_files_before + checkedMetadata.changes.filter(change => change.baseline_sha256 === null).length);
    if (checkedRelease === sourceSyncRelease) {
      const acceptance = checkedMetadata.acceptance;
      for (const key of ['host_tests', 'host_minimum_pass', 'host_maximum_optional_ffmpeg_skips', 'browser_tests', 'browser_pass', 'browser_skips']) {
        assert.ok(Number.isInteger(acceptance[key]), 'Reviewed acceptance counts must be frozen integers.');
      }
      assert.equal(acceptance.host_tests, 275);
      assert.equal(acceptance.host_minimum_pass, 274);
      assert.equal(acceptance.host_maximum_optional_ffmpeg_skips, 1);
      assert.equal(acceptance.browser_tests, 209);
      assert.equal(acceptance.browser_pass, 209);
      assert.equal(acceptance.browser_skips, 0);
      assert.equal(checkedMetadata.private_configuration_data_or_dependencies_included, false);
    }
  });
}

const baseline = process.env.TORMIE_PRIVATE_SERVICE_BASELINE;
test('the reviewed private resident overlay is reconstructed and its actual host suite passes', {
  skip: !baseline && !requested ? 'The exact owner-private resident source is not available on this worker.' : false,
  timeout: 600000,
}, t => {
  assert.equal(requested, release, 'Only the explicitly selected reviewed integration may use private source.');
  assert.ok(baseline && lstatSync(baseline).isDirectory() && !lstatSync(baseline).isSymbolicLink());
  const originalManifest = readFileSync(join(baseline, 'source-manifest.json'));
  assert.equal(digest(originalManifest), metadata.baseline_manifest_sha256);
  const before = JSON.parse(originalManifest);
  assert.equal(Object.keys(before).length, metadata.source_files_before);
  const baselineFiles = [];
  const inspectBaseline = directory => {
    for (const entry of readdirSync(join(baseline, directory), { withFileTypes: true })) {
      const name = directory ? directory + '/' + entry.name : entry.name;
      assert.ok(!entry.isSymbolicLink(), 'Use an immutable source-only baseline, without configuration or dependency links.');
      if (entry.isDirectory()) inspectBaseline(name);
      else { assert.ok(entry.isFile()); baselineFiles.push(name); }
    }
  };
  inspectBaseline('');
  assert.deepEqual(baselineFiles.sort(), Object.keys(before).concat('source-manifest.json').sort());
  const after = { ...before };
  for (const change of metadata.changes) {
    assert.equal(before[change.path] ?? null, change.baseline_sha256);
    after[change.path] = change.candidate_sha256;
  }
  assert.equal(Object.keys(after).length, metadata.source_files_after);
  const candidateManifestSHA256 = digest(Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(after).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))));
  assert.equal(candidateManifestSHA256, metadata.candidate_manifest_sha256);
  const work = mkdtempSync(join(tmpdir(), 'tormie-private-overlay-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  for (const [name, sha] of Object.entries(before)) {
    assert.ok(safePath(name));
    const source = join(resolve(baseline), name);
    assert.ok(lstatSync(source).isFile() && !lstatSync(source).isSymbolicLink());
    assert.equal(digest(readFileSync(source)), sha, 'Resident baseline drift: ' + name);
    const destination = join(work, name);
    mkdirSync(resolve(destination, '..'), { recursive: true, mode: 0o700 });
    copyFileSync(source, destination);
  }
  execFileSync('git', ['apply', '--check', patch], { cwd: work });
  execFileSync('git', ['apply', patch], { cwd: work });
  const actualFiles = [];
  const visit = directory => {
    for (const entry of readdirSync(join(work, directory), { withFileTypes: true })) {
      const name = directory ? directory + '/' + entry.name : entry.name;
      assert.ok(!entry.isSymbolicLink());
      if (entry.isDirectory()) visit(name);
      else { assert.ok(entry.isFile()); actualFiles.push(name); }
    }
  };
  visit('');
  assert.deepEqual(actualFiles.sort(), Object.keys(after).sort());
  for (const [name, sha] of Object.entries(after)) assert.equal(digest(readFileSync(join(work, name))), sha, 'Candidate source drift: ' + name);
  const childEnvironment = { ...process.env, TORMIE_AI_PROVIDER: 'none' };
  delete childEnvironment.NODE_TEST_CONTEXT;
  delete childEnvironment.TORMIE_WEB_SOURCE_ROOT;
  let migration;
  if (release === sourceSyncRelease) {
    const result = spawnSync(process.execPath, [join(root, 'scripts/ops/verify-resident-migration.mjs'), baseline, work], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, env: childEnvironment,
    });
    assert.equal(result.status, 0, (result.stdout || '') + (result.stderr || ''));
    migration = JSON.parse(result.stdout.trim().split('\n').at(-1));
    for (const key of ['passed', 'synthetic', 'originals_preserved', 'sessions_preserved', 'reaction_history_preserved',
      'rollback_writes_indexed', 'backup_restored_independently', 'connection_key_preserved', 'missing_restore_key_rejected', 'source_roots_unchanged']) {
      assert.equal(migration[key], true, 'The synthetic migration must establish ' + key);
    }
    assert.equal(migration.candidate_source_sha256, candidateManifestSHA256);
    assert.equal(migration.second_startup_index_writes, 0);
  }
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), 'dir');
  const files = readdirSync(join(work, 'tests/server')).filter(name => name.endsWith('.test.mjs')).map(name => 'tests/server/' + name)
    .concat(readdirSync(join(work, 'tests/integration')).filter(name => /^agent.*\.test\.mjs$/.test(name)).map(name => 'tests/integration/' + name))
    .concat(['tests/importer.test.mjs', 'tests/tooling/backup.test.mjs'])
    .concat(release === sourceSyncRelease ? ['tests/tooling/sharing.test.mjs'] : []).sort();
  const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=120000', ...files], {
    cwd: work, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024,
    env: childEnvironment,
  });
  const output = (result.stdout || '') + (result.stderr || '');
  if (process.env.RUNNER_TEMP) writeFileSync(join(process.env.RUNNER_TEMP, release + '-host.tap'), output, { mode: 0o600 });
  assert.equal(result.status, 0, output);
  const counts = Object.fromEntries([...output.matchAll(/^# (tests|pass|fail|cancelled|skipped) (\d+)$/gm)].map(match => [match[1], Number(match[2])]));
  const acceptance = release === sourceSyncRelease ? metadata.acceptance : {
    host_tests: 239, host_minimum_pass: 238, host_maximum_optional_ffmpeg_skips: 1, browser_tests: 177,
  };
  assert.equal(counts.tests, acceptance.host_tests, output);
  assert.equal(counts.fail, 0);
  assert.equal(counts.cancelled, 0);
  assert.ok(counts.skipped <= acceptance.host_maximum_optional_ffmpeg_skips && counts.pass >= acceptance.host_minimum_pass);
  for (const line of output.split('\n').filter(line => line.includes('# SKIP'))) assert.match(line, /FFmpeg/i);
  let browser;
  if (release === '20261107-web-session-recovery' || release === sourceSyncRelease) {
    const browserFiles = readdirSync(join(work, 'tests/web')).filter(name => name.endsWith('.test.cjs')).map(name => 'tests/web/' + name).sort();
    const webResult = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=120000', ...browserFiles], {
      cwd: work, encoding: 'utf8', timeout: 480000, maxBuffer: 16 * 1024 * 1024, env: childEnvironment,
    });
    const webOutput = (webResult.stdout || '') + (webResult.stderr || '');
    if (process.env.RUNNER_TEMP) writeFileSync(join(process.env.RUNNER_TEMP, release + '-web.tap'), webOutput, { mode: 0o600 });
    assert.equal(webResult.status, 0, webOutput);
    browser = Object.fromEntries([...webOutput.matchAll(/^# (tests|pass|fail|cancelled|skipped) (\d+)$/gm)].map(match => [match[1], Number(match[2])]));
    assert.equal(browser.tests, acceptance.browser_tests, webOutput);
    assert.equal(browser.pass, browser.tests);
    assert.equal(browser.fail, 0);
    assert.equal(browser.cancelled, 0);
    assert.equal(browser.skipped, 0);
  }
  t.diagnostic('Private overlay CI acceptance: ' + JSON.stringify({ release, patchSHA256: metadata.patch_sha256, baselineManifestSHA256: metadata.baseline_manifest_sha256, candidateManifestSHA256, sourceFiles: Object.keys(after).length, ...counts, ...(browser ? { browser } : {}), ...(migration ? { migration } : {}) }));
});
