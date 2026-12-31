import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'memory-search-http-'));
  const app = createApplication({config: configuration({TORMIE_DATA_DIR: dir}), startBackgroundWork: false});
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(dir, {recursive: true, force: true});
  });
  const owner = app.store.createUser('memory-search@example.invalid', 'synthetic-password').id;
  const request = async (path, {token, body, method = 'POST'} = {}) => {
    const response = await fetch(origin + '/api/v1' + path, {method,
      headers: {Authorization: 'Bearer ' + token, 'X-Tormie-User-ID': owner, ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify(body)} : {})});
    return {status: response.status, ...await response.json()};
  };
  return {app, owner, request};
}

test('space Memory search resolves People aliases only over visible items when capability is advertised', async t => {
  const {app, owner, request} = await fixture(t);
  const session = app.store.issueSession(owner).token;
  const config = await request('/config', {token: session, method: 'GET'});
  assert.equal(config.status, 200);
  assert.equal(config.capabilities.memory_search_aliases, true);
  app.library.collections.settings(owner, {mode: 'read'});
  app.library.contacts.decide(owner, 'save', {profile: {name: '林知秋', alias: '小秋', relationship: '跑友', company: '', email: '', phone: '', notes: '', tags: []}}, crypto.randomUUID());
  const source = app.store.createRecord(owner, {text: '晨跑原文', kind: 'text'}, crypto.randomUUID());
  const person = crypto.randomUUID(), budget = crypto.randomUUID(), hidden = crypto.randomUUID();
  app.agents.writeSpace(owner, {expected_version: 0, profile: {name: 'Tormie'}, memory: [
    {id: person, title: '朋友偏好', text: '林知秋喜欢桂花茶。', enabled: true, sources: [{record_id: source.id, version: 1, quote: '晨跑原文'}]},
    {id: budget, title: '预算整理', text: '整理房租和预算清单。', enabled: true, sources: []},
    {id: hidden, title: '停用', text: '已停用的记忆。', enabled: false, sources: []},
  ]}, crypto.randomUUID());
  const api = app.store.issueSession(owner, {kind: 'api', scopes: ['space:read', 'records:read']}).token;
  const search = (query, token = api) => request('/agents/tormie/space/memory/search', {token, body: {query}});
  const alias = await search('小秋');
  assert.equal(alias.status, 200);
  assert.deepEqual(alias.matched_ids, [person]);
  assert.equal(alias.agent_id, 'tormie');
  assert.equal(alias.layer, 'curated_memory');
  assert.doesNotMatch(JSON.stringify(alias), /小秋|林知秋|桂花茶/);
  assert.deepEqual((await search('林知秋')).matched_ids, [person]);
  assert.deepEqual((await search('budgeting')).matched_ids, [budget]);
  assert.deepEqual((await search('小秋 咖啡')).matched_ids, []);
  assert.equal((await search('小秋', app.store.issueSession(owner, {kind: 'api', scopes: ['space:read']}).token)).status, 403);
  const invalid = await request('/agents/tormie/space/memory/search', {token: api, body: {query: '小秋', extra: true}});
  assert.equal(invalid.status, 400);
  assert.equal(invalid.error.code, 'invalid_memory_query');
  app.library.collections.settings(owner, {mode: 'off'});
  assert.deepEqual((await search('小秋')).matched_ids, []);
  assert.deepEqual((await search('林知秋')).matched_ids, [person]);
});
