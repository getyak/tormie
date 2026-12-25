import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';
import { grantSyntheticProcessing } from '../helpers/privacy.mjs';
import { activeRunToolActor } from '../../server/run-tools.mjs';

test('external note requests require separate grants and only an interactive review can commit one exact note version', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-note-actions-'));
  const app = createApplication({
    config: configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'synthetic-provider-key',
      DEEPSEEK_BASE_URL: 'https://provider.synthetic.invalid/v1' }),
    fetchImpl: async () => new Response('data: {"choices":[{"delta":{"content":"Synthetic reply."}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }),
    startBackgroundWork: false,
  });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const owner = app.store.createUser('note-action-owner@synthetic.invalid', 'synthetic-password').id;
  const peer = app.store.createUser('note-action-peer@synthetic.invalid', 'synthetic-password').id;
  const human = app.store.issueSession(owner).token;
  const foreign = app.store.issueSession(peer).token;
  const root = '/note-action-requests';
  async function call(token, path, input, key, workspace = owner, readTools = false) {
    const response = await fetch(base + '/api/v1' + path, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + token, 'X-Tormie-User-ID': workspace,
        ...(input === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(readTools ? { 'X-Tormie-Chat-Tools': 'read' } : {}),
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    return { status: response.status, data: await response.json() };
  }
  const issue = (name, scopes) => call(human, '/tokens', { name, scopes }).then(result => {
    assert.equal(result.status, 201);
    return result.data.token;
  });
  const legacyConnector = await call(human, '/tokens', { purpose: 'agentroom', name: 'Legacy connector' });
  assert.equal(legacyConnector.status, 201);
  assert.deepEqual(legacyConnector.data.scopes, ['agentroom:connector']);
  const connector = await call(human, '/tokens', { purpose: 'connector', name: 'Bound AgentRoom' });
  assert.equal(connector.status, 201);
  const dedicatedId = connector.data.conversation_id;
  assert.match(dedicatedId, /^[a-f0-9-]{36}$/u);
  assert.deepEqual(connector.data.scopes, ['agentroom:connector']);
  const credential = connector.data.token;
  assert.equal((await call(credential, '/auth/session')).data.token.conversation_id, dedicatedId);
  assert.equal((await call(credential, '/messages')).status, 403);
  assert.equal((await call(credential, '/records')).status, 403);
  assert.equal((await call(credential, '/agents/tormie/space')).status, 403);
  assert.equal((await call(credential, '/messages?conversation_id=' + dedicatedId)).status, 200);
  assert.equal((await call(credential, '/agent/run', { conversation_id: peer, text: 'Synthetic foreign request.' }, 'blocked-connector')).status, 403);
  const reader = await issue('Read-only client', ['records:read']);
  const integration = await issue('AgentRoom', ['records:read', 'notes:propose']);
  const another = await issue('Second client', ['records:read', 'notes:propose']);
  const create = { action: 'create', text: 'Synthetic draft only.' };
  assert.equal((await call(reader, root, create, 'blocked')).status, 403);
  assert.equal((await call(integration, '/records', { text: 'Bypass' }, 'blocked-write')).status, 403);
  const proposed = await call(integration, root, create, 'create');
  assert.equal(proposed.status, 201);
  const request = proposed.data.request;
  const proposal = root + '/' + request.id;
  assert.equal(request.status, 'awaiting_review');
  assert.equal(Object.hasOwn(request, 'text'), false);
  assert.equal(app.store.db.prepare('SELECT count(*) AS total FROM records WHERE user_id=?').get(owner).total, 0);
  assert.equal((await call(integration, root, create, 'create')).data.request.id, request.id);
  assert.equal((await call(integration, root, { ...create, text: 'Different' }, 'create')).status, 409);
  assert.equal((await call(foreign, proposal, undefined, undefined, peer)).status, 404);
  assert.equal((await call(another, proposal)).status, 404);
  assert.equal((await call(integration, root + '/by-key?key=create')).data.request.id, request.id);
  assert.equal((await call(another, root + '/by-key?key=create')).status, 404);
  assert.equal((await call(human, proposal)).data.request.text, create.text);

  const approval = { decision: 'approve', text: 'Exact edited wording.\n保留。' };
  assert.equal((await call(integration, proposal + '/decision', approval)).status, 403);
  const [{ data: confirmed }, parallel] = await Promise.all([
    call(human, proposal + '/decision', approval),
    call(human, proposal + '/decision', approval),
  ]);
  assert.equal(parallel.status, 200);
  assert.deepEqual(parallel.data.request.result, confirmed.request.result);
  assert.equal(app.store.db.prepare('SELECT count(*) AS total FROM records').get().total, 1);
  assert.equal(confirmed.request.status, 'saved');
  const saved = confirmed.request.result;
  assert.equal(saved.version, 1);
  assert.equal(app.store.getCurrentRecord(owner, saved.record_id).text, approval.text);
  assert.deepEqual((await call(human, proposal + '/decision', approval)).data.request.result, saved);
  assert.equal((await call(human, proposal + '/decision', { ...approval, text: 'Changed retry' })).status, 409);
  assert.equal((await call(integration, proposal)).data.request.result.version, 1);

  const update = { action: 'update', record_id: saved.record_id, expected_version: 1, text: 'New revision.' };
  const requested = await call(integration, root, update, 'update');
  assert.equal(requested.status, 201);
  const updatePath = root + '/' + requested.data.request.id;
  assert.equal((await call(human, updatePath)).data.request.current_text, approval.text);
  const { data: updated } = await call(human, updatePath + '/decision', { decision: 'approve', text: update.text });
  assert.equal(updated.request.result.version, 2);
  assert.equal(app.store.getRecordVersion(owner, saved.record_id, 1).record.text, approval.text);
  assert.equal((await call(integration, root, update, 'stale')).status, 409);

  const pending = await call(integration, root, { ...update, expected_version: 2 }, 'later');
  const pendingPath = root + '/' + pending.data.request.id;
  app.store.updateRecord(owner, saved.record_id, { expected_version: 2, text: 'Independent edit.' }, 'human-edit');
  assert.equal((await call(human, pendingPath)).data.request.current_version, 3);
  assert.equal((await call(human, pendingPath + '/decision', { decision: 'approve', text: update.text })).status, 409);
  app.store.revoke(integration);
  assert.equal((await call(human, pendingPath + '/decision', { decision: 'reject' })).status, 409);
  assert.equal(app.store.getCurrentRecord(owner, saved.record_id).text, 'Independent edit.');
  assert.equal(app.store.db.prepare('SELECT count(*) AS total FROM runs WHERE user_id=?').get(owner).total, 0);

  grantSyntheticProcessing(app, owner);
  const chat = await call(credential, '/agent/run', { conversation_id: dedicatedId, agent_id:'tormie',
    text:'Search my notes for synthetic text', sources:[], note_research:true, builtin_tools_only:true, allow_reaction:false }, 'bound-chat', owner, true);
  assert.equal(chat.status, 201);
  const frozen = JSON.parse(app.store.db.prepare('SELECT input FROM runs WHERE id=?').get(chat.data.run.id).input);
  assert.equal(frozen.agentroom_connector, dedicatedId);
  assert.equal(frozen.history_space_authorized, false);
  assert.equal(frozen.space_version, undefined);
  assert.equal(frozen.space_sources_authorized, false);
  assert.equal(frozen.terminal_read_tools, true);
  assert.equal(activeRunToolActor(app.runs, owner, frozen), true);

  app.store.db.prepare('DELETE FROM agentroom_credentials WHERE user_id=?').run(owner);
  assert.equal(activeRunToolActor(app.runs, owner, frozen), false);
  assert.equal((await call(credential, '/messages?conversation_id=' + dedicatedId)).status, 403);
  assert.equal((await call(credential, '/records')).status, 403);

  const review = await fetch(base + '/api/v1' + proposal + '/review');
  assert.equal(review.status, 200);
  assert.match(review.headers.get('content-security-policy'), /frame-ancestors 'none'/u);
  assert.doesNotMatch(await review.text(), /Exact edited wording/u);
});
