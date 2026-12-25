import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createHash, randomBytes} from 'node:crypto';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
import {AccountSync} from '../account-sync.mjs';
import {handleAccountAPI} from '../account-api.mjs';

test('shared Mac panel issues, lists, revokes and approves developer access through the pinned bridge', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-mac-developer-'));
  const app = createApplication({config: configuration({TORMIE_DATA_DIR: join(directory, 'service')})});
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  app.store.createUser('mac-developer@example.test', 'synthetic-pass');
  let saved;
  const account = new AccountSync({
    directory: join(directory, 'client'), origin,
    vault: {async read() { return saved; }, async save(value) { saved = structuredClone(value); }, async clear() { saved = null; }},
    activate: async () => {}, changed: () => {},
  });
  t.after(async () => {
    account.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, {recursive: true, force: true});
  });
  await account.login({email: 'mac-developer@example.test', password: 'synthetic-pass'});
  while (account.syncing) await new Promise(resolve => setTimeout(resolve, 5));
  const request = (path, method = 'GET', body) => handleAccountAPI({account, store: account.store, epoch: account.epoch, path, method, body});
  const initial = await request('/tokens?history=1');
  assert.deepEqual(initial.tokens, []);
  assert.deepEqual(initial.revoked, []);

  const suffix = ' · 12345678-1234-4321-8765-123456789abc';
  const knowledge = await request('/tokens', 'POST', {name: 'Mac terminal' + suffix, scopes: ['knowledge:read'], expires_in_days: 90});
  assert.match(knowledge.token, /^tmk_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(knowledge.scopes, ['knowledge:read']);
  const connector = await request('/tokens', 'POST', {name: 'Mac assistant' + suffix, purpose: 'connector', expires_in_days: 30});
  assert.match(connector.token, /^tmk_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(connector.scopes, ['agentroom:connector']);
  const legacy = await request('/tokens', 'POST', {name: 'Legacy assistant' + suffix, purpose: 'agentroom', expires_in_days: 30});
  assert.match(legacy.token, /^tmk_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(legacy.scopes, ['agentroom:connector']);

  const listed = await request('/tokens?history=1');
  assert.equal(listed.tokens.length, 3);
  assert.equal(listed.tokens.some(row => row.id === knowledge.id && row.scopes.length === 1 && row.scopes[0] === 'knowledge:read'), true);
  assert.equal(listed.tokens.some(row => row.id === connector.id && row.scopes[0] === 'agentroom:connector'), true);

  await request('/tokens/' + knowledge.id, 'DELETE');
  const after = await request('/tokens?history=1');
  assert.equal(after.tokens.some(row => row.id === knowledge.id), false);
  assert.equal(after.revoked.some(row => row.id === knowledge.id && typeof row.revoked_at === 'string'), true);
  assert.equal(after.tokens.some(row => row.id === connector.id), true);

  const cliToken = 'tmk_' + randomBytes(32).toString('base64url');
  const started = await fetch(origin + '/api/v1/auth/cli/device/start', {
    method: 'POST', headers: {'content-type': 'application/json', 'x-tormie-client': 'cli'},
    body: JSON.stringify({access: 'read', token_hash: createHash('sha256').update(cliToken).digest('hex')}),
  });
  assert.equal(started.status, 201);
  const code = (await started.json()).user_code;
  const review = await request('/auth/cli/device/inspect', 'POST', {user_code: code});
  assert.equal(review.access, 'read');
  assert.deepEqual(review.scopes, ['records:read']);
  assert.deepEqual(await request('/auth/cli/device/approve', 'POST', {user_code: code}), {approved: true});

  const rejected = await request('/tokens', 'POST', {name: 'Synthetic', scopes: ['records:write'], expires_in_days: 30}).catch(error => error);
  assert.equal(rejected.status, 400);
});
