import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, chmod, copyFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';

const [root, phase] = process.argv.slice(2);
const file = name => join(root, `product04-${phase}-${name}.json`);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
async function save(name, value) {
  const temporary = file(name) + '.tmp';
  await writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
  await rename(temporary, file(name));
}
const config = await json(join(root, 'synthetic-config.json'));
const credentials = await json(join(root, 'product04-sign-in.json'));
const { user } = await json(join(root, 'synthetic-auth.json'));
assert.equal(new URL(config.origin).hostname, '127.0.0.1');
assert.match(credentials.email, /@example\.invalid$/);

const directory = await mkdtemp(join(root, `mac-${phase}-`));
const helper = join(directory, 'fixture-vault.mjs');
const sessionFile = join(directory, 'session.json');
await copyFile('apps/macos-prototype/tests/fixture-vault.mjs', helper);
await chmod(helper, 0o700);
const mac = spawn(process.execPath, ['apps/macos-prototype/server.mjs'], {
  env: {
    PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter), TMPDIR: directory, PORT: '0',
    TORMIE_PROTO_DATA: join(directory, 'workspace'), TORMIE_SERVICE_URL: config.origin,
    TORMIE_KEYCHAIN_HELPER: helper, TORMIE_FIXTURE_VAULT: sessionFile, NVM_DIR: join(directory, 'empty-nvm'),
    TORMIE_PI_BIN: join(directory, 'unused-pi'), TORMIE_CODEX_BIN: join(directory, 'unused-codex'),
    TORMIE_CLAUDE_BIN: join(directory, 'unused-claude'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
mac.stderr.resume();
const browsers = [];
let closing;
function dispose() {
  return closing ??= (async () => {
    await Promise.allSettled(browsers.map(browser => browser.close()));
    if (mac.exitCode === null && mac.signalCode === null) {
      const closed = once(mac, 'exit');
      mac.kill('SIGTERM');
      if (!await Promise.race([closed.then(() => true), delay(6000, false, { ref: false })])) {
        mac.kill('SIGKILL');
        await closed;
      }
    }
    await rm(sessionFile, { force: true });
  })();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void dispose().finally(() => process.exit(130)); });

async function macReady() {
  const lines = createInterface({ input: mac.stdout });
  try {
    for await (const line of lines) {
      try { const entry = JSON.parse(line); if (entry.ready) return entry.url; } catch { /* Other startup output. */ }
    }
  } finally { lines.close(); mac.stdout.resume(); }
  throw new Error('The isolated Mac host exited before announcing its listener.');
}

async function readExpected() {
  const captureIdleTimeout = 10 * 60 * 1000;
  let savedCount = 0;
  let deadline;
  while (true) {
    try { return await json(file('expected')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }

    if (deadline === undefined) {
      try { await access(file('native-start')); deadline = Date.now() + captureIdleTimeout; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (deadline !== undefined) {
      // Hosted XCTest may spend minutes waiting for UI quiescence between saves.
      // Extend the wait only after another capture reaches the durable outbox.
      let outbox;
      try { outbox = await json(file('outbox')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (Array.isArray(outbox) && outbox.length > savedCount && outbox.length <= 10) {
        savedCount = outbox.length;
        deadline = Date.now() + captureIdleTimeout;
      }
      if (Date.now() >= deadline) {
        throw new Error(`iOS capture progress stopped at ${savedCount}/10 durable notes before reconnection.`);
      }
    }
    await delay(150);
  }
}

async function openReader(engine, kind, origin) {
  const browser = await engine.launch({ headless: true });
  browsers.push(browser);
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const pageErrors = [];
  const mediaRequests = [];
  page.on('pageerror', error => { if (pageErrors.length < 3) pageErrors.push(error.message); });
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (!path.includes('/assets/')) return;
    mediaRequests.push({ path, status: response.status() });
    if (mediaRequests.length > 128) mediaRequests.shift();
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const email = kind === 'mac' ? '#auth-email' : '#authEmail';
  const password = kind === 'mac' ? '#auth-password' : '#authPassword';
  await page.locator(email).fill(credentials.email);
  await page.locator(password).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  try {
    await page.waitForFunction(ids => ids.some(id => document.querySelector(`[data-record="${id}"]`)),
      config.fixtures.map(item => item.id), { timeout: 45_000 });
  } catch (error) {
    const state = await page.evaluate(() => ({
      recordCount: document.querySelectorAll('[data-record]').length,
      signInVisible: Boolean(document.querySelector('#authForm, #sign-in-form')),
      desktopMounted: Boolean(document.querySelector('[data-desktop-application]')),
      headings: Array.from(document.querySelectorAll('h1,h2')).slice(0, 4).map(item => item.textContent),
    }));
    const response = await page.request.get(origin + (kind === 'mac' ? '/api/account/status' : '/api/v1/auth/session'), { timeout: 4000 });
    const account = response.ok() ? await response.json() : {};
    throw new Error(`${kind} Notes did not open: ${JSON.stringify({ ...state, pageErrors,
      accountStatus: account.account?.status ?? response.status(), desktopEnabled: account.account?.capabilities?.desktop_application })}`, { cause: error });
  }
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  return { kind, origin, page, mediaRequests, navigationCount: () => navigations };
}

async function api(reader, path, headers = {}) {
  const result = await reader.page.request.get(reader.origin + path, { headers, timeout: 12_000 });
  assert.equal(result.status(), 200, `${reader.kind} ${path}`);
  return result;
}

async function identity(reader) {
  const mac = reader.kind === 'mac';
  const result = await (await api(reader, mac ? '/api/account/status' : '/api/v1/auth/session')).json();
  const account = mac ? result.account : result.user;
  assert.equal(mac ? account.userId : account.id, user.id, `${reader.kind} stays in the synthetic owner’s workspace`);
  return mac
    ? { 'X-Tormie-Prototype': '1', 'X-Tormie-Workspace': account.workspaceKey, 'X-Tormie-Epoch': String(account.generation) }
    : { 'X-Tormie-User-ID': account.id };
}

async function verifyReader(reader, expected) {
  const ids = expected.map(item => item.id);
  const started = Date.now();
  try {
    await reader.page.waitForFunction(ids => ids.every(id => document.querySelector(`[data-record="${id}"]`)), ids, { timeout: 48_000 });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    const missing = await reader.page.evaluate(ids => ids.filter(id => !document.querySelector(`[data-record="${id}"]`)), ids);
    const headers = await identity(reader);
    const prefix = reader.kind === 'mac' ? '/api/shared/' : '/api/v1/';
    const statuses = await Promise.all(expected.filter(item => missing.includes(item.id)).map(async item => {
      const response = await reader.page.request.get(reader.origin + prefix + 'records/' + item.id, { headers, timeout: 5000 });
      return `${item.kind}=${response.status()}`;
    }));
    assert.fail(`${reader.kind} timed out, missing ${missing.length}/${ids.length}, record API results: ${statuses.join(', ')}`);
  }
  console.log(`${reader.kind} rendered ${ids.length} cards after ${Date.now() - started}ms`);
  assert.equal(reader.navigationCount(), 0, `${reader.kind} received cards without navigating or reloading`);
  const headers = await identity(reader);
  const prefix = reader.kind === 'mac' ? '/api/shared/' : '/api/v1/';
  for (const original of expected) {
    const card = reader.page.locator(`[data-record="${original.id}"]`);
    assert.equal(await card.count(), 1, `${reader.kind} renders each iOS card once`);
    assert.equal(Date.parse(await card.locator('time.card-record-time').getAttribute('datetime')), Date.parse(original.captured_at));
    if (original.text) {
      const copy = card.locator('.note-markdown > p, .note-markdown > .note-card-writing > p').first();
      assert.equal(await copy.textContent(), original.text, `${reader.kind} preserves the rendered original text`);
    }
    const renderedTags = await card.locator('.record-tag').evaluateAll(buttons => buttons.map(button => button.dataset.recordTag).sort());
    assert.deepEqual(renderedTags, original.tags);
    const { record } = await (await api(reader, prefix + 'records/' + original.id, headers)).json();
    assert.equal(record.id, original.id);
    assert.equal(record.kind, original.kind);
    assert.equal(record.text, original.text);
    assert.equal(Date.parse(record.captured_at), Date.parse(original.captured_at));
    if (original.timezone) assert.equal(record.meta.timezone, original.timezone);
    assert.deepEqual([...record.tags].sort(), original.tags);
    assert.deepEqual(record.assets.map(({ sha256, mime_type, size_bytes }) => ({ sha256, mime_type, size_bytes })), original.assets);
    for (const asset of record.assets) {
      if (asset.mime_type.startsWith('image/')) {
        const tileSelector = `[data-record="${original.id}"] [data-note-photo][data-asset="${asset.id}/0"]`;
        const tile = reader.page.locator(tileSelector);
        await tile.scrollIntoViewIfNeeded();
        await reader.page.waitForFunction(selector => ['ready', 'failed'].includes(document.querySelector(selector)?.dataset.photoState),
          tileSelector, { timeout: 15_000 });
        const state = await tile.locator('img').evaluate(node => ({ width: node.naturalWidth, hidden: node.hidden }));
        assert.ok(state.width > 0 && !state.hidden, `${reader.kind} displays the photo (${JSON.stringify({ ...state,
          responses: reader.mediaRequests.filter(entry => entry.path.includes(asset.id)) })})`);
      } else if (asset.mime_type.startsWith('audio/')) {
        const originalAudio = card.locator(`[data-voice-asset="${asset.id}"]`);
        await originalAudio.getByRole('button', { name: 'Play original audio', exact: true }).waitFor();
      }
      const content = await (await api(reader, prefix + 'assets/' + asset.id, headers)).body();
      assert.equal(content.length, asset.size_bytes);
      assert.equal(createHash('sha256').update(content).digest('hex'), asset.sha256);
    }
  }
  assert.equal(reader.navigationCount(), 0);
  return ids.length;
}

try {
  const macOrigin = await macReady();
  const readers = await Promise.all([openReader(chromium, 'web', config.origin), openReader(webkit, 'mac', macOrigin)]);
  await Promise.all(readers.map(identity));
  await save('desktop-ready', { web: true, mac: true });
  const expected = await readExpected();
  assert.equal(expected.length, 10);
  assert.equal(new Set(expected.map(item => item.id)).size, 10);
  for (const reader of readers) {
    assert.equal(reader.navigationCount(), 0);
    for (const item of expected) assert.equal(await reader.page.locator(`[data-record="${item.id}"]`).count(), 0);
  }
  const webReader = readers.find(reader => reader.kind === 'web');
  const webHeaders = await identity(webReader);
  for (const item of expected) {
    const before = await webReader.page.request.get(`${webReader.origin}/api/v1/records/${item.id}`, { headers: webHeaders });
    assert.equal(before.status(), 404, 'An iOS capture reached the service before reconnection');
  }
  await save('desktop-offline', { web: 0, mac: 0 });
  const [web, macCount] = await Promise.all(readers.map(reader => verifyReader(reader, expected)));
  await save('desktop-result', { web, mac: macCount, host: 'Mac account service and WebKit desktop UI' });
} finally {
  await dispose();
}
