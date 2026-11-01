import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { Store } from '../../server/store.mjs';

async function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-context-synthetic-'));
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), ...options });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}/api/v1`;
  const a = app.store.createUser('context-a@example.invalid', 'synthetic-password');
  const b = app.store.createUser('context-b@example.invalid', 'synthetic-password');
  const ta = app.store.issueSession(a.id).token, tb = app.store.issueSession(b.id).token;
  const request = (path, options = {}) => fetch(origin + path, options);
  return { app, a, b, ta, tb, request };
}

test('cookie data requests require their expected owner and reject a replaced cookie context', async t => {
  const { a, b, ta, request } = await fixture(t);
  const without = await request('/records', { headers: { Cookie: 'tormie_session=' + ta } });
  assert.equal(without.status, 409);
  assert.equal((await without.json()).error.code, 'user_context_required');
  const wrong = await request('/records', { headers: { Cookie: 'tormie_session=' + ta, 'X-Tormie-User-ID': b.id } });
  assert.equal(wrong.status, 409);
  assert.equal((await wrong.json()).error.code, 'user_context_mismatch');
  const own = await request('/records', { headers: { Cookie: 'tormie_session=' + ta, 'X-Tormie-User-ID': a.id } });
  assert.equal(own.status, 200);
});

test('a stale tab cannot replay one owner outbox through another owner cookie', async t => {
  const { app, a, b, tb, request } = await fixture(t);
  const sent = await request('/records', { method: 'POST', headers: { Cookie: 'tormie_session=' + tb, 'X-Tormie-User-ID': a.id, 'Content-Type': 'application/json', 'Idempotency-Key': 'stale-synthetic-outbox' }, body: JSON.stringify({ text: 'Synthetic owner A pending original.' }) });
  assert.equal(sent.status, 409);
  assert.equal(app.store.listRecords(a.id).total, 0);
  assert.equal(app.store.listRecords(b.id).total, 0);
});

test('DOM original media bind an owner query and cannot read across changed browser identities', async t => {
  const { a, b, ta, tb, request } = await fixture(t);
  const uploaded = await request('/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + ta, 'Content-Type': 'application/octet-stream', 'X-Filename': 'synthetic.bin' }, body: Buffer.from([1, 2, 3]) });
  assert.equal(uploaded.status, 201);
  const asset = (await uploaded.json()).asset;
  assert.equal((await request('/assets/' + asset.id, { headers: { Cookie: 'tormie_session=' + ta } })).status, 409);
  const own = await request('/assets/' + asset.id + '?owner=' + a.id, { headers: { Cookie: 'tormie_session=' + ta } });
  assert.equal(own.status, 200);
  assert.deepEqual([...new Uint8Array(await own.arrayBuffer())], [1, 2, 3]);
  assert.equal((await request('/assets/' + asset.id + '?owner=' + a.id, { headers: { Cookie: 'tormie_session=' + tb } })).status, 409);
  assert.equal((await request('/assets/' + asset.id + '?owner=' + b.id, { headers: { Cookie: 'tormie_session=' + tb } })).status, 404);
});

test('bearer clients stay compatible but cannot contradict an explicit context; boot remains public metadata only', async t => {
  const { b, ta, request } = await fixture(t);
  assert.equal((await request('/records', { headers: { Authorization: 'Bearer ' + ta } })).status, 200);
  assert.equal((await request('/records', { headers: { Authorization: 'Bearer ' + ta, 'X-Tormie-User-ID': b.id } })).status, 409);
  const boot = await request('/auth/session', { headers: { Cookie: 'tormie_session=' + ta } });
  assert.equal(boot.status, 200);
  assert.equal((await boot.json()).user.email, 'context-a@example.invalid');
  assert.equal((await request('/config')).status, 200);
});

test('explicit provider linking validates the browser owner before creating a flow', async t => {
  const starts = [];
  const { a, b, tb, request } = await fixture(t, { oauth: { isConfigured: () => true, start(provider, value) { starts.push(value.linkUserId); return { state: 'synthetic-state', url: 'https://provider.example.invalid/authorize' }; } } });
  const stale = await request('/auth/google/start?link=true', { redirect: 'manual', headers: { Cookie: 'tormie_session=' + tb, 'X-Tormie-User-ID': a.id } });
  assert.equal(stale.status, 409);
  assert.equal(starts.length, 0);
  const missing = await request('/auth/google/start?link=true', { redirect: 'manual', headers: { Cookie: 'tormie_session=' + tb } });
  assert.equal(missing.status, 409);
  const correct = await request('/auth/google/start?link=true&owner=' + b.id, { redirect: 'manual', headers: { Cookie: 'tormie_session=' + tb } });
  assert.equal(correct.status, 302);
  assert.deepEqual(starts, [b.id]);
});

test('a restored legacy database cannot start serving while one provider email crosses account ownership', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-legacy-context-synthetic-'));
  const store = new Store(directory);
  const user = store.createUser('test-boundary@example.invalid', 'synthetic-password');
  store.db.prepare('INSERT INTO identities VALUES(?,?,?,?,?)').run('google', 'synthetic-subject', 'synthetic-realm', user.id, 'private-boundary@example.invalid');
  let app;
  t.after(async () => { if (app) await app.close(); else { try { store.close(); } catch {} } rmSync(directory, { recursive: true, force: true }); });
  assert.throws(() => { app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), store }); }, error => error.code === 'identity_email_migration_required');
  const repaired = new Store(directory);
  repaired.db.prepare('UPDATE users SET email=? WHERE id=?').run('private-boundary@example.invalid', user.id);
  app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory }), store: repaired });
  assert.equal(app.store.publicUser(user.id).email, 'private-boundary@example.invalid');
});
