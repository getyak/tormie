'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');
const { referenceRecord, chooseView } = require('./helpers/ui.cjs');

// Synthetic browser transport fixtures only; no private records or provider calls.
const configuration = {
  auth: { providers: { email: true, google: false, apple: false } },
  capabilities: { ai: false, voice: false, sync: true, onboarding: true },
};
function deferred(t) {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  return { waiting, release };
}
async function configureBeforeSession(page, value = configuration) {
  let delivered;
  const ready = new Promise(resolve => { delivered = resolve; });
  await page.route('**/api/v1/config', async route => {
    await route.fulfill({ json: value }); delivered();
  }, { times: 1 });
  await page.route('**/api/v1/auth/session', async route => { await ready; await route.fallback(); }, { times: 1 });
}
async function guideRoutes(page, get) {
  const writes = [];
  let progress = { status: 'active', step: 'record', version: 1, first_record_id: null };
  await page.route('**/api/v1/onboarding', async route => {
    if (route.request().method() === 'GET') return get(route, progress);
    const body = route.request().postDataJSON(); writes.push(body);
    progress = { ...progress, ...body, version: progress.version + 1 };
    return route.fulfill({ json: { onboarding: progress } });
  });
  return writes;
}

test('a pending optional guide leaves restored records and the durable outbox usable', async t => {
  const { page, user, records, calls } = await workspace(t, { ai: false });
  const held = deferred(t);
  let reads = 0;
  await configureBeforeSession(page);
  const writes = await guideRoutes(page, async (route, progress) => {
    if (++reads > 1) return route.fulfill({ json: { onboarding: progress } });
    await held.waiting;
    await route.fulfill({ status: 503, json: { error: { message: 'Synthetic optional guide unavailable.' } } }).catch(() => {});
  });
  // Seed IndexedDB in a same-origin document without a running outbox.
  // Otherwise the previous page can deliver the record before reload.
  await page.route(page.url(), route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }), { times: 1 });
  await page.reload();
  const queued = await page.evaluate(async user => {
    const { Outbox } = await import('/outbox.mjs');
    const id = crypto.randomUUID();
    await new Outbox().enqueue(user.id, { id, key: crypto.randomUUID(), kind: 'record', body: { id, text: 'Synthetic queued original before optional guide.', kind: 'text' } });
    return id;
  }, user);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-record]').first().waitFor({ timeout: 3000 });
  await page.getByText('Synthetic queued original before optional guide.', { exact: true }).waitFor({ timeout: 3000 });
  assert.equal(reads, 1);
  assert.equal(records.filter(record => record.id === queued).length, 1);
  await page.locator('#captureInput').fill('Synthetic capture while the guide waits.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Synthetic capture while the guide waits.', { exact: true }).waitFor();
  await page.locator('#captureInput').fill('Synthetic newer draft survives failed guidance.');
  held.release();
  await page.getByRole('button', { name: 'Try getting started again', exact: true }).waitFor();
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic newer draft survives failed guidance.');
  assert.equal(await page.locator('#authForm,.auth-card').count(), 0);
  await page.getByRole('button', { name: 'Try getting started again', exact: true }).click();
  await page.getByText('Your first note is saved.', { exact: true }).waitFor({ state: 'attached' });
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic newer draft survives failed guidance.');
  assert.equal(writes.length, 1, 'A save acknowledged before guide mounting advances progress exactly once.');
  assert.equal(writes[0].first_record_id, queued);
  assert.equal(writes[0].step, 'connections');
  assert.equal(calls.some(call => /\/feedback$|\/runs$|\/voice\/transcribe$/.test(call.endpoint)), false);
});

test('a late guide keeps chosen navigation, exact nodes, media, references and reading position', async t => {
  const { page, calls } = await workspace(t, { count: 60, ai: false });
  const held = deferred(t);
  await page.route('**/api/v1/config', async route => {
    await held.waiting; await route.fulfill({ json: configuration }).catch(() => {});
  }, { times: 1 });
  await guideRoutes(page, (route, progress) => route.fulfill({ json: { onboarding: progress } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').fill('Synthetic capture retained across late guidance.');
  await page.locator('#attachmentInput').setInputFiles({ name: 'synthetic-original.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic original bytes.') });
  await referenceRecord(page);
  await page.locator('#chatInput').fill('Synthetic conversation retained across late guidance.');
  const reference = await page.locator('#contextTray').textContent();
  const attachment = await page.locator('#attachmentPreview a').getAttribute('href');
  await chooseView(page, 'records');
  await page.locator('#captureInput').focus();
  const reading = await page.evaluate(() => {
    window.syntheticRetainedNodes = ['captureInput', 'chatInput', 'recordList', 'contextTray', 'attachmentPreview'].map(id => document.getElementById(id));
    document.getElementById('captureInput').setSelectionRange(4, 12);
    const scroller = document.getElementById('recordScroller'); scroller.scrollTop = 240;
    return scroller.scrollTop;
  });
  held.release();
  await page.locator('#onboardingGuide').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
  assert.equal(await page.evaluate(() => syntheticRetainedNodes.every(node => node === document.getElementById(node.id))), true);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic capture retained across late guidance.');
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic conversation retained across late guidance.');
  assert.equal(await page.locator('#contextTray').textContent(), reference);
  assert.equal(await page.locator('#attachmentPreview a').getAttribute('href'), attachment);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureInput');
  assert.deepEqual(await page.locator('#captureInput').evaluate(node => [node.selectionStart, node.selectionEnd]), [4, 12]);
  assert.equal(await page.locator('#recordScroller').evaluate(node => node.scrollTop), reading);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('unknown configuration restores only the verified account layout before the guide arrives', async t => {
  const { page, user } = await workspace(t);
  const held = deferred(t), key = 'tormie:workspace-layout:v1';
  // Seed the next document before boot. The previous no-guide layout can
  // still write its global preference until that document is unloaded.
  await page.addInitScript(({ key, id }) => {
    if (window !== window.top) return;
    sessionStorage.setItem(key, JSON.stringify({ view: 'records', ratio: 0.5 }));
    sessionStorage.setItem(key + ':' + encodeURIComponent(id), JSON.stringify({ view: 'chat', ratio: 0.7 }));
  }, { key, id: user.id });
  await page.route('**/api/v1/config', async route => {
    await held.waiting; await route.fulfill({ json: configuration }).catch(() => {});
  }, { times: 1 });
  await guideRoutes(page, (route, progress) => route.fulfill({ json: { onboarding: progress } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#workspace[data-view="chat"]').waitFor({ timeout: 3000 });
  const mountedPreference = await page.evaluate(({ key, id }) => JSON.parse(sessionStorage.getItem(key + ':' + encodeURIComponent(id))), { key, id: user.id });
  held.release();
  await page.locator('#onboardingGuide').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'chat');
  await chooseView(page, 'records');
  const stored = await page.evaluate(({ key, id }) => ({
    global: JSON.parse(sessionStorage.getItem(key)), own: JSON.parse(sessionStorage.getItem(key + ':' + encodeURIComponent(id))),
  }), { key, id: user.id });
  assert.deepEqual(stored.global, { view: 'records', ratio: 0.5 });
  assert.deepEqual(stored.own, { view: 'records', ratio: mountedPreference.ratio });
});

test('fast guide failure waits for restored history and retains an unsent local draft', async t => {
  const { page, user } = await workspace(t, { count: 0 });
  const held = deferred(t);
  await page.evaluate(async user => {
    const { WorkspaceDrafts } = await import('/workspace-drafts.mjs');
    const drafts = new WorkspaceDrafts({ userId: user.id });
    await drafts.save('desktop-inline-record', { text: 'Synthetic durable draft restored before guidance fails.', key: crypto.randomUUID() });
    await drafts.close();
  }, user);
  await configureBeforeSession(page);
  await page.route('**/api/v1/records?**', async route => { await held.waiting; await route.fallback(); }, { times: 1 });
  await guideRoutes(page, route => route.fulfill({ status: 503, json: { error: { message: 'Synthetic immediate guidance outage.' } } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#captureInput').waitFor({ timeout: 3000 });
  await page.waitForFunction(() => document.querySelector('#captureInput')?.value === 'Synthetic durable draft restored before guidance fails.');
  assert.equal(await page.locator('#workspace').count(), 1);
  held.release();
  await page.getByRole('button', { name: 'Try getting started again', exact: true }).waitFor();
  assert.equal(await page.locator('#workspace').count(), 1);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic durable draft restored before guidance fails.');
});

test('a guide response admitted before sign-out cannot remount the old account', async t => {
  const { page } = await workspace(t);
  const held = deferred(t);
  let arrived;
  const started = new Promise(resolve => { arrived = resolve; });
  await configureBeforeSession(page);
  await guideRoutes(page, async (route, progress) => {
    arrived(); await held.waiting;
    await route.fulfill({ json: { onboarding: progress } }).catch(() => {});
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-record]').first().waitFor({ timeout: 3000 }); await started;
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.locator('#authForm').waitFor();
  const response = page.waitForResponse(value => value.url().endsWith('/api/v1/onboarding'));
  held.release(); await response;
  assert.equal(await page.locator('#authForm').isVisible(), true);
  assert.equal(await page.locator('#workspace,#onboardingGuide').count(), 0);
});

test('a held shared guide never opens over the chosen surface or its typed draft', async t => {
  const { page } = await workspace(t, { ai: false });
  const held = deferred(t);
  await configureBeforeSession(page, { ...configuration, capabilities: { ...configuration.capabilities, shared_workspace: true } });
  await guideRoutes(page, async (route, progress) => {
    await held.waiting; await route.fulfill({ json: { onboarding: progress } }).catch(() => {});
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').fill('Synthetic draft kept while the shared guide waits.');
  await chooseView(page, 'chat');
  await chooseView(page, 'records');
  await page.locator('#captureInput').focus();
  await page.locator('#captureInput').evaluate(node => node.setSelectionRange(5, 16));
  const completed = page.waitForResponse(response => response.url().endsWith('/api/v1/onboarding'));
  held.release(); await completed;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.desktop-workspace-dialog').count(), 0, 'Background guidance cannot claim a modal over active work.');
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic draft kept while the shared guide waits.');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureInput');
  assert.deepEqual(await page.locator('#captureInput').evaluate(node => [node.selectionStart, node.selectionEnd]), [5, 16]);
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Continue getting started', exact: true }).click();
  await page.getByRole('heading', { name: 'Getting started', exact: true }).waitFor();
});

test('an untouched first shared entry keeps Notes open and its account-owned guide reachable', async t => {
  const { page } = await workspace(t, { count: 0, ai: false });
  await configureBeforeSession(page, { ...configuration, capabilities: { ...configuration.capabilities, shared_workspace: true } });
  await guideRoutes(page, (route, progress) => route.fulfill({ json: { onboarding: progress } }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#captureInput').waitFor();
  assert.equal(await page.locator('.desktop-workspace-dialog').count(), 0);
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
  await page.locator('#accountButton').click();await page.getByRole('button',{name:'Continue getting started'}).click();
  await page.getByRole('heading',{name:'Getting started',exact:true}).waitFor();
});

test('mobile startup recovery has a reachable retry and cancellation target', async t => {
  const { page } = await workspace(t, { viewport: { width: 390, height: 844 } });
  await page.route('**/api/v1/auth/session', route => route.fulfill({ status: 503, json: { error: { message: 'Synthetic startup interruption.' } } }), { times: 1 });
  await page.reload();
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await retry.waitFor();
  const bounds = await retry.boundingBox();
  assert.ok(bounds && bounds.height >= 44 && bounds.width >= 88, 'The mobile retry action must remain an actual touch target.');
  const held = deferred(t);
  await page.route('**/api/v1/auth/session', async route => { await held.waiting; await route.fallback(); }, { times: 1 });
  await retry.click();
  const cancel = page.getByRole('button', { name: 'Cancel opening Tormie', exact: true });
  await cancel.waitFor();
  const cancelBounds = await cancel.boundingBox();
  assert.ok(cancelBounds && cancelBounds.height >= 44 && cancelBounds.width >= 88, 'The mobile cancellation action must remain an actual touch target.');
  await cancel.click();
  await retry.waitFor();
  assert.equal(await page.locator('#authForm,.auth-card').count(), 0);
});

test('failed configuration retries once in the background on reconnect and keeps authored work mounted', async t => {
  const { page } = await workspace(t, { ai: false });
  const held = deferred(t);
  let reads = 0, arrived;
  const started = new Promise(resolve => { arrived = resolve; });
  await page.route('**/api/v1/config', async route => {
    if (++reads === 1) return route.abort('failed');
    arrived(); await held.waiting;
    await route.fulfill({ json: configuration }).catch(() => {});
  });
  await guideRoutes(page, (route, progress) => route.fulfill({ json: { onboarding: progress } }));
  await page.reload();
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').fill('Synthetic draft retained while failed configuration recovers.');
  await referenceRecord(page);
  await page.locator('#chatInput').fill('Synthetic referenced conversation kept during configuration retry.');
  await chooseView(page, 'records');
  await page.locator('#captureInput').focus();
  const references = await page.locator('#contextTray').textContent();
  await page.evaluate(() => {
    window.syntheticConfigNodes = ['captureInput', 'chatInput', 'recordList', 'contextTray'].map(id => document.getElementById(id));
    window.dispatchEvent(new Event('online'));
  });
  await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error('Failed configuration was never retried on reconnect.')), 3000))]);
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('online')); });
  held.release();
  await page.locator('#onboardingGuide').waitFor({ state: 'attached' });
  assert.equal(reads, 2, 'Reconnect shares one in-flight configuration retry.');
  assert.equal(await page.evaluate(() => syntheticConfigNodes.every(node => node === document.getElementById(node.id))), true);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic draft retained while failed configuration recovers.');
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic referenced conversation kept during configuration retry.');
  assert.equal(await page.locator('#contextTray').textContent(), references);
  assert.equal(await page.locator('#workspace').getAttribute('data-view'), 'records');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureInput');
});

test('sign-out fences a late background configuration retry from the previous account', async t => {
  const { page } = await workspace(t);
  const held = deferred(t);
  let reads = 0, arrived;
  const started = new Promise(resolve => { arrived = resolve; });
  await page.route('**/api/v1/config', async route => {
    if (++reads === 1) return route.abort('failed');
    if (reads !== 2) return route.fallback();
    arrived(); await held.waiting;
    await route.fulfill({ json: configuration }).catch(() => {});
  });
  await guideRoutes(page, (route, progress) => route.fulfill({ json: { onboarding: progress } }));
  await page.reload(); await page.locator('[data-record]').first().waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error('Background configuration retry never started.')), 3000))]);
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.locator('#authForm').waitFor();
  held.release();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('#authForm').isVisible(), true);
  assert.equal(await page.locator('#workspace,#onboardingGuide,.desktop-workspace-dialog').count(), 0);
});
