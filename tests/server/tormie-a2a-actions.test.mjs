import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { A2AError, createTormieA2A, parseNoteCommand } from '../../packages/a2a/agentroom.mjs';

test('explicit note commands preserve the exact replacement words and do not match quoted instructions', () => {
  const id = '67eb675c-d0f7-4fc4-b35f-e95b2973c23a';
  assert.deepEqual(parseNoteCommand('/tormie create\n  Original draft. \n'), { action: 'create', text: '  Original draft. \n' });
  assert.deepEqual(parseNoteCommand('/tormie update ' + id + ' 2\nUpdated.'), { action: 'update', record_id: id, expected_version: 2, text: 'Updated.' });
  assert.equal(parseNoteCommand('Quote:\n/tormie create\nOriginal draft.'), null);
  assert.throws(() => parseNoteCommand('/tormie update ' + id + ' 0\nInvalid version'));
});

test('authenticated A2A proposes once and reads a confirmed note receipt from the original task', async t => {
  const requestId = '67eb675c-d0f7-4fc4-b35f-e95b2973c23a';
  const recordId = '5baefeb2-b60e-4f09-b910-8d78c2254f0b';
  const origin = 'https://api.tormie.com';
  const appOrigin = 'https://app.tormie.com';
  const approvedLink = origin + '/api/v1/note-action-requests/' + requestId + '/review';
  let proposalCalls = 0, reads = 0, dropAcknowledgement = false, contradictProposal = false, expireGrant = false;
  let status = 'awaiting_review';
  const database = new DatabaseSync(':memory:');
  const handler = createTormieA2A({
    origin, appOrigin, localToken: 'synthetic-connector-token', conversationId: requestId, canPropose: true, database,
    api: async (route, { body, key } = {}) => {
      if (route === '/note-action-requests') {
        assert.deepEqual(body, { action: 'create', text: 'Private draft.' });
        assert.match(key, /^a2a-note:/u);
        proposalCalls += 1;
        if (contradictProposal) throw new A2AError(409, 'version_conflict');
        if (dropAcknowledgement) throw new Error('Synthetic dropped upstream response');
      } else {
        assert.ok(route === '/note-action-requests/' + requestId || route.startsWith('/note-action-requests/by-key?key=a2a-note'));
        reads += 1;
        if (expireGrant) throw new A2AError(401, 'unauthorized');
      }
      return { request: { id: requestId, action: 'create', status, review_url: approvedLink,
        ...(status === 'saved' ? { result: { record_id: recordId, version: 1 } } : {}) } };
    },
  });
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    database.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const auth = { Authorization: 'Bearer synthetic-connector-token' };
  const send = body => fetch(base + '/a2a/message:send', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const envelope = { message: { role: 'ROLE_USER', messageId: 'stable-synthetic', parts: [{ text: JSON.stringify({ request: '/tormie create\nPrivate draft.' }) }] } };
  const publicCard = await (await fetch(base + '/.well-known/agent-card.json')).json();
  assert.equal(publicCard.skills.some(item => item.id === 'tormie_note_actions'), false);
  const card = await (await fetch(base + '/a2a/extendedAgentCard', { headers: auth })).json();
  assert.equal(card.skills.some(item => item.id === 'tormie_note_actions'), true);
  const accepted = await (await send(envelope)).json();
  assert.equal(accepted.task.id, 'stable-synthetic');
  assert.equal((await send(envelope)).status, 200);
  assert.equal(proposalCalls, 1);
  const conflicting = structuredClone(envelope);
  conflicting.message.parts[0].text = '/tormie create\nDifferent.';
  assert.equal((await send(conflicting)).status, 409);
  const get = () => fetch(base + '/a2a/tasks/stable-synthetic', { headers: auth }).then(result => result.json());
  const review = await get();
  assert.equal(review.status.state, 'TASK_STATE_INPUT_REQUIRED');
  assert.deepEqual(review.status.message.parts[1].data, { type: 'tormie.note-review', version: 1, action: 'create', requestId, url: approvedLink });
  assert.doesNotMatch(JSON.stringify(review), /Private draft/u);

  status = 'saved';
  const completed = await get();
  assert.equal(completed.status.state, 'TASK_STATE_COMPLETED');
  assert.deepEqual(completed.artifacts[0].parts[1].data, { type: 'tormie.note-saved', version: 1, action: 'create', requestId, recordId, recordVersion: 1,
    url: appOrigin + '/?record=' + recordId + '&version=1' });
  assert.equal(reads, 2);
  assert.equal(proposalCalls, 1);

  const another = structuredClone(envelope);
  another.message.messageId = 'lost-acknowledgement';
  dropAcknowledgement = true;
  assert.equal((await send(another)).status, 502);
  const recovered = await fetch(base + '/a2a/tasks/lost-acknowledgement', { headers: auth }).then(result => result.json());
  assert.equal(recovered.status.state, 'TASK_STATE_COMPLETED');
  assert.equal(recovered.artifacts[0].parts[1].data.requestId, requestId);
  assert.equal(proposalCalls, 2);
  assert.equal(reads, 3);

  expireGrant = true;
  const revoked = await get();
  assert.equal(revoked.status.state, 'TASK_STATE_FAILED');
  assert.equal(revoked.artifacts, undefined);
  assert.equal((await get()).status.state, 'TASK_STATE_FAILED');
  assert.equal(reads, 4);

  another.message.messageId = 'rejected-stale-proposal';
  contradictProposal = true;
  assert.equal((await send(another)).status, 200);
  const rejected = await fetch(base + '/a2a/tasks/rejected-stale-proposal', { headers: auth }).then(result => result.json());
  assert.equal(rejected.status.state, 'TASK_STATE_REJECTED');
  assert.equal(rejected.artifacts, undefined);
  assert.equal(reads, 4);
});
