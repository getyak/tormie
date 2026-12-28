import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { packageMacCli } from '../../../apps/macos-prototype/package-cli.mjs';
import { SessionVault } from '../../../apps/macos-prototype/session-vault.mjs';
import {grantSyntheticProcessing} from '../../../tests/helpers/privacy.mjs';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';

assert.equal(process.platform, 'darwin');
assert.ok(process.argv[2], 'Pass the absolute path of the candidate binary.');
const exec = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'tormie-cli-mac-account-'));
const name = 'cutover-' + randomBytes(8).toString('hex');
const bundle = join(directory, 'Synthetic Tormie.app');
const contents = join(bundle, 'Contents');
const resources = join(contents, 'Resources');
const vaultPath = join(resources, 'TormieSessionVault');
const data = join(directory, 'fixture');
const app = createApplication({
  config: configuration({ TORMIE_DATA_DIR: data }),
  fetchImpl: () => assert.fail('The CLI must never contact a provider in this test.'),
});
let delayGrant = false;
let pendingGrant;
const server = createServer(async (request, response) => {
  if (delayGrant && request.url === '/api/v1/tokens' && request.method === 'POST') {
    delayGrant = false;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    pendingGrant = JSON.parse(Buffer.concat(chunks));
    response.destroy();
    return;
  }
  app.handle(request, response);
});
let vault, run;
try {
  await new Promise((ready, fail) => server.once('error', fail).listen(0, '127.0.0.1', ready));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const owner = app.store.createUser('synthetic-mac-cli@example.invalid', 'synthetic-mac-password');
  const browser = app.store.issueSession(owner.id);
  await mkdir(resources, { recursive: true });
  const { entry } = await packageMacCli(bundle, { binary: resolve(process.argv[2]) });
  await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.cubxxw.tormie.pi-prototype</string>
<key>CFBundleExecutable</key><string>tormie</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`);
  await writeFile(join(resources, 'runtime.json'), JSON.stringify({ service: origin, data, sessionNamespace: name }));
  await writeFile(join(data, 'account-state.json'), JSON.stringify({
    mode: 'account', lastEmail: owner.email, requiresSignIn: false,
  }));
  // Compile the actual app-side vault and sign the synthetic bundle locally.
  await exec('/usr/bin/swiftc', ['-swift-version', '5', '-framework', 'Security',
    resolve('apps/macos-prototype/SessionVault.swift'), '-o', vaultPath], { timeout: 60_000 });
  await exec('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle]);
  vault = new SessionVault(vaultPath, origin, { namespace: name });
  await vault.save({
    token: browser.token, expiresAt: browser.expires_at, origin,
    user: { id: owner.id, email: owner.email }, verifiedEmail: owner.email,
  });
  run = async (...args) => {
    const output = await exec(entry, args, {
      env: { HOME: process.env.HOME, PATH: '', TMPDIR: process.env.TMPDIR,
        TORMIE_NATIVE_PROFILE: name, TORMIE_PROTO_DATA: data, TORMIE_SESSION_NAMESPACE: name,
        TORMIE_SERVICE_URL: origin },
      timeout: 16_000,
    });
    assert.doesNotMatch(output.stdout + output.stderr, /tm[sk]_[A-Za-z0-9_-]{43}/);
    return JSON.parse(output.stdout);
  };
  assert.equal((await run('auth', 'status')).state, 'not_configured');
  await assert.rejects(run('auth', 'connect', '--app', bundle, '--expected-email', 'other@example.invalid'),
    error => JSON.parse(error.stderr).error.code === 'workspace_mismatch');
  const linked = await run('auth', 'connect', '--app', bundle, '--expected-email', owner.email);
  assert.equal(linked.account.id, owner.id);
  assert.deepEqual(linked.scopes, ['records:read', 'messages:read', 'space:read']);
  assert.equal((await run('auth', 'connect', '--app', bundle)).reused, true);
  assert.equal((await run('auth', 'status')).connected, true);
  assert.equal((await run('notes', 'list')).total, 0);
  // A read-only Mac profile must not shadow the separate chat grant during recovery.
  grantSyntheticProcessing(app, owner);
  const chat = await run('auth', 'connect', '--app', bundle, '--access', 'chat', '--expected-email', owner.email);
  assert.equal(chat.account.id, owner.id);
  const submitted = await run('ask', 'Synthetic test only', '--wait', '0', '--key', 'synthetic:ask');
  assert.ok(submitted.run.id);
  assert.equal((await run('runs', 'read', '--id', submitted.run.id)).run.id, submitted.run.id);
  assert.equal((await run('auth', 'status', '--access', 'chat')).connected, true);
  assert.equal((await run('auth', 'disconnect', '--access', 'chat')).revoked, true);
  await assert.rejects(run('runs', 'read', '--id', submitted.run.id),
    error => JSON.parse(error.stderr).error.code === 'scope_denied');
  await assert.rejects(run('notes', 'create', '--text', 'Synthetic denied write'),
    error => JSON.parse(error.stderr).error.code === 'scope_denied');
  await assert.rejects(run('auth', 'disconnect', '--expected-email', 'other@example.invalid'),
    error => JSON.parse(error.stderr).error.code === 'workspace_mismatch');
  assert.equal((await run('auth', 'status')).connected, true);
  assert.equal((await run('auth', 'disconnect')).revoked, true);
  assert.equal((await run('auth', 'status')).state, 'not_configured');
  delayGrant = true;
  await assert.rejects(run('auth', 'connect', '--app', bundle),
    error => JSON.parse(error.stderr).error.code === 'connection_failed');
  assert.equal((await run('auth', 'disconnect')).revoked, false);
  assert.equal((await run('auth', 'status')).state, 'revocation_pending');
  assert.ok(pendingGrant?.name);
  const late = app.store.issueSession(owner.id, {kind:'api',name:pendingGrant.name,scopes:pendingGrant.scopes});
  assert.equal((await run('auth', 'disconnect')).revoked, true);
  const unavailable = await fetch(origin + '/api/v1/auth/session', { headers: { Authorization: 'Bearer ' + late.token } });
  assert.equal((await unavailable.json()).user, null);
  const session = await fetch(origin + '/api/v1/auth/session', { headers: { Authorization: 'Bearer ' + browser.token } });
  assert.equal((await session.json()).user.id, owner.id);
  console.log('Rust Mac account bridge verified signature, separate Keychain grant, repeat connection, expiry metadata and scoped revocation.');
} finally {
  if (run) await run('auth', 'disconnect', '--access', 'chat').catch(() => {});
  if (run) await run('auth', 'disconnect').catch(() => {});
  if (vault) await vault.clear();
  server.closeAllConnections();
  await new Promise(ready => server.close(ready));
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
