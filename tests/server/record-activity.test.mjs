import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

async function fixture(t) {
  const directory = mkdtempSync('/tmp/tormie-record-activity-');
  const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none' }) });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = app.store.createUser('synthetic-activity@example.test', 'synthetic-password');
  grantSyntheticProcessing(app,user);
  const session = app.store.issueSession(user.id, { kind: 'session' });
  const read = async (ids, token = session.token, bearer = false) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/record-activity?ids=${encodeURIComponent(ids)}`, { headers: { [bearer ? 'Authorization' : 'Cookie']: (bearer ? 'Bearer ' : 'tormie_session=') + token, 'X-Tormie-User-ID': user.id } });
    return { status: response.status, body: await response.json() };
  };
  const feedback = async (id, version, key = 'synthetic-version-retry') => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(origin + '/api/v1/records/' + id + '/feedback', { method: 'POST', headers: { Cookie: 'tormie_session=' + session.token, Origin: origin, 'X-Tormie-User-ID': user.id, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ expected_version: version }) });
    return { status: response.status, body: await response.json() };
  };
  return { app, user, read, feedback };
}

test('record activity restores actual work and exact source versions without treating ordinary notes as work', async t => {
  const { app, user, read } = await fixture(t);
  const record = app.store.createRecord(user.id, { text: 'Synthetic version one.' }, 'source');
  const ordinary = app.store.createRecord(user.id, { text: 'An ordinary synthetic note.' }, 'ordinary');
  const run = app.store.transaction(() => app.runs.insert(user.id, { kind: 'feedback', record_id: record.id }));
  const reply = app.store.insertMessage(user.id, { text: 'Synthetic result.', sources: [{ record_id: record.id, version: 1 }], conversation_id: run.conversation_id }, 'assistant');
  app.store.db.prepare("UPDATE runs SET status='complete',message_id=? WHERE id=?").run(reply.id, run.id);
  app.store.updateRecord(user.id, record.id, { text: 'Synthetic version two.', expected_version: 1 }, 'edit');
  const response = await read([record.id, ordinary.id].join(','));
  assert.equal(response.status, 200);
  assert.equal(response.body.activity.length, 1);
  assert.equal(response.body.activity[0].run.status, 'complete');
  assert.equal(response.body.activity[0].sources[0].version, 1);
  assert.equal(response.body.activity[0].message.sources[0].quote, 'Synthetic version one.');
  assert.equal(response.body.activity[0].message.text, 'Synthetic result.');
  assert.ok(!('input' in response.body.activity[0].run));
  assert.deepEqual((await read(ordinary.id)).body.activity, []);
});

test('activity reads are bounded, interactive and account scoped', async t => {
  const { app, user, read } = await fixture(t);
  const other = app.store.createUser('synthetic-other-activity@example.test', 'synthetic-password');
  const foreign = app.store.createRecord(other.id, { text: 'Synthetic isolation sentinel.' }, 'foreign');
  assert.equal((await read(foreign.id)).status, 404);
  assert.equal((await read('bad-id')).status, 400);
  assert.equal((await read('')).status, 400);
  assert.equal((await read(Array(51).fill(foreign.id).join(','))).status, 400);
  const token = app.store.issueSession(user.id, { kind: 'api', scopes: ['records:read', 'messages:read', 'agent:run'] });
  assert.equal((await read(foreign.id, token.token, true)).status, 403);
});

test('feedback retry refuses a changed original and replays one acknowledged request', async t => {
  const { app, user, feedback } = await fixture(t);
  const record = app.store.createRecord(user.id, { text: 'Synthetic frozen source.' }, 'retry-source');
  const first = await feedback(record.id, 1);
  assert.equal(first.status, 202);
  app.store.updateRecord(user.id, record.id, { text: 'Synthetic changed source.', expected_version: 1 }, 'retry-edit');
  const replay = await feedback(record.id, 1);
  assert.equal(replay.body.run.id, first.body.run.id);
  const mismatch = await feedback(record.id, 1, 'synthetic-new-retry');
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.error.code, 'version_conflict');
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM runs WHERE user_id=?').get(user.id).n, 1);
});

test('an old result opens a bounded context in its owned conversation', async t => {
  const { app, user } = await fixture(t);
  const messages = Array.from({ length: 80 }, (_, index) => {
    const message = app.store.insertMessage(user.id, { text: `Synthetic context ${index}.` });
    app.store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), message.id);
    return message;
  });
  const target = messages[10];
  const result = app.store.listMessages(user.id, { around: target.id, limit: 10 });
  assert.equal(result.messages.length, 10);
  assert.ok(result.messages.some(message => message.id === target.id));
  assert.equal(result.around_message, target.id);
  const other = app.store.createUser('synthetic-context-other@example.test', 'synthetic-password');
  assert.throws(() => app.store.listMessages(other.id, { around: target.id }), error => error.status === 404);
  assert.throws(() => app.store.listMessages(user.id, { around: target.id, cursor: 'invalid' }), error => error.status === 400);
});
