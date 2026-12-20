import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleAPI } from '../src/playground/sample-api.mjs';
import { examples } from '../src/playground/examples.mjs';
import { citationFromHref } from '../../web/card-citation-core.mjs';
import { readCitationSource } from '../../web/card-citation-read.mjs';

function sandbox(key = 'walk') {
  const api = createSampleAPI(key);
  const send = (path, body, id) => api.fetch('/api/v1' + path, body && {
    method: 'POST', body: JSON.stringify(body), headers: id && { 'Idempotency-Key': id },
  });
  const records = async () => (await (await send('/records')).json()).records;
  const messages = async () => (await (await send('/messages')).json()).messages;
  async function ask(text, sources = []) {
    const response = await send('/messages', { text, sources });
    assert.equal(response.status, 200);
    const reply = (await messages()).at(-1);
    assert.equal(reply.id, (await response.json()).run.message_id);
    assert.match(reply.text, /Scripted example/);
    return reply;
  }
  const edit = (id, text) => api.fetch('/api/v1/records/' + id, {
    method: 'PATCH', body: JSON.stringify({ text, expected_version: 1 }),
  });
  return { send, records, messages, ask, edit };
}

const ref = ({ id, text, version }) => ({ record_id: id, version, quote: text });

test('each example can answer its opening question without sending any invented user references', async () => {
  for (const [key, example] of Object.entries(examples)) {
    const { ask, records, messages } = sandbox(key);
    const reply = await ask(example.prompt);
    assert.ok(reply.text.includes(example.answer));
    assert.ok(reply.sources.length);
    assert.deepEqual((await messages())[0].sources, []);
    for (const source of reply.sources) {
      const original = (await records()).find(r => r.id === source.record_id);
      assert.equal(source.quote, original.text);
      assert.equal(source.version, original.version);
    }
  }
});

test('topic changes, a smaller next step and corrections cite the right original', async () => {
  const { ask, records } = sandbox();
  const before = await records();
  const walk = await ask('What did I notice on the walk home?');
  assert.match(walk.text, /light/i);
  assert.deepEqual(walk.sources.map(s => s.quote), [before[0].text]);
  const train = await ask('I meant the train, not the walk.');
  assert.match(train.text, /unplanned/i);
  assert.deepEqual(train.sources.map(s => s.quote), [before[1].text]);
  const shorter = await ask('Make it shorter');
  assert.notEqual(shorter.text, train.text);
  assert.deepEqual(shorter.sources, train.sources);
  assert.deepEqual(await records(), before);
  const unknown = await ask('Where can I buy a telescope?');
  assert.deepEqual(unknown.sources, []);
  assert.ok(unknown.text.includes(examples.walk.prompt));
  assert.deepEqual((await ask('Why is the sky blue?')).sources, []);
});

test('quoted replies do not override a correction, including accented topics', async () => {
  const { ask, records } = sandbox('essay');
  const [walk] = await records();
  const reply = await ask('> Your phone, one morning.\n\nI meant the café.');
  assert.deepEqual(reply.sources.map(s => s.quote), [walk.text]);
  assert.deepEqual((await ask('> Your phone, one morning.')).sources, []);
});

test('references constrain the answer and previews keep the cited revision after edits', async () => {
  const { ask, records, edit, send } = sandbox('read');
  const [book, , friday] = await records();
  const reply = await ask('Summarize this', [ref(friday)]);
  assert.match(reply.text, /Friday/i);
  assert.doesNotMatch(reply.text, /two pages/i);
  assert.equal((await edit(friday.id, 'An edited note.')).status, 200);
  const evidence = await ask('Why?');
  assert.ok(evidence.text.includes(friday.text));
  assert.deepEqual(evidence.sources, reply.sources);
  const href = reply.text.match(/\]\((#tormie-source\/[^)]+)\)/)[1];
  const source = citationFromHref(href, reply.sources);
  const preview = await readCitationSource(async (path, { body }) => (await send(path, body)).json(), source);
  assert.equal(preview.text, friday.text);
  assert.equal(preview.ref.version, 1);
  assert.deepEqual((await ask('Which book?', [ref(friday)])).sources, []);
  assert.equal((await ask('Which book?', [ref(book)])).sources[0].record_id, book.id);
});

test('edited and new notes never inherit an authored interpretation or enter implicit search', async () => {
  const { ask, records, edit, send } = sandbox();
  const [walk] = await records();
  await edit(walk.id, 'A different walk and a different day.');
  const edited = await ask('Summarize this', [ref((await records())[0])]);
  assert.doesNotMatch(edited.text, /fifteen|headphones|buildings/i);
  assert.equal(edited.sources[0].version, 2);
  assert.deepEqual((await ask('Tell me about the walk')).sources, []);
  await send('/records', { text: 'A private telescope [link](https://example.invalid).' });
  assert.deepEqual((await ask('Find telescope')).sources, []);
  const own = await ask('Summarize this', [ref((await records())[0])]);
  assert.doesNotMatch(own.text, /example.invalid/);
  assert.equal(own.sources[0].quote, (await records())[0].text);
});

test('invalid sources, tool requests and stale feedback fail before appending messages', async () => {
  const { send, records, messages } = sandbox();
  const [record] = await records();
  const note = ref(record);
  for (const source of [{ ...note, quote: 'made up' }, { ...note, version: 9 }, { ...note, coordinate: 'derived_transcript' }, null]) {
    assert.equal((await send('/messages', { text: 'Explain', sources: [source] })).status, 409);
  }
  assert.equal((await send('/records/' + record.id + '/feedback', { expected_version: 3 })).status, 409);
  assert.equal((await send('/card-tools/call', { name: 'tormie_notes_read', arguments: note })).status, 403);
  assert.equal((await send('/card-tools/call', {
    name: 'tormie_notes_read', arguments: { ...note, coordinate: 'original_text', offset: 0, length: 3000 },
    scope: { kind: 'selected', refs: [note] },
  })).status, 403);
  assert.equal((await send('/card-tools/call', { name: 'write' })).status, 403);
  assert.equal((await send('/records', { id: record.id, text: 'Replacement' })).status, 409);
  assert.deepEqual(await messages(), []);
});

test('explicitly skipped replies and repeated sends respect the user action', async () => {
  const { send, messages } = sandbox();
  const draft = { text: 'Just saving this', request_ai: false };
  assert.equal((await (await send('/messages', draft)).json()).run.status, 'not_requested');
  await send('/messages', { text: 'What about the train?' }, 'once');
  await send('/messages', { text: 'What about the train?' }, 'once');
  assert.deepEqual((await messages()).map(m => m.role), ['user', 'user', 'assistant']);
});

test('the homepage photo prompts carry over to the sample workspace without changing the timed story', async () => {
  const { ask, records } = sandbox('essay');
  const notes = await records();
  assert.equal(notes.length, 3);
  const first = await ask('What could I photograph this weekend?');
  assert.deepEqual(first.sources.map(s => s.quote), notes.map(n => n.text));
  assert.match((await ask('Make it shorter')).text, /ten minutes/);
  assert.match((await ask('Why these places?')).text, /same walk/);
  assert.match((await ask('Bring back the café')).text, /café opening/);
  assert.deepEqual(await records(), notes);
  const story = createSampleAPI('essay', { story: true });
  const prior = await (await story.fetch('/api/v1/records')).json();
  assert.equal(prior.total, 2);
  assert.equal((await story.fetch('/api/v1/records', { method: 'POST', body: JSON.stringify(notes[2]) })).status, 200);
});
