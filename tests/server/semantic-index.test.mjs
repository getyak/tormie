import { Library } from '../../server/library.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuration } from '../../server/config.mjs';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { CardTools } from '../../server/card-tools.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { SemanticIndex } from '../../server/semantic-index.mjs';
import { createApplication } from '../../server/http.mjs';

function vectorFor(text) {
  if (text.includes('千与千寻') || text.includes('bathhouse')) return [1, 0.92, 0, 0];
  if (text.includes('Spirited Away')) return [0.8, 1, 0, 0];
  if (text.includes('The Little Prince')) return [0, 0, 1, 0];
  if (text.includes('海边照片') || text.includes('漏光相机') || text.includes('旧相机记录')) return [0, 0, 0, 1];
  return [0.1, 0.1, 0.95, 0.05];
}

function semanticFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-semantic-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const agents = new AgentModule(store);
  const semantics = new SemanticIndex(store, { config: { embeddings: {
    url: 'http://127.0.0.1:11434/api/embed', model: 'synthetic-embedding',
    timeout_ms: 1000, batch_size: 8, sync_limit: 32, min_similarity: 0.55, context_min_similarity: 0.45,
  } }, embed: vectorFor });
  const cards = new CardToolRoutes({ store, agents, semantics });
  const user = store.createUser('semantic-owner@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('semantic-peer@example.invalid', 'synthetic-password').id;
  const add = (text, extra = {}, owner = user) => store.createRecord(owner, { text, ...extra }, randomUUID());
  return { directory, store, agents, semantics, cards, user, peer, add };
}

test('local embedding configuration stays loopback-only and bounded', () => {
  assert.equal(configuration({}).embeddings, null);
  const base = { TORMIE_EMBEDDING_URL: 'http://127.0.0.1:11434/api/embed', TORMIE_EMBEDDING_MODEL: 'qwen3-embedding:0.6b' };
  const value = configuration(base).embeddings;
  assert.deepEqual(value, { url: 'http://127.0.0.1:11434/api/embed', model: 'qwen3-embedding:0.6b',
    timeout_ms: 30000, batch_size: 32, sync_limit: 128, min_similarity: 0.55, context_min_similarity: 0.45 });
  assert.equal(configuration({ ...base, TORMIE_EMBEDDING_URL: 'http://localhost:11434/api/embed' }).embeddings.url, 'http://localhost:11434/api/embed');
  assert.equal(configuration({ ...base, TORMIE_EMBEDDING_MIN_SIMILARITY: '0.6', TORMIE_EMBEDDING_CONTEXT_MIN_SIMILARITY: '0.4' }).embeddings.min_similarity, 0.6);
  for (const overrides of [
    { TORMIE_EMBEDDING_URL: 'https://api.example.invalid/embeddings' },
    { TORMIE_EMBEDDING_URL: 'http://10.0.0.2:11434/api/embed' },
    { TORMIE_EMBEDDING_URL: 'http://user:pass@127.0.0.1:11434/api/embed' },
    { TORMIE_EMBEDDING_URL: 'http://127.0.0.1:11434/api/embed?key=secret' },
    { TORMIE_EMBEDDING_URL: 'http://127.0.0.1:11434/api/embed#fragment' },
    { TORMIE_EMBEDDING_MODEL: '' },
    { TORMIE_EMBEDDING_MODEL: 'x'.repeat(129) },
    { TORMIE_EMBEDDING_MIN_SIMILARITY: '2' },
    { TORMIE_EMBEDDING_CONTEXT_MIN_SIMILARITY: '-1' },
    { TORMIE_EMBEDDING_TIMEOUT_MS: '10' },
    { TORMIE_EMBEDDING_BATCH_SIZE: '0' },
  ]) assert.throws(() => configuration({ ...base, ...overrides }), /TORMIE_EMBEDDING_/);
});

test('semantic index syncs, updates, deletes and embeds through a parsed local response', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-semantic-sync-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('semantic-sync@example.invalid', 'synthetic-password').id;
  const first = store.createRecord(user, { text: '想看《千与千寻》，小林推荐的。', tags: ['#movies'] }, randomUUID());
  const second = store.createRecord(user, { text: 'Spirited Away 看过了，配乐很喜欢。', tags: ['#movies'] }, randomUUID());
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({ data: requests.at(-1).body.input.map(vectorFor).map(embedding => ({ embedding })) });
  };
  const semantics = new SemanticIndex(store, { config: { embeddings: {
    url: 'http://127.0.0.1:11434/v1/embeddings', model: 'synthetic-embedding', timeout_ms: 1000,
    batch_size: 1, sync_limit: 16, min_similarity: 0.55, context_min_similarity: 0.45,
  } }, fetchImpl });
  assert.equal(semantics.enabled, true);
  assert.deepEqual(await semantics.syncAll(user), { processed: 2, pending: 0 });
  assert.equal(requests.length, 2);
  assert.ok(requests.every(call => call.url === 'http://127.0.0.1:11434/v1/embeddings' && call.body.model === 'synthetic-embedding' && call.body.input.length === 1));
  const saved = store.db.prepare('SELECT record_id,version,source_hash,model,vector FROM note_semantic WHERE user_id=? ORDER BY record_id').all(user);
  assert.equal(saved.length, 2);
  assert.ok(saved.every(row => row.model === 'synthetic-embedding' && row.vector.byteLength === 4 * 4));
  const prepared = await semantics.prepare(user, '千与千寻');
  assert.equal(prepared.model, 'synthetic-embedding');
  assert.equal(prepared.threshold, 0.55);
  assert.equal(prepared.contextThreshold, 0.45);
  store.updateRecord(user, first.id, { text: '想再看一次《千与千寻》。', expected_version: 1, tags: ['#movies'] }, randomUUID());
  const updated = await semantics.sync(user);
  assert.equal(updated.processed, 1);
  assert.equal(store.db.prepare('SELECT version FROM note_semantic WHERE user_id=? AND record_id=?').get(user, first.id).version, 2);
  store.deleteRecord(user, second.id, { expected_version: 1 }, randomUUID());
  await semantics.sync(user);
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM note_semantic WHERE user_id=?').get(user).count, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM note_semantic WHERE user_id=? AND record_id=?').get(user, second.id).count, 0);
});

test('semantic recall adds cross-language matches, respects media, accounts and literal mode', async t => {
  const f = semanticFixture(t);
  f.add('想看《千与千寻》，小林推荐的。', { tags: ['#movies'] });
  const english = f.add('Spirited Away 看过了，配乐很喜欢。', { tags: ['#movies'] });
  f.add('The Little Prince 读完了，最喜欢狐狸那段。', { tags: ['#reading'] });
  f.add('周末在家整理书架。');
  f.add('想看《千与千寻》，隔壁账号标记。', { tags: ['#movies'] }, f.peer);
  f.add('旧相机记录', { kind: 'text' });
  const photo = f.add('海边照片', { kind: 'image' });
  await f.semantics.syncAll(f.user);
  const frozen = f.cards.save(f.user, 'tormie', { expected_generation: 0, enabled: true,
    tools: ['tormie_notes_search'], scope: { kind: 'library' } }, randomUUID());
  const search = async (args, options = {}) => f.cards.invokeTool({ user: options.user ?? f.user, agent: 'tormie',
    name: 'tormie_notes_search', arguments: { limit: 10, ...args }, frozen: options.frozen ?? frozen });
  const title = await search({ query: '千与千寻', mode: 'hybrid' });
  assert.ok(title.items.some(item => item.ref.record_id === english.id && item.match_kind === 'semantic'));
  assert.equal(title.items.some(item => item.preview.includes('Little Prince')), false);
  assert.equal(title.items.some(item => item.preview.includes('整理书架')), false);
  assert.equal(title.items.some(item => item.preview.includes('隔壁账号')), false);
  assert.equal(title.semantic_method, 'local_concepts+embeddings');
  assert.equal(title.semantic_index.model, 'synthetic-embedding');
  assert.equal((await search({ query: 'bathhouse animated film', mode: 'auto' })).semantic_available, true);
  const literal = await search({ query: '千与千寻', mode: 'literal' });
  assert.equal(literal.items.some(item => item.ref.record_id === english.id), false);
  const standalone = await search({ query: 'bathhouse animated film', mode: 'hybrid' });
  assert.ok(standalone.items.some(item => item.ref.record_id === english.id));
  assert.equal(standalone.items.some(item => item.preview.includes('整理书架')), false);
  const mixedMedia = await search({ query: '照片 漏光相机', mode: 'hybrid' });
  assert.deepEqual(mixedMedia.items.map(item => item.ref.record_id), [photo.id]);
  f.cards.semantics = new SemanticIndex(f.store, { config: { embeddings: {
    url: 'http://127.0.0.1:11434/api/embed', model: 'synthetic-embedding', timeout_ms: 1000,
    batch_size: 8, sync_limit: 32, min_similarity: 0.55, context_min_similarity: 0.45,
  } }, fetchImpl: async () => new Response('unavailable', { status: 503 }) });
  const fallback = await search({ query: '千与千寻', mode: 'hybrid' });
  assert.ok(fallback.items.some(item => item.preview.includes('想看《千与千寻》')));
  assert.equal(fallback.items.some(item => item.ref.record_id === english.id), false);
});

test('application wiring prepares semantic recall for card tool routes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-semantic-app-'));
  const calls = [];
  const config = configuration({ TORMIE_DATA_DIR: directory, TORMIE_AI_PROVIDER: 'none',
    TORMIE_EMBEDDING_URL: 'http://127.0.0.1:11434/api/embed', TORMIE_EMBEDDING_MODEL: 'synthetic-embedding' });
  const app = createApplication({ config, startBackgroundWork: false, fetchImpl: async (url, options) => {
    calls.push(url);
    return Response.json({ embeddings: JSON.parse(options.body).input.map(vectorFor) });
  } });
  t.after(async () => { await app.close(); rmSync(directory, { recursive: true, force: true }); });
  assert.equal(app.cardTools.semantics.enabled, true);
  const user = app.store.createUser('semantic-app@example.invalid', 'synthetic-password').id;
  app.store.createRecord(user, { text: '想看《千与千寻》，小林推荐的。', tags: ['#movies'] }, randomUUID());
  const english = app.store.createRecord(user, { text: 'Spirited Away 看过了，配乐很喜欢。', tags: ['#movies'] }, randomUUID());
  const current = app.cardTools.snapshot(user, 'tormie');
  const frozen = app.cardTools.save(user, 'tormie', { expected_generation: current.generation, enabled: true,
    tools: ['tormie_notes_search'], scope: { kind: 'library' } }, randomUUID());
  const result = await app.cardTools.invokeTool({ user, agent: 'tormie', name: 'tormie_notes_search',
    arguments: { query: '千与千寻', mode: 'hybrid', limit: 10 }, frozen });
  assert.ok(result.items.some(item => item.ref.record_id === english.id && item.match_kind === 'semantic'));
  assert.equal(result.semantic_index.model, 'synthetic-embedding');
  assert.ok(calls.length >= 2 && calls.every(url => url === 'http://127.0.0.1:11434/api/embed'));
});

function librarySearch(f) {
  const frozen = f.cards.save(f.user, 'tormie', { expected_generation: 0, enabled: true,
    tools: ['tormie_notes_search'], scope: { kind: 'library' } }, randomUUID());
  return (args, options = {}) => f.cards.invokeTool({ user: f.user, agent: 'tormie',
    name: 'tormie_notes_search', arguments: args, frozen, ...options });
}

test('only unrestricted searches prepare embeddings and excluded notes stay outside the index', async t => {
  const f = semanticFixture(t);
  f.store.library = new Library(f.store);
  const allowed = f.add('Public synthetic lighthouse');
  const hidden = f.add('Private synthetic lighthouse');
  const exclude = id => f.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user, id, new Date().toISOString());
  exclude(hidden.id);
  const inputs = [];
  f.semantics.customEmbed = text => { inputs.push(text); return vectorFor(text); };
  const search = librarySearch(f);
  const args = { query: 'lighthouse', mode: 'hybrid' };
  const restricted = await search(args, { excludedSources: [{ record_id: allowed.id, version: 1 }] });
  assert.deepEqual(restricted.items, []);
  assert.equal(restricted.semantic_index, undefined);
  const research = await search(args, { noteResearchScope: { q: 'synthetic', match: 'literal' } });
  assert.equal(research.semantic_index, undefined);
  assert.deepEqual(inputs, []);
  const found = await search(args);
  assert.deepEqual(found.items.map(item => item.ref.record_id), [allowed.id]);
  assert.equal(found.semantic_index.indexed, 1);
  assert.equal(inputs.some(text => text.includes('Private')), false);
  exclude(allowed.id);
  assert.equal((await search(args)).semantic_index.indexed, 0);
  assert.equal(f.store.db.prepare('SELECT count(*) AS count FROM note_semantic').get().count, 0);
});

test('a continuation does not advance its own semantic index revision', async t => {
  const f = semanticFixture(t);
  f.semantics.config.sync_limit = 1;
  for (const value of ['one', 'two', 'three']) f.add('Lighthouse ' + value);
  const search = librarySearch(f);
  const args = { query: 'Lighthouse', mode: 'hybrid', limit: 1 };
  const first = await search(args);
  assert.ok(first.next_cursor);
  const second = await search({ ...args, cursor: first.next_cursor });
  assert.notEqual(first.items[0].ref.record_id, second.items[0].ref.record_id);
  assert.equal(second.semantic_index.indexed, 1);
  const third = await search({ ...args, cursor: second.next_cursor });
  assert.equal(third.next_cursor, null);
  assert.equal(new Set([first,second,third].map(page => page.items[0].ref.record_id)).size, 3);
});

test('late embeddings cannot restore deleted, excluded or superseded vectors', async t => {
  const f = semanticFixture(t);
  f.store.library = new Library(f.store);
  const deleted = f.add('Delete this one.');
  const edited = f.add('Revise this one.');
  const excluded = f.add('Exclude this one.');
  const request = f.semantics.requestEmbeddings.bind(f.semantics);
  f.semantics.requestEmbeddings = async texts => {
    const result = await request(texts);
    f.store.deleteRecord(f.user, deleted.id, { expected_version: 1 }, randomUUID());
    f.store.updateRecord(f.user, edited.id, { text: 'Newer version', expected_version: 1 }, randomUUID());
    f.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user, excluded.id, new Date().toISOString());
    f.semantics.requestEmbeddings = request;
    await f.semantics.sync(f.user);
    return result;
  };
  await f.semantics.sync(f.user);
  const rows = f.store.db.prepare('SELECT record_id, version FROM note_semantic').all();
  assert.deepEqual(rows.map(row => [row.record_id, row.version]), [[edited.id, 2]]);
});

test('semantic hits cite only the matching layer and never quote the search phrase as evidence', async t => {
  const f = semanticFixture(t);
  const original = f.add('Spirited Away', { kind: 'audio', meta: { transcript: { derived: true, text: 'The Little Prince' } } });
  const search = librarySearch(f);
  for (const [query, coordinate, preview] of [
    ['bathhouse animated film', 'original_text', 'Spirited Away'],
    ['reading the fox fable', 'derived_transcript', 'The Little Prince']
  ]) {
    const result = await search({ query, mode: 'hybrid' });
    const item = result.items.find(hit => hit.ref.record_id === original.id);
    assert.equal(item.match_kind, 'semantic');
    assert.equal(item.ref.coordinate, coordinate);
    assert.equal(item.preview, preview);
    assert.deepEqual(item.match_details, []);
  }
});

test('explicit semantic media searches keep the requested media type', async t => {
  const f = semanticFixture(t);
  f.add('旧相机记录');
  const photo = f.add('海边照片', { kind: 'image' });
  const result = await librarySearch(f)({ query: '照片 漏光相机', mode: 'semantic' });
  assert.deepEqual(result.items.map(item => item.ref.record_id), [photo.id]);
  assert.equal(result.effective_mode, 'semantic');
  assert.equal(result.query_info.fallback_reason, undefined);
});

test('the local index refreshes legacy combined vectors without changing original revisions', async t => {
  const f = semanticFixture(t);
  const record = f.add('Spirited Away', { kind: 'audio', meta: { transcript: { derived: true, text: 'The Little Prince' } } });
  await f.semantics.sync(f.user);
  const revision = () => f.store.db.prepare('SELECT hash,snapshot FROM revisions WHERE record_id=? AND version=1').get(record.id);
  const original = revision();
  f.store.library = new Library(f.store);
  const hidden = f.add('Hidden prior to migration');
  await f.semantics.sync(f.user);
  f.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user, hidden.id, new Date().toISOString());
  f.store.db.exec('ALTER TABLE note_semantic DROP COLUMN transcript_vector');
  const upgraded = new SemanticIndex(f.store, { config: { embeddings: f.semantics.config }, embed: vectorFor });
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM note_semantic WHERE record_id=?').get(hidden.id).n, 0);
  assert.deepEqual(await upgraded.sync(f.user), { processed: 1, pending: 0 });
  const row = f.store.db.prepare('SELECT vector, transcript_vector FROM note_semantic WHERE record_id=?').get(record.id);
  assert.ok(row.transcript_vector.byteLength > 0);
  assert.notDeepEqual(row.vector, row.transcript_vector);
  assert.deepEqual(revision(), original);
});

test('a source excluded between single-input batches cannot send the second layer', async t => {
  const f = semanticFixture(t);
  f.store.library = new Library(f.store);
  const record = f.add('Synthetic title', { kind: 'audio', meta: { transcript: { derived: true, text: 'Separate words' } } });
  f.semantics.config.batch_size = 1;
  const inputs = [];
  f.semantics.customEmbed = text => {
    inputs.push(text);
    if (inputs.length === 1) f.store.db.prepare('INSERT INTO library_exclusions VALUES(?,?,?)').run(f.user, record.id, new Date().toISOString());
    return vectorFor(text);
  };
  await assert.rejects(f.semantics.sync(f.user), /semantic_source_changed/);
  assert.deepEqual(inputs, ['Synthetic title']);
  assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM note_semantic').get().n, 0);
});
