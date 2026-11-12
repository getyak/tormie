import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { noteChunk, boundedResult } from '../../packages/mcp/output.mjs';
import { createTormieMcp } from '../../packages/mcp/index.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-synthetic-voice-tools-')), store = new Store(directory);
  const user = store.createUser('synthetic-layer@example.invalid', 'synthetic-password'), other = store.createUser('synthetic-other-layer@example.invalid', 'synthetic-password');
  const tools = new CardTools(store);
  let sequence = 0;
  const add = (caption = 'Synthetic written caption.', spoken = 'Synthetic audible pineapple.', owner = user.id) => store.createRecord(owner, { text: caption, kind: 'audio', meta: { text_layer: 'original_text', transcript: { text: spoken, derived: true, provider: 'doubao' } } }, `save-${++sequence}`);
  const run = (name, args, scope = { kind: 'library' }) => tools.execute(user.id, name, args, { scope });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, user, other, tools, add, run };
}
const exact = (record, coordinate) => ({ record_id: record.id, version: record.version, ...(coordinate ? { coordinate } : {}) });

test('attached-word search returns an exact derived-layer source and frozen historical text', t => {
  const f = fixture(t), record = f.add();
  f.add('Other caption.', 'Synthetic audible pineapple.', f.other.id);
  const before = f.store.getRecord(f.user.id, record.id).versions[0];
  const first = f.run('tormie_notes_search', { query: 'pineapple' });
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].preview, 'Synthetic audible pineapple.');
  assert.equal(first.items[0].coordinate, 'derived_transcript');
  assert.equal(first.items[0].ref.coordinate, 'derived_transcript');
  assert.equal(first.items[0].ref.version, 1);
  assert.equal(first.items[0].ref.source_hash, f.store.validateSources(f.user.id, [{ ...exact(record, 'derived_transcript'), quote: 'pineapple' }])[0].source_hash);
  assert.equal(f.run('tormie_notes_search', { query: 'written' }).items[0].coordinate, 'original_text');
  assert.equal(f.run('tormie_notes_search', { query: 'written pineapple' }).items.length, 0, 'words in distinct layers cannot be presented as one exact excerpt');
  f.store.updateRecord(f.user.id, record.id, { expected_version: 1, transcript_text: 'Synthetic human corrected mango.' }, 'correct-layer');
  assert.equal(f.run('tormie_notes_search', { query: 'pineapple' }).items.length, 0);
  const frozen = f.run('tormie_notes_search', { query: 'pineapple' }, { kind: 'selected', refs: [exact(record)] });
  assert.equal(frozen.items[0].preview, 'Synthetic audible pineapple.');
  assert.deepEqual(f.store.getRecord(f.user.id, record.id).versions[0], before);
});

test('exact layer reads never substitute the caption and retain ownership and version grants', t => {
  const f = fixture(t), record = f.add('Synthetic written caption.', 'A😀中spoken Z');
  const scope = { kind: 'selected', refs: [exact(record)] };
  assert.equal(f.run('tormie_notes_read', exact(record)).text, record.text);
  assert.equal(f.run('tormie_notes_read', exact(record, 'original_text'), scope).text, record.text);
  const derived = f.run('tormie_notes_read', { ...exact(record, 'derived_transcript'), offset: 1, length: 3 }, scope);
  assert.equal(derived.text, '😀中s');
  assert.deepEqual(derived.range_codepoints, [1, 4]);
  assert.equal(derived.coordinate, 'derived_transcript');
  assert.equal(derived.ref.coordinate, 'derived_transcript');
  assert.throws(() => f.run('tormie_notes_read', exact(record, 'unknown')), { code: 'invalid_source_coordinate' });
  const without = f.store.createRecord(f.user.id, { text: 'Synthetic plain text.' }, 'plain');
  assert.throws(() => f.run('tormie_notes_read', exact(without, 'derived_transcript')), { code: 'source_coordinate_missing' });
  const alien = f.add('Other caption.', 'Other spoken words.', f.other.id);
  assert.throws(() => f.run('tormie_notes_read', exact(alien, 'derived_transcript')), { status: 404 });
  assert.throws(() => f.run('tormie_notes_read', exact(without, 'original_text'), scope), { code: 'card_out_of_scope' });
  const body = f.store.createRecord(f.user.id, { text: 'Synthetic legacy spoken words.', kind: 'audio', meta: { text_layer: 'derived_transcript', transcript: { derived: true } } }, 'body-derived');
  assert.equal(f.run('tormie_notes_read', exact(body)).coordinate, 'derived_transcript');
  assert.throws(() => f.run('tormie_notes_read', exact(body, 'original_text')), { code: 'source_coordinate_missing' });
});

test('context and evidence validation retain separate original and attached source layers', t => {
  const f = fixture(t), record = f.add();
  const refs = [exact(record, 'original_text'), exact(record, 'derived_transcript')];
  const context = f.run('tormie_context_build', { refs });
  assert.equal(context.evidence.length, 2);
  assert.deepEqual(context.evidence.map(item => item.preview), ['Synthetic written caption.', 'Synthetic audible pineapple.']);
  assert.deepEqual(context.evidence.map(item => item.ref.coordinate), ['original_text', 'derived_transcript']);
  const terms = f.run('tormie_notes_terms', { refs: [refs[1]] });
  assert.ok(terms.terms.some(item => item.term === 'pineapple' && item.occurrences[0].ref.coordinate === 'derived_transcript'));
  const cards = new CardToolRoutes({ store: f.store, agents: new AgentModule(f.store), executor: f.tools });
  assert.equal(cards.validateReferences(f.user.id, { kind: 'selected', refs: [exact(record)] }, context.evidence.map(item => item.ref)), true);
  assert.throws(() => cards.validateReferences(f.user.id, { kind: 'library' }, [{ ...context.evidence[1].ref, source_hash: 'forged' }]), { code: 'source_hash_mismatch' });
});

test('MCP exact chunks page the selected transcript under the envelope budget and preserve old versions', t => {
  const f = fixture(t), spoken = '😀中\\\"spoken\n'.repeat(5000), record = f.add('Synthetic written caption.', spoken);
  const detail = f.store.getRecord(f.user.id, record.id);
  detail.record.voice_processing = { status: 'processing' };
  let offset = 0, reconstructed = '';
  do {
    const chunk = noteChunk(detail, { coordinate: 'derived_transcript', offset, max_chars: 6000 });
    assert.equal(chunk.record.coordinate, 'derived_transcript');
    assert.equal(chunk.ref.coordinate, 'derived_transcript');
    assert.equal(chunk.ref.version, 1);
    assert.equal(chunk.ref.source_hash, f.store.validateSources(f.user.id, [{ ...exact(record, 'derived_transcript'), quote: '' }])[0].source_hash);
    assert.ok(Buffer.byteLength(JSON.stringify(boundedResult(chunk))) <= 32768);
    reconstructed += chunk.record.text;
    offset = chunk.record.next_offset;
  } while (offset !== null);
  assert.equal(reconstructed, spoken);
  assert.equal(noteChunk(detail, {}).record.text, record.text);
  f.store.updateRecord(f.user.id, record.id, { expected_version: 1, transcript_text: 'Human correction.' }, 'mcp-correction');
  assert.equal(noteChunk(f.store.getRecord(f.user.id, record.id), { version: 1, coordinate: 'derived_transcript', max_chars: 3 }).record.text, '😀中\\');
});

test('MCP schemas preserve the derived coordinate through exact reads and an intentional reference write', async t => {
  const f = fixture(t), record = f.add(), scopes = ['records:read', 'messages:write'];
  // The fake replaces transport only; reads, card execution, reference validation,
  // and the resulting stored message all use the real account-scoped store.
  const api = { token: 'tmk_synthetic_voice_tools', session: async () => ({ user: f.user, token: { kind: 'api', scopes } }), config: async () => ({ capabilities: { card_tools: true } }), note: async id => f.store.getRecord(f.user.id, id), callCardTool: async (name, args) => ({ result: f.run(name, args) }), createMessage: async (input, key) => ({ message: f.store.createMessage(f.user.id, input, key) }) };
  const server = await createTormieMcp({ client: api, requestedScopes: scopes }), client = new Client({ name: 'synthetic-voice-tools', version: '1.0.0' });
  const [consumer, producer] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(producer), client.connect(consumer)]);
  const read = await client.callTool({ name: 'tormie_notes_read', arguments: { id: record.id, coordinate: 'derived_transcript' } });
  assert.notEqual(read.isError, true);
  assert.equal(read.structuredContent.data.record.text, 'Synthetic audible pineapple.');
  const search = await client.callTool({ name: 'tormie_notes_search', arguments: { query: 'pineapple' } });
  assert.notEqual(search.isError, true);
  const source = search.structuredContent.data.items[0].ref;
  const exactRead = await client.callTool({ name: 'tormie_notes_read', arguments: source });
  assert.equal(exactRead.structuredContent.data.text, 'Synthetic audible pineapple.');
  const write = await client.callTool({ name: 'tormie_messages_create', arguments: { text: 'An intentional synthetic reference.', sources: [{ ...exact(record, 'derived_transcript'), quote: 'pineapple' }], idempotency_key: 'synthetic-derived-reference' } });
  assert.notEqual(write.isError, true);
  assert.equal(f.store.listMessages(f.user.id).messages[0].sources[0].coordinate, 'derived_transcript');
  assert.equal(f.store.listMessages(f.user.id).messages[0].sources[0].quote, 'pineapple');
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM runs').get().n, 0);
});

test('search honors legacy body provenance and ignores metadata that only resembles a derived layer', t => {
  const f = fixture(t);
  const legacy = f.store.createRecord(f.user.id, { text: 'Synthetic legacy audible nectar.', kind: 'audio', meta: { source: 'ios', text_layer: '', transcript: { derived: true } } }, 'legacy-empty-layer');
  f.store.createRecord(f.user.id, { text: 'Synthetic caption.', meta: { transcript: { derived: 1, text: 'Synthetic counterfeit pineapple.' } } }, 'nonboolean-derived');
  assert.equal(f.run('tormie_notes_search', { query: 'counterfeit' }).items.length, 0);
  const found = f.run('tormie_notes_search', { query: 'nectar' });
  assert.equal(found.items[0].ref.record_id, legacy.id);
  assert.equal(found.items[0].coordinate, 'derived_transcript');
  const cards = new CardToolRoutes({ store: f.store, agents: new AgentModule(f.store), executor: f.tools });
  assert.throws(() => cards.validateReferences(f.user.id, { kind: 'library' }, [exact(legacy, 'original_text')]), { code: 'source_coordinate_missing' });
});

test('a reviewed collection validates its exact attached-layer evidence and keeps the typed original', t => {
  const f = fixture(t), record = f.add();
  const derived = f.run('tormie_notes_read', exact(record, 'derived_transcript'));
  const result = f.tools.execute(f.user.id, 'tormie_collection_save', { title: 'Synthetic spoken topic', reviewed: true, expected_revision: 0, draft: { refs: [derived.ref], evidence: [{ ref: derived.ref, preview: 'pineapple', range_codepoints: [18, 27] }] } }, { scope: { kind: 'library' }, allowCollectionSave: true, key: 'synthetic-attached-collection' });
  assert.equal(result.collection.derived, true);
  const saved = JSON.parse(f.store.db.prepare('SELECT snapshot FROM card_collection_revisions WHERE collection_id=?').get(result.collection.id).snapshot);
  assert.equal(saved.draft.evidence[0].coordinate, 'derived_transcript');
  assert.equal(saved.draft.evidence[0].ref.coordinate, 'derived_transcript');
  assert.equal(f.store.getRecord(f.user.id, record.id).record.text, 'Synthetic written caption.');
});
