import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CliError } from '../fixtures/cli-before-rust/catalog.mjs';

test('Mac CLI chooses its own or explicit verified App and refuses ambiguous defaults', async t => {
  const { selectMacApp } = await import('../fixtures/cli-before-rust/installation.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tormie-cli-select-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const system = join(root, 'Applications', 'Tormie.app');
  const user = join(root, 'Home', 'Applications', 'Tormie.app');
  const untrusted = join(root, 'Unsigned.app');
  for (const app of [system, user, untrusted]) await mkdir(app, { recursive: true });
  const alias = join(root, 'Alias.app');
  await symlink(system, alias);
  const checks = [];
  const verify = async (app, { allowLocalBuild }) => {
    checks.push([app, allowLocalBuild]);
    if (app === untrusted) throw new CliError('mac_app_unverified', 'Unverified App.');
  };
  const options = { bundledApp: null, standardApps: [system, user], verify };
  assert.equal(await selectMacApp(undefined, { ...options, bundledApp: system }), system);
  assert.deepEqual(checks.splice(0), [[system, false]]);
  assert.equal(await selectMacApp(user, { ...options, bundledApp: system }), user);
  assert.deepEqual(checks.splice(0), [[user, false]]);
  assert.equal(await selectMacApp(system, { ...options, bundledApp: system }), system);
  assert.deepEqual(checks.splice(0), [[system, true]]);
  await assert.rejects(selectMacApp(undefined, options), error => error.code === 'mac_app_ambiguous');
  assert.equal(await selectMacApp(undefined, { ...options, standardApps: [system, alias] }), system);
  assert.equal(await selectMacApp(undefined, { ...options, standardApps: [untrusted, user] }), user);
  await assert.rejects(selectMacApp(untrusted, options), error => error.code === 'mac_app_unverified');
  await assert.rejects(selectMacApp(join(root, 'Missing.app'), options), error => error.code === 'mac_app_missing');
});

test('ad-hoc Mac builds require an explicit path from the same bundled CLI', {
  skip: process.platform !== 'darwin',
}, async t => {
  const { selectMacApp } = await import('../fixtures/cli-before-rust/installation.mjs');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tormie-cli-signature-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = join(root, 'Tormie.app'), contents = join(app, 'Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await copyFile('/usr/bin/true', join(contents, 'MacOS/Tormie'));
  await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.cubxxw.tormie.pi-prototype</string>
<key>CFBundleExecutable</key><string>Tormie</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`);
  await promisify(execFile)('/usr/bin/codesign', ['--force', '--sign', '-', app]);
  await assert.rejects(selectMacApp(undefined, { bundledApp: app }), error => error.code === 'mac_app_unverified');
  await assert.rejects(selectMacApp(app, { bundledApp: null }), error => error.code === 'mac_app_unverified');
  assert.equal(await selectMacApp(app, { bundledApp: app }), app);
});
