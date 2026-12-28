'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const {legacyContext}=require('./helpers/legacy-capabilities.cjs');

// These acceptance cases exercise the established workspace, after an explicit skip.
async function skipGuide(context, origin, userID) {
  const response = await context.request.get(origin + '/api/v1/onboarding', { headers: { 'X-Tormie-User-ID': userID } });
  assert.equal(response.status(), 200);
  const { onboarding } = await response.json();
  if (onboarding.status === 'active') {
    const skipped = await context.request.put(origin + '/api/v1/onboarding', { headers: { 'Idempotency-Key': randomUUID(), 'X-Tormie-User-ID': userID }, data: { expected_version: onboarding.version, status: 'skipped', step: 'finish' } });
    assert.equal(skipped.status(), 200);
  }
}


test('browser cookies persist real service records and messages across clients with account isolation', async t => {
  const [{ createPreviewServer }, { createApplication }, { configuration }] = await Promise.all([
    import('../../scripts/serve.mjs'), import('../../server/http.mjs'), import('../../server/config.mjs')
  ]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-web-service-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const preview = createPreviewServer();
  const server = createServer((request, response) => request.url.startsWith('/api/v1/') ? app.handle(request, response) : preview.emit('request', request, response));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); });
  const errors = [];
  const first = await legacyContext(browser), peer = await legacyContext(browser), other = await legacyContext(browser);
  const page = await first.newPage(), peerPage = await peer.newPage(), otherPage = await other.newPage();
  for (const view of [page, peerPage, otherPage]) view.on('pageerror', error => errors.push(error.message));
  const password = 'synthetic-service-password';
  async function signIn(view, email, register = false) {
    await view.goto(origin);
    await view.locator('#authForm').waitFor();
    if (register) await view.getByRole('button', { name: 'Create an account', exact: true }).click();
    await view.getByLabel('Email', { exact: true }).fill(email);
    await view.getByLabel('Password', { exact: true }).fill(password);
    // Registration saves the initial Proactive Mode choice. Skipping the
    // guide uses the same optimistic version, so wait for that write first.
    const initialMode = register && view.waitForResponse(response =>
      response.url().endsWith('/api/v1/onboarding') && response.request().method() === 'PUT' &&
      response.request().postDataJSON()?.proactive !== undefined);
    await view.getByRole('button', { name: register ? 'Create account' : 'Sign in', exact: true }).click();
    await view.locator('#workspace').waitFor();
    if (initialMode) assert.equal((await initialMode).status(), 200);
    await skipGuide(view.context(), origin, app.store.db.prepare('SELECT id FROM users WHERE email=?').get(email).id);
    await view.reload();
    await chooseView(view, 'records');
    await view.locator('#captureForm').waitFor();
  }
  await signIn(page, 'synthetic-owner@example.test', true);
  const sessionCookie = (await first.cookies()).find(cookie => cookie.name === 'tormie_session');
  assert.equal(sessionCookie.httpOnly, true);
  assert.equal(sessionCookie.sameSite, 'Lax');
  const original = '\n  Synthetic service original, exact spaces.  \n';
  await page.getByLabel('Record text', { exact: true }).fill(original);
  await page.locator('#askAfterSave').uncheck();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved to your account.', { exact: true }).first().waitFor();
  const owner = app.store.db.prepare('SELECT id FROM users WHERE email=?').get('synthetic-owner@example.test');
  (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,owner.id);
  assert.equal(app.store.listRecords(owner.id).records[0].text, original);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n, 0, 'opt-out creates no AI run');
  await page.reload();
  await page.locator('[data-record] .record-body p').waitFor({ state: 'visible' });
  await page.locator('[data-record] .record-body').dblclick();assert.equal(await page.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),original);await page.getByRole('button',{name:'Cancel editing',exact:true}).click();
  await signIn(peerPage, 'synthetic-owner@example.test');
  await peerPage.locator('[data-record] .record-body p').waitFor({ state: 'visible' });
  await peerPage.locator('[data-record] .record-body').dblclick();assert.equal(await peerPage.getByRole('textbox',{name:'Edit note',exact:true}).inputValue(),original);await peerPage.getByRole('button',{name:'Cancel editing',exact:true}).click();
  await referenceRecord(page);
  await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic service conversation.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.message.user').waitFor();
  await refreshRecords(peerPage);
  await chooseView(peerPage, 'chat');
  await peerPage.getByText('Synthetic service conversation.', { exact: true }).waitFor();
  assert.equal(app.store.listMessages(owner.id).messages[0].sources[0].quote, original);
  await signIn(otherPage, 'synthetic-other@example.test', true);
  await otherPage.getByText('A place for your first note.', { exact: true }).waitFor();
  assert.equal(await otherPage.locator('[data-record]').count(), 0);
  assert.equal(await otherPage.locator('.message.user').count(), 0);
  // A failed ASR call retained this synthetic original before a note existed.
  const originalAudio = Buffer.from('RIFF\u0004\u0000\u0000\u0000WAVE-SYNTHETIC-RECOVERY-TEST');
  const failedASR = await first.request.post(origin + '/api/v1/voice/transcribe', { headers: { Origin: origin, 'Content-Type': 'audio/wav', 'X-Filename': 'synthetic-recovery.wav', 'Idempotency-Key': 'synthetic-asr-recovery', 'X-Tormie-User-ID': owner.id }, data: originalAudio });
  assert.equal(failedASR.status(), 503);
  const partial = await failedASR.json();
  assert.ok(partial.asset?.id);
  assert.equal(app.store.listRecords(owner.id).records.length, 1, 'a retained upload alone does not create a record');
  await page.reload();
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await signIn(page, 'synthetic-owner@example.test');
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Recover unsaved uploads', exact: true }).click();
  await page.getByText('synthetic-recovery.wav', { exact: true }).waitFor();
  const waiting = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download original', exact: true }).click();
  const download = await waiting, stream = await download.createReadStream(), downloaded = [];
  for await (const chunk of stream) downloaded.push(chunk);
  assert.deepEqual(Buffer.concat(downloaded), originalAudio);
  await page.getByRole('button', { name: 'Save as note', exact: true }).click();
  await page.getByText('Saved as a note. The original is retained.', { exact: true }).waitFor();
  const recovered = app.store.listRecords(owner.id).records.find(record => record.meta.recovered_upload);
  assert.equal(recovered.kind, 'audio');
  assert.equal(recovered.assets[0].id, partial.asset.id);
  assert.equal(app.store.listRecords(owner.id).records.length, 2);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  await page.getByRole('button', { name: 'Recover unsaved uploads', exact: true }).click();
  await page.getByText('No unsaved uploads were found in this account.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  assert.deepEqual(errors, []);
});

test('foreground polling automatically displays independent peer writes within three seconds with 4,515 historical events', async t => {
  const [{ createPreviewServer }, { createApplication }, { configuration }] = await Promise.all([
    import('../../scripts/serve.mjs'), import('../../server/http.mjs'), import('../../server/config.mjs')
  ]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-web-fast-sync-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const owner = app.store.createUser('synthetic-fast-sync@example.test', 'synthetic-sync-password');
  for (let offset = 0; offset < 4515; offset += 100) {
    const records = Array.from({ length: Math.min(100, 4515 - offset) }, (_, i) => ({ text: `Historical synthetic sync fixture ${offset + i}.`, captured_at: '2020-01-01T12:00:00Z', meta: { source: 'flomo', source_id: 'synthetic-sync-' + (offset + i) } }));
    app.store.importRecords(owner.id, records, 'synthetic-sync-batch-' + offset);
  }
  assert.ok(app.store.db.prepare('SELECT count(*) AS n FROM changes WHERE user_id=?').get(owner.id).n >= 4515);
  const preview = createPreviewServer();
  let recordReads = 0;
  const server = createServer((request, response) => {
    if (request.url.startsWith('/api/v1/records?')) recordReads++;
    return request.url.startsWith('/api/v1/') ? app.handle(request, response) : preview.emit('request', request, response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); });
  const viewing = await legacyContext(browser), peer = await legacyContext(browser);
  const page = await viewing.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByLabel('Email', { exact: true }).fill('synthetic-fast-sync@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-sync-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.locator('#workspace').waitFor();
  await skipGuide(viewing, origin, owner.id);
  await chooseView(page, 'records');
  await page.locator('[data-record]').first().waitFor();
  await openSearch(page); await page.getByLabel('Search all your records').fill('SYNC_ARRIVAL_SYNTHETIC');
  await page.getByText('No matching records.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-record]').count(), 0, 'the watched query starts empty');
  const peerSession = await peer.request.post(origin + '/api/v1/auth/email/login', { headers: { Origin: origin, 'Idempotency-Key': randomUUID() }, data: { email: 'synthetic-fast-sync@example.test', password: 'synthetic-sync-password', client: 'web' } });
  assert.equal(peerSession.status(), 200);
  const samples = [];
  for (let i = 1; i <= 3; i++) {
    const content = 'SYNC_ARRIVAL_SYNTHETIC_' + i;
    const start = performance.now();
    const saved = await peer.request.post(origin + '/api/v1/records', { headers: { Origin: origin, 'Idempotency-Key': randomUUID(), 'X-Tormie-User-ID': owner.id }, data: { text: content, meta: { source: 'cli' } } });
    assert.equal(saved.status(), 201);
    await page.getByText(content, { exact: true }).waitFor({ state: 'visible', timeout: 3000 });
    const elapsed = performance.now() - start; samples.push(Math.round(elapsed));
    assert.ok(elapsed <= 3000, 'a peer write must automatically appear within the three-second local acceptance budget');
  }
  await page.evaluate(() => { window.syntheticStableRecord = document.querySelector('[data-record]'); });
  await page.waitForResponse(response => response.url().includes('/api/v1/records?') && response.status() === 200);
  await page.waitForResponse(response => response.url().includes('/api/v1/records?') && response.status() === 200);
  assert.equal(await page.evaluate(() => window.syntheticStableRecord === document.querySelector('[data-record]')), true, 'unchanged polling preserves record nodes');
  await page.getByRole('button', { name: 'Open account', exact: true }).click();
  const readsBeforeDialogPause = recordReads;
  await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal(recordReads, readsBeforeDialogPause, 'account dialogs pause foreground polling');
  assert.deepEqual(errors, []);
  t.diagnostic(JSON.stringify({ scope: 'synthetic local HTTP browser acceptance; 4515 historical records/events', automatic_peer_visibility_ms: samples, local_sample_max_ms: Math.max(...samples) }));
});

test('native transcript bodies keep derived labels and original audio while typed captions retain original labels', async t => {
  const [{ createPreviewServer }, { createApplication }, { configuration }] = await Promise.all([import('../../scripts/serve.mjs'), import('../../server/http.mjs'), import('../../server/config.mjs')]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-web-provenance-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const preview = createPreviewServer(), server = createServer((request, response) => request.url.startsWith('/api/v1/') ? app.handle(request, response) : preview.emit('request', request, response));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true }), context = await legacyContext(browser,{ acceptDownloads: true });
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-provenance@example.test', 'synthetic-provenance-password');
  (await import('../helpers/privacy.mjs')).grantSyntheticProcessing(app,user);
  const login = await context.request.post(origin + '/api/v1/auth/email/login', { data: { email: user.email, password: 'synthetic-provenance-password', client: 'native' } });
  assert.equal(login.status(), 200);
  await skipGuide(context, origin, user.id);
  const originalAudio = Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVE-SYNTHETIC-ORIGINAL-AUDIO');
  const upload = await context.request.post(origin + '/api/v1/assets', { headers: { 'Content-Type': 'audio/wav', 'X-Filename': 'synthetic-native-original.wav', 'Idempotency-Key': randomUUID(), 'X-Tormie-User-ID': user.id }, data: originalAudio });
  const asset = (await upload.json()).asset;
  const definitions = [
    { text: 'Synthetic native derived body.', meta: { source: 'ios', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'synthetic-ASR', original_asset_id: asset.id } } },
    { text: 'Synthetic legacy native derived body.', meta: { source: 'ios', transcript: { derived: true, provider: 'synthetic-ASR' } } },
    { text: 'Synthetic typed Web caption.', meta: { source: 'web', transcript: { text: 'Synthetic attached transcript remains separate.', derived: true, provider: 'synthetic-ASR' } } },
    { text: 'Synthetic explicit original native caption.', meta: { source: 'ios', text_layer: 'original_text', transcript: { derived: true, provider: 'synthetic-ASR' } } }
  ];
  for (const record of definitions) {
    const saved = await context.request.post(origin + '/api/v1/records', { headers: { 'Idempotency-Key': randomUUID(), 'X-Tormie-User-ID': user.id }, data: { ...record, kind: 'audio', assets: [asset] } });
    assert.equal(saved.status(), 201);
  }
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  const derived = page.locator('[data-record]').filter({ hasText: 'Synthetic native derived body.' });
  await derived.waitFor();
  assert.match(await derived.locator('.record-body > .record-origin').textContent(), /^Derived transcript/);
  assert.match(await page.locator('[data-record]').filter({ hasText: 'Synthetic legacy native derived body.' }).locator('.record-body > .record-origin').textContent(), /^Derived transcript/);
  await derived.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.getByRole('heading', { name: 'Derived transcript · version 1', exact: true }).waitFor();
  assert.equal(await page.locator('#dialogBody .original-content').first().textContent(), 'Synthetic native derived body.');
  assert.equal(await page.getByRole('link', { name: 'Download original audio', exact: true }).count(), 1);
  assert.equal(await page.locator('#dialogBody .voice-play').count(), 1);
  assert.equal(await page.locator('#dialogBody audio[controls]').count(), 0);
  assert.equal(await page.locator('[data-record] .voice-player audio').count(), definitions.length);
  assert.deepEqual(await page.locator('[data-record] .voice-player audio').evaluateAll(nodes => nodes.map(node => node.getAttribute('src'))), definitions.map(() => null));
  const waiting = page.waitForEvent('download'); await page.getByRole('link', { name: 'Download original audio', exact: true }).click();
  const download = await waiting, stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), originalAudio);
  await page.getByRole('button', { name: 'Reference this version', exact: true }).click();
  await page.locator('#accountDialog').waitFor({ state: 'hidden' });
  assert.match(await page.locator('.context-source').textContent(), /Derived transcript · version 1/);
  await page.getByLabel('Conversation input', { exact: true }).fill('Synthetic question about this derived transcript.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.sent-source').first().waitFor();
  assert.match(await page.locator('.sent-source').first().textContent(), /^Derived transcript/);
  assert.equal(app.store.listMessages(user.id).messages[0].sources[0].coordinate, 'derived_transcript');
  const caption = page.locator('[data-record]').filter({ hasText: 'Synthetic typed Web caption.' });
  assert.equal(await caption.locator('.record-body > .record-origin').count(), 0, 'typed captions do not inherit a derived-transcript label');
  assert.equal(await page.locator('[data-record]').filter({ hasText: 'Synthetic explicit original native caption.' }).locator('.record-body > .record-origin').count(), 0);
  await caption.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: 'Original and versions', exact: true }).click();
  await page.getByRole('heading', { name: 'Original · version 1', exact: true }).waitFor();
  assert.equal(await page.locator('#dialogBody .original-content').first().textContent(), 'Synthetic typed Web caption.');
  assert.equal(await page.getByRole('heading', { name: 'Original words', exact: true }).count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'Derived transcript', exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});
