import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, stat} from 'node:fs/promises';

function hasExecutableHeader(bytes, platform) {
  if (bytes.length < 24) return false;
  if (platform === 'win32-x64') {
    // The DOS stub points to a PE signature followed by a COFF header and PE32+ optional header.
    if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) return false;
    const offset = bytes.readUInt32LE(0x3c);
    return offset >= 64 && offset + 26 <= bytes.length && bytes.readUInt32LE(offset) === 0x4550 &&
      bytes.readUInt16LE(offset + 4) === 0x8664 && (bytes.readUInt16LE(offset + 22) & 0x2002) === 2 &&
      bytes.readUInt16LE(offset + 24) === 0x20b;
  }
  if (platform === 'darwin-arm64' || platform === 'darwin-x64') {
    const cpu = platform === 'darwin-arm64' ? 0x0100000c : 0x01000007;
    return bytes.readUInt32LE(0) === 0xfeedfacf && bytes.readUInt32LE(4) === cpu && bytes.readUInt32LE(12) === 2;
  }
  if (platform === 'linux-arm64' || platform === 'linux-x64') {
    const machine = platform === 'linux-arm64' ? 183 : 62;
    return bytes.readUInt32BE(0) === 0x7f454c46 && bytes[4] === 2 && bytes[5] === 1 &&
      [2, 3].includes(bytes.readUInt16LE(16)) && bytes.readUInt16LE(18) === machine;
  }
  return false;
}

export async function verifyPublicCliArchiveLicense(tarball) {
  const license = execFileSync('tar', ['-xOzf', tarball, 'package/LICENSE'], {maxBuffer: 64 * 1024, timeout: 30000});
  const repositoryLicense = await readFile(new URL('../LICENSE', import.meta.url));
  assert.ok(license.equals(repositoryLicense), 'Candidate license differs from repository LICENSE');
}

export function verifyPublicCliCandidateRun(run, {repository, sha, runId, workflowId}) {
  assert.ok(String(run?.id) === runId && String(run.workflow_id) === workflowId &&
    run.path === '.github/workflows/cli-candidate.yml' &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === sha &&
    run.status === 'completed' && run.conclusion === 'success',
  'A successful CLI candidate run from this main revision is required');
}

export async function verifyPublicCliArchive(tarball, manifest, expectedSha256) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) throw new Error('Expected the candidate SHA-256');
  if ((await stat(tarball)).size > 64 * 1024 * 1024) throw new Error('Candidate archive is too large');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(tarball)) hash.update(chunk);
  if (hash.digest('hex') !== expectedSha256) throw new Error('Candidate archive SHA-256 does not match');

  const archive = (...args) => execFileSync('tar', args, {encoding: 'utf8', maxBuffer: 64 * 1024, timeout: 30000});
  const paths = archive('-tzf', tarball).replace(/\n$/, '').split('\n');
  const binaryPaths = manifest.tormiePlatforms.map(platform => `package/bin/${platform}/${platform === 'win32-x64' ? 'tormie.exe' : 'tormie'}`);
  const expectedPaths = ['package/package.json', 'package/README.md', 'package/LICENSE', 'package/run.mjs', 'package/mcp.mjs', ...binaryPaths];
  assert.deepEqual([...paths].sort(), expectedPaths.sort(), 'Candidate tarball does not match the public file list');
  const modes = archive('-tvzf', tarball).replace(/\n$/, '').split('\n').map(line => line.split(/\s/, 1)[0]);
  assert.ok(modes.length === paths.length && modes.every(mode => /^-[rwx-]{9}$/.test(mode)),
    'Candidate entries must be regular files');
  await verifyPublicCliArchiveLicense(tarball);
  for (const [index, path] of binaryPaths.entries()) {
    const platform = manifest.tormiePlatforms[index];
    assert.equal(modes[paths.indexOf(path)][3], 'x', `Candidate ${platform} binary is not executable`);
    const binary = execFileSync('tar', ['-xOzf', tarball, path], {maxBuffer: 64 * 1024 * 1024, timeout: 30000});
    assert.ok(hasExecutableHeader(binary, platform), `Candidate ${platform} binary has an invalid executable header`);
  }
  const packageJson = JSON.parse(archive('-xOzf', tarball, 'package/package.json'));
  assert.deepEqual(packageJson, manifest, 'Candidate package manifest differs from the current checkout');
}
