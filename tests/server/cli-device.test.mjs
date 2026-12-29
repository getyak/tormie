import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';

const tokenFor = () => 'tmk_' + randomBytes(32).toString('base64url');
const hashFor = token => createHash('sha256').update(token).digest('hex');
const device = action => '/auth/cli/device/' + action;
const day = 86400_000;

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-cli-device-'));
  const config = configuration({TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none'});
  const app = createApplication({config, startBackgroundWork: false});
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, {recursive: true, force: true});
  });
  const owner = app.store.createUser('cli-device-owner@example.invalid', 'synthetic-password');
  const other = app.store.createUser('cli-device-other@example.invalid', 'synthetic-password');
  const ownerSession = app.store.issueSession(owner.id);
  const otherSession = app.store.issueSession(other.id);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browserHeaders = (user = owner, session = ownerSession) => ({
    Cookie: 'tormie_session=' + session.token,
    Origin: origin,
    'X-Tormie-User-ID': user.id,
  });
  async function request(path, body, headers = {}, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(origin + '/api/v1' + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : {'Content-Type': 'application/json', 'Idempotency-Key': randomUUID()}),
        ...headers,
      },
    });
    return {status: response.status, headers: response.headers, body: await response.json()};
  }
  async function start(access = 'read', expectedEmail) {
    const token = tokenFor();
    const response = await request(device('start'), {
      access, token_hash: hashFor(token),
      ...(expectedEmail === undefined ? {} : {expected_email: expectedEmail}),
    });
    assert.equal(response.status, 201);
    return {token, ...response.body};
  }
  const verify = (action, userCode, headers = browserHeaders()) =>
    request(device(action), {user_code: userCode}, headers);
  const poll = (flow, token = flow.token) => request(device('poll'), {device_code: flow.device_code, token});
  const cancel = (flow, token = flow.token) => request(device('cancel'), {device_code: flow.device_code, token});
  return {app, owner, other, ownerSession, otherSession, browserHeaders, request, start, verify, poll, cancel};
}

test('device login binds a read grant to the approved account and both polling proofs', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('/config')).body.capabilities.cli_device_login, true);
  const flow = await f.start('read', ' CLI-DEVICE-OWNER@example.invalid ');
  assert.match(flow.device_code, /^[A-Za-z0-9_-]{43}$/);
  assert.match(flow.user_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(flow.interval_seconds, 2);
  assert.ok(Math.abs(Date.parse(flow.expires_at) - Date.now() - 600_000) < 5_000);
  assert.deepEqual((await f.poll(flow)).body, {status: 'pending'});
  assert.equal((await f.poll(flow, tokenFor())).status, 404);
  assert.equal((await f.poll({...flow, device_code: randomBytes(32).toString('base64url')})).status, 404);
  const wrongUser = f.browserHeaders(f.other, f.otherSession);
  assert.equal((await f.verify('inspect', flow.user_code, wrongUser)).body.error.code, 'cli_device_account_mismatch');
  assert.equal((await f.verify('approve', flow.user_code, wrongUser)).body.error.code, 'cli_device_account_mismatch');
  assert.equal((await f.verify('approve', flow.user_code, {})).status, 401);
  const code = flow.user_code.toLowerCase().replace('-', ' ');
  assert.deepEqual((await f.verify('inspect', ' ' + code + ' ')).body, {
    access: 'read', scopes: ['records:read'], expires_at: flow.expires_at,
  });
  assert.deepEqual((await f.verify('approve', code)).body, {approved: true});
  assert.equal((await f.verify('approve', code)).status, 404);
  assert.deepEqual((await f.request('/tokens', undefined, f.browserHeaders())).body.tokens, []);
  assert.equal((await f.poll(flow, tokenFor())).status, 404);

  const approved = await f.poll(flow);
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.body, {
    status: 'approved', user: {id: f.owner.id, email: f.owner.email}, scopes: ['records:read'],
    expires_at: approved.body.expires_at,
  });
  assert.equal(approved.headers.get('set-cookie'), null);
  assert.equal(approved.headers.get('cache-control'), 'private, no-store');
  assert.ok(Math.abs(Date.parse(approved.body.expires_at) - Date.now() - 30 * day) < 5_000);
  assert.deepEqual((await f.poll(flow)).body, approved.body);
  const listed = (await f.request('/tokens', undefined, f.browserHeaders())).body.tokens;
  assert.equal(listed.length, 1);
  assert.deepEqual(listed[0].scopes, ['records:read']);
  assert.equal(listed[0].token, undefined);
  const stored = f.app.store.db.prepare("SELECT hash FROM sessions WHERE kind='api'").get();
  assert.equal(stored.hash, hashFor(flow.token));
  const bearer = {Authorization: 'Bearer ' + flow.token, 'X-Tormie-User-ID': f.owner.id};
  assert.equal((await f.request('/records', undefined, bearer)).status, 200);
  assert.equal((await f.request('/records', {text: 'Synthetic read-only note'}, bearer)).body.error.code, 'scope_denied');
});

test('device approval requires a current interactive workspace and same-origin browser', async t => {
  const f = await fixture(t);
  const flow = await f.start();
  const browser = f.browserHeaders();
  const withoutOrigin = {...browser};
  const withoutContext = {...browser};
  delete withoutOrigin.Origin;
  delete withoutContext['X-Tormie-User-ID'];
  const foreignContext = {...browser, 'X-Tormie-User-ID': f.other.id};
  assert.equal((await f.verify('approve', flow.user_code, withoutContext)).body.error.code, 'user_context_required');
  assert.equal((await f.verify('approve', flow.user_code, foreignContext)).body.error.code, 'user_context_mismatch');
  assert.equal((await f.verify('approve', flow.user_code, withoutOrigin)).body.error.code, 'origin_denied');
  assert.equal((await f.verify('inspect', flow.user_code, {...browser, Origin: 'https://foreign.example.invalid'})).body.error.code, 'origin_denied');
  const api = f.app.store.issueSession(f.owner.id, {kind: 'api', scopes: ['records:read', 'records:write']});
  const bearer = {Authorization: 'Bearer ' + api.token, 'X-Tormie-User-ID': f.owner.id};
  assert.equal((await f.verify('inspect', flow.user_code, bearer)).body.error.code, 'session_required');
  assert.equal((await f.verify('approve', flow.user_code, bearer)).body.error.code, 'session_required');
  assert.deepEqual((await f.poll(flow)).body, {status: 'pending'});
  assert.equal((await f.verify('approve', flow.user_code)).status, 200);
});

test('write login selects only note scopes and a revoked token is never recreated by replay', async t => {
  const f = await fixture(t);
  const flow = await f.start('write');
  assert.deepEqual((await f.verify('inspect', flow.user_code)).body.scopes, ['records:read', 'records:write']);
  assert.equal((await f.verify('approve', flow.user_code)).status, 200);
  const [first, second] = await Promise.all([f.poll(flow), f.poll(flow)]);
  assert.deepEqual(first.body, second.body);
  assert.deepEqual(first.body.scopes, ['records:read', 'records:write']);
  const cannotCancel = await f.cancel(flow);
  assert.equal(cannotCancel.status, 409);
  assert.equal(cannotCancel.body.error.code, 'cli_device_already_issued');
  const bearer = {Authorization: 'Bearer ' + flow.token, 'X-Tormie-User-ID': f.owner.id};
  assert.equal((await f.request('/records', {text: 'Synthetic writable note'}, bearer)).status, 201);
  assert.equal((await f.request('/messages', undefined, bearer)).body.error.code, 'scope_denied');
  assert.equal((await f.request('/auth/logout', {}, bearer)).status, 200);
  const history = (await f.request('/tokens?history=1', undefined, f.browserHeaders())).body;
  assert.equal(history.revoked.length, 1);
  assert.deepEqual(history.revoked[0].scopes, ['records:read', 'records:write']);
  const replay = await f.poll(flow);
  assert.equal(replay.status, 404);
  assert.equal(replay.body.error.code, 'cli_device_unavailable');
  assert.equal((await f.request('/records', undefined, bearer)).status, 401);
  assert.deepEqual((await f.request('/tokens', undefined, f.browserHeaders())).body.tokens, []);
});

test('developer history is owner-only, keeps revocation metadata and never restores authority', async t => {
  const f = await fixture(t);
  const list = (headers = f.browserHeaders()) => f.request('/tokens?history=1', undefined, headers);
  const flow = await f.start();
  await f.verify('approve', flow.user_code);
  assert.deepEqual((await list()).body, {tokens: [], revoked: []});
  await f.poll(flow);
  const bearer = {Authorization: 'Bearer ' + flow.token, 'X-Tormie-User-ID': f.owner.id};
  const [initial] = (await list()).body.tokens;
  assert.equal(initial.last_used_at, null);
  assert.equal(initial.name, 'Tormie CLI');
  assert.equal((await f.request('/auth/session', undefined, bearer)).status, 200);
  assert.equal((await list(bearer)).status, 403);
  const [active] = (await list()).body.tokens;
  assert.ok(Number.isFinite(Date.parse(active.last_used_at)));
  const other = f.browserHeaders(f.other, f.otherSession);
  assert.deepEqual((await list(other)).body, {tokens: [], revoked: []});
  await f.request('/tokens/' + active.id, undefined, other, 'DELETE');
  assert.equal((await list()).body.tokens.length, 1);
  await f.request('/tokens/' + active.id, undefined, f.browserHeaders(), 'DELETE');
  const result = (await list()).body;
  assert.equal(result.tokens.length, 0);
  assert.equal(result.revoked.length, 1);
  assert.ok(Number.isFinite(Date.parse(result.revoked[0].revoked_at)));
  assert.deepEqual(result.revoked[0], {...active, revoked_at: result.revoked[0].revoked_at});
  for (const secret of [flow.token, hashFor(flow.token), flow.user_code, flow.device_code]) {
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  assert.deepEqual((await list(other)).body.revoked, []);
  assert.deepEqual((await f.request('/tokens', undefined, f.browserHeaders())).body, {tokens: []});
  assert.equal((await f.poll(flow)).status, 404);
  await f.request('/auth/account', {confirmation:'DELETE'}, f.browserHeaders(), 'DELETE');
  assert.equal(f.app.store.db.prepare('SELECT count(*) AS total FROM token_activity').get().total, 0);
});

test('an issued receipt cannot be replayed after its API grant expires', async t => {
  const f = await fixture(t);
  const flow = await f.start();
  assert.equal((await f.verify('approve', flow.user_code)).status, 200);
  assert.equal((await f.poll(flow)).body.status, 'approved');
  const expiredAt = new Date(Date.now() - 60_000).toISOString();
  f.app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(expiredAt, hashFor(flow.token));
  const replay = await f.poll(flow);
  assert.equal(replay.status, 404);
  assert.equal(replay.body.error.code, 'cli_device_unavailable');
  assert.equal(f.app.store.db.prepare('SELECT expires_at FROM sessions WHERE hash=?').get(hashFor(flow.token)).expires_at, expiredAt);
});

test('CLI self-logout preserves the browser session, provider-link flow and other API grants', async t => {
  const f = await fixture(t);
  const flow = await f.start();
  assert.equal((await f.verify('approve', flow.user_code)).status, 200);
  assert.equal((await f.poll(flow)).body.status, 'approved');
  const otherGrant = f.app.store.issueSession(f.owner.id, { kind: 'api', scopes: ['records:read'] });
  const linkHash = hashFor('synthetic-link-state');
  f.app.store.db.prepare('INSERT INTO oauth_flows(hash,data,expires_at) VALUES(?,?,?)').run(
    linkHash, JSON.stringify({linkUserId: f.owner.id}), new Date(Date.now() + 60_000).toISOString(),
  );
  const browser = f.browserHeaders();
  const result = await f.request('/auth/logout', {}, {...browser, Authorization: 'Bearer ' + flow.token});
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('set-cookie'), null);
  assert.equal((await f.request('/auth/session', undefined, browser)).body.user.id, f.owner.id);
  assert.ok(f.app.store.db.prepare('SELECT 1 FROM oauth_flows WHERE hash=?').get(linkHash));
  assert.equal((await f.request('/records', undefined, {Authorization: 'Bearer ' + otherGrant.token})).status, 200);
  assert.equal((await f.request('/records', undefined, {Authorization: 'Bearer ' + flow.token})).status, 401);
});

test('the client can cancel pending and approved unclaimed challenges with both proofs', async t => {
  const f = await fixture(t);
  for (const approve of [false, true]) {
    const flow = await f.start();
    if (approve) assert.equal((await f.verify('approve', flow.user_code)).status, 200);
    assert.equal((await f.cancel(flow, tokenFor())).status, 404);
    assert.deepEqual((await f.cancel(flow)).body, {cancelled: true});
    assert.deepEqual((await f.cancel(flow)).body, {cancelled: true});
    assert.equal((await f.poll(flow)).status, 404);
    assert.equal((await f.verify('approve', flow.user_code)).status, 404);
  }
  assert.deepEqual((await f.request('/tokens', undefined, f.browserHeaders())).body.tokens, []);
});

test('device challenges expire before approval or issuance and never expose submitted data in errors', async t => {
  const f = await fixture(t);
  const pending = await f.start();
  const approved = await f.start();
  assert.equal((await f.verify('approve', approved.user_code)).status, 200);
  const bad = await f.request(device('start'), {access: 'private-invalid-access', token_hash: 'bad'});
  assert.equal(bad.status, 400);
  assert.doesNotMatch(JSON.stringify(bad.body), /private-invalid-access/);
  const later = Date.now() + 601_000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await f.verify('inspect', pending.user_code)).status, 404);
  assert.equal((await f.verify('approve', pending.user_code)).status, 404);
  assert.equal((await f.poll(pending)).status, 404);
  assert.equal((await f.poll(approved)).status, 404);
  assert.deepEqual((await f.request('/tokens', undefined, f.browserHeaders())).body.tokens, []);
});

test('account deletion blocks both unclaimed and previously issued device receipts', async t => {
  const f = await fixture(t);
  const unclaimed = await f.start();
  const issued = await f.start();
  for (const flow of [unclaimed, issued]) assert.equal((await f.verify('approve', flow.user_code)).status, 200);
  assert.equal((await f.poll(issued)).body.status, 'approved');
  assert.equal((await f.request('/auth/account', {confirmation: 'DELETE'}, f.browserHeaders(), 'DELETE')).status, 200);
  for (const [flow, expectedStatus] of [[unclaimed, 401], [issued, 404]]) {
    const result = await f.poll(flow);
    assert.equal(result.status, expectedStatus);
    assert.ok(!JSON.stringify(result.body).includes(f.owner.email));
  }
});

test('device challenge starts and interactive code guesses have separate rate limits', async t => {
  const f = await fixture(t);
  const flow = await f.start();
  const starts = [];
  for (let index = 0; index < 24; index++) {
    starts.push((await f.request(device('start'), {access: 'read', token_hash: hashFor(tokenFor())})).status);
  }
  assert.ok(starts.includes(429));
  assert.equal((await f.verify('inspect', flow.user_code)).status, 200);
  const guesses = [];
  for (let index = 0; index < 24; index++) {
    guesses.push((await f.verify('inspect', '2222-2222')).status);
  }
  assert.ok(guesses.includes(429));
  assert.equal((await f.verify('approve', flow.user_code)).status, 429);
});


test('only live device grants refresh when near expiry', async t => {
  const f=await fixture(t), flow=await f.start();
  await f.verify('approve',flow.user_code);
  await f.poll(flow);
  const headers={Authorization:'Bearer '+flow.token};
  const first=await f.request(device('refresh'),{},headers);
  assert.equal(first.status,200);
  f.app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(new Date(Date.now()+86400000).toISOString(),hashFor(flow.token));
  const refreshed=await f.request(device('refresh'),{},headers);
  assert.equal(refreshed.status,200);
  assert.ok(Date.parse(refreshed.body.expires_at)>Date.now()+29*day);
  const manual=f.app.store.issueSession(f.owner.id,{kind:'api',scopes:['records:read'],name:'Tormie CLI'});
  assert.equal((await f.request(device('refresh'),{},{Authorization:'Bearer '+manual.token})).status,403);
  f.app.store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(new Date(Date.now()-day).toISOString(),hashFor(flow.token));
  assert.equal((await f.request(device('refresh'),{},headers)).status,401);
});
