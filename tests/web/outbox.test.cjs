'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:http');
const { createHash, randomUUID } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const {useLegacyWorkspace}=require('./helpers/legacy-capabilities.cjs');

async function fixture(t, { quotaFailure = false, serviceWorkers = 'allow' } = {}) {
  const [{ createPreviewServer }, { createApplication }, { configuration }] = await Promise.all([import('../../scripts/serve.mjs'), import('../../server/http.mjs'), import('../../server/config.mjs')]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-outbox-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const a = app.store.createUser('synthetic-outbox-a@example.test', 'synthetic-outbox-password');
  const b = app.store.createUser('synthetic-outbox-b@example.test', 'synthetic-outbox-password');
  // These account-switch tests keep the same mounted tab, including gated
  // IndexedDB callbacks. Both fixtures represent established workspaces.
  for (const user of [a, b]) {
    (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user);
    const progress = app.onboarding.get(user.id);
    app.onboarding.save(user.id, { expected_version: progress.version, status: 'skipped', step: 'finish' }, 'synthetic-established-' + user.id);
  }
  const preview = createPreviewServer(), writes = [], assetWrites = [];
  let dropRecordResponse = false, dropAssetResponse = false, asrCalls = 0;
  const server = createServer((request, response) => {
    if (request.method === 'POST' && request.url === '/api/v1/records') {
      writes.push(request.headers['idempotency-key']);
      if (dropRecordResponse) { dropRecordResponse = false; response.end = () => { response.destroy(); return response; }; }
    }
    if (request.method === 'POST' && request.url === '/api/v1/assets') { assetWrites.push(request.headers['idempotency-key']); if (dropAssetResponse) { dropAssetResponse = false; response.end = () => { response.destroy(); return response; }; } }
    if (request.url === '/api/v1/voice/transcribe') asrCalls++;
    return request.url.startsWith('/api/v1/') ? app.handle(request, response) : preview.emit('request', request, response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  // WebKit's ephemeral test sessions reject IndexedDB Blob writes with
  // UnknownError. Exercise disk-backed browser storage for durability proof.
  const browser = process.env.TORMIE_TEST_BROWSER === 'webkit' ? null : await chromium.launch({ headless: true });
  const context = browser ? await browser.newContext({ acceptDownloads: true, serviceWorkers }) : await webkit.launchPersistentContext(join(directory, 'browser-profile'), { headless: true, acceptDownloads: true, serviceWorkers });
  await useLegacyWorkspace(context);
  if (quotaFailure) await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) { if (this.name === 'items') throw new DOMException('Synthetic quota rejection', 'QuotaExceededError'); return put.apply(this, args); };
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await context.close(); if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); assert.deepEqual(errors, []); });
  async function signIn(account) {
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill('synthetic-outbox-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.locator('#workspace').waitFor();
    // These tests start from an established workspace. Explicitly skip the
    // first-use guide through the real API instead of inferring it from records.
    const progress = await context.request.get(origin + '/api/v1/onboarding', { headers: { 'X-Tormie-User-ID': account.id } });
    assert.equal(progress.status(), 200);
    const { onboarding } = await progress.json();
    if (onboarding.status === 'active') {
      const skipped = await context.request.put(origin + '/api/v1/onboarding', { headers: { 'Idempotency-Key': randomUUID(), 'X-Tormie-User-ID': account.id }, data: { expected_version: onboarding.version, status: 'skipped', step: 'finish' } });
      assert.equal(skipped.status(), 200);
      await page.reload();
      await chooseView(page, 'records');
    }
    await page.locator('#captureForm').waitFor();
  }
  async function signOut() { await page.getByRole('button', { name: 'Open account', exact: true }).click(); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.locator('#authForm').waitFor(); }
  await page.goto(origin);
  await signIn(a);
  return { app, a, b, page, context, origin, writes, assetWrites, signIn, signOut, asrCalls: () => asrCalls, dropNextRecordResponse() { dropRecordResponse = true; }, dropNextAssetResponse() { dropAssetResponse = true; } };
}

// Keep gated requests outside the shell worker so WebKit also reaches the
// Playwright response gates. Offline acceptance below keeps the real worker.
test('an outbox opened offline restores Sync now on reconnect without closing the original', async t => {
  const { page, context, app, a, writes } = await fixture(t, { serviceWorkers: 'block' });
  await context.setOffline(true);
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic reconnect with the outbox still open.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#captureInput').value === '');
  await page.locator('#outboxButton').click();
  await page.getByRole('dialog').getByText('Synthetic reconnect with the outbox still open.', { exact: true }).waitFor();
  assert.equal(await page.locator('#syncOutbox').isDisabled(), true);
  await context.setOffline(false);
  await page.waitForFunction(() => navigator.onLine && !document.querySelector('#syncOutbox').disabled, null, { timeout: 2000 });
  await page.locator('#syncOutbox').click();
  await page.getByRole('dialog').getByText('No queued items for this account.', { exact: true }).waitFor();
  assert.deepEqual(app.store.listRecords(a.id).records.map(record => record.text), ['Synthetic reconnect with the outbox still open.']);
  assert.equal(writes.length, 1);
});

test('an old account finishing a delayed queue read restores the current account’s sync control', async t => {
  const { page, b, signOut, signIn } = await fixture(t, { serviceWorkers: 'block' });
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.locator('#accountOutbox').click();
  await page.locator('#syncOutbox').waitFor();
  await page.evaluate(async () => {
    const { Outbox } = await import('/outbox.mjs');
    const list = Outbox.prototype.list;
    let hold = true;
    const waiting = new Promise(resolve => { window.releaseSyntheticQueueRead = resolve; });
    Outbox.prototype.list = async function (...args) {
      const value = await list.apply(this, args);
      if (hold) { hold = false; window.syntheticQueueReadHeld = true; await waiting; }
      return value;
    };
  });
  await page.locator('#syncOutbox').click();
  await page.waitForFunction(() => window.syntheticQueueReadHeld);
  try {
    await page.locator('#closeDialog').click();
    await signOut(); await signIn(b);
    await page.getByRole('button', { name: 'Open account', exact: true }).click();
    await page.locator('#accountOutbox').click();
    await page.locator('#syncOutbox').waitFor();
  } finally { await page.evaluate(() => window.releaseSyntheticQueueRead()); }
  await page.waitForFunction(() => !document.querySelector('#syncOutbox').disabled, null, { timeout: 2000 });
  assert.match(await page.getByRole('dialog').innerText(), /No queued items for this account/);
});

test('a slow account acknowledgement does not lock the next locally saved capture', async t => {
  const { page, context, app, a, writes } = await fixture(t, { serviceWorkers: 'block' });
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await context.route('**/api/v1/records', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    await waiting;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await page.getByLabel('Record text', { exact: true }).fill('Synthetic first slow capture.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#captureInput').value === '');
    await page.getByLabel('Record text', { exact: true }).fill('Synthetic second capture.');
    assert.equal(await page.locator('#saveCapture').isEnabled(), true, 'local durability releases Save before the network acknowledgement');
    assert.equal(await page.locator('#addFiles').isEnabled(), true);
    assert.equal(await page.locator('#voiceButton').isEnabled(), true);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#captureInput').value === '');
    await page.locator('#outboxButton').filter({ hasText: '2 waiting' }).waitFor();
  } finally { release(); }
  await page.waitForFunction(() => document.querySelector('#outboxSummary').hidden);
  assert.deepEqual(app.store.listRecords(a.id).records.map(record => record.text).sort(), ['Synthetic first slow capture.', 'Synthetic second capture.']);
  assert.equal(writes.length, 2);
  assert.equal(new Set(writes).size, 2, 'each explicit local save has its own stable request identity');
});

test('a slow message acknowledgement does not lock the next locally saved message', async t => {
  const { page, context, app, a } = await fixture(t, { serviceWorkers: 'block' });
  await chooseView(page, 'chat');
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await context.route('**/api/v1/messages', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    await waiting;
    await route.fulfill({ response }).catch(() => {});
  });
  try {
    await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic first slow message.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#chatInput').value === '');
    await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic second message.');
    assert.equal(await page.locator('#sendButton').isEnabled(), true, 'local durability releases Send before the network acknowledgement');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#chatInput').value === '');
    await page.locator('#outboxButton').filter({ hasText: '2 waiting' }).waitFor();
  } finally { release(); }
  await page.waitForFunction(() => document.querySelector('#outboxSummary').hidden);
  assert.deepEqual(app.store.listMessages(a.id).messages.filter(message => message.role === 'user').map(message => message.text).sort(), ['Synthetic first slow message.', 'Synthetic second message.']);
});

for (const kind of ['record', 'message']) for(const syncFirst of [false,true])
test(`a delayed local ${kind} completion cannot lock the next account (${syncFirst?'delivered':'queued'})`, async t => {
  const { page, a, b, signOut, signIn, app } = await fixture(t, { serviceWorkers: 'block' });
  // A startup/online flush may read IndexedDB while the editor still awaits
  // the resolved enqueue promise. Exercise both outcomes deterministically.
  if(!syncFirst)await page.route('**/api/v1/'+(kind==='record'?'records':'messages'),route=>{
    const request=route.request();
    return request.method()==='POST'&&request.postDataJSON()?.text==='Synthetic delayed account A original.'
      ? route.abort('internetdisconnected') : route.continue();
  });
  await page.evaluate(async () => {
    const { Outbox } = await import('/outbox.mjs');
    const enqueue = Outbox.prototype.enqueue;
    let hold = true;
    const waiting = new Promise(resolve => { window.releaseSyntheticEnqueue = resolve; });
    Outbox.prototype.enqueue = async function (...args) {
      const result = await enqueue.apply(this, args);
      if (hold) { hold = false; window.syntheticEnqueueCommitted = result.id; await waiting; window.syntheticEnqueueReleased = true; }
      return result;
    };
  });
  const input = kind === 'record' ? '#captureInput' : '#chatInput';
  const action = kind === 'record' ? '#saveCapture' : '#sendButton';
  if (kind === 'message') await chooseView(page, 'chat');
  await page.locator(input).fill('Synthetic delayed account A original.');
  if (syncFirst) {
    // Enter the real refresh before the editor is busy. Later refresh events
    // intentionally skip an in-progress save, even after IndexedDB commits.
    await page.evaluate(async () => {
      const { Outbox } = await import('/outbox.mjs');
      const list = Outbox.prototype.list;
      const waiting = new Promise(resolve => { window.releaseSyntheticList = resolve; });
      Outbox.prototype.list = async function (...args) {
        Outbox.prototype.list = list;
        window.syntheticListEntered = true;
        await waiting;
        return list.apply(this, args);
      };
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(() => window.syntheticListEntered);
  }
  await page.locator(action).click();
  await page.waitForFunction(() => window.syntheticEnqueueCommitted);
  try {
    if(syncFirst){
      // waitForFunction treats the Promise itself as truthy. Wait for the
      // actual IndexedDB transaction and the matching server receipt instead.
      const receipt = await page.evaluate(async owner => {
        const { Outbox } = await import('/outbox.mjs');
        const outbox = new Outbox(), id = window.syntheticEnqueueCommitted;
        window.releaseSyntheticList();
        const deadline = performance.now() + 10_000;
        while ((await outbox.list(owner)).some(item => item.id === id)) {
          if (performance.now() > deadline) throw new Error('The first account did not finish delivery');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return id;
      }, a.id);
      const received = kind === 'record' ? app.store.listRecords(a.id).records : app.store.listMessages(a.id).messages;
      assert.deepEqual(received.map(item => [item.id, item.text]), [[receipt, 'Synthetic delayed account A original.']]);
    }
    if (kind === 'message') await chooseView(page, 'records');
    await signOut(); await signIn(b);
    if (kind === 'message') await chooseView(page, 'chat');
    await page.locator(input).fill('Synthetic account B original.');
    assert.equal(await page.locator(action).isEnabled(), true, 'a new account starts with its own local commit state');
    await page.locator(action).click();
    await page.waitForFunction(selector => document.querySelector(selector).value === '', input);
    await page.waitForFunction(() => document.querySelector('#outboxSummary').hidden);
  } finally { await page.evaluate(() => window.releaseSyntheticEnqueue()); }
  await page.waitForFunction(() => window.syntheticEnqueueReleased);
  const queuedA = await page.evaluate(async owner => {
    const { Outbox } = await import('/outbox.mjs');
    return (await new Outbox().list(owner)).map(item => item.body.text);
  }, a.id);
  const savedA = kind === 'record' ? app.store.listRecords(a.id).records : app.store.listMessages(a.id).messages;
  assert.deepEqual(queuedA, syncFirst ? [] : ['Synthetic delayed account A original.']);
  assert.deepEqual(savedA.map(item=>item.text), syncFirst ? ['Synthetic delayed account A original.'] : []);
  const savedB = kind === 'record' ? app.store.listRecords(b.id).records : app.store.listMessages(b.id).messages;
  assert.deepEqual(savedB.map(item => item.text), ['Synthetic account B original.']);
});

test('an earlier message acknowledgement cannot replace a newer device-only save state', async t => {
  const { page, context } = await fixture(t, { serviceWorkers: 'block' });
  await chooseView(page, 'chat');
  let releaseFirst, releaseSecond, firstStarted, firstFinished, secondStarted;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const secondGate = new Promise(resolve => { releaseSecond = resolve; });
  const started = new Promise(resolve => { firstStarted = resolve; });
  const finished = new Promise(resolve => { firstFinished = resolve; });
  const nextStarted = new Promise(resolve => { secondStarted = resolve; });
  await context.route('**/api/v1/messages', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    const first = route.request().postDataJSON().text.includes('first');
    if (first) { firstStarted(); await firstGate; }
    else { secondStarted(); await secondGate; }
    await route.fulfill({ response }).catch(() => {});
    if (first) firstFinished();
  });
  try {
    await page.locator('#chatInput').fill('Synthetic first delayed status.');
    await page.locator('#sendButton').click(); await started;
    await page.locator('#chatInput').fill('Synthetic second device-only status.');
    await page.locator('#sendButton').click();
    await page.locator('#outboxButton').filter({ hasText: '2 waiting' }).waitFor();
    releaseFirst(); await finished; await nextStarted;
    assert.match(await page.locator('#chatStatus').innerText(), /Saved on this device.*queued for sync/, 'an older run must not claim account acknowledgement for the latest message');
  } finally { releaseFirst(); releaseSecond(); }
});

test('offline notes and frozen messages survive actual reload, stay isolated from account B, and sync once after A reauthenticates', async t => {
  const f = await fixture(t);
  const { page, context, app, a, b } = f;
  const source = app.store.createRecord(a.id, { text: 'Synthetic original source version one.' }, 'synthetic-source');
  await refreshRecords(page);
  await referenceRecord(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  const note = '\n  Synthetic durable offline note.  \n';
  await page.locator('#askAfterSave').uncheck();
  await page.getByLabel('Record text', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('#captureStatus').filter({ hasText: 'Saved on this device · queued for sync' }).waitFor();
  await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic offline message with a frozen source.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('#chatStatus').filter({ hasText: 'Saved on this device · queued for sync' }).waitFor();
  assert.equal(app.store.listRecords(a.id).records.length, 1);
  assert.equal(app.store.listMessages(a.id).messages.length, 0);
  await page.reload();
  await page.getByRole('alert').filter({ hasText: /You are offline/ }).waitFor();
  assert.equal(await page.locator('#authForm').count(), 0, 'offline recovery preserves sign-in without opening the login form');
  assert.equal(await page.getByText('Synthetic durable offline note.', { exact: true }).count(), 0);
  assert.equal(await page.locator('[data-record]').count(), 0);
  const cached = await page.evaluate(async () => { const names = await caches.keys(); return (await Promise.all(names.map(async name => (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname)))).flat(); });
  assert.ok(!cached.some(path => path.startsWith('/api/')), 'the offline shell must never cache authenticated API responses');
  // Revoke A before reconnecting: the online event now retries session
  // discovery automatically and must observe revocation before any drain.
  await context.request.post(f.origin + '/api/v1/auth/logout', { headers: { Origin: f.origin, 'Idempotency-Key': 'synthetic-logout-a', 'X-Tormie-User-ID': a.id }, data: {} });
  await context.setOffline(false);
  await page.locator('#authForm').waitFor();
  await f.signIn(b);
  await page.getByText('A place for your first note.', { exact: true }).waitFor();
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal(app.store.listRecords(b.id).records.length, 0);
  assert.equal(app.store.listRecords(a.id).records.length, 1, 'B must not flush A’s device obligations');
  assert.equal(await page.locator('#outboxSummary').isVisible(), false);
  assert.ok(!(await page.locator('body').innerText()).includes('Synthetic durable offline note'));
  await f.signOut();
  app.store.updateRecord(a.id, source.id, { text: 'Synthetic later source version two.', expected_version: 1 }, 'synthetic-source-edit');
  f.dropNextRecordResponse();
  await f.signIn(a);
  await page.getByText('Synthetic durable offline note.', { exact: true }).waitFor({ timeout: 10000 });
  await page.getByText('Synthetic offline message with a frozen source.', { exact: true }).waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('#outboxSummary').hidden);
  assert.equal(app.store.listRecords(a.id).records.length, 2);
  assert.equal(app.store.listMessages(a.id).messages.filter(message => message.role === 'user').length, 1);
  const saved = app.store.listRecords(a.id).records.find(record => record.text === note);
  assert.equal(saved.text, note);
  const message = app.store.listMessages(a.id).messages.find(item => item.role === 'user');
  assert.equal(message.sources[0].version, 1);
  assert.equal(message.sources[0].quote, 'Synthetic original source version one.');
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[0], f.writes[1]);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
});

test('a rejected IndexedDB commit leaves the original in the composer and never claims a durable save', async t => {
  const f = await fixture(t, { quotaFailure: true });
  const note = 'Synthetic words retained when quota is unavailable.';
  await f.page.getByLabel('Record text', { exact: true }).fill(note);
  await f.page.getByRole('button', { name: 'Save', exact: true }).click();
  await f.page.getByText(/Device storage did not confirm this save/).waitFor();
  assert.equal(await f.page.getByLabel('Record text', { exact: true }).inputValue(), note);
  assert.equal(f.app.store.listRecords(f.a.id).records.length, 0);
  assert.equal(f.writes.length, 0);
  assert.ok(!(await f.page.locator('#captureStatus').innerText()).includes('Saved on this device'));
});

test('non-retryable source errors stay blocked with a rescue export instead of losing a queued message', async t => {
  const f = await fixture(t);
  const source = f.app.store.createRecord(f.a.id, { text: 'Synthetic source later removed.' }, 'synthetic-deleted-source');
  await refreshRecords(f.page);
  await referenceRecord(f.page);
  await f.context.setOffline(true);
  await f.page.getByLabel('Conversation input', { exact: true }).fill('Synthetic blocked message kept for rescue.');
  await f.page.getByRole('button', { name: 'Send', exact: true }).click();
  await f.page.locator('#chatStatus').filter({ hasText: 'Saved on this device' }).waitFor();
  f.app.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), source.id);
  await f.context.setOffline(false);
  await f.page.getByText(/On this device · 1 waiting · needs attention/).waitFor();
  await f.page.locator('#outboxButton').click();
  await f.page.getByText('Message · Sync blocked', { exact: true }).waitFor();
  const waiting = f.page.waitForEvent('download');
  await f.page.getByRole('button', { name: 'Export text and metadata', exact: true }).click();
  const download = await waiting, stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const rescue = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  assert.equal(rescue.items.length, 1);
  assert.equal(rescue.items[0].body.text, 'Synthetic blocked message kept for rescue.');
  assert.equal(rescue.items[0].body.sources[0].version, 1);
  assert.equal(rescue.items[0].status, 'blocked');
  assert.equal(f.app.store.listMessages(f.a.id).messages.length, 0);
  assert.equal(Object.hasOwn(rescue.items[0], 'access_token'), false);
});

test('outbox bounds, idempotency and origin partitions are enforced by actual IndexedDB commits', async t => {
  const f = await fixture(t);
  await f.context.setOffline(true);
  const result = await f.page.evaluate(async ({ userId, otherId }) => {
    const { Outbox } = await import('/outbox.mjs');
    const box = new Outbox({ maxItems: 1 });
    const id = crypto.randomUUID(), item = { id, key: 'synthetic-stable-key', kind: 'record', askFeedback: true, body: { id, text: 'Synthetic bounded item.', kind: 'text', assets: [], meta: { source: 'web' }, access_token: 'MUST_NOT_CACHE' } };
    await box.enqueue(userId, item); await box.enqueue(userId, item);
    const mine = await box.list(userId), other = await box.list(otherId), otherOrigin = await new Outbox({ origin: 'https://other.synthetic.test' }).list(userId);
    let quota;
    try { const nextId = crypto.randomUUID(); await box.enqueue(userId, { ...item, id: nextId, body: { ...item.body, id: nextId } }); } catch (error) { quota = error.code; }
    return { mine, other, otherOrigin, quota };
  }, { userId: f.a.id, otherId: f.b.id });
  assert.equal(result.mine.length, 1);
  assert.equal(result.mine[0].askFeedback, true);
  assert.equal(result.mine[0].body.access_token, undefined);
  assert.equal(result.other.length, 0);
  assert.equal(result.otherOrigin.length, 0);
  assert.equal(result.quota, 'outbox_quota');
});

async function downloadBytes(page, action) {
  const waiting = page.waitForEvent('download'); await action();
  const download = await waiting, stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
test('original image and file bytes round-trip with an unchanged caption and stable retries', async t => {
  const f = await fixture(t);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwWQAAAAASUVORK5CYII=', 'base64');
  const file = Buffer.from('Synthetic original file\n你好\n\u0000');
  const caption = '\n  Exact synthetic caption, unchanged.  \n';
  await f.page.locator('#attachmentInput').setInputFiles([{ name: 'synthetic-image.png', mimeType: 'image/png', buffer: image }, { name: 'synthetic-original.txt', mimeType: 'text/plain', buffer: file }]);
  assert.equal(await f.page.locator('.selected-file').count(), 2);
  assert.equal(await f.page.getByRole('img', { name: 'Selected original image' }).count(), 1);
  await f.page.getByLabel('Record text', { exact: true }).fill(caption);
  await f.page.locator('#askAfterSave').uncheck(); f.dropNextRecordResponse();
  await f.page.getByRole('button', { name: 'Save', exact: true }).click();
  await f.page.locator('#captureStatus').filter({ hasText: 'Saved to your account.' }).waitFor({ timeout: 10000 });
  const records = f.app.store.listRecords(f.a.id).records;
  assert.equal(records.length, 1); assert.equal(records[0].text, caption); assert.equal(records[0].kind, 'file'); assert.equal(records[0].assets.length, 2);
  for (const [name, bytes] of [['synthetic-image.png', image], ['synthetic-original.txt', file]]) {
    const asset = records[0].assets.find(item => item.filename === name);
    assert.equal(asset.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(await (await f.context.request.get(f.origin + asset.url, { headers: { 'X-Tormie-User-ID': f.a.id } })).body(), bytes);
  }
  assert.equal(f.assetWrites.length, 2, 'record retry reuses durably acknowledged asset identities');
  assert.equal(f.writes.length, 2); assert.equal(f.writes[0], f.writes[1]);
  assert.equal(f.asrCalls(), 0);
});

test('offline original media survives reload and account isolation, offers binary rescue, and deduplicates a lost upload response', async t => {
  const f = await fixture(t), bytes = Buffer.from('SYNTHETIC_OFFLINE_RAW_ORIGINAL\u0000\u0001');
  await f.page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await f.context.setOffline(true);
  await f.page.locator('#attachmentInput').setInputFiles({ name: 'synthetic-offline.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await f.page.getByRole('button', { name: 'Save', exact: true }).click();
  await f.page.locator('#captureStatus').filter({ hasText: 'Saved on this device' }).waitFor();
  await f.page.locator('#outboxButton').click();
  const original = await downloadBytes(f.page, () => f.page.getByRole('link', { name: 'Download queued original · synthetic-offline.bin', exact: true }).click());
  assert.deepEqual(original, bytes);
  const exported = JSON.parse((await downloadBytes(f.page, () => f.page.getByRole('button', { name: 'Export text and metadata', exact: true }).click())).toString('utf8'));
  assert.equal(exported.items[0].media[0].blob, undefined); assert.equal(exported.items[0].media[0].size_bytes, bytes.length);
  assert.equal(exported.items[0].media[0].sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(exported.items[0].askFeedback, false, 'unread media without a typed caption never requests an interpretation');
  await f.page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await f.page.reload(); await f.page.getByText(/You are offline/).waitFor();
  await f.context.request.post(f.origin + '/api/v1/auth/logout', { headers: { Origin: f.origin, 'X-Tormie-User-ID': f.a.id }, data: {} });
  await f.context.setOffline(false);
  await f.page.locator('#authForm').waitFor(); await f.signIn(f.b);
  await new Promise(resolve => setTimeout(resolve, 1700));
  assert.equal(f.assetWrites.length, 0); assert.equal(f.app.store.listRecords(f.a.id).records.length, 0); assert.equal(f.app.store.listRecords(f.b.id).records.length, 0);
  assert.ok(!(await f.page.locator('body').innerText()).includes('synthetic-offline.bin'));
  await f.signOut(); f.dropNextAssetResponse(); await f.signIn(f.a);
  await f.page.waitForFunction(() => document.querySelector('#outboxSummary').hidden, { timeout: 10000 });
  const record = f.app.store.listRecords(f.a.id).records[0];
  assert.equal(record.text, ''); assert.equal(record.kind, 'file'); assert.equal(record.assets.length, 1);
  assert.deepEqual(await (await f.context.request.get(f.origin + record.assets[0].url, { headers: { 'X-Tormie-User-ID': f.a.id } })).body(), bytes);
  assert.equal(f.app.store.db.prepare('SELECT count(*) AS n FROM assets WHERE user_id=?').get(f.a.id).n, 1);
  assert.equal(f.assetWrites.length, 2); assert.equal(f.assetWrites[0], f.assetWrites[1]); assert.equal(f.writes.length, 1);
  assert.equal(f.asrCalls(), 0); assert.equal(f.app.store.db.prepare('SELECT count(*) AS n FROM runs WHERE user_id=?').get(f.a.id).n, 0);
});

test('media above the device quota remains selected and downloadable without a saved claim', async t => {
  const f = await fixture(t), bytes = Buffer.alloc(8 * 1024 * 1024 + 1, 7);
  await f.context.setOffline(true);
  await f.page.locator('#attachmentInput').setInputFiles({ name: 'synthetic-over-quota.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await f.page.getByLabel('Record text', { exact: true }).fill('Synthetic caption retained after quota failure.');
  await f.page.getByRole('button', { name: 'Save', exact: true }).click();
  await f.page.getByText(/These originals exceed the device outbox quota. Not saved/).waitFor();
  assert.equal(await f.page.locator('.selected-file').count(), 1);
  assert.equal(await f.page.getByLabel('Record text', { exact: true }).inputValue(), 'Synthetic caption retained after quota failure.');
  const original = await downloadBytes(f.page, () => f.page.getByRole('link', { name: 'Download original file', exact: true }).click());
  assert.equal(createHash('sha256').update(original).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
  assert.equal(f.assetWrites.length, 0); assert.equal(f.writes.length, 0);
});

test('chat attachments commit with the referring message, sync exact originals and clear on account switch', async t => {
  const f = await fixture(t, { serviceWorkers: 'block' });
  const { page, context, app, a, b, origin } = f;
  await chooseView(page, 'chat');
  await context.setOffline(true);
  const bytes = Buffer.from('Synthetic original chat attachment bytes.');
  await page.locator('#chatAttachmentInput').setInputFiles({ name: 'synthetic-chat.txt', mimeType: 'text/plain', buffer: bytes });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('#outboxButton').filter({ hasText: '2 waiting' }).waitFor();
  assert.equal(app.store.listRecords(a.id).records.length, 0);
  assert.equal(app.store.listMessages(a.id).messages.length, 0);
  await context.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.locator('.message.user').waitFor();
  const sent = app.store.listMessages(a.id).messages.find(message => message.role === 'user');
  assert.equal(sent.sources[0].purpose, 'attachment'); assert.equal(sent.sources[0].version, 1);
  const original = app.store.listRecords(a.id).records.find(record => record.id === sent.sources[0].record_id);
  assert.ok(original); assert.equal(original.text, '');
  const downloaded = await context.request.get(origin + '/api/v1/assets/' + sent.sources[0].assets[0].id, { headers: { 'X-Tormie-User-ID': a.id } });
  assert.deepEqual(await downloaded.body(), bytes);
  assert.equal(f.asrCalls(), 0);
  await page.locator('#chatAttachmentInput').setInputFiles({ name: 'synthetic-unsent.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic not sent.') });
  await f.signOut(); await f.signIn(b); await chooseView(page, 'chat');
  assert.equal(await page.locator('[data-chat-file]').count(), 0);
  assert.equal(app.store.listRecords(b.id).records.length, 0);
  assert.equal(app.store.listMessages(b.id).messages.length, 0);
});

test('an oversized chat attachment batch creates no partial upload obligation', async t => {
  const { page, app, a, assetWrites, writes } = await fixture(t, { serviceWorkers: 'block' });
  await chooseView(page, 'chat');
  await page.locator('#chatAttachmentInput').setInputFiles([
    { name: 'synthetic-first.txt', mimeType: 'text/plain', buffer: Buffer.alloc(5 * 1024 * 1024, 65) },
    { name: 'synthetic-second.txt', mimeType: 'text/plain', buffer: Buffer.alloc(5 * 1024 * 1024, 66) }
  ]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Message not saved yet.', { exact: true }).waitFor();
  await page.waitForTimeout(2000); // Cross the normal polling interval.
  assert.equal(await page.locator('[data-chat-file]').count(), 2);
  assert.equal(app.store.listRecords(a.id).records.length, 0);
  assert.equal(app.store.listMessages(a.id).messages.length, 0);
  assert.equal(assetWrites.length, 0); assert.equal(writes.length, 0);
  const queued = await page.evaluate(async owner => { const { Outbox } = await import('/outbox.mjs'); return (await new Outbox().list(owner)).length; }, a.id);
  assert.equal(queued, 0);
});

test('messages waiting for a blocked original cannot starve an unrelated queued note', async t => {
  const { page, context, app, a } = await fixture(t, { serviceWorkers: 'block' });
  await context.setOffline(true);
  await page.evaluate(async owner => {
    const { Outbox } = await import('/outbox.mjs'); const box = new Outbox();
    const source = crypto.randomUUID(), clock = Date.now();
    await box.enqueue(owner, { id: source, key: crypto.randomUUID(), kind: 'record', body: { id: source, text: 'Synthetic blocked original.', kind: 'text', assets: [] } });
    await box.block(owner, source, { code: 'synthetic_block', message: 'Synthetic upload needs review.' });
    for (let index = 0; index < 10; index++) {
      const id = crypto.randomUUID();
      await box.enqueue(owner, { id, key: crypto.randomUUID(), kind: 'message', body: { id, text: 'Synthetic waiting reference.', sources: [{ record_id: source, version: 1 }], request_ai: false } });
      await box.update(owner, id, item => ({ ...item, createdAt: new Date(clock + index).toISOString() }));
    }
    const id = crypto.randomUUID();
    await box.enqueue(owner, { id, key: crypto.randomUUID(), kind: 'record', body: { id, text: 'Synthetic unrelated note gets through.', kind: 'text', assets: [] } });
    await box.update(owner, id, item => ({ ...item, createdAt: new Date(clock + 100).toISOString() }));
  }, a.id);
  await context.setOffline(false); await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.getByText('Synthetic unrelated note gets through.', { exact: true }).waitFor();
  assert.equal(app.store.listRecords(a.id).records.length, 1);
  assert.equal(app.store.listMessages(a.id).messages.length, 0);
});


test('the legacy durable outbox retains the exact custom Agent recipient through real service delivery',async t=>{
 const {app,a,page}=await fixture(t,{serviceWorkers:'block'});
 const agent=app.agents.create(a.id,{name:'Synthetic scoped reader'},randomUUID());
 const conversation=app.agents.conversation(a.id,agent.id);
 const result=await page.evaluate(async({owner,agent,conversation})=>{
  const {Outbox}=await import('/outbox.mjs'),box=new Outbox(),id=crypto.randomUUID(),key=crypto.randomUUID();
  const item=await box.enqueue(owner,{id,key,kind:'message',body:{id,text:'Synthetic custom-Agent follow-up.',sources:[],request_ai:false,agent_id:agent,conversation_id:conversation}});
  const saved=await fetch('/api/v1/messages',{method:'POST',headers:{'Content-Type':'application/json','X-Tormie-User-ID':owner,'Idempotency-Key':key},body:JSON.stringify(item.body)});
  return {queued:item.body,status:saved.status,result:await saved.json()};
 },{owner:a.id,agent:agent.id,conversation:conversation.id});
 assert.equal(result.queued.agent_id,agent.id);assert.equal(result.status,201);
 assert.equal(result.result.message.conversation_id,conversation.id);
 assert.equal(app.agents.conversation(a.id,agent.id,conversation.id).id,conversation.id);
});
