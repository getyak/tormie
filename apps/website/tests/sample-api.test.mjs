import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleAPI } from '../src/playground/sample-api.mjs';

test('sample search and saves stay in an isolated session and preserve whitespace', async () => {
  const api = createSampleAPI('walk');
  const request = (path, options) => api.fetch('https://tormie.com/api/v1' + path, options).then(r => r.json());
  const before = await request('/records');
  const note = { id: '6f9e91ef-4bb3-4167-b230-9d5f75b9cf76', text: '  A new thought.\n\nKeep this space.  ', kind: 'text' };
  const options = { method: 'POST', body: JSON.stringify(note), headers: { 'Idempotency-Key': 'one-save' } };
  await request('/records', options);
  await request('/records', options);
  assert.equal((await request('/records')).total, before.total + 1);
  assert.equal((await request('/records?q=new%20thought')).records[0].text, note.text);
  const fresh = createSampleAPI('walk');
  assert.equal((await (await fresh.fetch('https://tormie.com/api/v1/records')).json()).total, before.total);
});

test('sample edits preserve exact old versions and references do not send messages', async () => {
  const api = createSampleAPI('read');
  const request = (path, options) => api.fetch('https://tormie.com/api/v1' + path, options).then(r => r.json());
  const record = (await request('/records')).records[0];
  await request('/records/' + record.id, { method: 'PATCH', body: JSON.stringify({ text: 'A deliberate edit.', expected_version: 1 }) });
  const original = await request('/records/' + record.id + '?version=1');
  assert.equal(original.record.text, record.text);
  assert.equal(original.record.version, 1);
  assert.equal((await request('/messages')).messages.length, 0);
});

test('sample replies are explicit scripts and no unknown or external request falls through', async () => {
  const api = createSampleAPI('make');
  const response = await api.fetch('https://tormie.com/api/v1/messages', { method: 'POST', body: JSON.stringify({ id: 'message-1', text: 'hello', sources: [] }) });
  assert.equal(response.status, 200);
  const messages = await (await api.fetch('https://tormie.com/api/v1/messages')).json();
  assert.match(messages.messages.at(-1).text, /Scripted example/);
  assert.equal((await api.fetch('https://tormie.com/api/v1/admin')).status, 403);
  assert.equal((await api.fetch('https://other.example/api/v1/records')).status, 403);
  assert.equal((await api.fetch('https://tormie.com/api/early-access', { method: 'POST' })).status, 403);
});

test('an explicitly requested save reply exists once in conversation and names its original', async () => {
  const api = createSampleAPI('walk');
  const record = (await (await api.fetch('https://tormie.com/api/v1/records')).json()).records[0];
  const options = { method: 'POST', body: '{}', headers: { 'Idempotency-Key': 'feedback-once' } };
  const response = await (await api.fetch('https://tormie.com/api/v1/records/' + record.id + '/feedback', options)).json();
  await api.fetch('https://tormie.com/api/v1/records/' + record.id + '/feedback', options);
  const messages = (await (await api.fetch('https://tormie.com/api/v1/messages')).json()).messages;
  assert.equal(messages.length, 1);
  assert.equal(response.run.message_id, messages[0].id);
  assert.match(messages[0].text, /Scripted example/);
  assert.equal(messages[0].sources[0].record_id, record.id);
  assert.equal(messages[0].sources[0].version, 1);
});

test('sample tag links support Unicode hierarchy and follow deliberate edits', async () => {
  const api = createSampleAPI('walk');
  const post = await (await api.fetch('https://tormie.com/api/v1/records', { method: 'POST', body: JSON.stringify({ id: 'tagged-note', text: 'A thought #study/today #中文2' }) })).json();
  for (const tag of ['#study/today', '#study', '#中文2']) {
    const result = await (await api.fetch('https://tormie.com/api/v1/records?tag=' + encodeURIComponent(tag))).json();
    assert.equal(result.tag_scope, tag);
    assert.ok(result.records.some(record => record.id === post.record.id));
  }
  await api.fetch('https://tormie.com/api/v1/records/tagged-note', { method: 'PATCH', body: JSON.stringify({ text: 'A new tag #later2', expected_version: 1 }) });
  assert.equal((await (await api.fetch('https://tormie.com/api/v1/records?tag=%23later2')).json()).records[0].id, 'tagged-note');
  assert.equal((await (await api.fetch('https://tormie.com/api/v1/records?tag=%23study')).json()).records.length, 0);
});
