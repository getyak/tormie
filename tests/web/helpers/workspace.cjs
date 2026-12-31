'use strict';
const { before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFile, mkdir, mkdtemp, rm } = require('node:fs/promises');
const path = require('node:path');
const {tmpdir}=require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');

// Browser transport acceptance only. Fixtures are synthetic and never contact an AI provider.
let server, browser, baseURL;
const artifacts = path.resolve(__dirname, '../../../.local/web-tests');
before(async () => {
  const { createPreviewServer } = await import('../../../scripts/serve.mjs');
  server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true, ...(process.env.TORMIE_TEST_BROWSER === 'webkit' ? {} : { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }) });
  await mkdir(artifacts, { recursive: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function workspace(t, { signedIn = true, count = 12, ai = true, voice = true, timezoneId = 'Asia/Singapore', viewport = { width: 1440, height: 960 },hasTouch=false,persistent=false,engine:requestedEngine,locale } = {}) {
  // Route-backed fixtures must stay synthetic after reload; real worker/offline
  // behavior is covered separately against the actual local application.
  const selectedEngine = requestedEngine || (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium);
  const ownBrowser = requestedEngine && !persistent ? await selectedEngine.launch({ headless: true, ...(selectedEngine === chromium ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } : {}) }) : null;
  const profile=persistent?await mkdtemp(path.join(tmpdir(),'tormie-desktop-profile-')):null;
  const context = persistent?await selectedEngine.launchPersistentContext(profile,{headless:true,viewport,timezoneId,hasTouch,serviceWorkers:'block',...(locale?{locale}:{})}):await (ownBrowser || browser).newContext({ viewport, timezoneId,hasTouch, serviceWorkers: 'block', ...(locale?{locale}:{}) });
  t.after(async()=>{await context.close();if(ownBrowser)await ownBrowser.close();if(profile)await rm(profile,{recursive:true,force:true});});
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const scriptErrors = [];
  page.on('pageerror', error => scriptErrors.push(error.message));
  t.after(() => assert.deepEqual(scriptErrors, []));
  const user = { id: randomUUID(), email: 'synthetic@example.test', providers: ['email'] };
  const records = Array.from({ length: count }, (_, index) => ({ id: randomUUID(), user_id: user.id, text: `Synthetic imported note ${index + 1}.`, kind: 'text', captured_at: new Date(Date.UTC(2026, 9, 30, 12) - index * 60000).toISOString(), created_at: '2026-10-30T12:00:00Z', version: 1, assets: [], tags: [], meta: { source: 'flomo' } }));
  const messages = [], uploads = [], calls = [], versions = new Map(), mutations = new Map(), uploadBytes = new Map();
  let failSave = false, ambiguousSave = false, failTranscription = false;
  const fixture = { page, context, records, messages, uploads, uploadBytes, calls, user, versions,
    failNextSave() { failSave = true; }, ambiguousNextSave() { ambiguousSave = true; }, failNextTranscription() { failTranscription = true; } };
  // Fixed module files are intercepted only to keep this test independent of server packaging.
  for (const file of ['boot.js', 'api.mjs', 'workspace.mjs']) await context.route('**/' + file, async route => route.fulfill({ contentType: 'text/javascript', body: await readFile(path.resolve(__dirname, '../../../apps/web', file), 'utf8') }));
  await context.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), endpoint = url.pathname.replace('/api/v1', '');
    const method = request.method();
    let body; try { body = request.postDataJSON(); } catch {}
    calls.push({ endpoint, method, body, query: Object.fromEntries(url.searchParams), key: request.headers()['idempotency-key'] });
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (endpoint === '/config') return reply({ auth: { mode: 'server', providers: { email: true, google: false, apple: false } }, capabilities: { ai, voice, sync: true, record_tags: true } });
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
      const asset = { id: randomUUID(), mime_type: request.headers()['content-type'].split(';')[0], filename: decodeURIComponent(request.headers()['x-filename'] || 'synthetic-voice.webm'), size_bytes: bytes?.length || 0, sha256: createHash('sha256').update(bytes || '').digest('hex'), created_at: '2026-10-30T12:00:00Z' };
      uploads.push(asset);
      uploadBytes.set(asset.id, bytes);
      if (endpoint === '/voice/transcribe' && failTranscription) { failTranscription = false; return reply({ error: { code: 'transcription_failed', message: 'The original audio is saved. Transcription did not complete.' }, asset: { ...asset, path: '/synthetic-private-storage/sentinel', private_payload: 'DO_NOT_RETAIN' } }, 502); }
      return reply({ asset, ...(endpoint === '/voice/transcribe' ? { transcript: { text: 'Synthetic derived transcript.', derived: true, provider: 'fixture' } } : {}) });
    }
    if (endpoint === '/records' && method === 'GET') {
      const tag = url.searchParams.get('tag') || '';
      const filtered = records.filter(record => record.text.toLowerCase().includes((url.searchParams.get('q') || '').toLowerCase())
        && (!tag || (record.tags || []).some(path => path === tag || path.startsWith(tag + '/'))));
      const start = Number(url.searchParams.get('cursor') || 0), limit = Number(url.searchParams.get('limit') || 50);
      return reply({ records: filtered.slice(start, start + limit), total: filtered.length, tag_scope: tag || null, next_cursor: start + limit < filtered.length ? String(start + limit) : null });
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


module.exports = { workspace };
