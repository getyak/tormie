import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { Fault, sha } from '../../server/store.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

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

test('PRODUCT-12 three deliveries of one note.created event admit one feedback run', async t => {
  const providerBodies = [];
  const { app, request, token, user } = await fixture(t, {
    configValues: { TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic', DEEPSEEK_MODEL: 'synthetic' },
    fetchImpl: async (_url, { body }) => {
      providerBodies.push(JSON.parse(body));
      return Response.json({ choices: [{ message: { content: 'Synthetic feedback for the saved note.' }, finish_reason: 'stop' }] });
    },
  });
  grantSyntheticProcessing(app, user);
  // Count only this request. New accounts can also learn from each new note.
  app.store.personalMemory.configure(user.id,{notes:false,messages:false,chat:false,timezone:'UTC'});
  const create = await request('/records', { text: 'Synthetic note created for event replay.' }, token, 'note-created');
  assert.equal(create.response.status, 201);
  const note = create.data.record;
  const path = `/records/${note.id}/feedback`;
  const event = { trigger: 'note.created', expected_version: note.version };
  const deliveries = await Promise.all([{ ...event, expected_updated_at: note.updated_at }, { ...event, agent_id: 'tormie' }, { trigger: 'note.created' }]
    .map((body, index) => request(path, body, token, `event-delivery-${index}`)));
  assert.deepEqual(deliveries.map(result => result.response.status), [202, 202, 202]);
  const runID = deliveries[0].data.run.id;
  assert.deepEqual(deliveries.map(result => result.data.run.id), [runID, runID, runID]);
  let run;
  for (let attempt = 0; attempt < 100; attempt++) {
    run = (await request(`/runs/${runID}`, null, token)).data.run;
    if (['complete', 'failed'].includes(run.status)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(run.status, 'complete', JSON.stringify(run.error));
  assert.equal(providerBodies.length, 1);
  assert.ok(!providerBodies[0].tools?.length);
  assert.deepEqual((await request('/records', null, token)).data.records.map(record => record.id), [note.id]);
  const count = app.store.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE user_id=? AND kind='feedback' AND json_extract(input,'$.record_id')=?");
  assert.equal(count.get(user.id, note.id).n, 1);

  const mismatched = await request(path, { ...event, expected_version: note.version + 1 }, token, 'changed-event');
  assert.equal(mismatched.response.status, 409);
  assert.equal(count.get(user.id, note.id).n, 1);
  const manual = await request(path, { expected_version: note.version }, token, 'deliberate-manual-reply');
  assert.equal(manual.response.status, 202);
  assert.notEqual(manual.data.run.id, runID);
});

test('PRODUCT-12 a creation event can adopt its receipt from an older client', async t => {
  const { app, request, token, user } = await fixture(t);
  grantSyntheticProcessing(app, user);
  const saved = await request('/library/captures', { text: 'Synthetic capture from an older client.' }, token, 'legacy-capture');
  assert.equal(saved.response.status, 201);
  const note = saved.data.record;
  const path = `/records/${note.id}/feedback`;
  const oldBody = {};
  const legacy = await request(path, oldBody, token, 'legacy-delivery');
  assert.equal(legacy.response.status, 202);
  const adopted = await request(path, { trigger: 'note.created', expected_version: note.version }, token, 'legacy-delivery');
  const explicit = { expected_version: note.version, agent_id: 'tormie' };
  const replay = await request(path, { ...explicit, trigger: 'note.created' }, token, 'new-delivery');
  const fromOldClient = await request(path, explicit, token, 'new-delivery');
  const results = [adopted, replay, fromOldClient];
  assert.deepEqual(results.map(result => result.response.status), [202, 202, 202]);
  assert.deepEqual(results.map(result => result.data.run.id), Array(3).fill(legacy.data.run.id));
  assert.equal(app.store.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE user_id=? AND kind='feedback'").get(user.id).n, 1);
  const edited = app.store.createRecord(user.id, { text: 'Synthetic original awaiting delivery.' }, 'before-edit');
  app.store.updateRecord(user.id, edited.id, { expected_version: edited.version, text: 'Synthetic peer edit after capture.' }, 'peer-edit');
  const late = await request(`/records/${edited.id}/feedback`, { trigger: 'note.created' }, token, 'late-event');
  assert.equal(late.response.status, 409);
  assert.equal(late.data.error.code, 'version_conflict');
  const relabeled = await request(`/records/${edited.id}/feedback`, {trigger:'note.created',expected_version:2}, token, 'edited-event');
  assert.equal(relabeled.response.status,409);
  assert.equal(relabeled.data.error.code,'version_conflict');
  assert.equal(app.store.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE user_id=? AND kind='feedback'").get(user.id).n, 1);
});

test('PRODUCT-01 replaying a synced offline edit preserves both original revisions', async t => {
  for (const createPath of ['/records', '/library/captures']) {
    await t.test(createPath, async t => {
      const { request, origin, token, user } = await fixture(t);
      const original = 'Synthetic original saved offline';
      const edited = 'Synthetic revision saved offline';
      const capture = { text: original, tags: ['#KeepTag'], meta: { source: 'ios' } };
      const first = await request(createPath, capture, token, 'offline-text-create');
      assert.equal(first.response.status, 201);
      const id = first.data.record.id;
      const path = '/records/' + id;
      const patch = async () => {
        const response = await fetch(origin + '/api/v1' + path, {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
            'Idempotency-Key': 'offline-text-edit',
          },
          body: JSON.stringify({ text: edited, expected_version: 1 }),
        });
        assert.equal(response.status, 200);
        return (await response.json()).record;
      };
      assert.equal((await patch()).version, 2);
      // Both requests may be retried after their original acknowledgements were lost.
      const repeated = await request(createPath, capture, token, 'offline-text-create');
      assert.equal(repeated.data.record.id, id);
      assert.equal(repeated.data.record.version, 1);
      assert.equal((await patch()).version, 2);
      const { data: login } = await request('/auth/email/login', { email: user.email, password: 'synthetic-pass', client: 'native' });
      const { data } = await request(path, null, login.access_token);
      assert.equal(data.record.id, id);
      assert.equal(data.record.text, edited);
      assert.deepEqual(data.record.tags, ['#KeepTag']);
      assert.deepEqual(data.versions.map(item => item.text), [original, edited]);
      assert.equal((await request('/records', null, login.access_token)).data.records.length, 1);
    });
  }
});

test('E-09 E-11 ten interleaved note edits keep independent histories when one goes back to A', async t => {
  const { origin, request, token, user } = await fixture(t);
  const originals = [];
  for (let index = 0; index < 10; index++) {
    const path = index % 2 ? '/records' : '/library/captures';
    const { response, data } = await request(path, { text: '  Synthetic A ' + index + '\n' }, token, 'batch-create-' + index);
    assert.equal(response.status, 201);
    originals.unshift(data.record);
  }
  const edit = async (base, text, operation) => {
    const reply = await fetch(origin + '/api/v1/records/' + base.id, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': operation },
      body: JSON.stringify({ text, expected_version: base.version, expected_updated_at: base.updated_at }),
    });
    assert.equal(reply.status, 200);
    return (await reply.json()).record;
  };
  const second = index => 'Synthetic B ' + index + ' · 修订';
  const update = index => edit(originals[index], second(index), 'local-edit-' + index);
  const b = await update(0);
  for (let index = 1; index < originals.length; index++) {
    assert.equal((await update(index)).id, originals[index].id);
    if (index === 4) {
      const back = await edit(b, originals[0].text, 'return-to-original');
      assert.equal(back.version, 3);
    }
  }
  const late = await update(0);
  assert.equal(late.version, 2, 'A repeated key still returns its own historical receipt');
  assert.equal(late.text, second(0));
  const { data: login } = await request('/auth/email/login',
    { email: user.email, password: 'synthetic-pass', client: 'native' });
  for (const [index, original] of originals.entries()) {
    const { data } = await request('/records/' + original.id, null, login.access_token);
    const history = [original.text, second(index)];
    if (index === 0) history.push(original.text);
    assert.equal(data.record.id, original.id);
    assert.equal(data.record.text, history.at(-1));
    assert.equal(data.record.version, history.length);
    assert.deepEqual(data.versions.map(item => item.text), history);
  }
});

test('G-02 G-06 replay a question pinned to B after C, with one provider request and one message ID', async t => {
  const prompts = [];
  const { app, request, token, user } = await fixture(t, {
    configValues: { TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic', DEEPSEEK_MODEL: 'synthetic' },
    fetchImpl: async (_url, { body }) => {
      prompts.push(JSON.parse(body));
      return Response.json({ choices: [{ message: { content: 'Synthetic answer.' }, finish_reason: 'stop' }] });
    },
  });
  grantSyntheticProcessing(app, user);
  // Count only this request. New accounts can also learn from each new note.
  app.store.personalMemory.configure(user.id,{notes:false,messages:false,chat:false,timezone:'UTC'});
  const { data: { record } } = await request('/records', { text: 'Synthetic A 19-amber' }, token, 'quote-a');
  const b = app.store.updateRecord(user.id, record.id, { text: 'Synthetic B 47-lantern', expected_version: 1 }, 'quote-b');
  app.store.updateRecord(user.id, record.id, { text: 'Synthetic C 82-forest', expected_version: 2 }, 'quote-c');
  const question = { text: 'Read this exact revision.', request_ai: true,
    sources: [{ record_id: record.id, version: b.version, quote: b.text }] };
  const post = () => request('/messages', question, token, 'pinned-question');
  const first = await post();
  assert.ok(first.response.ok, first.data.error?.code);
  const message = first.data.message;
  assert.equal(message.sources[0].version, 2);
  const runID = first.data.run.id;
  for (let attempt = 0; attempt < 100; attempt++) {
    const { data } = await request('/runs/' + runID, null, token);
    if (data.run.status === 'complete') break;
    assert.notEqual(data.run.status, 'failed');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal((await request('/runs/' + runID, null, token)).data.run.status, 'complete');
  const replay = await post();
  assert.equal(replay.data.message.id, message.id);
  assert.equal(replay.data.run.id, runID);
  const { data: peer } = await request('/auth/email/login',
    { email: user.email, password: 'synthetic-pass', client: 'native' });
  const read = await request('/messages/' + message.id + '/inspection', null, peer.access_token);
  assert.equal(read.data.message.sources[0].quote, b.text);
  assert.equal(read.data.message.sources[0].version, 2);
  const timeline = await request('/messages', null, peer.access_token);
  assert.equal(timeline.data.messages.filter(item => item.text === question.text).length, 1);
  assert.equal(prompts.length, 1);
  assert.match(JSON.stringify(prompts[0].messages), /47-lantern/);
  assert.doesNotMatch(JSON.stringify(prompts[0].messages), /19-amber|82-forest/);
});

test('interactive sign-in lasts 400 days and legacy browser sessions renew without rotating credentials', async t => {
  const { app, origin, request, token, user } = await fixture(t);
  const original = app.store.authenticate(token);
  assert.ok(Date.parse(original.expires_at) > Date.now() + 399 * 86400000);
  const legacyExpiry = new Date(Date.now() + 86400000).toISOString();
  app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(legacyExpiry, sha(token));
  const options = { headers: { Cookie: 'tormie_session=' + token, 'X-Tormie-User-ID': user.id } };
  const results = await Promise.all([fetch(origin + '/api/v1/auth/session', options), fetch(origin + '/api/v1/records', options)]);
  for (const response of results) assert.equal(response.status, 200);
  const cookie = results.map(response => response.headers.get('set-cookie')).find(Boolean);
  assert.ok(cookie.startsWith('tormie_session=' + token + ';'));
  assert.match(cookie, /HttpOnly; SameSite=Lax; Max-Age=345[0-9]+/);
  const proof = await request('/auth/session', null, token);
  assert.ok(Date.parse(proof.data.session.expires_at) > Date.now() + 399 * 86400000);
  assert.equal(proof.response.headers.get('set-cookie'), null, 'Bearer restoration never changes browser identity');
  const settled = app.store.authenticate(token).expires_at;
  await request('/records', null, token);
  assert.equal(app.store.authenticate(token).expires_at, settled, 'Do not write the session row on every poll');
  await request('/auth/logout', {}, token);
  assert.equal((await request('/auth/session', null, token)).data.user, null);
  assert.equal((await request('/records', null, token)).response.status, 401);
});

function requestWithHost(url, { headers, method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { method, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve(new Response(Buffer.concat(chunks), {
        status: response.statusCode, headers: response.headers,
      })));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('website status exposes only the active browser session bit to tormie.com', async t => {
  const { app, origin, token, user } = await fixture(t, { configValues: {
    TORMIE_PUBLIC_URL: 'https://api.tormie.com', TORMIE_WEB_URL: 'https://app.tormie.com',
  } });
  const website = 'https://tormie.com';
  const status = headers => requestWithHost(origin + '/api/v1/auth/web-status', {
    headers: { Host: 'app.tormie.com', ...headers },
  });
  const cookie = { Cookie: 'tormie_session=' + token };
  const expiry = new Date(Date.now() + 86400000).toISOString();
  app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(expiry, sha(token));

  const active = await status({ Origin: website, ...cookie });
  assert.equal(active.status, 200);
  assert.equal(active.headers.get('access-control-allow-origin'), website);
  assert.equal(active.headers.get('access-control-allow-credentials'), 'true');
  assert.match(active.headers.get('cache-control'), /no-store/);
  assert.equal(active.headers.get('set-cookie'), null);
  assert.deepEqual(await active.json(), { signed_in: true });
  assert.equal(app.store.authenticate(token).expires_at, expiry);

  const apiHost = await status({ Host: 'api.tormie.com', 'X-Forwarded-Host': 'app.tormie.com', Origin: website, ...cookie });
  assert.equal(apiHost.status, 403);
  assert.equal(apiHost.headers.get('access-control-allow-origin'), null);
  const otherSite = await status({ Origin: 'https://example.invalid', ...cookie });
  assert.equal(otherSite.status, 403);
  assert.equal(otherSite.headers.get('access-control-allow-origin'), null);
  const api = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'] });
  const inactive = [
    {},
    { Authorization: 'Bearer ' + token },
    { Cookie: 'tormie_session=' + api.token },
  ];
  for (const headers of inactive) {
    assert.deepEqual(await (await status({ Origin: website, ...headers })).json(), { signed_in: false });
  }
  app.store.revoke(token);
  assert.deepEqual(await (await status({ Origin: website, ...cookie })).json(), { signed_in: false });
});

test('Web sign-in uses the App host and native callbacks keep the API host', async t => {
  const api = 'https://api.tormie.com', web = 'https://app.tormie.com';
  const { origin, user } = await fixture(t, { configValues: {
    TORMIE_PUBLIC_URL: api, TORMIE_WEB_URL: web,
    TORMIE_GOOGLE_CLIENT_ID: 'synthetic-google-client', TORMIE_GOOGLE_CLIENT_SECRET: 'synthetic-google-secret',
  } });
  const host = 'app.tormie.com';
  const login = requestOrigin => requestWithHost(origin + '/api/v1/auth/email/login', {
    method: 'POST',
    headers: { Host: host, Origin: requestOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: 'synthetic-pass' }),
  });
  assert.equal((await login(api)).status, 403);
  const response = await login(web);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).session.realm, web);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly.*SameSite=Lax.*Secure/);
  assert.doesNotMatch(cookie, /Domain=/i);

  for (const target of [api, web]) {
    const response = await requestWithHost(origin + '/api/v1/auth/google/start', {
      headers: { Host: new URL(target).host },
    });
    assert.equal(response.status, 302);
    const redirect = new URL(response.headers.get('location')).searchParams.get('redirect_uri');
    assert.equal(redirect, target + '/api/v1/auth/callback');
  }
});

test('renewal does not extend scoped, expired or wrong-account sessions', async t => {
  const { app, origin, request, token, user } = await fixture(t);
  const scoped = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read'], days: 2 });
  await request('/auth/session', null, scoped.token);
  await request('/records', null, scoped.token);
  assert.equal(app.store.authenticate(scoped.token).expires_at, scoped.expires_at);
  const short = new Date(Date.now() + 86400000).toISOString();
  app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(short, sha(token));
  const wrong = await fetch(origin + '/api/v1/records', { headers: { Cookie: 'tormie_session=' + token, 'X-Tormie-User-ID': '12345678-1234-4234-8234-123456789012' } });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.equal(app.store.authenticate(token).expires_at, short);
  app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run('2000-01-01T00:00:00.000Z', sha(token));
  assert.equal((await request('/auth/session', null, token)).data.user, null);
  assert.equal(app.store.db.prepare('SELECT expires_at FROM sessions WHERE hash=?').get(sha(token)).expires_at, '2000-01-01T00:00:00.000Z');
});

test('an expired browser cookie cannot trap email sign-in or a provider entrance', async t => {
  const { app, origin, token } = await fixture(t);
  app.store.revoke(token);
  const response = await fetch(origin + '/api/v1/auth/email/login', { method: 'POST', headers: { Cookie: 'tormie_session=' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'synthetic@example.invalid', password: 'synthetic-pass' }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /tormie_session=tms_/);
  const provider = await fetch(origin + '/api/v1/auth/google/start', { headers: { Cookie: 'tormie_session=' + token }, redirect: 'manual' });
  assert.equal(provider.status, 503, 'Reach provider configuration rather than rejecting an old cookie');
});

test('a slow old-account response cannot replace the cookie after sign-out and account switching', async t => {
  const { app, origin, request, token, user } = await fixture(t);
  app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(new Date(Date.now() + 86400000).toISOString(), sha(token));
  let reached;
  const renewing = new Promise(resolve => { reached = resolve; });
  const renew = app.store.renewSession.bind(app.store);
  app.store.renewSession = session => { const result = renew(session); reached(); return result; };
  const input = JSON.stringify({ text: 'Synthetic delayed request.' });
  let upload;
  const completed = new Promise((resolve, reject) => {
    upload = httpRequest(origin + '/api/v1/records', { method: 'POST', headers: { Cookie: 'tormie_session=' + token, 'X-Tormie-User-ID': user.id, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(input), 'Idempotency-Key': 'synthetic-slow' } }, response => {
      response.resume(); response.on('end', () => resolve(response));
    });
    upload.on('error', reject);
    upload.write(input.slice(0, 1));
  });
  t.after(() => upload.destroy());
  await renewing;
  await request('/auth/logout', {}, token);
  const replacement = await request('/auth/email/register', { email: 'synthetic-peer@example.invalid', password: 'synthetic-pass' });
  const cookie = replacement.response.headers.get('set-cookie').split(';')[0];
  upload.end(input.slice(1));
  assert.equal((await completed).headers['set-cookie'], undefined);
  const proof = await fetch(origin + '/api/v1/auth/session', { headers: { Cookie: cookie } });
  assert.equal((await proof.json()).user.id, replacement.data.user.id);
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

test('reaction authors are server-bound and require read/write plus Agent grant for tokens', async t => {
  const {app,origin,request,token,user} = await fixture(t);
  const original = await request('/messages',{text:'Synthetic reaction target',request_ai:false},token,'reaction-target');
  const id = original.data.message.id;
  const react = async (auth,emoji,actor='assistant',key='set') => {
    const response=await fetch(origin+'/api/v1/messages/'+id+'/reaction',{method:'PUT',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({emoji,actor})});
    return {status:response.status,data:await response.json()};
  };
  const human=await react(token,'👍');
  assert.equal(human.status,200); assert.equal(human.data.action.actor,'user');
  const limited=app.store.issueSession(user.id,{kind:'api',scopes:['messages:read','messages:write']});
  assert.equal((await react(limited.token,'❤️')).status,403);
  const agent=app.store.issueSession(user.id,{kind:'api',scopes:['messages:read','messages:write','agent:run']});
  const assistant=await react(agent.token,'❤️','user','agent');
  assert.equal(assistant.status,200);assert.equal(assistant.data.action.actor,'assistant');
  assert.equal(assistant.data.message.reactions.length,2);
  assert.deepEqual((await react(agent.token,'❤️','user','agent')).data,assistant.data);
  assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0,'Reactions never silently dispatch a model');
});

test('retrying a saved reaction does not replay an obsolete message snapshot', async t => {
  const {origin,request,token}=await fixture(t);
  const original=await request('/messages',{text:'Synthetic mutable reaction state',request_ai:false},token,'mutable-target');
  const endpoint=origin+'/api/v1/messages/'+original.data.message.id+'/reaction';
  const put=async(emoji,key)=>{
    const response=await fetch(endpoint,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({emoji})});
    assert.equal(response.status,200);return response.json();
  };
  const first=await put('👍','first');const removed=await put(null,'remove');const retry=await put('👍','first');
  assert.deepEqual(retry.action,first.action);
  assert.equal(retry.message.reactions.length,0);
  assert.equal(retry.message.reaction_version,removed.message.reaction_version);
  assert.ok(removed.message.reaction_version>first.message.reaction_version);
});

test('connection management renews interactive sessions only after identity context validation',async t=>{
 const {app,origin,token,user}=await fixture(t);
 const legacyExpiry=new Date(Date.now()+86400000).toISOString();
 const setExpiry=()=>app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(legacyExpiry,sha(token));
 for(const path of ['/agents/tormie/connections','/agents/tormie/connection-presets']) {
  setExpiry();
  const wrong=await fetch(origin+'/api/v1'+path,{headers:{Cookie:'tormie_session='+token,'X-Tormie-User-ID':'12345678-1234-4234-8234-123456789012'}});
  assert.equal(wrong.status,409);assert.equal(wrong.headers.get('set-cookie'),null);assert.equal(app.store.authenticate(token).expires_at,legacyExpiry);
  const valid=await fetch(origin+'/api/v1'+path,{headers:{Cookie:'tormie_session='+token,'X-Tormie-User-ID':user.id}});
  assert.equal(valid.status,200);assert.equal(valid.headers.get('set-cookie'),null,'Owned requests do not reissue a potentially stale browser identity.');
  assert.ok(Date.parse(app.store.authenticate(token).expires_at)>Date.now()+399*86400000);
 }
});

test('share statistics contain only owned active metadata and require an interactive session', async t => {
  const {request,app,user,token}=await fixture(t);
  const empty=await request('/records/share-stats',null,token);
  assert.equal(empty.response.status,200);
  assert.equal(empty.data.total,0);assert.equal(empty.data.first_captured_at,null);
  const a=app.store.createRecord(user.id,{text:'Synthetic secret',captured_at:'2025-01-02T03:00:00Z'},'share-a');
  app.store.createRecord(user.id,{text:'Synthetic newer',captured_at:'2026-01-02T03:00:00Z'},'share-b');
  const other=app.store.createUser('other-share@example.invalid','synthetic-pass');
  app.store.createRecord(other.id,{text:'Other private',captured_at:'2020-01-01T00:00:00Z'},'other');
  const days=Array.from({length:32},(_,i)=>Date.UTC(2025,0,i+1,4)/1000);
  const month='/records/month-counts?days='+days.join(',');
  const counts=(await request(month,null,token)).data.counts;
  assert.deepEqual(counts,[1,...Array(30).fill(0)]);
  assert.equal((await request('/records/month-counts?days=1,2',null,token)).response.status,400);
  const result=await request('/records/share-stats',null,token);
  assert.equal(result.data.total,2);assert.equal(result.data.first_captured_at,'2025-01-02T03:00:00.000Z');
  assert.deepEqual(Object.keys(result.data).sort(),['as_of','first_captured_at','total']);
  app.store.deleteRecord(user.id,a.id,{},'share-delete');
  assert.equal((await request('/records/share-stats',null,token)).data.total,1);
  assert.deepEqual((await request(month,null,token)).data.counts,Array(31).fill(0));
  assert.equal((await request('/records/share-stats')).response.status,401);
  const api=app.store.issueSession(user.id,{kind:'api',scopes:['records:read']});
  assert.equal((await request(month,null,api.token)).response.status,403);
  assert.equal((await request('/records/share-stats',null,api.token)).response.status,403);
  const mismatch=await fetch(result.response.url,{headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':other.id}});
  assert.equal(mismatch.status,409);
});

test('reading links accept only sealed text from an interactive owner and enforce expiry and revocation',async t=>{
  const {request,app,origin,token,user}=await fixture(t);
  const {sealText}=await import('../../apps/web/share-links.mjs');
  const {ciphertext,key}=await sealText('Synthetic · private example');
  const create={ciphertext,hours:1};
  const api=app.store.issueSession(user.id,{kind:'api',scopes:['records:read']});
  assert.equal((await request('/reading-links',create,api.token)).response.status,403);
  assert.equal((await request('/reading-links',null,api.token)).response.status,403);
  assert.equal((await request('/reading-links',null)).response.status,401);
  assert.equal((await request('/reading-links',{...create,hours:100},token)).response.status,400);
  assert.equal((await request('/reading-links',{...create,ciphertext:'raw text'},token)).response.status,400);
  const first=await request('/reading-links',create,token,'reading-link-first');
  assert.equal(first.response.status,201);
  const {id,expires,created}=first.data;
  assert.equal(expires-created,3600000);
  const url=origin+'/api/v1/reading/'+id;
  const response=await fetch(url);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^text\/html/);
  assert.match(response.headers.get('content-security-policy'),/default-src 'none'/);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.match(response.headers.get('x-robots-tag'),/noindex/);
  const page=await response.text();
  assert.ok(page.includes(ciphertext)&&!page.includes(key)&&!page.includes('Synthetic')&&!page.includes(user.id));
  assert.deepEqual((await request('/reading-links',null,token)).data.links,[first.data]);
  const other=app.store.createUser('other-reading@example.invalid','synthetic-pass');
  const peer=app.store.issueSession(other.id,{kind:'session'});
  assert.deepEqual((await request('/reading-links',null,peer.token)).data.links,[]);
  await request('/reading-links/revoke',{id},peer.token);
  assert.equal((await fetch(url)).status,200);
  assert.equal((await request('/reading-links/revoke',{id},token)).response.status,200);
  const revoked=await fetch(url);
  assert.equal(revoked.status,404);
  assert.match(revoked.headers.get('content-type'),/^text\/html/);
  const revokedPage=await revoked.text();
  assert.match(revokedPage,/This reading link is no longer available/);
  assert.doesNotMatch(revokedPage,/\{"error":|"code":"unavailable"|request_id/);
  assert.ok(!revokedPage.includes(id) && !revokedPage.includes(ciphertext));
  const second=await request('/reading-links',create,token,'reading-link-second');
  app.store.db.prepare('UPDATE reading_links SET expires=0 WHERE id=?').run(second.data.id);
  const expired=await fetch(origin+'/api/v1/reading/'+second.data.id);
  assert.equal(expired.status,404);
  assert.match(expired.headers.get('content-type'),/^text\/html/);
  assert.match(await expired.text(),/This reading link is no longer available/);
  for(const bad of ['not-a-link','00000000-0000-4000-8000-000000000000','']){
    const unavailable=await fetch(origin+'/api/v1/reading/'+bad);
    assert.equal(unavailable.status,404);
    assert.match(unavailable.headers.get('content-type'),/^text\/html/);
    assert.match(await unavailable.text(),/This reading link is no longer available/);
  }
  for(const [acceptLanguage,lang,heading] of [
    ['zh-CN,en;q=0.8','zh-Hans','此阅读链接已失效'],
    ['zh-TW','zh-Hant','此閱讀連結已失效'],
    ['ja-JP','ja','このリンクは利用できなくなりました'],
  ]){
    const localized=await fetch(origin+'/api/v1/reading/not-a-link',{headers:{'Accept-Language':acceptLanguage}});
    assert.equal(localized.status,404);
    assert.match(localized.headers.get('content-type'),/^text\/html/);
    const pageText=await localized.text();
    assert.ok(pageText.includes('<html lang="'+lang+'">'));
    assert.ok(pageText.includes(heading));
  }
});

test('reading link creation reuses an idempotent retry and refuses a changed payload for the same key',async t=>{
  const {request,token}=await fixture(t);
  const {sealText}=await import('../../apps/web/share-links.mjs');
  const firstSeal=await sealText('Synthetic idempotent link');
  const key='synthetic-reading-retry';
  const first=await request('/reading-links',{ciphertext:firstSeal.ciphertext,hours:24},token,key);
  const replay=await request('/reading-links',{ciphertext:firstSeal.ciphertext,hours:24},token,key);
  assert.equal(first.response.status,201);
  assert.deepEqual(replay.data,first.data);
  const changed=await sealText('Synthetic changed link');
  const mismatch=await request('/reading-links',{ciphertext:changed.ciphertext,hours:24},token,key);
  assert.equal(mismatch.response.status,409);
  assert.equal(mismatch.data.error.code,'idempotency_mismatch');
  assert.deepEqual((await request('/reading-links',null,token)).data.links,[first.data]);
  const distinct=await request('/reading-links',{ciphertext:firstSeal.ciphertext,hours:24},token,'synthetic-reading-distinct');
  assert.equal(distinct.response.status,201);
  assert.notEqual(distinct.data.id,first.data.id);
});

test('changing a password signs out other interactive sessions and keeps the current session and API credentials',async t=>{
  const {request,app,token,user}=await fixture(t);
  const peer=await request('/auth/email/login',{email:user.email,password:'synthetic-pass',client:'native'});
  assert.equal(peer.response.status,200);
  const api=app.store.issueSession(user.id,{kind:'api',scopes:['records:read']});
  const changed=await request('/auth/email/password',{password:'synthetic-new-pass'},token);
  assert.equal(changed.response.status,200);
  assert.equal(changed.data.user.id,user.id);
  assert.equal(changed.data.sessions_revoked,1);
  assert.equal((await request('/auth/session',null,peer.data.access_token)).data.user,null);
  assert.equal((await request('/auth/session',null,token)).data.user.id,user.id);
  assert.equal((await request('/records',null,api.token)).response.status,200);
  assert.equal((await request('/auth/email/login',{email:user.email,password:'synthetic-pass',client:'cli'})).response.status,401);
  assert.equal((await request('/auth/email/login',{email:user.email,password:'synthetic-new-pass',client:'cli'})).response.status,200);
  const devices=await request('/auth/devices',null,token);
  assert.ok(devices.data.recent_sign_ins.some(device=>device.status==='signed_out'));
});

test('derived attachment text can be supplied by a client and removed through the owner API', async t => {
  const { app, origin, token, user } = await fixture(t);
  const asset = app.store.createAsset(user.id, { filename: 'scan.bin', mimeType: 'application/octet-stream', bytes: Buffer.from('synthetic binary') });
  const call = (method, path, body) => fetch(origin + '/api/v1' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let response = await call('PUT', '/assets/' + asset.id + '/derived-text', { provider: 'client-ocr', text: 'Synthetic 蓝莓 OCR text' });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.provider, 'client-ocr');
  const note = app.store.createRecord(user.id, { text: '附件记录', kind: 'file', assets: [asset] }, 'derived-http-note');
  assert.deepEqual(app.store.listRecords(user.id, { q: '蓝莓', match: 'keywords' }).records.map(record => record.id), [note.id]);
  response = await call('DELETE', '/assets/' + asset.id + '/derived-text');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).deleted, true);
  assert.deepEqual(app.store.listRecords(user.id, { q: '蓝莓', match: 'keywords' }).records, []);
  assert.equal(app.store.db.prepare('SELECT count(*) AS count FROM asset_texts WHERE asset_id=?').get(asset.id).count, 0);
  response = await call('PUT', '/assets/' + asset.id + '/derived-text', { provider: 'bad label!', text: 'x' });
  assert.equal(response.status, 400);
});

test('Mac sync can advance beyond a single message with oversized citations', async t => {
  const { app, request, token, user, origin } = await fixture(t);
  const cursor = app.store.sync(user.id).cursor;
  const sources = Array.from({ length: 17 }, () => ({ quote: 'a'.repeat(1024 * 1024) }));
  const id = '45f41873-9178-4aef-b650-d344254eeada';
  const seq = app.store.event(user.id, 'message', id, { id, role: 'user', sources });
  const note = app.store.createRecord(user.id, { text: 'After the citations' }, 'next-note');
  const mac = async cursor => {
    const res = await fetch(origin + '/api/v1/sync?cursor=' + cursor + '&limit=1', {
      headers: { Authorization: 'Bearer ' + token, 'X-Tormie-Client': 'macos' },
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  const page = await mac(cursor);
  assert.equal(page.changes[0].data.invalidated, true);
  assert.equal(page.changes[0].data.sources, undefined);
  assert.equal(page.changes[0].seq, seq);
  assert.equal(page.cursor, String(seq));
  assert.equal(page.has_more, true);
  const after = await mac(page.cursor);
  assert.equal(after.changes[0].data.text, note.text);
  assert.equal(after.changes[0].id, note.id);
  const full = await request('/sync?cursor=' + cursor, null, token);
  assert.equal(full.data.changes[0].data.sources.length, 17);
  assert.ok(full.data.changes[0].data.sources[0].quote === sources[0].quote);
});
