import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { Fault } from '../../server/store.mjs';

async function fixture(t, { configValues = {}, ...options } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-http-'));
  const app = createApplication({ config: configuration({ ...configValues, TORMIE_DATA_DIR: directory }), ...options });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const request = async (path, data, token, key = 'synthetic-key') => {
    const response = await fetch(origin + '/api/v1' + path, { method: data ? 'POST' : 'GET', headers: { ...(data ? { 'Content-Type': 'application/json', 'Idempotency-Key': key } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
    return { response, data: await response.json() };
  };
  const login = await request('/auth/email/register', { email: 'synthetic@example.invalid', password: 'synthetic-pass', client: 'cli' });
  assert.equal(login.response.status, 201);
  return { app, server, origin, request, token: login.data.access_token, user: login.data.user };
}

test('independent API clients share originals, messages and committed sync', async t => {
  const { request, token, user } = await fixture(t);
  const peer = await request('/auth/email/login', { email: user.email, password: 'synthetic-pass', client: 'native' });
  assert.equal(peer.data.user.id, user.id);
  const saved = await request('/records', { text: '\n  Original.  \n', meta: { source: 'cli' } }, token);
  assert.equal(saved.response.status, 201);
  assert.equal((await request('/records', null, peer.data.access_token)).data.records[0].text, '\n  Original.  \n');
  assert.ok((await request('/sync?cursor=0', null, peer.data.access_token)).data.changes.some(x => x.id === saved.data.record.id));
  const sent = await request('/messages', { text: 'A durable message.', request_ai: false }, token, 'message');
  assert.equal(sent.response.status, 201);
  assert.equal((await request('/messages', null, peer.data.access_token)).data.messages[0].text, 'A durable message.');
});

test('HTTP rejects cross-email identity resolution before issuing a session or sharing account data', async t => {
  let linked = true;
  const identity = { provider: 'google', subject: 'synthetic-http-email-boundary', email: 'other-http-identity@example.invalid', email_verified: true };
  // Signed-token verification is covered by oauth.test.mjs; keep the real
  // resolver and HTTP session-issuance boundary in this integration test.
  const f = await fixture(t, { oauth: { async callback() { return { user: f.app.store.resolveIdentity(identity, linked ? f.user.id : null), client: 'web' }; } } });
  const saved = await f.request('/records', { text: 'Synthetic account A boundary record.' }, f.token, 'identity-boundary-record');
  const sessionCount = f.app.store.db.prepare('SELECT count(*) AS n FROM sessions').get().n;
  for (const legacyBinding of [false, true]) {
    if (legacyBinding) {
      f.app.store.db.prepare('INSERT INTO identities VALUES(?,?,?,?,?)').run('google', identity.subject, 'google', f.user.id, identity.email);
      linked = false;
    }
    const response = await fetch(f.origin + '/api/v1/auth/callback', { redirect: 'manual' });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error.code, 'identity_email_mismatch');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(f.app.store.db.prepare('SELECT count(*) AS n FROM sessions').get().n, sessionCount);
  }
  assert.equal((await f.request('/auth/session', null, f.token)).data.user.id, f.user.id);
  const other = await f.request('/auth/email/register', { email: identity.email, password: 'synthetic-pass', client: 'cli' });
  assert.notEqual(other.data.user.id, f.user.id);
  assert.equal((await f.request('/records', null, other.data.access_token)).data.total, 0);
  assert.equal((await f.request('/records/' + saved.data.record.id, null, other.data.access_token)).response.status, 404);
});

test('tag catalog and scoped record pages enforce account ownership and read grants', async t => {
  const { request, token, origin } = await fixture(t);
  for (const [i, text] of ['needle #Work/One #Work/Two', 'needle #Work', 'needle #Workbook', 'other #Work'].entries()) {
    assert.equal((await request('/records', { text }, token, 'tag-record-' + i)).response.status, 201);
  }
  const first = await request('/records?' + new URLSearchParams({ tag: '#Work', q: 'needle', limit: '1' }), null, token);
  assert.equal(first.data.total, 2);
  assert.equal(first.data.tag_scope, '#Work');
  assert.equal(first.data.records.length, 1);
  const second = await request('/records?' + new URLSearchParams({ tag: '#Work', q: 'needle', limit: '1', cursor: first.data.next_cursor }), null, token);
  assert.equal(second.data.total, 2);
  assert.notEqual(second.data.records[0].id, first.data.records[0].id);
  const catalog = await request('/tags', null, token);
  assert.equal(catalog.data.tags.find(x => x.path === '#Work').count, 3);
  assert.equal((await request('/records?tag=%23work', null, token)).data.total, 0);
  assert.equal((await request('/records?tag=%23bad%2F%2Fpath', null, token)).response.status, 400);
  assert.equal((await request('/tags')).response.status, 401);
  assert.equal((await request('/config')).data.capabilities.record_tags, true);
  const writer = await request('/tokens', { name: 'Write only', scopes: ['records:write'] }, token, 'tag-write-token');
  assert.equal((await request('/tags', null, writer.data.token)).response.status, 403);
  const other = await request('/auth/email/register', { email: 'other-tags-http@example.invalid', password: 'synthetic-pass', client: 'cli' }, null, 'tag-other');
  assert.equal((await request('/tags', null, other.data.access_token)).data.total, 0);
  const scoped = await request('/records?tag=%23Work', null, other.data.access_token);
  assert.equal(scoped.data.total, 0);
  const detail = await fetch(origin + '/api/v1/records/' + first.data.records[0].id, { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': 'tag-edit' }, body: JSON.stringify({ text: 'edited #New', tags: first.data.records[0].tags, expected_version: 1 }) });
  assert.equal(detail.status, 200);
  assert.deepEqual((await detail.json()).record.tags, ['#New']);
});

test('scoped Agent tokens cannot manage sessions or read another account', async t => {
  const { request, token } = await fixture(t);
  const issued = await request('/tokens', { name: 'Read test', scopes: ['records:read'] }, token, 'token');
  assert.match(issued.data.token, /^tmk_/);
  const identity = await request('/auth/session', null, issued.data.token);
  assert.equal(identity.data.token.kind, 'api');
  assert.equal((await request('/records', { text: 'Forbidden.' }, issued.data.token)).response.status, 403);
  assert.equal((await request('/tokens', { name: 'Escalate', scopes: ['*'] }, issued.data.token)).response.status, 403);
  const owner = await request('/auth/session', null, token);
  await request('/auth/logout', {}, token);
  assert.equal((await request('/records', null, token)).response.status, 401);
  assert.equal(owner.data.user.providers[0], 'email');
});

test('cookie mutations reject cross-site origins and unconfigured providers fail honestly', async t => {
  const { origin, request } = await fixture(t);
  const login = await request('/auth/email/login', { email: 'synthetic@example.invalid', password: 'synthetic-pass' });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  const forged = await fetch(origin + '/api/v1/records', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://attacker.invalid', 'Content-Type': 'application/json', 'Idempotency-Key': 'forged' }, body: JSON.stringify({ text: 'Forbidden.' }) });
  assert.equal(forged.status, 403);
  assert.equal((await request('/auth/google/start')).response.status, 503);
});

test('local provider discovery never forwards a signed-in session or changes local provider flags', async t => {
  let calls = 0;
  const { request, token } = await fixture(t, {
    configValues: { TORMIE_SHARED_SERVICE_URL: 'https://shared.tormie.test' },
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://shared.tormie.test/api/v1/config');
      assert.equal(options.headers.Cookie, undefined);
      assert.equal(options.headers.Authorization, undefined);
      return new Response(JSON.stringify({ product: 'Tormie', auth: { providers: { google: true, apple: true } } }));
    },
  });
  const config = await request('/config', null, token);
  assert.deepEqual(config.data.auth.providers, { email: true, google: false, apple: false });
  assert.deepEqual(config.data.auth.shared_sign_in, { origin: 'https://shared.tormie.test', available: true, providers: { google: true, apple: true } });
  assert.equal((await request('/config')).response.status, 200);
  assert.equal(calls, 1);
});

test('a configured shared service never discovers or advertises a second account realm', async t => {
  const { request } = await fixture(t, {
    configValues: { TORMIE_PUBLIC_URL: 'https://service.tormie.test', TORMIE_SHARED_SERVICE_URL: 'https://other.tormie.test' },
    fetchImpl: () => { throw new Error('Discovery must stay disabled.'); },
  });
  assert.equal((await request('/config')).data.auth.shared_sign_in, undefined);
});

test('HTTP callback diagnostics distinguish real state, expiry and cancellation failures without private input', async t => {
  const diagnostics = [];
  const { app, origin, request } = await fixture(t, { configValues: { TORMIE_GOOGLE_CLIENT_ID: 'synthetic-client', TORMIE_GOOGLE_CLIENT_SECRET: 'synthetic-secret' }, callbackDiagnostic: event => diagnostics.push(event) });
  const missing = await request('/auth/callback?code=SYNTHETIC_PRIVATE_CODE&state=SYNTHETIC_PRIVATE_STATE');
  assert.equal(missing.response.status, 400);
  assert.deepEqual(missing.data.error, { code: 'oauth_state_mismatch', message: 'Sign-in could not be verified. Start again from Tormie.', retryable: false });
  assert.ok(!JSON.stringify(missing.data).includes('SYNTHETIC_PRIVATE'));
  for (const cancelled of [false, true]) {
    const started = await fetch(origin + '/api/v1/auth/google/start', { redirect: 'manual' });
    assert.equal(started.status, 302);
    const state = new URL(started.headers.get('location')).searchParams.get('state');
    if (!cancelled) app.store.db.prepare('UPDATE oauth_flows SET expires_at=?').run('2000-01-01T00:00:00.000Z');
    const response = await fetch(origin + '/api/v1/auth/callback?private=SYNTHETIC_PRIVATE_QUERY', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: started.headers.get('set-cookie').split(';')[0], Origin: 'https://accounts.google.com' }, body: new URLSearchParams({ state, code: 'SYNTHETIC_PRIVATE_CODE', ...(cancelled ? { error: 'SYNTHETIC_PRIVATE_PROVIDER_ERROR' } : {}) }) });
    assert.equal(response.status, 400);
    const result = await response.json();
    assert.equal(result.error.code, cancelled ? 'oauth_cancelled' : 'oauth_expired');
    assert.ok(!JSON.stringify(result).includes('SYNTHETIC_PRIVATE'));
  }
  assert.deepEqual(diagnostics, [
    { event: 'oauth_callback_failed', code: 'oauth_state_mismatch' },
    { event: 'oauth_callback_failed', code: 'oauth_expired' },
    { event: 'oauth_callback_failed', code: 'oauth_cancelled' },
  ]);
});

test('HTTP callback diagnostics allowlist Fault codes and leave public failures unchanged when the sink fails', async t => {
  const diagnostics = [];
  let failure = new Fault(401, 'SYNTHETIC_PRIVATE_CODE', 'Fixed synthetic failure.');
  const { request } = await fixture(t, { oauth: { async callback() { throw failure; } }, callbackDiagnostic: event => { diagnostics.push(event); throw new Error('SYNTHETIC_PRIVATE_SINK'); } });
  const unknown = await request('/auth/callback?code=SYNTHETIC_PRIVATE_AUTHORIZATION');
  assert.equal(unknown.response.status, 401);
  assert.deepEqual(unknown.data.error, { code: 'SYNTHETIC_PRIVATE_CODE', message: 'Fixed synthetic failure.', retryable: false });
  assert.deepEqual(diagnostics, []);
  failure = new Error('SYNTHETIC_PRIVATE_EXCEPTION');
  const internal = await request('/auth/callback');
  assert.equal(internal.response.status, 500);
  assert.equal(internal.data.error.code, 'internal_error');
  assert.ok(!JSON.stringify(internal.data).includes('SYNTHETIC_PRIVATE'));
  assert.deepEqual(diagnostics, []);
  failure = new Fault(401, 'oauth_token_invalid', 'The provider sign-in response could not be verified.');
  const known = await request('/auth/callback');
  assert.equal(known.response.status, 401);
  assert.deepEqual(known.data.error, { code: 'oauth_token_invalid', message: 'The provider sign-in response could not be verified.', retryable: false });
  const unrelated = await request('/records', null, 'tms_SYNTHETIC_PRIVATE_SESSION');
  assert.equal(unrelated.response.status, 401);
  assert.equal(unrelated.data.error.code, 'session_expired');
  assert.deepEqual(diagnostics, [{ event: 'oauth_callback_failed', code: 'oauth_token_invalid' }]);
});

test('write-only tokens cannot retrieve originals through message sources or historical AI context', async t => {
  const { request, token } = await fixture(t);
  const saved = await request('/records', { text: 'Synthetic private original.' }, token, 'scope-note');
  const issued = await request('/tokens', { scopes: ['messages:write', 'agent:run'] }, token, 'scope-token');
  const indirect = await request('/messages', { text: 'Quote it.', request_ai: false, sources: [{ record_id: saved.data.record.id, version: 1 }] }, issued.data.token, 'indirect-read');
  assert.equal(indirect.response.status, 403);
  const history = await request('/agent/run', { text: 'Read prior conversation.' }, issued.data.token, 'historical-read');
  assert.equal(history.response.status, 403);
  assert.equal((await request(`/records/${saved.data.record.id}/feedback`, {}, issued.data.token, 'feedback-read')).response.status, 403);
});

test('a second service cannot reset active runs in the same data directory', async t => {
  const { app, request, token } = await fixture(t);
  assert.throws(() => createApplication({ config: app.config }), /Another Tormie service/);
  assert.equal((await request('/auth/session', null, token)).data.user.id.length, 36);
});
