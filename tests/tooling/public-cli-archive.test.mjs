import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {verifyPublicCliArchive, verifyPublicCliCandidateRun} from '../../scripts/verify-public-cli-archive.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../packages/public-cli/package.json', import.meta.url)));
const rootLicense = readFileSync(new URL('../../LICENSE', import.meta.url));
const files = ['package/package.json', 'package/README.md', 'package/LICENSE', 'package/mcp.mjs', 'package/run.mjs',
  ...manifest.tormiePlatforms.map(platform => `package/bin/${platform}/${platform === 'win32-x64' ? 'tormie.exe' : 'tormie'}`)];

function header(platform) {
  if (platform === 'win32-x64') {
    const bytes = Buffer.alloc(96);
    bytes.writeUInt16LE(0x5a4d, 0);
    bytes.writeUInt32LE(64, 0x3c);
    bytes.writeUInt32LE(0x4550, 64);
    bytes.writeUInt16LE(0x8664, 68);
    bytes.writeUInt16LE(2, 86);
    bytes.writeUInt16LE(0x20b, 88);
    return bytes;
  }
  const bytes = Buffer.alloc(32);
  if (platform.startsWith('darwin')) {
    bytes.writeUInt32LE(0xfeedfacf);
    bytes.writeUInt32LE(platform.endsWith('arm64') ? 0x0100000c : 0x01000007, 4);
    bytes.writeUInt32LE(2, 12);
  } else {
    bytes.writeUInt32BE(0x7f454c46);
    bytes[4] = 2;
    bytes[5] = 1;
    bytes.writeUInt16LE(2, 16);
    bytes.writeUInt16LE(platform.endsWith('arm64') ? 183 : 62, 18);
  }
  return bytes;
}

function archive(t, entries = files, pkg = manifest, binaryOverride = {}, license = rootLicense) {
  const work = mkdtempSync(join(tmpdir(), 'tormie-cli-archive-'));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  const tarball = join(work, 'candidate.tgz');
  for (const entry of new Set(entries)) {
    mkdirSync(dirname(join(work, entry)), {recursive: true});
    const platform = entry.split('/')[2];
    const option = binaryOverride[platform] ?? {};
    if (option.link) symlinkSync(option.link, join(work, entry));
    else if (entry.endsWith('/tormie') || entry.endsWith('/tormie.exe')) writeFileSync(join(work, entry), header(option.platform ?? platform), {mode: option.mode ?? 0o755});
    else if (entry === 'package/LICENSE') writeFileSync(join(work, entry), license);
    else writeFileSync(join(work, entry), entry.endsWith('/package.json') ? JSON.stringify(pkg) : 'Synthetic');
  }
  execFileSync('tar', ['-czf', tarball, '-C', work, ...entries], {
    env: {...process.env, COPYFILE_DISABLE: '1'},
  });
  return {tarball, sha256: createHash('sha256').update(readFileSync(tarball)).digest('hex')};
}

test('a prepared release requires byte-exact verification and all four platform entries', async t => {
  const {tarball, sha256} = archive(t);
  await verifyPublicCliArchive(tarball, manifest, sha256);
  await assert.rejects(verifyPublicCliArchive(tarball, manifest, '0'.repeat(64)), /SHA-256/);
  const incomplete = archive(t, files.slice(0, -1));
  await assert.rejects(verifyPublicCliArchive(incomplete.tarball, manifest, incomplete.sha256), /public file list/);
});

test('the archive requires the exact repository license', async t => {
  assert.equal(manifest.license, 'Apache-2.0');
  const missing = archive(t, files.filter(path => path !== 'package/LICENSE'));
  await assert.rejects(verifyPublicCliArchive(missing.tarball, manifest, missing.sha256), /public file list/);
  const changed = archive(t, files, manifest, {}, Buffer.concat([rootLicense, Buffer.from('\n')]));
  await assert.rejects(verifyPublicCliArchive(changed.tarball, manifest, changed.sha256), /repository LICENSE/);
});

test('archive verification rejects unexpected files, duplicate entries and changed install metadata', async t => {
  for (const entries of [[...files, 'package/extra'], [...files, 'package/run.mjs']]) {
    const wrong = archive(t, entries);
    await assert.rejects(verifyPublicCliArchive(wrong.tarball, manifest, wrong.sha256), /public file list/);
  }
  for (const pkg of [{...manifest, version: '9.0.0-beta.1'}, {...manifest, scripts: {install: 'synthetic'}}]) {
    const changed = archive(t, files, pkg);
    await assert.rejects(verifyPublicCliArchive(changed.tarball, manifest, changed.sha256), /package manifest/);
  }
});

test('the archive must carry executable, platform-matching regular native files', async t => {
  for (const [replacement, expected] of [[{link: 'missing'}, /regular files/],
    [{mode: 0o644}, /not executable/], [{platform: 'linux-x64'}, /invalid executable header/]]) {
    const candidate = archive(t, files, manifest, {'linux-arm64': replacement});
    await assert.rejects(verifyPublicCliArchive(candidate.tarball, manifest, candidate.sha256), expected);
  }
});

test('a prepared release trusts only a successful CLI candidate run from the exact main revision', () => {
  const repository = 'getyak/tormie', sha = 'a'.repeat(40), runId = '7123', workflowId = '4012';
  const expected = {repository, sha, runId, workflowId};
  const run = {
    id: 7123, workflow_id: 4012, path: '.github/workflows/cli-candidate.yml',
    head_branch: 'main', head_sha: sha, event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
    repository: {full_name: repository}, head_repository: {full_name: repository},
  };
  assert.doesNotThrow(() => verifyPublicCliCandidateRun(run, expected));
  for (const changes of [
    {id: 7124}, {workflow_id: 4013}, {path: '.github/workflows/check.yml'}, {head_branch: 'draft'},
    {head_sha: 'b'.repeat(40)}, {event: 'pull_request'}, {status: 'in_progress'}, {conclusion: 'failure'},
    {repository: {full_name: 'elsewhere/tormie'}}, {head_repository: {full_name: 'elsewhere/tormie'}},
  ]) {
    assert.throws(() => verifyPublicCliCandidateRun({...run, ...changes}, expected), /CLI candidate run/);
  }
});

test('the public release contains a Windows x64 PE executable, not a renamed Linux build', async t => {
  assert.ok(files.includes('package/bin/win32-x64/tormie.exe'));
  const wrong = archive(t, files, manifest, {'win32-x64': {platform: 'linux-x64'}});
  await assert.rejects(verifyPublicCliArchive(wrong.tarball, manifest, wrong.sha256), /win32-x64.*invalid executable header/);
});
