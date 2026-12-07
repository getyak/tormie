// Run the actual native binary and Web settings against one disposable workspace.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createPreviewServer, closePreviewServer } from '../../../scripts/serve.mjs';
import { configuration } from '../../../server/config.mjs';
import { createApplication } from '../../../server/http.mjs';

const exec = promisify(execFile);
assert.equal(process.platform, 'darwin', 'This smoke test exercises Mac Keychain.');
assert(process.argv[2], 'Pass the absolute path of the candidate binary.');
const binary = resolve(process.argv[2]);
const prefix = 'qa-' + randomBytes(12).toString('hex');
const directory = await mkdtemp(join(tmpdir(), 'tormie-native-device-smoke-'));
const app = createApplication({
  config: configuration({ TORMIE_DATA_DIR: directory }),
  fetchImpl: async () => { throw Error('Unexpected provider in the synthetic workspace.'); },
});
const service = createPreviewServer({ application: app });
const profiles = ['write', 'read', 'cancel'].map((_, index) => prefix + '-' + index);
const children = new Set();
const email = 'synthetic-device-cli@example.invalid';
const password = 'synthetic-device-password';

function profileEnvironment(profile) {
  return { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    TMPDIR: process.env.TMPDIR, TORMIE_NATIVE_PROFILE: profile };
}

async function command(profile, args) {
  const output = await exec(binary, args, { env: profileEnvironment(profile), timeout: 12000 });
  assert.doesNotMatch(output.stdout + output.stderr, /tmk_[A-Za-z0-9_-]{43}/);
  return JSON.parse(output.stdout);
}

function login(profile, accessArgs, origin) {
  const child = spawn(binary, ['auth', 'login', '--no-open', '--base-url', origin,
    '--expected-email', email, ...accessArgs], { env: profileEnvironment(profile), stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  let stdout = '', stderr = '';
  let publish;
  const code = new Promise(resolveCode => { publish = resolveCode; });
  const done = new Promise((finish, fail) => {
    child.once('error', fail);
    child.once('close', exit => { children.delete(child); finish({ exit, stdout, stderr }); });
  });
  child.stdout.on('data', data => { stdout += data; });
  child.stderr.on('data', data => {
    stderr += data;
    const match = stderr.match(/enter code ([A-Z2-9]{4}-[A-Z2-9]{4})\b/i);
    if (match) publish(match[1]);
  });
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('CLI did not show the verification code within 20 seconds.')), 20000);
    timer.unref();
  });
  const visible = Promise.race([code, deadline, done.then(() => { throw Error('CLI exited before showing the verification code.'); })]);
  void visible.finally(() => clearTimeout(timer)).catch(() => {});
  return { child, code: visible, done };
}

let browser;
try {
  await new Promise((ready, fail) => service.once('error', fail).listen(0, '127.0.0.1', ready));
  const origin = 'http://127.0.0.1:' + service.address().port;
  const owner = app.store.createUser(email, password);
  const issue = app.store.issueSession.bind(app.store);
  app.store.issueSession = (id, settings) => issue(id,
    settings?.apiTokenHash && settings.scopes.length === 1 ? { ...settings, days: 5 } : settings);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  assert.equal((await context.request.post(origin + '/api/v1/auth/email/login', {
    data: { email, password },
  })).status(), 200);
  const page = await context.newPage();
  async function approve(pending, scopeLabel) {
    await page.goto(origin + '/?settings=developer');
    await page.getByRole('textbox', { name: 'Verification code' }).fill(await pending.code);
    await page.getByRole('button', { name: 'Review access' }).click();
    await page.getByText(scopeLabel, { exact: true }).waitFor();
    await page.getByText(email, { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Approve CLI sign-in' }).click();
    const result = await pending.done;
    assert.equal(result.exit, 0, 'The terminal should claim the approved grant.');
    assert.doesNotMatch(result.stdout + result.stderr, /tmk_[A-Za-z0-9_-]{43}/);
    const session = JSON.parse(result.stdout);
    assert.equal(session.account.id, owner.id);
    return session;
  }

  const signedOut = await command(profiles[0], ['auth', 'status']);
  assert.equal(signedOut.connected, false);
  await assert.rejects(command(profiles[0], ['notes', 'create', '--text', 'Synthetic login required']),
    error => JSON.parse(error.stderr).error.code === 'login_required');

  const writer = await approve(login(profiles[0], ['--access', 'write'], origin), 'Read and write access');
  assert.deepEqual(writer.scopes, ['records:read', 'records:write']);
  assert.equal(writer.expires_soon, false);
  const written = await command(profiles[0], ['notes', 'create', '--text', 'Synthetic Keychain note',
    '--idempotency-key', 'synthetic-keychain-note']);
  assert.equal(written.record.text, 'Synthetic Keychain note');
  assert.equal((await command(profiles[0], ['notes', 'list'])).total, 1);
  await assert.rejects(command(profiles[0], ['auth', 'logout', '--expected-email', 'other@example.invalid']),
    error => JSON.parse(error.stderr).error.code === 'workspace_mismatch');
  assert.equal((await command(profiles[0], ['auth', 'status'])).connected, true);
  assert.equal((await command(profiles[0], ['auth', 'logout'])).revoked, true);
  assert.equal((await command(profiles[0], ['auth', 'status'])).connected, false);
  assert.equal((await (await context.request.get(origin + '/api/v1/auth/session')).json()).user.id, owner.id);

  const reader = await approve(login(profiles[1], [], origin), 'Read-only access');
  assert.deepEqual(reader.scopes, ['records:read']);
  assert.equal(reader.expires_soon, true);
  const nearExpiry = await exec(binary, ['notes', 'list'], { env: profileEnvironment(profiles[1]), timeout: 12000 });
  assert.equal(JSON.parse(nearExpiry.stdout).total, 1);
  const notice = JSON.parse(nearExpiry.stderr).notice;
  assert.equal(notice.code, 'credential_expiring');
  assert.match(notice.next_action, /auth logout.*auth login/);
  assert.doesNotMatch(nearExpiry.stdout + nearExpiry.stderr, /tmk_[A-Za-z0-9_-]{43}/);
  await assert.rejects(command(profiles[1], ['notes', 'create', '--text', 'Synthetic write rejected']),
    error => JSON.parse(error.stderr).error.code === 'scope_denied');
  assert.equal((await command(profiles[1], ['auth', 'logout'])).revoked, true);

  const unfinished = login(profiles[2], [], origin);
  await unfinished.code;
  unfinished.child.kill('SIGTERM');
  await unfinished.done;
  assert.equal((await command(profiles[2], ['auth', 'status'])).status, 'pending');
  await command(profiles[2], ['auth', 'logout']);
  assert.equal((await command(profiles[2], ['auth', 'status'])).connected, false);
  assert.equal(app.store.db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE kind='api'").get().count, 0);
  console.log('Native device login passed: signed-in Web approval, actual Keychain, scoped writes and reads, expiry reminder, cancellation, revocation, and browser-session preservation.');
} finally {
  await Promise.all([...children].map(child => new Promise(done => {
    child.once('close', done);
    child.kill('SIGTERM');
  })));
  const cleanup = await Promise.allSettled(profiles.map(async profile => {
    await command(profile, ['auth', 'logout']);
    assert.equal((await command(profile, ['auth', 'status'])).status, 'signed_out');
    await rm(join(homedir(), 'Library/Application Support/Tormie Native CLI',
      'authorization-' + profile + '.lock'), { force: true });
  }));
  if (browser) await browser.close();
  service.closeAllConnections();
  await closePreviewServer(service, app);
  await rm(directory, { recursive: true, force: true });
  assert.equal(cleanup.filter(result => result.status === 'rejected').length, 0, 'The smoke test must clean up all disposable Keychain profiles.');
}
