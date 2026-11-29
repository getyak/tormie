import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';

async function fixture(t, respond) {
  const directory = await mkdtemp(join(tmpdir(), 'tormie-a2a-'));
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_A2A_ENABLED: '1',
    TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic' });
  const prompts = [];
  const application = createApplication({ config, fetchImpl: async (url, options) => {
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
    const input = JSON.parse(options.body);
    prompts.push(input);
    if (respond) return respond(input, options.signal);
    return Response.json({ choices: [{ message: { content: 'You have 2 active notes.' } }] });
  } });
  const server = createServer(application.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await application.close();
    await rm(directory, { recursive: true, force: true });
  });
  const host = 'http://127.0.0.1:' + server.address().port;
  async function call(path, { token, method = 'GET', body, key, expected, user } = {}) {
    const response = await fetch(host + path, {
      method, headers: { ...(body ? { 'Content-Type': path.startsWith('/a2a/') ? 'application/a2a+json' : 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(key ? { 'Idempotency-Key': key } : {}),
        ...(user ? { 'X-Tormie-User-ID': user } : {}), ...(path.startsWith('/a2a/') ? { 'A2A-Version': '1.0' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (expected) assert.equal(response.status, expected, path);
    return response;
  }
  async function settled(id, token) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const task = await (await call('/a2a/tasks/' + id, { token, expected: 200 })).json();
      if (!['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING'].includes(task.status.state)) return task;
      await delay(10);
    }
    assert.fail('A2A task did not settle');
  }
  const user = name => {
    const { id } = application.store.createUser(name + '@example.invalid', 'synthetic-password');
    grantSyntheticProcessing(application, id);
    const { token } = application.store.issueSession(id);
    return { id, token };
  };
  const createGrant = async (owner, agent_id, key = 'a2a-grant-key') =>
    (await call('/api/v1/a2a/grants', { user: owner.id, token: owner.token, method: 'POST', expected: 201, key,
      body: { agent_id, name: 'Test client' } })).json();
  const submit = async (token, messageId, text = '我有多少个笔记', expected = 200) =>
    (await call('/a2a/message:send', { token, method: 'POST', expected, body: {
      message: { messageId, role: 'ROLE_USER', parts: [{ text }] }, configuration: { returnImmediately: true },
    } })).json();
  return { application, host, call, user, createGrant, submit, settled, prompts };
}

test('one public gateway discovers the selected private agent and isolates tasks across grants', async t => {
  const f = await fixture(t);
  const a = f.user('alice');
  const b = f.user('bob');
  const selected = f.application.agents.create(a.id, { name: 'Selected private agent' }, 'create-agent');
  const space = f.application.agents.spaces.get(a.id, selected.id);
  f.application.agents.spaces.save(a.id, { ...space, expected_version: space.version,
    profile: { ...space.profile, tagline: 'Verified private biography', pose: 'wave' } }, 'edit-agent', selected.id);
  f.application.store.createRecord(a.id, { text: 'PRIVATE_NOTE_A_THIS_MUST_NOT_REACH_THE_MODEL' }, 'note-a1');
  f.application.store.createRecord(a.id, { text: 'PRIVATE_NOTE_A2' }, 'note-a2');
  f.application.store.createRecord(b.id, { text: 'PRIVATE_NOTE_B' }, 'note-b1');
  const discovery = await (await f.call('/.well-known/agent-card.json', { expected: 200 })).text();
  assert.ok(discovery.includes('/a2a'));
  assert.doesNotMatch(discovery, /Selected private agent|Verified private biography/);
  await f.call('/a2a/extendedAgentCard', { expected: 401 });
  const grant = await f.createGrant(a, selected.id);
  assert.ok(grant.token);
  assert.equal((await f.createGrant(a, selected.id)).token, null);
  const another = await f.createGrant(a, 'tormie', 'separate-grant');
  const other = await f.createGrant(b, 'tormie');
  const card = await (await f.call('/a2a/extendedAgentCard', { token: grant.token, expected: 200 })).json();
  assert.equal(card.name, 'Selected private agent');
  assert.equal(card.description, 'Verified private biography');
  assert.equal(card.skills[0].id, 'notes.count');
  assert.equal(card.iconUrl, f.host + '/a2a/avatar');
  await f.call('/a2a/avatar', { expected: 401 });
  const avatar = await f.call('/a2a/avatar', { token: grant.token, expected: 200 });
  assert.match(avatar.headers.get('content-type'), /^image\/png/);
  assert.ok((await avatar.arrayBuffer()).byteLength < 96 * 1024);
  await f.call('/api/v1/records', { token: grant.token, expected: 401 });
  const submitted = await f.submit(grant.token, 'turn-one');
  const id = submitted.task.id;
  const filtered = await f.submit(grant.token, 'filtered', '我上周有多少个笔记');
  assert.equal(filtered.task.status.state, 'TASK_STATE_REJECTED');
  assert.equal((await f.submit(grant.token, 'turn-one')).task.id, id);
  await f.submit(grant.token, 'turn-one', 'How many notes do I have?', 409);
  await f.call('/a2a/tasks/' + id, { token: other.token, expected: 404 });
  await f.call('/a2a/tasks/' + id, { token: another.token, expected: 404 });
  const done = await f.settled(id, grant.token);
  assert.equal(done.status.state, 'TASK_STATE_COMPLETED');
  assert.deepEqual(done.artifacts[0].parts[1].data, {
    type: 'tormie.note-count', version: 1, count: 2, scope: 'active_notes',
    asOf: done.artifacts[0].parts[1].data.asOf,
    citation: { label: 'Tormie note statistics', url: f.host + '/api/v1/records/share-stats' },
  });
  assert.match(done.artifacts[0].parts[0].text, /Tormie note statistics/);
  assert.equal(f.prompts.length, 1);
  assert.doesNotMatch(JSON.stringify(f.prompts), /PRIVATE_NOTE|Verified private biography/);
  await f.call('/api/v1/a2a/grants/' + grant.grant.id, { token: b.token, user: b.id, method: 'DELETE', expected: 404 });
  await f.call('/api/v1/a2a/grants/' + grant.grant.id, { token: a.token, user: a.id, method: 'DELETE', expected: 200 });
  await f.call('/a2a/tasks/' + id, { token: grant.token, expected: 401 });
});

test('unverified numbers never publish and cancelling an active task withholds its late response', async t => {
  let release;
  let started;
  const providerEntered = new Promise(resolve => { started = resolve; });
  const providerRelease = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const f = await fixture(t, async (_payload, signal) => {
    if (++calls === 2) {
      started();
      await providerRelease;
      assert.ok(signal.aborted);
    }
    return Response.json({ choices: [{ message: { content: 'You have 99 active notes.' } }] });
  });
  t.after(release);
  const owner = f.user('cancel');
  const grant = await f.createGrant(owner, 'tormie');
  const err = await f.submit(grant.token, 'wrong-number');
  assert.equal((await f.settled(err.task.id, grant.token)).status.state, 'TASK_STATE_FAILED');
  const running = await f.submit(grant.token, 'cancel-me');
  await providerEntered;
  await f.call('/api/v1/auth/account', { token: owner.token, user: owner.id, method: 'DELETE',
    body: { confirmation: 'DELETE' }, expected: 409 });
  const active = await (await f.call('/a2a/tasks/' + running.task.id, { token: grant.token, expected: 200 })).json();
  assert.equal(active.status.state, 'TASK_STATE_WORKING');
  assert.match(active.status.message.parts[0].text, /verified|已核对/i);
  const stopped = await (await f.call('/a2a/tasks/' + running.task.id + ':cancel', {
    token: grant.token, method: 'POST', expected: 200,
  })).json();
  assert.equal(stopped.status.state, 'TASK_STATE_CANCELED');
  release();
  assert.ok(!(await f.settled(running.task.id, grant.token)).artifacts);
});

test('the per-workspace limit includes rejected tasks and survives grant replacement', async t => {
  const f = await fixture(t);
  const owner = f.user('rate-limit');
  const first = await f.createGrant(owner, 'tormie');
  const rejected = await f.submit(first.token, 'unsupported', 'Send this note to everyone.');
  assert.equal(rejected.task.status.state, 'TASK_STATE_REJECTED');
  const row = f.application.store.db.prepare('SELECT * FROM a2a_usage WHERE user_id=?').get(owner.id);
  assert.equal(row.admitted, 1);
  f.application.store.db.prepare('UPDATE a2a_usage SET admitted=120 WHERE user_id=?').run(owner.id);
  assert.equal((await f.submit(first.token, 'unsupported', 'Send this note to everyone.')).task.id, rejected.task.id);
  await f.call('/api/v1/a2a/grants/' + first.grant.id, { token: owner.token, user: owner.id, method: 'DELETE', expected: 200 });
  const second = await f.createGrant(owner, 'tormie', 'replacement-grant');
  await f.submit(second.token, 'fresh-task', '我有多少个笔记', 429);
  assert.equal(f.prompts.length, 0);
});
