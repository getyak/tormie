import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';

const scopes = ['knowledge:read'];
const search = query => ({ name: 'tormie_notes_search', arguments: { query } });
const read = (record, version = record.version) => ({
  name: 'tormie_notes_read',
  arguments: { record_id: record.id, version },
});

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-cli-grant-'));
  const configurationForTest = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' });
  const app = createApplication({ config: configurationForTest, startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const owner = app.store.createUser('cli-grant-owner@example.invalid', 'synthetic-password');
  const other = app.store.createUser('cli-grant-other@example.invalid', 'synthetic-password');
  const ownerSession = app.store.issueSession(owner.id);
  const otherSession = app.store.issueSession(other.id);
  const origin = `http://127.0.0.1:${server.address().port}/api/v1`;
  async function request(path, { method = 'GET', body, token = ownerSession.token, userId = owner.id } = {}) {
    const headers = { Authorization: 'Bearer ' + token };
    if (userId) headers['X-Tormie-User-ID'] = userId;
    if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() });
    const response = await fetch(origin + path, {
      method, headers, redirect: 'manual', body: body ? JSON.stringify(body) : undefined,
    });
    const json = response.headers.get('Content-Type')?.startsWith('application/json') ? await response.json() : null;
    return { status: response.status, body: json };
  }
  const issue = (overrides = {}) => request('/tokens', {
    method: 'POST', body: { name: 'Synthetic CLI', scopes }, ...overrides,
  });
  const call = (body, token, overrides = {}) => request('/card-tools/call', { method: 'POST', body, token, ...overrides });
  return { app, origin, owner, other, otherSession, request, issue, call };
}

test('knowledge tokens have their own grant, are account bound and only the owner can revoke them', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('/config')).body.capabilities.cli_knowledge_read, true);
  assert.equal((await f.issue({ body: { scopes: [...scopes, 'records:read'] } })).status, 400);
  assert.equal((await f.issue({ userId: null })).body.error.code, 'user_context_required');
  assert.equal((await f.issue({ userId: f.other.id })).body.error.code, 'user_context_mismatch');
  const issued = await f.issue();
  assert.equal(issued.status, 201);
  const { id, token, expires_at } = issued.body;
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.deepEqual(issued.body.scopes, scopes);
  assert.ok(Math.abs(Date.parse(expires_at) - Date.now() - 90 * 86400_000) < 60_000);
  const session = await f.request('/auth/session', { token });
  assert.equal(session.body.user.id, f.owner.id);
  assert.deepEqual(session.body.token.scopes, scopes);
  assert.equal(session.body.token.expires_at, expires_at);
  const listed = (await f.request('/tokens')).body.tokens;
  assert.equal(listed.find(item => item.id === id)?.token, undefined);
  assert.deepEqual(listed.find(item => item.id === id)?.scopes, scopes);
  assert.equal((await f.call(search('Synthetic'), token, { userId: null })).body.error.code, 'user_context_required');
  assert.equal((await f.call(search('Synthetic'), token, { userId: f.other.id })).body.error.code, 'user_context_mismatch');
  assert.equal((await f.request('/tokens/' + id, {
    method: 'DELETE', token: f.otherSession.token, userId: f.other.id,
  })).status, 200);
  assert.equal((await f.call(search('Synthetic'), token)).status, 200);
  assert.equal((await f.request('/tokens/' + id, { method: 'DELETE' })).status, 200);
  assert.equal((await f.call(search('Synthetic'), token)).status, 401);
  const expired = f.app.store.issueSession(f.owner.id, { kind: 'api', scopes, days: -1 });
  assert.equal((await f.call(search('Synthetic'), expired.token)).status, 401);
});

test('a knowledge request still reading its body cannot return text after revocation', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  const {id, token} = (await f.issue()).body;
  const record = f.app.store.createRecord(f.owner.id, {text: 'Synthetic source before revoke'}, 'slow-read');
  const originalAuthenticate = f.app.store.authenticate.bind(f.app.store);
  const authenticated = Promise.withResolvers();
  f.app.store.authenticate = supplied => {
    const session = originalAuthenticate(supplied);
    if (supplied === token) authenticated.resolve();
    return session;
  };
  const result = Promise.withResolvers();
  const body = JSON.stringify(read(record));
  const req = httpRequest(f.origin + '/card-tools/call', {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token, 'X-Tormie-User-ID': f.owner.id, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)},
  }, response => {
    response.resume();
    result.resolve(response.statusCode);
  });
  req.once('error', result.reject);
  req.setTimeout(4000, () => req.destroy(new Error('Timed out waiting for the request')));
  try {
    req.write(body.slice(0, 1));
    await authenticated.promise;
    assert.equal((await f.request('/tokens/' + id, {method: 'DELETE'})).status, 200);
    req.end(body.slice(1));
    assert.equal(await result.promise, 401);
  } finally {
    if (!req.writableEnded) req.destroy();
  }
});

test('knowledge access reads exact owned text without attachment metadata or broader routes', async t => {
  const f = await fixture(t);
  const { app, owner, other } = f;
  const { token } = (await f.issue()).body;
  const assetId = randomUUID();
  app.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)')
    .run(assetId, owner.id, 'synthetic-hash', 'synthetic-private-file.txt', 'text/plain', 10, '/synthetic/unused', new Date().toISOString());
  const owned = app.store.createRecord(owner.id, {
    text: 'Synthetic owned original 📝', assets: [assetId],
    meta: { transcript: { derived: true, text: 'Synthetic derived transcript.' } },
  }, 'owned-note');
  app.store.updateRecord(owner.id, owned.id, { text: 'Synthetic owned newer version', expected_version: owned.version }, 'new-version');
  const foreign = app.store.createRecord(other.id, { text: 'Synthetic foreign original' }, 'foreign-note');
  const hidden = app.store.createRecord(owner.id, { text: 'Synthetic excluded original' }, 'excluded-note');
  const exclusion = app.library.propose(owner.id, { operation: 'exclude_source', target_id: hidden.id, expected_revision: 1 }, 'exclude-note');
  app.library.confirm(owner.id, exclusion.id, 'confirm-exclusion');

  const found = await f.call(search('Synthetic'), token);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.result.items.map(item => item.ref.record_id), [owned.id]);
  assert.equal(found.body.result.items[0].ref.version, 2);
  assert.equal(found.body.result.items[0].read_args.version, 2);
  assert.doesNotMatch(JSON.stringify(found.body), /attachment|synthetic-private-file|Synthetic excluded|Synthetic foreign/);
  const original = await f.call(read(owned), token);
  assert.equal(original.status, 200);
  assert.equal(original.body.result.text, 'Synthetic owned original 📝');
  assert.equal(original.body.result.ref.version, 1);
  assert.doesNotMatch(JSON.stringify(original.body), /attachment|synthetic-private-file/);
  const partial = await f.call({ name: 'tormie_notes_read', arguments: { ...read(owned).arguments, length: 16 } }, token);
  const tail = await f.call({ name: 'tormie_notes_read', arguments: partial.body.result.next_read }, token);
  assert.equal(partial.body.result.text + tail.body.result.text, original.body.result.text);
  assert.deepEqual(tail.body.result.ref, original.body.result.ref);
  const batch = await f.call({ name: 'tormie_notes_read', arguments: { requests: [
    read(owned).arguments, { ...read(owned).arguments, coordinate: 'derived_transcript' },
  ] } }, token);
  assert.equal(batch.status, 200);
  assert.deepEqual(batch.body.result.items.map(item => item.text), ['Synthetic owned original 📝', 'Synthetic derived transcript.']);
  assert.doesNotMatch(JSON.stringify(batch.body), /attachment|synthetic-private-file/);
  assert.equal((await f.call(read(hidden), token)).status, 404);
  assert.equal((await f.call(read(foreign), token)).status, 404);
  assert.equal((await f.call({ ...search('Synthetic'), scope: { kind: 'selected', refs: [] } }, token)).status, 400);
  assert.equal((await f.call({ name: 'tormie_notes_search', arguments: { q: 'Synthetic' } }, token)).status, 400);
  assert.equal((await f.call({ name: 'tormie_notes_read', arguments: { requests: [read(owned).arguments], offset: 1 } }, token)).status, 400);

  const denied = [
    ['/health', 'GET'],
    ['/auth/web-status', 'GET'],
    ['/connection-requests/' + randomUUID() + '/review', 'GET'],
    ['/auth/email/register', 'POST'],
    ['/auth/session', 'DELETE'],
    ['/records', 'GET'],
    ['/records', 'POST'],
    ['/sync', 'GET'],
    ['/assets/' + assetId, 'GET'],
    ['/tokens', 'GET'],
    ['/tokens', 'POST'],
    ['/agents/tormie/card-tools/call', 'POST'],
    ['/tools/call', 'POST'],
  ];
  for (const [path, method] of denied) {
    assert.equal((await f.request(path, { method, token })).status, 403, method + ' ' + path);
  }
  assert.equal((await f.call({ name: 'tormie_context_build', arguments: {} }, token)).status, 403);
  assert.equal((await f.call({ name: 'tormie_eval', arguments: {} }, token)).status, 403);
  const legacy = app.store.issueSession(owner.id, { kind: 'api', scopes: ['records:read'] });
  assert.equal((await f.request('/records', { token: legacy.token })).status, 200);
  assert.equal((await f.call(read(owned), legacy.token)).body.result.metadata.attachments[0].id, assetId);
});


test('credential expiry options and renewal preserve access', async t => {
  const f = await fixture(t);
  const issue = body => f.issue({body:{name:'Synthetic',scopes,...body}});
  assert.equal((await issue({never_expires:true})).status,400);
  assert.equal((await issue({acknowledge_never_expires:true})).status,400);
  assert.equal((await issue({scopes:['records:read'],never_expires:true,acknowledge_never_expires:true})).status,400);
  assert.equal((await issue({expires_in_days:366})).status,400);
  const yearly = await issue({expires_in_days:365});
  assert.equal(yearly.status,201);
  const connector = f.app.store.issueSession(f.owner.id,{kind:'api',scopes:['agentroom:connector'],days:30,name:'Synthetic connector'});
  for (const [original, days] of [[yearly.body,365],[connector,30]]) {
    const renewed = await f.request(`/tokens/${original.id}/renew`,{method:'POST',body:{}});
    assert.equal(renewed.status,201);
    assert.ok(Math.abs(Date.parse(renewed.body.expires_at)-Date.parse(renewed.body.created_at)-days*86400_000)<1000);
    assert.deepEqual(renewed.body.scopes,original.scopes);
  }
  const permanent = (await issue({never_expires:true,acknowledge_never_expires:true})).body;
  assert.equal(permanent.expires_at,null);
  assert.equal(permanent.never_expires,true);
  assert.equal((await f.request('/auth/session',{token:permanent.token})).status,200);
  assert.equal((await f.request(`/tokens/${permanent.id}/renew`,{method:'POST',body:{}})).status,400);
  const replacement = await f.request(`/tokens/${permanent.id}/renew`,{method:'POST',body:{acknowledge_never_expires:true}});
  assert.equal(replacement.status,201);
  assert.deepEqual(replacement.body.scopes,scopes);
  assert.equal(replacement.body.expires_at,null);
  assert.equal((await f.request('/auth/session',{token:permanent.token})).status,200);
  assert.equal((await f.request('/auth/session',{token:replacement.body.token})).status,200);
  assert.equal((await f.request(`/tokens/${permanent.id}/renew`,{method:'POST',body:{},token:f.otherSession.token,userId:f.other.id})).status,404);
});
