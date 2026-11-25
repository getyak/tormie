'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, mkdir, writeFile, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createServer } = require('node:http');
const { randomUUID, createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');

const ownerA = '11111111-1111-4111-8111-111111111111';
const ownerB = '22222222-2222-4222-8222-222222222222';
const sourceRoot = resolve(process.env.TORMIE_WEB_CONTEXT_SOURCE || 'apps/web');
const apiModule = () => import(pathToFileURL(join(sourceRoot, 'api.mjs')).href);

test('the browser API requires an explicit account binding before requesting private data', async t => {
  const { TormieAPI } = await apiModule();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { calls.push({ url, options }); return Response.json({}); });
  const api = new TormieAPI();
  await assert.rejects(api.request('/records'), error => error.code === 'user_context_required');
  assert.equal(calls.length, 0);
  await api.request('/config'); await api.request('/auth/session');
  assert.equal(calls.length, 2);
});

test('API requests pin their account and reject late success or failure after rebinding', async t => {
  const { TormieAPI } = await apiModule();
  const api = new TormieAPI();
  assert.equal(typeof api.bindUser, 'function');
  let release, headers;
  t.mock.method(globalThis, 'fetch', async (_url, options) => { headers = new Headers(options.headers); return new Promise(resolve => { release = resolve; }); });
  api.bindUser(ownerA);
  await assert.rejects(api.request('/records', { expectedUserID: ownerB }), error => error.code === 'user_context_stale');
  const success = api.request('/records');
  assert.equal(headers.get('X-Tormie-User-ID'), ownerA);
  api.bindUser(ownerB); release(Response.json({ records: [{ user_id: ownerA }] }));
  await assert.rejects(success, error => error.code === 'user_context_stale');
  const failure = api.request('/messages');
  assert.equal(headers.get('X-Tormie-User-ID'), ownerB);
  api.bindUser(ownerA); release(Response.json({ error: { code: 'user_context_mismatch' } }, { status: 409 }));
  await assert.rejects(failure, error => error.code === 'user_context_stale');
});

test('DOM media URLs require the intended account and reject foreign or ambiguous contexts', async t => {
  const { safeMediaURL } = await apiModule();
  const previous = globalThis.location;
  globalThis.location = { origin: 'https://synthetic.invalid' };
  t.after(() => { if (previous === undefined) delete globalThis.location; else globalThis.location = previous; });
  const path = '/api/v1/assets/33333333-3333-4333-8333-333333333333';
  assert.equal(safeMediaURL(path), null);
  const url = new URL(safeMediaURL(path, ownerA));
  assert.equal(url.searchParams.get('owner'), ownerA);
  assert.equal(safeMediaURL(path + '?owner=' + ownerA, ownerA), url.href);
  assert.equal(safeMediaURL(path + '?owner=' + ownerB, ownerA), null);
  assert.equal(safeMediaURL(path + '?owner=' + ownerA + '&owner=' + ownerA, ownerA), null);
  assert.equal(safeMediaURL('https://foreign.invalid' + path, ownerA), null);
});

async function fixture(t, { google = false } = {}) {
  const [{ createPreviewServer }, { createApplication }, { configuration }] = await Promise.all([import('../../scripts/serve.mjs'), import('../../server/http.mjs'), import('../../server/config.mjs')]);
  const directory = await mkdtemp(join(tmpdir(), 'tormie-account-context-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const a = app.store.createUser('synthetic-context-a@example.invalid', 'synthetic-password');
  const b = app.store.createUser('synthetic-context-b@example.invalid', 'synthetic-password');
  for (const user of [a, b]) {
    const current = app.onboarding.get(user.id);
    app.onboarding.save(user.id, { expected_version: current.version, status: 'skipped', step: 'finish' }, 'synthetic-skip-' + user.id);
    app.store.createRecord(user.id, { text: user === a ? 'Synthetic account A original.' : 'Synthetic account B original.' }, 'synthetic-record-' + user.id);
  }
  async function asset(mime, filename) {
    const bytes = mime.startsWith('image/') ? await (await import('sharp')).default({create:{width:40,height:30,channels:3,background:'#667788'}}).png().toBuffer() : Buffer.from('Synthetic original ' + filename);
    const id = randomUUID(), hash = createHash('sha256').update(bytes).digest('hex');
    const path = join(directory, 'assets', a.id, hash);
    await mkdir(join(directory, 'assets', a.id), { recursive: true }); await writeFile(path, bytes);
    app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, a.id, hash, filename, mime, bytes.length, path, new Date().toISOString());
    return id;
  }
  const media = await Promise.all([asset('image/png', 'synthetic.png'), asset('audio/mp4', 'synthetic.m4a'), asset('video/mp4', 'synthetic.mp4')]);
  const mediaRecord = app.store.createRecord(a.id, { text: 'Synthetic media originals.', assets: media }, 'synthetic-media');
  const unattached = await asset('application/octet-stream', 'synthetic.bin');
  const preview = createPreviewServer();
  const calls = [];
  const server = createServer((request, response) => {
    if (request.url.startsWith('/api/v1/')) { calls.push({ path: request.url, method: request.method, owner: request.headers['x-tormie-user-id'] }); return app.handle(request, response); }
    preview.emit('request', request, response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  for (const file of ['api.mjs', 'workspace.mjs']) await context.route('**/' + file, async route => route.fulfill({ contentType: 'text/javascript', body: await readFile(join(sourceRoot, file), 'utf8') }));
  if (google) await context.route('**/api/v1/config', async route => {
    const response = await route.fetch(), config = await response.json();
    config.auth.providers.google = true;
    await route.fulfill({ response, json: config });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)); await app.close(); await rm(directory, { recursive: true, force: true }); assert.deepEqual(errors, []); });
  const cookieLogin = user => context.request.post(origin + '/api/v1/auth/email/login', { data: { email: user.email, password: 'synthetic-password', client: 'web' } });
  await cookieLogin(a);
  await page.goto(origin);
  await page.getByText('Synthetic account A original.', { exact: true }).waitFor();
  return { app, a, b, origin, context, page, calls, cookieLogin, mediaRecord, unattached };
}

async function queued(page, owner) {
  return page.evaluate(async user => { const { Outbox } = await import('/apps/web/outbox.mjs').catch(() => import('/outbox.mjs')); const {WorkspaceDrafts}=await import('/workspace-drafts.mjs'),{WorkspaceDelivery}=await import('/workspace-delivery.mjs');const identity={origin:location.origin,userId:user,generation:1},drafts=new WorkspaceDrafts({getIdentity:()=>identity}),delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,request:async()=>{throw Error('Read only');}});try{return [...await new Outbox().list(user),...await delivery.list()].map(item=>({owner:item.userId||item.owner.userId,status:item.status==='blocked'?'blocked':'pending',text:item.body.text}));}finally{delivery.dispose();await drafts.close();} }, owner);
}
async function signIn(page, user) {
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Synthetic account B original.', { exact: true }).waitFor();
}

test('a real cookie replacement cannot send a stale tab’s queued original into the other account', { timeout: 60000 }, async t => {
  const f = await fixture(t);
  // Establish the old tab's editor before replacing its cookie; pending startup
  // requests may correctly reject a changed account and close an unready view.
  await f.page.locator('[data-capture-ready][data-editor-ready="true"]').waitFor();
  assert.equal(f.calls.find(call => call.path.startsWith('/api/v1/records?')).owner, f.a.id);
  // Hold a background tab's existing presentation until its deliberate save.
  // Automatic polling can otherwise safely close it before the save is tested.
  await f.page.evaluate(() => Object.defineProperties(document, {
    visibilityState: { configurable: true, get: () => 'hidden' },
    hidden: { configurable: true, get: () => true },
  }));
  await f.page.waitForLoadState('networkidle');
  const second = await f.context.newPage(); await second.goto(f.origin);
  await second.getByText('Synthetic account A original.', { exact: true }).waitFor();
  await f.cookieLogin(f.b); await second.reload();
  await second.getByText('Synthetic account B original.', { exact: true }).waitFor();
  await f.page.locator('#captureForm .capture-more-tools summary').click();
  await f.page.getByRole('button',{name:'Markdown source',exact:true}).click();await f.page.getByRole('textbox',{name:'New record Markdown source',exact:true}).fill('Synthetic A-only queued original.');await f.page.locator('[data-capture-save]').click();
  await f.page.locator('#authForm').waitFor();
  assert.equal(f.app.store.listRecords(f.b.id, {}).total, 1);
  assert.deepEqual(await queued(f.page, f.a.id), [{ owner: f.a.id, status: 'pending', text: 'Synthetic A-only queued original.' }]);
  assert.equal((await queued(f.page, f.b.id)).length, 0);
  assert.equal(await f.page.locator('[data-record]').count(), 0);
  await signIn(f.page, f.b);
  assert.equal(f.app.store.listRecords(f.b.id, {}).total, 1);
  assert.equal((await queued(f.page, f.a.id)).length, 1);
  assert.equal(await f.page.locator('.desktop-pending-delivery').isVisible(), false);
});

test('a delayed 401 from an earlier account cannot clear a newer signed-in workspace', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  assert.equal(f.calls.find(call => call.path.startsWith('/api/v1/records?')).owner, f.a.id);
  let started, release;
  const waiting = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  await f.context.route('**/api/v1/records?*', async route => {
    if (route.request().headers()['x-tormie-user-id'] !== f.a.id) return route.fallback();
    started(); await gate;
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'session_expired', message: 'Synthetic expired session.' } }) }).catch(() => {});
  });
  await f.page.getByRole('searchbox',{name:'Search your records',exact:true}).fill('Synthetic'); await waiting;
  await f.page.locator('.account-row[data-desktop-route="settings"]').click();
  await f.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await f.page.locator('#authForm').waitFor(); await signIn(f.page, f.b);
  release(); await f.page.waitForTimeout(150);
  assert.equal(await f.page.locator('#authForm').count(), 0);
  assert.equal(await f.page.getByText('Synthetic account B original.', { exact: true }).count(), 1);
});

for (const code of ['user_context_required', 'user_context_mismatch']) test(code + ' clears the current private workspace', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  await f.context.route('**/api/v1/records?*', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'Synthetic account context changed.' } }) }));
  await f.page.getByRole('searchbox',{name:'Search your records',exact:true}).fill('Synthetic');
  await f.page.locator('#authForm').waitFor();
  assert.equal(await f.page.locator('[data-record]').count(), 0);
  assert.equal(await f.page.getByText('Synthetic account A original.', { exact: true }).count(), 0);
});

test('shared original inspection binds asset requests and legacy recovery download URLs to the current account', { timeout: 30000 }, async t => {
  const f = await fixture(t);
  // Lazy feed thumbnails can load while the explicit original viewer is opening.
  const assetRequests=[];f.page.on('request',request=>{if(request.resourceType()!=='image'&&/\/api\/v1\/assets\/[a-f\d-]+(?:\/preview)?$/.test(new URL(request.url()).pathname))assetRequests.push(request);});
  await f.page.locator('[data-record="'+f.mediaRecord.id+'"]').locator('[data-card-menu]').click();
  await f.page.getByRole('menuitem',{name:'More',exact:true}).click();await f.page.getByRole('menuitem',{name:'Original and versions',exact:true}).click();
  await f.page.locator('.desktop-workspace-dialog').waitFor();
  for(const asset of f.mediaRecord.assets){
    await f.page.getByRole('button',{name:'Inspect '+asset.filename,exact:true}).click();
    const viewer=f.page.getByRole('dialog',{name:asset.mime_type.startsWith('image/')?'Image preview viewer':'Original file viewer',exact:true});await viewer.waitFor();
    const urls=await viewer.locator('img[src],audio[src],video[src]').evaluateAll(nodes=>nodes.map(node=>node.src));assert.equal(urls.length,1);assert.ok(urls[0].startsWith('blob:'));
    await viewer.getByRole('button',{name:'Close original',exact:true}).click();
  }
  assert.equal(assetRequests.length,3);assert.ok(assetRequests.some(request=>new URL(request.url()).searchParams.get('size')==='1600'));assert.ok(assetRequests.every(request=>request.headers()['x-tormie-user-id']===f.a.id));
  await f.page.locator('[data-workspace-close]').click();
  await f.page.locator('.account-row[data-desktop-route="settings"]').click();await f.page.getByRole('button',{name:'Advanced',exact:true}).click();await f.page.getByRole('button',{name:'Data and recovery',exact:true}).click();await f.page.locator('#recoverUploads').click();
  const download = f.page.locator('#recoveryList a[download]'); await download.waitFor();
  assert.equal(new URL(await download.getAttribute('href')).searchParams.get('owner'), f.a.id);
});

test('explicit provider linking pins the account before browser navigation', { timeout: 20000 }, async t => {
  const f = await fixture(t, { google: true });
  let destination;
  await f.context.route('**/api/v1/auth/google/start?*', async route => { destination = new URL(route.request().url()); await route.fulfill({ contentType: 'text/plain', body: 'Synthetic provider navigation.' }); });
  await f.page.locator('.account-row[data-desktop-route="settings"]').click();
  await f.page.getByRole('button',{name:'Security',exact:true}).click();await f.page.getByRole('button', { name: 'Link Google', exact: true }).click();
  await f.page.getByText('Synthetic provider navigation.', { exact: true }).waitFor();
  assert.equal(destination.searchParams.get('link'), 'true');
  assert.equal(destination.searchParams.get('owner'), f.a.id);
});
