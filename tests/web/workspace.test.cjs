'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');

// Browser transport acceptance only. Fixtures are synthetic and never contact an AI provider.
let server, browser, baseURL;
const artifacts = path.resolve(__dirname, '../../.local/web-tests');
before(async () => {
  const { createPreviewServer } = await import('../../scripts/serve.mjs');
  server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true, ...(process.env.TORMIE_TEST_BROWSER === 'webkit' ? {} : { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }) });
  await mkdir(artifacts, { recursive: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function workspace(t, { signedIn = true, count = 1200 } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  const scriptErrors = [];
  page.on('pageerror', error => scriptErrors.push(error.message));
  t.after(() => assert.deepEqual(scriptErrors, []));
  const user = { id: randomUUID(), email: 'synthetic@example.test', providers: ['email'] };
  const records = Array.from({ length: count }, (_, index) => ({ id: randomUUID(), user_id: user.id, text: `Synthetic imported note ${index + 1}.`, kind: 'text', captured_at: new Date(Date.UTC(2026, 9, 30, 12) - index * 60000).toISOString(), created_at: '2026-10-30T12:00:00Z', version: 1, assets: [], tags: [], meta: { source: 'flomo' } }));
  const messages = [], uploads = [], calls = [], versions = new Map(), mutations = new Map(), uploadBytes = new Map();
  let failSave = false, ambiguousSave = false, failTranscription = false;
  const fixture = { page, context, records, messages, uploads, uploadBytes, calls, user,
    failNextSave() { failSave = true; }, ambiguousNextSave() { ambiguousSave = true; }, failNextTranscription() { failTranscription = true; } };
  // Fixed module files are intercepted only to keep this test independent of server packaging.
  for (const file of ['boot.js', 'api.mjs', 'workspace.mjs']) await context.route('**/' + file, async route => route.fulfill({ contentType: 'text/javascript', body: await readFile(path.resolve(__dirname, '../../apps/web', file), 'utf8') }));
  await context.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), endpoint = url.pathname.replace('/api/v1', '');
    const method = request.method();
    let body; try { body = request.postDataJSON(); } catch {}
    calls.push({ endpoint, method, body, key: request.headers()['idempotency-key'] });
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (endpoint === '/config') return reply({ auth: { mode: 'server', providers: { email: true, google: false, apple: false } }, capabilities: { ai: true, voice: false, sync: true } });
    if (endpoint === '/auth/session') return reply({ user: signedIn ? user : null });
    if (endpoint === '/auth/email/login' || endpoint === '/auth/email/register') { signedIn = true; return reply({ user }); }
    if (endpoint === '/auth/logout') { signedIn = false; return reply({ ok: true }); }
    if (!signedIn) return reply({ error: { message: 'Sign in to continue.' } }, 401);
    if (endpoint === '/auth/email/password') return reply({ ok: true });
    if (/^\/assets\/[0-9a-f-]+$/.test(endpoint) && method === 'GET') {
      const asset = uploads.find(item => item.id === endpoint.split('/')[2]);
      if (asset) return route.fulfill({ contentType: asset.mime_type, headers: { 'Content-Disposition': 'attachment; filename="synthetic-voice.webm"' }, body: uploadBytes.get(asset.id) });
    }
    if (endpoint === '/assets' && method === 'GET') {
      const unattached = uploads.filter(asset => !records.some(record => (record.assets || []).some(item => (typeof item === 'string' ? item : item.id) === asset.id)));
      const cursor = url.searchParams.get('cursor'), start = cursor ? unattached.findIndex(item => item.id === cursor) + 1 : 0, limit = Math.min(50, Number(url.searchParams.get('limit') || 50));
      const page = unattached.slice(start, start + limit);
      return reply({ assets: page, next_cursor: unattached.length > start + limit ? page.at(-1).id : null });
    }
    if ((endpoint === '/assets' || endpoint === '/voice/transcribe') && method === 'POST') {
      const bytes = request.postDataBuffer();
      const asset = { id: randomUUID(), mime_type: request.headers()['content-type'].split(';')[0], filename: 'synthetic-voice.webm', size_bytes: bytes?.length || 0, sha256: createHash('sha256').update(bytes || '').digest('hex'), created_at: '2026-10-30T12:00:00Z' };
      uploads.push(asset);
      uploadBytes.set(asset.id, bytes);
      if (endpoint === '/voice/transcribe' && failTranscription) { failTranscription = false; return reply({ error: { code: 'transcription_failed', message: 'The original audio is saved. Transcription did not complete.' }, asset: { ...asset, path: '/synthetic-private-storage/sentinel', private_payload: 'DO_NOT_RETAIN' } }, 502); }
      return reply({ asset, ...(endpoint === '/voice/transcribe' ? { transcript: { text: 'Synthetic derived transcript.', derived: true, provider: 'fixture' } } : {}) });
    }
    if (endpoint === '/records' && method === 'GET') {
      const filtered = records.filter(record => record.text.toLowerCase().includes((url.searchParams.get('q') || '').toLowerCase()));
      const start = Number(url.searchParams.get('cursor') || 0), limit = Number(url.searchParams.get('limit') || 50);
      return reply({ records: filtered.slice(start, start + limit), total: filtered.length, next_cursor: start + limit < filtered.length ? String(start + limit) : null });
    }
    if (endpoint === '/records' && method === 'POST') {
      if (failSave) { failSave = false; return route.abort('failed'); }
      if (!mutations.has(request.headers()['idempotency-key'])) {
        const record = { ...body, user_id: user.id, version: 1, created_at: new Date().toISOString(), captured_at: new Date().toISOString() };
        records.unshift(record); mutations.set(request.headers()['idempotency-key'], record);
      }
      if (ambiguousSave) { ambiguousSave = false; return route.abort('failed'); }
      return reply({ record: mutations.get(request.headers()['idempotency-key']) });
    }
    if (/^\/records\/[^/]+\/feedback$/.test(endpoint)) return reply({ run: { id: randomUUID(), status: 'failed', error: { message: 'Synthetic provider unavailable.' } } });
    if (endpoint.startsWith('/records/')) {
      const id = endpoint.split('/')[2], record = records.find(item => item.id === id);
      if (method === 'PATCH') { versions.set(id, [...(versions.get(id) || []), { ...record }]); record.text = body.text; record.version++; }
      return reply({ record, versions: versions.get(id) || [] });
    }
    if (endpoint === '/messages' && method === 'GET') return reply({ messages });
    if (endpoint === '/messages' && method === 'POST') {
      const message = { ...body, role: 'user' }; messages.push(message);
      messages.push({ id: randomUUID(), role: 'assistant', text: 'Synthetic reply for browser transport testing.', sources: body.sources });
      return reply({ message, run: { id: randomUUID(), status: 'complete' } });
    }
    return reply({ error: { message: 'Synthetic fixture does not implement this endpoint.' } }, 404);
  });
  await page.goto(baseURL);
  await page.locator(signedIn ? '#recordList' : '#authForm').waitFor();
  if (signedIn && count) await page.locator('[data-record]').first().waitFor();
  return fixture;
}

test('real entry requires sign-in and keeps the synthetic demo explicit', async t => {
  const { page, calls } = await workspace(t, { signedIn: false, count: 2 });
  assert.equal(await page.locator('[data-record]').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Continue with Google' }).count(), 0, 'unavailable providers do not occupy the login path');
  assert.equal(await page.getByRole('link', { name: 'synthetic demo' }).getAttribute('href'), '/?demo=1');
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-42');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('[data-record]').first().waitFor();
  assert.equal(calls.find(call => call.endpoint === '/auth/email/login').body.client, 'web');
  assert.equal(await page.evaluate(() => localStorage.length), 0, 'account content is not copied into localStorage');
});

test('thousands of imported records use bounded pages and server search', async t => {
  const { page, calls } = await workspace(t);
  assert.equal(await page.locator('[data-record]').count(), 50);
  await openWorkspaceOptions(page);
  assert.equal(await page.locator('#recordCount').innerText(), '1,200 records');
  assert.equal(calls.filter(call => call.endpoint.endsWith('/feedback')).length, 0);
  await page.locator('#recordScroller').evaluate(node => { node.scrollTop = node.scrollHeight - node.clientHeight - 200; });
  await page.getByText('Synthetic imported note 51.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-record]').count(), 100);
  await openSearch(page); await page.getByLabel('Search all your records').fill('note 1000.');
  await page.getByText('Synthetic imported note 1000.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-record]').count(), 1);
  await openWorkspaceOptions(page);
  assert.equal(await page.locator('#recordCount').innerText(), '1 record');
  assert.ok(await page.evaluate(() => performance.getEntriesByName('tormie:records:render').length > 0));
});

test('durable save precedes optional feedback and ambiguous retry keeps one original', async t => {
  const fixture = await workspace(t, { count: 1 });
  const { page, calls } = fixture;
  fixture.ambiguousNextSave();
  const original = '\n  Synthetic exact whitespace.  \n';
  await page.getByLabel('Record text', { exact: true }).fill(original);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Account save not confirmed/).waitFor();
  assert.equal(await page.getByLabel('Record text', { exact: true }).inputValue(), '', 'device commit frees the composer while retaining the original obligation');
  const queued = await page.evaluate(async () => { const { Outbox } = await import('/outbox.mjs'); const result = await fetch('/api/v1/auth/session').then(response => response.json()); return new Outbox().list(result.user.id); });
  assert.equal(queued[0].body.text, original);
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  await page.getByText(/Brief response unavailable/).first().waitFor();
  const writes = calls.filter(call => call.endpoint === '/records' && call.method === 'POST');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].key, writes[1].key);
  assert.equal(fixture.records.filter(record => record.text === original).length, 1);
  assert.equal(calls.filter(call => call.endpoint.endsWith('/feedback')).length, 1);
  assert.ok(calls.findIndex(call => call.endpoint.endsWith('/feedback')) > calls.findIndex(call => call.endpoint === '/records' && call.method === 'POST'));
  assert.equal(await page.getByLabel('Record text', { exact: true }).inputValue(), '');
});

test('references preserve versions, do not fabricate messages, and inert HTML never executes', async t => {
  const { page, records, messages } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic <img src=x onerror="window.unsafe=true"> original.';
  records[0].meta.original_html = '<p>Synthetic source</p><script>window.unsafe=true</script><img src="https://invalid.example/private-image">';
  await refreshRecords(page);
  await referenceRecord(page);
  assert.equal(messages.length, 0);
  assert.equal(await page.locator('.context-item').count(), 1);
  await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic question.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.message.user').waitFor();
  assert.equal(messages.length, 2);
  await referenceRecord(page);
  assert.equal(await page.locator('.context-item').count(), 0);
  await openOriginal(page);
  assert.equal(await page.evaluate(() => window.unsafe), undefined);
  assert.equal(await page.locator('#dialogBody script, #dialogBody img').count(), 0);
  await page.getByRole('button', { name: 'Edit as new version', exact: true }).click();
  await page.getByLabel('Original words', { exact: true }).fill('Synthetic version two.');
  await page.getByRole('button', { name: 'Save new version', exact: true }).click();
  await page.getByRole('heading', { name: 'Original · version 2', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await page.locator('.message.user').getByRole('button', { name: '1 source', exact: true }).click();
  await page.getByRole('dialog', { name: 'Sources', exact: true })
    .getByRole('button', { name: 'Original · version 1', exact: true }).click();
  await page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.match(await page.locator('#dialogBody .original-content').first().innerText(), /Synthetic <img/);
});

test('account password stays on the same UUID and layouts fit narrow and wide windows', async t => {
  const { page, user, calls } = await workspace(t, { count: 2 });
  for (const width of [1440, 390, 320, 1920]) {
    await page.setViewportSize({ width, height: 960 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `layout overflow at ${width}`);
    await page.screenshot({ path: path.join(artifacts, `account-workspace-${width}.png`) });
  }
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByText('Sign-in and account details', { exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), new RegExp(user.id));
  await page.getByText('Update email password', { exact: true }).click();
  await page.getByLabel('New password', { exact: true }).pressSequentially('def45');
  await page.getByRole('button', { name: 'Save password', exact: true }).click();
  assert.equal(calls.filter(call => call.endpoint === '/auth/email/password').length, 0);
  await page.getByLabel('New password', { exact: true }).pressSequentially('6');
  await page.getByRole('button', { name: 'Save password', exact: true }).click();
  await page.getByText('Password updated for this account.', { exact: true }).waitFor();
  assert.equal(calls.find(call => call.endpoint === '/auth/email/password').body.password, 'def456');
  assert.equal(calls.filter(call => call.endpoint === '/auth/email/register').length, 0);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.locator('#authForm').waitFor();
  assert.equal(await page.locator('[data-record]').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
});

test('synthetic microphone retains original audio and a distinct derived transcript', { skip: process.env.TORMIE_TEST_BROWSER === 'webkit' }, async t => {
  const { page, calls, records } = await workspace(t, { count: 0 });
  await page.getByRole('button', { name: 'Record voice', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await page.waitForTimeout(150); // Allow the synthetic microphone to produce one media packet.
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await page.locator('#voicePreview audio').waitFor();
  await page.getByRole('button', { name: 'Create transcript', exact: true }).click();
  await page.getByText(/Derived transcript · original audio retained/).waitFor();
  assert.ok(calls.find(call => call.endpoint === '/voice/transcribe'));
  await page.getByLabel('Record text', { exact: true }).fill('Synthetic accompanying words.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  assert.equal(records[0].text, 'Synthetic accompanying words.');
  assert.equal(records[0].kind, 'audio');
  assert.equal(records[0].assets.length, 1);
  assert.equal(records[0].meta.transcript.text, 'Synthetic derived transcript.');
  assert.ok(records[0].assets[0].size_bytes > 0);
  assert.equal(calls.filter(call => call.endpoint === '/assets').length, 0, 'transcription already retained the original asset');
});

test('failed transcription reuses its retained asset when the capture is saved', { skip: process.env.TORMIE_TEST_BROWSER === 'webkit' }, async t => {
  const f = await workspace(t, { count: 0 });
  f.failNextTranscription();
  await f.page.getByRole('button', { name: 'Record voice', exact: true }).click();
  await f.page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await f.page.waitForTimeout(150);
  await f.page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await f.page.getByRole('button', { name: 'Create transcript', exact: true }).click();
  await f.page.getByText(/Find this original later in Account/).waitFor();
  assert.equal(await f.page.locator('#askAfterSave').isVisible(), false, 'media-only capture needs no text-response preference');
  await f.page.getByRole('button', { name: 'Save', exact: true }).click();
  await f.page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  assert.equal(f.calls.filter(call => call.endpoint === '/assets' && call.method === 'POST').length, 0);
  assert.equal(f.records[0].assets[0].id, f.uploads[0].id);
  assert.equal(f.records[0].meta.transcript, undefined);
  assert.equal(f.records[0].assets[0].path, undefined);
  assert.equal(f.records[0].assets[0].private_payload, undefined);
  assert.equal(f.calls.filter(call => call.endpoint.endsWith('/feedback')).length, 0, 'media-only saving never asks for a model response');
});

test('a failed transcription is recoverable after reload and login, with exact bytes and one saved note', { skip: process.env.TORMIE_TEST_BROWSER === 'webkit' }, async t => {
  const f = await workspace(t, { count: 0 });
  f.failNextTranscription();
  const { page } = f;
  await page.getByRole('button', { name: 'Record voice', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor();
  await page.waitForTimeout(150);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await page.getByRole('button', { name: 'Create transcript', exact: true }).click();
  await page.getByText(/Find this original later in Account/).waitFor();
  assert.equal(f.records.length, 0, 'an uploaded original is not yet a note');
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password-42');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Recover unsaved uploads', exact: true }).click();
  await page.getByText('synthetic-voice.webm', { exact: true }).waitFor();
  const downloadURL = await page.getByRole('link', { name: 'Download original', exact: true }).getAttribute('href');
  assert.equal(new URL(downloadURL).pathname, '/api/v1/assets/' + f.uploads[0].id);
  const bytes = await page.evaluate(async url => [...new Uint8Array(await (await fetch(url)).arrayBuffer())], downloadURL);
  assert.deepEqual(Buffer.from(bytes), f.uploadBytes.get(f.uploads[0].id));
  f.ambiguousNextSave();
  await page.getByRole('button', { name: 'Save as note', exact: true }).click();
  await page.getByText(/Save not confirmed. Retry to check the same save/).waitFor();
  await page.getByRole('button', { name: 'Save as note', exact: true }).click();
  await page.getByText('Saved as a note. The original is retained.', { exact: true }).waitFor();
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].assets[0].id, f.uploads[0].id);
  assert.equal(f.records[0].text, '');
  assert.equal(f.records[0].kind, 'audio');
  assert.equal(f.records[0].meta.recovered_upload, true);
  const writes = f.calls.filter(call => call.endpoint === '/records' && call.method === 'POST');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].key, writes[1].key);
  assert.equal(f.calls.filter(call => call.endpoint.endsWith('/feedback')).length, 0);
  assert.equal(await page.getByRole('button', { name: 'Saved', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Recover unsaved uploads', exact: true }).click();
  await page.getByText('No unsaved uploads were found in this account.', { exact: true }).waitFor();
});

test('upload recovery uses bounded pages and inert, wrapping filenames', async t => {
  const f = await workspace(t, { count: 0 });
  f.uploads.push(...Array.from({ length: 51 }, (_, index) => ({ id: randomUUID(), filename: index ? `Synthetic upload ${index + 1}.wav` : '<img src=x onerror="window.unsafeRecovery=true">' + 'a'.repeat(430) + '.wav', mime_type: 'audio/wav', size_bytes: 50, created_at: '2026-10-30T12:00:00Z' })));
  await f.page.getByRole('button', { name: 'Open account', exact: true }).click();
  await f.page.getByRole('button', { name: 'Recover unsaved uploads', exact: true }).click();
  await f.page.locator('[data-recovery-asset]').first().waitFor();
  assert.equal(await f.page.locator('[data-recovery-asset]').count(), 50);
  assert.equal(await f.page.locator('#recoveryList img, #recoveryList script').count(), 0);
  assert.equal(await f.page.evaluate(() => window.unsafeRecovery), undefined);
  await f.page.setViewportSize({ width: 320, height: 844 });
  assert.equal(await f.page.locator('#accountDialog').evaluate(element => element.scrollWidth <= element.clientWidth), true);
  await f.page.getByRole('button', { name: 'Older uploads', exact: true }).click();
  await f.page.getByText('Synthetic upload 51.wav', { exact: true }).waitFor();
  assert.equal(await f.page.locator('[data-recovery-asset]').count(), 1);
  await f.page.getByRole('button', { name: 'Newer uploads', exact: true }).click();
  await f.page.locator('[data-recovery-asset]').first().waitFor();
  assert.equal(await f.page.locator('[data-recovery-asset]').count(), 50);
});
