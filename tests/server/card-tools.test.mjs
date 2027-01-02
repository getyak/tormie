import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools, CARD_TOOL_NAMES, cardToolDefinitions } from '../../server/card-tools.mjs';
import { flushNoteIndex } from '../../server/note-index.mjs';

const library = { kind: 'library' };
const ref = record => ({ record_id: record.id, version: record.version });
const size = value => Buffer.byteLength(JSON.stringify(value));
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-card-tools-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('card-synthetic@example.invalid', 'synthetic-password');
  const other = store.createUser('card-other@example.invalid', 'synthetic-password');
  const tools = new CardTools(store);
  let sequence = 0;
  const add = (text, extra = {}, owner = user.id) => store.createRecord(owner, { text, ...extra }, `card-${++sequence}`);
  const run = (name, args = {}, options = {}) => tools.execute(user.id, name, args, { scope: library, ...options });
  return { store, user, other, tools, add, run };
}

test('card tools deny absent scope and isolate every owned query', t => {
  const { tools, user, other, add, run } = fixture(t);
  const own = add('Synthetic Agent permission.');
  const alien = add('Synthetic Agent private secret.', {}, other.id);
  assert.throws(() => tools.execute(user.id, 'tormie_notes_search', {}), { code: 'card_scope_required' });
  const found = run('tormie_notes_search', { query: 'Agent', mode: 'hybrid' });
  assert.deepEqual(found.items.map(item => item.ref.record_id), [own.id]);
  assert.equal(found.effective_mode, 'hybrid');
  assert.equal(found.semantic_method, 'local_concepts');
  assert.equal(found.coverage.indexed_revisions, 1);
  assert.equal(JSON.stringify(found).includes(alien.id), false);
  assert.throws(() => run('tormie_notes_read', { ...ref(alien) }), { status: 404 });
  assert.equal(CARD_TOOL_NAMES.length, 17);
  assert.deepEqual(cardToolDefinitions.map(item => item.name), CARD_TOOL_NAMES);
});

test('selected search uses frozen revisions and rejects broader reads and forged hashes', t => {
  const { store, user, add, run } = fixture(t);
  const original = add('Frozen Agent authority.');
  const unselected = add('Unselected Agent authority.');
  store.updateRecord(user.id, original.id, { text: 'Later unrelated wording.', expected_version: 1 }, 'edit-frozen');
  const scope = { kind: 'selected', refs: [ref(original)] };
  const found = run('tormie_notes_search', { query: 'Agent' }, { scope });
  assert.deepEqual(found.items.map(item => item.ref.version), [1]);
  assert.equal(found.items[0].preview, 'Frozen Agent authority.');
  const read = run('tormie_notes_read', ref(original), { scope });
  assert.equal(read.text, original.text);
  assert.equal(read.ref.source_hash, store.db.prepare('SELECT hash FROM revisions WHERE record_id=? AND version=1').get(original.id).hash);
  assert.throws(() => run('tormie_notes_read', { record_id: original.id, version: 2 }, { scope }), { code: 'card_out_of_scope' });
  assert.throws(() => run('tormie_notes_read', ref(unselected), { scope }), { code: 'card_out_of_scope' });
  assert.throws(() => run('tormie_notes_read', { ...ref(original), source_hash: 'invented' }), { code: 'source_hash_mismatch' });
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run('2026-11-10T00:00:00.000Z', original.id);
  assert.throws(() => run('tormie_notes_read', ref(original), { scope }), { status: 404 });
  assert.equal(run('tormie_notes_search', { query: 'Agent' }, { scope }).items.length, 0);
});

test('exact reads preserve codepoint offsets, source hashes and derived coordinate', t => {
  const { add, run } = fixture(t);
  const original = add('A😀中éZ');
  const first = run('tormie_notes_read', { ...ref(original), offset: 1, length: 3 });
  assert.equal(first.text, '😀中e');
  assert.deepEqual(first.range_codepoints, [1, 4]);
  assert.equal(first.total_codepoints, 6);
  assert.equal(first.next_offset, 4);
  assert.equal(first.text_truncated, true);
  const last = run('tormie_notes_read', { ...ref(original), offset: first.next_offset, length: 20 });
  assert.equal(last.text, '́Z');
  assert.equal(last.next_offset, null);
  const transcript = add('Synthetic derived words.', { kind: 'audio', meta: { text_layer: 'derived_transcript', transcript: { derived: true } } });
  assert.equal(run('tormie_notes_read', ref(transcript)).coordinate, 'derived_transcript');
});

test('exact card reads reuse the owned revision selected for validation', t => {
  const { store, user, add, run } = fixture(t);
  const original = add('第一版原文。🧪');
  store.updateRecord(user.id, original.id, { text: 'Second version.', expected_version: 1 }, 'later');
  const prepare = store.db.prepare.bind(store.db);
  let snapshotReads = 0;
  store.db.prepare = sql => {
    const statement = prepare(sql);
    if (/^SELECT snapshot,\s*hash FROM revisions\b/u.test(sql)) {
      const get = statement.get.bind(statement);
      statement.get = (...args) => { snapshotReads++; return get(...args); };
    }
    return statement;
  };
  const scope = { kind: 'selected', refs: [ref(original)] };
  const read = run('tormie_notes_read', ref(original), { scope });
  assert.equal(read.text, original.text);
  assert.equal(read.ref.version, 1);
  assert.equal(snapshotReads, 1);
});

test('literal filters handle normalized multilingual terms, metacharacters and historical tags', t => {
  const { store, user, add, run } = fixture(t);
  const own = add('ＡＧＥＮＴ café 100%_ permission 原文', { tags: ['#Research/Agent'], kind: 'text' });
  add('agent cafe 100xxxx permission', { tags: ['#Researcher'], kind: 'text' });
  add('agent café 100%_ permission', { tags: ['#Research/Agent'], kind: 'audio' });
  const query = { query: 'agent CAFÉ 100%_', filters: { tags: ['#Research'], kinds: ['text'] } };
  assert.deepEqual(run('tormie_notes_search', query).items.map(item => item.ref.record_id), [own.id]);
  store.updateRecord(user.id, own.id, { text: 'Rewritten unrelated.', tags: ['#Elsewhere'], expected_version: 1 }, 'tag-edit');
  assert.equal(run('tormie_notes_search', query).items.length, 0);
  assert.equal(run('tormie_notes_search', query, { scope: { kind: 'selected', refs: [ref(own)] } }).items[0].ref.version, 1);
  assert.throws(() => run('tormie_notes_search', { filters: { captured_at: { gte: 'nonsense' } } }), { code: 'invalid_card_filter' });
});

test('calendar dates resolve DST half-open boundaries without confusing mentioned dates', t => {
  const { add, run } = fixture(t);
  add('Synthetic before.', { captured_at: '2026-03-08T04:59:59.999Z' });
  const start = add('Synthetic Agent at local start.', { captured_at: '2026-03-08T05:00:00.000Z' });
  const end = add('Synthetic Agent just before next midnight.', { captured_at: '2026-03-09T03:59:59.999Z' });
  add('Mentioned 2026-03-08 but captured outside.', { captured_at: '2026-03-09T04:00:00.000Z' });
  const found = run('tormie_notes_on_date', { date: '2026-03-08', timezone: 'America/New_York' });
  assert.deepEqual(found.items.map(item => item.ref.record_id), [end.id, start.id]);
  assert.deepEqual(found.resolved_bounds, { field: 'captured_at', timezone: 'America/New_York', gte: '2026-03-08T05:00:00.000Z', lt: '2026-03-09T04:00:00.000Z' });
  const fall = run('tormie_notes_on_date', { date: '2026-11-01', timezone: 'America/New_York' });
  assert.equal(fall.resolved_bounds.gte, '2026-11-01T04:00:00.000Z');
  assert.equal(fall.resolved_bounds.lt, '2026-11-02T05:00:00.000Z');
  assert.throws(() => run('tormie_notes_on_date', { date: '2026-02-30', timezone: 'UTC' }), { code: 'invalid_card_date' });
  assert.throws(() => run('tormie_notes_on_date', { date: '2026-03-08', timezone: 'Mars/Base' }), { code: 'invalid_card_timezone' });
  assert.throws(() => run('tormie_notes_on_date', { date: '2026-03-08', field: 'mentioned_at' }), { code: 'invalid_card_filter' });
});

test('structural paging keeps the cursor after the last returned card', t => {
  const { add, run, other, tools } = fixture(t);
  const records = Array.from({ length: 7 }, (_, index) => add(`Synthetic Agent ${index} ` + '😀 permission '.repeat(60), { captured_at: `2026-11-0${index + 1}T00:00:00.000Z` }));
  const seen = [];
  let cursor = null;
  do {
    const found = run('tormie_notes_search', { query: 'Agent', limit: 20, cursor }, { budget: 1300 });
    assert.ok(size(found) <= 1300);
    assert.ok(found.items.length > 0);
    seen.push(...found.items.map(item => item.ref.record_id));
    cursor = found.next_cursor;
    if (cursor) assert.throws(() => tools.execute(other.id, 'tormie_notes_search', { query: 'Agent', cursor }, { scope: library, budget: 1300 }), { code: 'invalid_card_cursor' });
  } while (cursor);
  assert.deepEqual(seen, records.toReversed().map(record => record.id));
  const before = run('tormie_notes_search', { query: 'Agent', limit: 1 });
  add('Another synthetic card.');
  assert.throws(() => run('tormie_notes_search', { query: 'Agent', cursor: before.next_cursor }), { code: 'invalid_card_cursor' });
  const read = run('tormie_notes_read', { ...ref(records[0]), length: 10000 }, { budget: 750 });
  assert.ok(size(read) <= 750);
  assert.equal([...records[0].text].slice(...read.range_codepoints).join(''), read.text);
});

test('literal terms return inspectable exact spans without invented synonyms', t => {
  const { add, run } = fixture(t);
  const original = add('😀Agent approval. Agent context. 权限审查');
  const result = run('tormie_notes_terms', { refs: [ref(original)], max_terms: 5 });
  assert.equal(result.method, 'literal_unicode_words');
  const term = result.terms.find(term => term.term === 'Agent');
  assert.ok(term);
  assert.equal(term.occurrences.length, 2);
  assert.deepEqual(term.occurrences[0].range_codepoints, [1, 6]);
  for (const item of result.terms) for (const occurrence of item.occurrences) {
    assert.equal([...original.text].slice(...occurrence.range_codepoints).join(''), item.term);
    assert.equal(occurrence.ref.record_id, original.id);
  }
  assert.equal(JSON.stringify(result).includes('delegating authority'), false);
});

test('related retrieval excludes seeds and exact duplicates while retaining disagreement', t => {
  const { add, run } = fixture(t);
  const seed = add('Synthetic Agent should automatically reply.');
  add(seed.text);
  const opposing = add('Synthetic Agent should not automatically reply.');
  const expansion = add('Synthetic permission review comes first.');
  const found = run('tormie_notes_related', { seeds: [ref(seed)], query: 'Agent', expansions: ['permission'] });
  assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([opposing.id, expansion.id]));
  assert.equal(found.excluded.self, 1);
  assert.equal(found.excluded.duplicates, 1);
  assert.equal(found.items.find(item => item.ref.record_id === opposing.id).preview, opposing.text);
  assert.equal(found.semantic_available, false);
  assert.equal(found.relationships_inferred, false);
  const scoped=run('tormie_notes_related',{seeds:[ref(seed)],query:'Agent',expansions:['permission']},
    {excludedSources:[ref(opposing)]});
  assert.deepEqual(scoped.items.map(item=>item.ref.record_id),[expansion.id]);
});

test('related lookup mechanically segments a frozen Chinese seed and queries the owned index', t => {
  const { add, run, store, user, other } = fixture(t);
  const seed = add('Agent金额审批旧方案：先审批再支付，避免账单风险。');
  const earlier = add('MVP只在转账或支付前要求人工审批，金额计算不用审批。', { captured_at: '2026-01-01T00:00:00Z' });
  add(earlier.text, { captured_at: '2025-01-01T00:00:00Z' });
  add('Agent金额审批与支付，其他账号。', {}, other.id);
  const trashed = add('Agent金额审批与支付，回收站。');
  store.deleteRecord(user.id, trashed.id, 1, 'hide-trashed');
  store.updateRecord(user.id, seed.id, { text: '现在的文字只讨论盆栽。', expected_version: 1 }, 'change-seed-words');
  for (let i = 0; i < 24; i++) add('新近园艺笔记 ' + i);
  assert.ok(!store.listRecords(user.id, { limit: 12 }).records.some(note => note.id === earlier.id));

  const options = { seeds: [ref(seed)], sort: 'relevance', limit: 6 };
  const pending = run('tormie_notes_related', options);
  flushNoteIndex(store, user.id);
  const indexed = run('tormie_notes_related', options);
  assert.deepEqual(pending.items.map(item => item.ref), indexed.items.map(item => item.ref));
  assert.deepEqual(indexed.items.map(item => [item.ref.record_id, item.ref.version]), [[earlier.id, 1]]);
  assert.ok(indexed.coverage.indexed_revisions > 0);
  assert.ok(indexed.items[0].matched_terms.includes('审批'));
});

test('automatic related seeds discount weak overlap while explicitly requested wording stays searchable',t=>{
  const {add,run}=fixture(t);
  const seed=add('隐私保护感觉变得更重要了');
  const old=add('十年前的通讯录泄露了隐私。',{captured_at:'2015-01-01T00:00:00Z'});
  const incidental=add('感觉保暖裤穿起来很暖和。');
  const args={seeds:[ref(seed)]};
  const ids=options=>run('tormie_notes_related',options).items.map(i=>i.ref.record_id);
  assert.deepEqual(ids(args),[old.id]);
  assert.deepEqual(ids({...args,query:'感觉'}),[incidental.id]);
});

test('implicit clues use authorized document frequency, including older vocabulary and stable paging',t=>{
  const {add,run,other}=fixture(t);
  const seed=add('directory pseudonym');
  const old=add('school pseudonym',{captured_at:'2011-10-02T00:00:00Z'});
  for(let n=0;n<8;n++){
    add('directory '+n,{captured_at:'2026-02-01T00:00:00Z'});
    add('pseudonym '+n,{},other.id);
  }
  const args={seeds:[ref(seed)],limit:1};
  const first=run('tormie_notes_related',args);
  assert.equal(first.items[0].ref.record_id,old.id);
  assert.ok(first.next_cursor);
  assert.notEqual(run('tormie_notes_related',{...args,cursor:first.next_cursor}).items[0].ref.record_id,old.id);
  assert.notEqual(run('tormie_notes_related',{...args,sort:'captured_desc'}).items[0].ref.record_id,old.id);
});

test('related indexed OR retains the unindexed fallback for a short explicitly supplied term', t => {
  const { add, run, store, user } = fixture(t);
  const seed = add('Synthetic approval preferences.');
  const onlyShort = add('A 合同 condition.');
  const onlyLong = add('An approval policy.');
  flushNoteIndex(store, user.id);
  const related = run('tormie_notes_related', { seeds: [ref(seed)], query: '合 approval' });
  assert.deepEqual(new Set(related.items.map(item => item.ref.record_id)), new Set([onlyShort.id, onlyLong.id]));
  assert.equal(related.coverage.indexed_revisions, 0);
});

test('related seed matching includes short Chinese word parts and gives a second seed term budget', t => {
  const { add, run } = fixture(t);
  const first = add('alpha beta gamma delta epsilon zeta theta iota', { tags: ['#one', '#two', '#three'] });
  const second = add('支付审批');
  const part = add('支付进度已更新。');
  const otherPart = add('审批流程有待检查。');
  const related = run('tormie_notes_related', { seeds: [ref(first), ref(second)], sort: 'relevance' });
  assert.deepEqual(new Set(related.items.map(item => item.ref.record_id)), new Set([part.id, otherPart.id]));
});

test('temporary groups reject invented membership and preserve duplicates and unassigned refs', t => {
  const { add, run, store } = fixture(t);
  const first = add('Synthetic supporting source.');
  const second = add('Synthetic opposing source.');
  const third = add('Synthetic other source.');
  const before = store.db.prepare('SELECT count(*) AS count FROM changes').get().count;
  const result = run('tormie_groups_preview', { candidates: [ref(first), ref(second), ref(third), ref(first)], groups: [{ title: 'Agent interpretation', members: [ref(first), ref(second)], rationale: 'Opposing statements on one topic.' }] });
  assert.equal(result.temporary, true);
  assert.equal(result.groups[0].inferred, true);
  assert.deepEqual(result.unassigned.map(item => item.record_id), [third.id]);
  assert.equal(result.duplicates.length, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM changes').get().count, before);
  assert.throws(() => run('tormie_groups_preview', { candidates: [ref(first)], groups: [{ title: 'Bad', members: [ref(second)] }] }), { code: 'invalid_card_group' });
});

test('context prioritizes pins and reports exact inspected coverage within its serialized budget', t => {
  const { add, run } = fixture(t);
  const first = add('Synthetic automatically reply. ' + '😀 source '.repeat(100), { captured_at: '2026-11-01T00:00:00Z' });
  const opposing = add('Synthetic do not automatically reply. ' + 'contrary source '.repeat(100), { captured_at: '2026-11-09T00:00:00Z' });
  const other = add('Synthetic remaining evidence.');
  const result = run('tormie_context_build', { task: 'Compare the disagreement', refs: [ref(first), ref(opposing), ref(other)], pinned_refs: [ref(opposing)] }, { budget: 1600 });
  assert.ok(size(result) <= 1600);
  assert.equal(result.byte_usage, size(result));
  assert.equal(result.evidence[0].ref.record_id, opposing.id);
  assert.equal(result.coverage.requested, 3);
  assert.equal(result.coverage.included, result.evidence.length);
  assert.equal(result.coverage.omitted, 3 - result.evidence.length);
  assert.equal(result.truncated, true);
  for (const item of result.evidence) {
    const original = item.ref.record_id === opposing.id ? opposing : item.ref.record_id === first.id ? first : other;
    assert.equal([...original.text].slice(...item.range_codepoints).join(''), item.preview);
  }
});

test('context and terms revalidate frozen references after deletion or missing revision', t => {
  const { add, run, store } = fixture(t);
  const original = add('Synthetic immutable evidence.');
  const exact = run('tormie_notes_read', ref(original)).ref;
  store.db.prepare('DELETE FROM revisions WHERE record_id=? AND version=1').run(original.id);
  assert.throws(() => run('tormie_context_build', { refs: [exact] }), { code: 'source_version_missing' });
  assert.throws(() => run('tormie_notes_terms', { refs: [exact] }), { code: 'source_version_missing' });
});

test('collection saves require derivative authority and human review separate from source scope', t => {
  const { add, run, store, user } = fixture(t);
  const original = add('Synthetic collection evidence.');
  const args = { title: 'Synthetic topic', reviewed: true, expected_revision: 0, draft: { refs: [ref(original)] } };
  assert.throws(() => run('tormie_collection_save', args, { key: 'save-one' }), { code: 'collection_save_forbidden' });
  const scope = { kind: 'selected', refs: [ref(original)], allowCollectionSave: true };
  assert.throws(() => run('tormie_collection_save', { ...args, reviewed: false }, { scope, key: 'save-one' }), { code: 'collection_review_required' });
  const first = run('tormie_collection_save', args, { scope, key: 'save-one' });
  const again = run('tormie_collection_save', args, { scope, key: 'save-one' });
  assert.equal(first.collection.id, again.collection.id);
  assert.equal(first.collection.revision, 1);
  assert.equal(first.collection.derived, true);
  assert.equal(store.getRecord(user.id, original.id).record.text, original.text);
  assert.throws(() => run('tormie_collection_save', { ...args, title: 'Changed' }, { scope, key: 'save-one' }), { code: 'idempotency_mismatch' });
  const next = run('tormie_collection_save', { ...args, collection_id: first.collection.id, expected_revision: 1 }, { scope, key: 'save-two' });
  assert.equal(next.collection.revision, 2);
  assert.throws(() => run('tormie_collection_save', { ...args, collection_id: first.collection.id, expected_revision: 1 }, { scope, key: 'save-three' }), { code: 'collection_revision_conflict' });
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run('2026-11-10T00:00:00Z', original.id);
  assert.throws(() => run('tormie_collection_save', args, { scope, key: 'save-one' }), { status: 404 });
});

test('all source-taking tools reject another owner before returning derived metadata', t => {
  const { add, run, other } = fixture(t);
  const alien = add('Synthetic other account content.', {}, other.id);
  for (const [name, args] of [
    ['tormie_notes_terms', { refs: [ref(alien)] }],
    ['tormie_notes_related', { seeds: [ref(alien)] }],
    ['tormie_groups_preview', { candidates: [ref(alien)], groups: [] }],
    ['tormie_context_build', { refs: [ref(alien)] }],
    ['tormie_collection_save', { title: 'Synthetic', draft: { refs: [ref(alien)] }, reviewed: true, expected_revision: 0 }]
  ]) assert.throws(() => run(name, args, { scope: { kind: 'library', allowCollectionSave: true }, key: name }), { status: 404 });
});

test('trusted save authority is accepted separately while model arguments cannot grant it', t => {
  const { add, run } = fixture(t);
  const original = add('Synthetic reviewed collection.');
  const args = { title: 'Synthetic topic', draft: { refs: [ref(original)] }, reviewed: true, expected_revision: 0, allowCollectionSave: true };
  assert.throws(() => run('tormie_collection_save', args, { key: 'save-model-flag' }), { code: 'collection_save_forbidden' });
  const saved = run('tormie_collection_save', args, { allowCollectionSave: true, key: 'save-human-authority' });
  assert.equal(saved.collection.source_count, 1);
});

test('tag navigation accepts unprefixed metadata paths consistently with the existing Store', t => {
  const { add, run } = fixture(t);
  const original = add('Synthetic original.', { tags: ['Research/Agent'] });
  const found = run('tormie_notes_search', { filters: { tags: ['#Research'] } });
  assert.deepEqual(found.items.map(item => item.ref.record_id), [original.id]);
});

test('complete short context with groups reports complete coverage and exact bytes', t => {
  const { add, run } = fixture(t);
  const original = add('Synthetic original.');
  const result = run('tormie_context_build', { refs: [ref(original)], groups: [{ title: 'Synthetic interpretation', members: [ref(original)] }] });
  assert.equal(result.truncated, false);
  assert.equal(result.omitted_groups, 0);
  assert.equal(result.byte_usage, size(result));
  assert.equal(result.groups[0].members[0].record_id, original.id);
});

test('malformed collection evidence fails as a bounded client error before any write', t => {
  const { add, run, store } = fixture(t);
  const original = add('Synthetic original.');
  const before = store.db.prepare('SELECT count(*) AS count FROM card_collections').get().count;
  assert.throws(() => run('tormie_collection_save', { title: 'Synthetic', draft: { refs: [ref(original)], evidence: 'invented' }, reviewed: true, expected_revision: 0 }, { allowCollectionSave: true, key: 'bad-evidence' }), { code: 'invalid_card_arguments' });
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM card_collections').get().count, before);
});

test('cursor identity freezes Agent policy and exact filters while bounding every tool result', t => {
  const { add, run } = fixture(t);
  const originals = Array.from({ length: 4 }, (_, index) => add(`Synthetic Agent ${index} ` + '😀 permission '.repeat(40)));
  const scope = { kind: 'library', agent_id: 'synthetic-agent', policy_generation: 1 };
  const found = run('tormie_notes_search', { query: 'Agent', limit: 1 }, { scope });
  assert.ok(found.next_cursor);
  assert.throws(() => run('tormie_notes_search', { query: 'Agent', cursor: found.next_cursor }, { scope: { ...scope, policy_generation: 2 } }), { code: 'invalid_card_cursor' });
  assert.throws(() => run('tormie_notes_search', { query: 'permission', cursor: found.next_cursor }, { scope }), { code: 'invalid_card_cursor' });
  const cases = [
    ['tormie_notes_on_date', { date: new Date().toISOString().slice(0, 10), timezone: 'UTC' }],
    ['tormie_notes_terms', { refs: originals.map(ref), max_terms: 20 }],
    ['tormie_notes_related', { seeds: [ref(originals[0])], query: 'Agent' }],
    ['tormie_groups_preview', { candidates: originals.map(ref), groups: [{ title: 'Synthetic grouping', members: originals.map(ref), rationale: 'Synthetic rationale. '.repeat(30) }] }],
    ['tormie_context_build', { refs: originals.map(ref) }]
  ];
  for (const [name, args] of cases) assert.ok(size(run(name, args, { budget: 1300 })) <= 1300, name);
});

test('calendar wrappers query explicit creation and modification fields from exact revisions', t => {
  const { add, run } = fixture(t);
  const oldCapture = add('Synthetic captured long ago.', { captured_at: '2001-01-01T00:00:00Z' });
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(run('tormie_notes_on_date', { date: today, field: 'captured_at' }).items.length, 0);
  assert.deepEqual(run('tormie_notes_on_date', { date: today, field: 'created_at' }).items.map(item => item.ref.record_id), [oldCapture.id]);
  assert.equal(run('tormie_notes_on_date', { date: today, field: 'updated_at' }).resolved_bounds.field, 'updated_at');
  assert.throws(() => run('tormie_notes_on_date', { date: today, timezone: '+08:00' }), { code: 'invalid_card_timezone' });
});

test('group shrinking labels omitted rationales rather than claiming a complete preview', t => {
  const { add, run } = fixture(t);
  const original = add('Synthetic original.');
  const result = run('tormie_groups_preview', { candidates: [ref(original)], groups: [{ title: 'Synthetic grouping', members: [ref(original)], rationale: 'Synthetic rationale. '.repeat(30) }] }, { budget: 650 });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].rationale, '');
  assert.equal(result.truncated, true);
  assert.equal(result.omitted_rationales, 1);
});

test('saving a group preview freezes both grouped and unassigned members without rewriting originals', t => {
  const { add, run, store, user } = fixture(t);
  const grouped = add('Synthetic grouped.'), unassigned = add('Synthetic unassigned.');
  const draft = run('tormie_groups_preview', { candidates: [ref(grouped), ref(unassigned)], groups: [{ title: 'Synthetic interpretation', members: [ref(grouped)] }] });
  const result = run('tormie_collection_save', { title: 'Synthetic reviewed preview', draft, reviewed: true, expected_revision: 0 }, { allowCollectionSave: true, key: 'save-preview' });
  assert.equal(result.collection.source_count, 2);
  const saved = JSON.parse(store.db.prepare('SELECT snapshot FROM card_collection_revisions WHERE collection_id=? AND user_id=?').get(result.collection.id, user.id).snapshot);
  assert.deepEqual(new Set(saved.draft.refs.map(item => item.record_id)), new Set([grouped.id, unassigned.id]));
});

test('collection evidence rejects fabricated quotes and stale hashes without saving', t => {
  const { add, run, store } = fixture(t);
  const original = add('Synthetic exact quote.');
  for (const evidence of [
    { ref: ref(original), preview: 'Fabricated', range_codepoints: [0, 10] },
    { ref: { ...ref(original), source_hash: 'forged' }, preview: 'Synthetic', range_codepoints: [0, 9] }
  ]) assert.throws(() => run('tormie_collection_save', { title: 'Synthetic', draft: { refs: [ref(original)], evidence: [evidence] }, reviewed: true, expected_revision: 0 }, { allowCollectionSave: true, key: 'forged-evidence' }), error => ['invalid_source_quote', 'source_hash_mismatch'].includes(error.code));
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM card_collections').get().count, 0);
});

test('literal tag queries match tag content rather than serialized JSON punctuation', t => {
  const { add, run } = fixture(t);
  const original = add('Synthetic tag source.', { tags: ['Research'] });
  assert.equal(run('tormie_notes_search', { query: '"Research"', mode: 'literal' }).items.length, 0);
  assert.deepEqual(run('tormie_notes_search', { query: 'Research' }).items.map(item => item.ref.record_id), [original.id]);
});

test('paging a selection containing several versions of one card never skips a frozen revision',t=>{
 const {store,user,add,run}=fixture(t);const first=add('Synthetic Agent first version.');
 const second=store.updateRecord(user.id,first.id,{text:'Synthetic Agent second version.',expected_version:1},'cursor-version-edit');
 const scope={kind:'selected',refs:[ref(first),ref(second)]};
 const page1=run('tormie_notes_search',{query:'Agent',limit:1},{scope});
 const page2=run('tormie_notes_search',{query:'Agent',limit:1,cursor:page1.next_cursor},{scope});
 assert.equal(page1.items.length,1);assert.equal(page2.items.length,1);assert.equal(page2.next_cursor,null);
 assert.deepEqual(new Set([...page1.items,...page2.items].map(x=>x.ref.version)),new Set([1,2]));
});

test('version comparison returns exact change spans and requires both selected versions',t=>{
 const {store,user,add,run}=fixture(t);
 const original=add('🙂 Delivery Thursday. Rest stays.');
 const updated=store.updateRecord(user.id,original.id,{expected_version:1,text:'🙂 Delivery Friday. Rest stays.'},'compare-edit');
 const args={before:ref(original),after:{record_id:original.id,version:2}};
 const result=run('tormie_notes_compare_versions',args);
 assert.deepEqual(result.sources.map(source=>source.version),[1,updated.version]);
 assert.deepEqual(result.before_span,{offset:11,length:5,preview:'Thurs',truncated:false});
 assert.deepEqual(result.after_span,{offset:11,length:3,preview:'Fri',truncated:false});
 assert.throws(()=>run('tormie_notes_compare_versions',args,{scope:{kind:'selected',refs:[ref(original)]}}),
  {code:'card_out_of_scope'});
});

test('legacy iOS search ranks the exact layer and respects a selected coordinate', t => {
  const { add, run } = fixture(t);
  const note = add('roses', { kind: 'audio', meta: { source: 'ios', transcript: { derived: true, text: 'tulips' } } });
  const search = (query, scope = library) => run('tormie_notes_search', { query, mode: 'literal' }, { scope }).items;
  assert.equal(search('tulips')[0]?.ref.coordinate, 'derived_transcript');
  assert.equal(search('roses')[0]?.ref.coordinate, 'original_text');
  for (const [coordinate, allowed, denied, other] of [
    ['derived_transcript', 'tulips', 'roses', 'original_text'],
    ['original_text', 'roses', 'tulips', 'derived_transcript']
  ]) {
    const scope = { kind: 'selected', refs: [{ ...ref(note), coordinate }] };
    assert.deepEqual(search(denied, scope), []);
    assert.equal(search(allowed, scope)[0]?.preview, allowed);
    assert.equal(run('tormie_notes_read', ref(note), { scope }).text, allowed);
    assert.throws(() => run('tormie_notes_read', { ...ref(note), coordinate: other }, { scope }), { code: 'card_out_of_scope' });
  }
});

test('read-authorized search preserves full layers and exact nonoverlapping edge windows',t=>{
  const {add,run}=fixture(t);
  const middle='🛶水边散步。'.repeat(2200);
  const hit='通讯录';
  for(const text of [hit+middle,'开头'+middle+hit+middle+'最终修正',middle+hit]){
    const note=add(text);
    const args={query:hit,limit:1};
    const scope={kind:'selected',refs:[ref(note)]};
    const result=run('tormie_notes_search',args,{scope,budget:16000,inlineSearch:true});
    assert.ok(size(result)<=16000);
    const item=result.items[0],chars=[...text];
    assert.equal(item.total_codepoints,chars.length);
    assert.ok(item.text_truncated && !item.exact_text);
    assert.ok(item.preview.includes(hit));
    assert.ok(run('tormie_notes_read',item.read_args,{scope}).text.includes(hit));
    const parts=[item.opening,{text:item.preview,range_codepoints:item.range_codepoints},item.ending].filter(Boolean);
    assert.equal(parts[0].range_codepoints[0],0);
    assert.equal(parts.at(-1).range_codepoints[1],chars.length);
    const gaps=[];
    for(const [i,part] of parts.entries()){
      const [a,b]=part.range_codepoints;
      assert.equal(part.text,chars.slice(a,b).join(''));
      if(i){
        const last=parts[i-1].range_codepoints[1];
        assert.ok(last<a);
        gaps.push([last,a]);
      }
    }
    assert.deepEqual(item.unread_ranges,gaps);
  }
});

test('search shares space across mixed lengths and keeps the matching revision and transcript separate',t=>{
  const {add,run}=fixture(t);
  const long=add('开头'+'很长。'.repeat(4000)+'通讯录'+'继续。'.repeat(4000)+'结尾');
  const text='📖'.repeat(850)+'通讯录最后有更新。';
  const short=add('不相关的书面标题',{meta:{transcript:{derived:true,text}}});
  const response=run('tormie_notes_search',{query:'通讯录'},{budget:18000,inlineSearch:true});
  const item=response.items.find(i=>i.ref.record_id===short.id);
  assert.equal(item.ref.coordinate,'derived_transcript');
  assert.deepEqual(item.range_codepoints,[0,[...text].length]);
  assert.equal(item.preview,text);
  assert.equal(item.exact_text,true);
  assert.ok(!JSON.stringify(item).includes('书面标题'));
  const split=response.items.find(i=>i.ref.record_id===long.id);
  assert.ok(split.opening.text.startsWith('开头') && split.ending.text.endsWith('结尾'));
  assert.ok(size(response)<=18000);
});

test('saved derived collections are searchable, readable and hide unavailable sources', t => {
  const { store, user, other, tools, add, run } = fixture(t);
  const firstText='Synthetic camping checklist: tent and stove.';
  const secondText='Synthetic camping food: noodles and tea.';
  const first=add(firstText), second=add(secondText);
  const evidence=(record,text)=>({ref:ref(record),preview:text,range_codepoints:[0,[...text].length]});
  const draft={task:'整理周末露营装备清单',refs:[ref(first),ref(second)],
    groups:[{title:'露营装备',members:[ref(first)],rationale:'帐篷和炉具'}],
    evidence:[evidence(first,firstText),evidence(second,secondText)]};
  const saved=run('tormie_collection_save',{title:'周末露营合集',draft,reviewed:true,expected_revision:0},{allowCollectionSave:true,key:'saved-collections-save'});
  const id=saved.collection.id;
  const byTitle=run('tormie_saved_collections_search',{query:'露营'});
  assert.equal(byTitle.total,1);
  assert.equal(byTitle.items[0].collection_id,id);
  assert.equal(byTitle.items[0].source_count,2);
  assert.equal(run('tormie_saved_collections_search',{query:'炉具'}).items[0].collection_id,id);
  assert.equal(run('tormie_saved_collections_search',{query:'不存在关键词'}).total,0);
  const read=run('tormie_saved_collections_read',{collection_id:id});
  assert.equal(read.collection.id,id);
  assert.equal(read.task,'整理周末露营装备清单');
  assert.equal(read.sources.length,2);
  assert.equal(read.groups[0].title,'露营装备');
  assert.equal(read.evidence.length,2);
  assert.equal(read.sources_changed,false);
  assert.equal(byTitle.items[0].sources_changed,false);
  store.updateRecord(user.id,first.id,{expected_version:first.version,text:'Synthetic camping checklist updated: tent, stove and lantern.'},'saved-source-edit');
  const changed=run('tormie_saved_collections_read',{collection_id:id});
  assert.equal(changed.sources_changed,true);
  assert.equal(changed.changed_source_count,1);
  assert.equal(changed.evidence.length,2);
  assert.equal(changed.evidence[0].preview,firstText);
  const changedSearch=run('tormie_saved_collections_search',{query:'露营'}).items[0];
  assert.equal(changedSearch.sources_changed,true);
  assert.equal(changedSearch.changed_source_count,1);
  const page=run('tormie_saved_collections_read',{collection_id:id,limit:1});
  assert.equal(page.evidence.length,1);
  assert.equal(page.next_evidence_offset,1);
  const next=run('tormie_saved_collections_read',{collection_id:id,limit:1,evidence_offset:page.next_evidence_offset});
  assert.equal(next.evidence[0].ref.record_id,second.id);
  assert.throws(()=>tools.execute(user.id,'tormie_saved_collections_read',{collection_id:id},{scope:{kind:'selected',refs:[ref(first)]}}),{status:404});
  const partial=tools.execute(user.id,'tormie_saved_collections_read',{collection_id:id},{scope:{kind:'selected',refs:[ref(first),ref(second)]}});
  assert.equal(partial.collection.id,id);
  assert.throws(()=>tools.execute(other.id,'tormie_saved_collections_read',{collection_id:id},{scope:library}),{status:404});
  assert.equal(tools.execute(other.id,'tormie_saved_collections_search',{query:'露营'},{scope:library}).total,0);
  store.deleteRecord(user.id,second.id,{},'saved-source-delete');
  assert.equal(run('tormie_saved_collections_search',{query:'露营'}).total,0);
  assert.throws(()=>run('tormie_saved_collections_read',{collection_id:id}),{status:404});
});

test('saved collection search falls back to local concepts when literal and alias queries are empty', t => {
  const { add, run } = fixture(t);
  const source=add('Synthetic travel packing note.');
  const draft={task:'出行装备整理',refs:[ref(source)],groups:[],evidence:[]};
  const saved=run('tormie_collection_save',{title:'出行清单',draft,reviewed:true,expected_revision:0},{allowCollectionSave:true,key:'concept-collection'});
  const found=run('tormie_saved_collections_search',{query:'trip 装备'});
  assert.equal(found.items[0].collection_id,saved.collection.id);
  assert.equal(found.items[0].match_kind,'concept');
  assert.equal(run('tormie_saved_collections_search',{query:'trip 咖啡'}).total,0);
});

test('mixed media and content queries require the media kind and match the remaining clue', t => {
  const { add, run } = fixture(t);
  const audio=add('随手记',{kind:'audio',meta:{text_layer:'original_text',transcript:{text:'早上买咖啡，收据放在桌上。',derived:true,provider:'doubao'}}});
  const image=add('收据归档',{kind:'image'});
  const text=add('咖啡清单',{});
  const voice=run('tormie_notes_search',{query:'语音 咖啡',mode:'auto'});
  assert.ok(voice.items.some(item=>item.ref.record_id===audio.id));
  assert.equal(voice.items.some(item=>item.ref.record_id===text.id),false);
  assert.equal(voice.query_info.media_filter,'audio');
  const photo=run('tormie_notes_search',{query:'照片 收据',mode:'auto'});
  assert.deepEqual(photo.items.map(item=>item.ref.record_id),[image.id]);
  const cross=run('tormie_notes_search',{query:'语音 收据',mode:'auto'});
  assert.ok(cross.items.some(item=>item.ref.record_id===audio.id));
  assert.equal(cross.items.some(item=>item.ref.record_id===image.id),false);
  assert.equal(run('tormie_notes_search',{query:'语音 咖啡 不存在的词',mode:'auto'}).items.length,0);
  assert.equal(run('tormie_notes_search',{query:'语音 咖啡',mode:'literal'}).items.length,0);
  const pure=run('tormie_notes_search',{query:'语音',mode:'auto'});
  assert.ok(pure.items.some(item=>item.ref.record_id===audio.id));
  assert.equal(pure.items.some(item=>item.ref.record_id===text.id),false);
});

test('default auto search falls back to local concepts only after literal results are empty', t => {
  const { add, run } = fixture(t);
  const first=add('最近晚上总是失眠，凌晨三点还睡不着。');
  const second=add('连续几天睡不好，白天没精神。');
  const auto=run('tormie_notes_search',{query:'翻来覆去睡不着',limit:1});
  assert.equal(auto.fallback_from,'auto');
  assert.equal(auto.effective_mode,'hybrid');
  assert.equal(auto.items[0].match_kind,'concept');
  assert.ok(auto.next_cursor);
  const next=run('tormie_notes_search',{query:'翻来覆去睡不着',limit:1,cursor:auto.next_cursor});
  assert.ok(next.items.length);
  assert.notEqual(next.items[0].ref.record_id,auto.items[0].ref.record_id);
  assert.deepEqual(new Set([auto.items[0].ref.record_id,next.items[0].ref.record_id]),new Set([first.id,second.id]));
  assert.equal(run('tormie_notes_search',{query:'翻来覆去睡不着',mode:'literal'}).items.length,0);
  const literal=run('tormie_notes_search',{query:'失眠'});
  assert.equal(literal.fallback_from,undefined);
  assert.equal(literal.effective_mode,'auto');
  assert.ok(literal.items.some(item=>item.ref.record_id===first.id));
});

test('note search matches text attachment content but excludes it when attachments are not in scope', t => {
  const { store, user, tools, add, run } = fixture(t);
  const memo=store.createAsset(user.id,{filename:'memo.txt',mimeType:'text/plain',bytes:Buffer.from('Synthetic 蓝莓 酸奶 备忘录')});
  const note=add('附件归档',{kind:'file',assets:[memo]});
  const found=run('tormie_notes_search',{query:'蓝莓',mode:'auto'});
  const item=found.items.find(entry=>entry.ref.record_id===note.id);
  assert.ok(item);
  assert.equal(item.match_kind,'attachment');
  assert.match(item.attachment_excerpt,/蓝莓/);
  assert.equal(item.attachment_excerpt_truncated,false);
  const excluded=tools.execute(user.id,'tormie_notes_search',{query:'蓝莓'},{scope:{kind:'library',includeAttachments:false}});
  assert.equal(excluded.items.some(entry=>entry.ref.record_id===note.id),false);
});

test('grouped counts use civil dates across DST, include ties, and compose with exact scope and tags',t=>{
  const {add,other,run}=fixture(t);
  const stamps=['2024-03-10T04:58:00Z','2024-03-10T05:00:00Z','2024-03-11T03:59:59Z','2024-03-11T04:00:00Z','2024-03-11T05:00:00Z'];
  const rows=stamps.map((captured_at,i)=>add('Synthetic '+i,{captured_at,tags:['#Trips/East']}));
  add('Other account',{captured_at:stamps[1],tags:['#Trips']},other.id);
  add('No matching tag',{captured_at:stamps[0]});
  const stats=(args={},opts={})=>run('tormie_notes_stats',{filters:{tags:['#Trips']},...args},{contextTimeZone:'America/New_York',...opts});
  const ranked=stats({group_by:'day',top:1});
  assert.equal(ranked.count,5);
  assert.equal(ranked.total_groups,3);
  assert.equal(ranked.selected_groups,2);
  assert.equal(ranked.timezone,'America/New_York');
  assert.deepEqual(ranked.groups,[{key:'2024-03-10',count:2},{key:'2024-03-11',count:2}]);
  assert.equal(stats({group_by:'day',top:1,include_ties:false}).groups.length,1);
  assert.deepEqual(stats({group_by:'weekday',order_by:'count_asc',top:1}).groups,[{key:'6',count:1}]);
  assert.deepEqual(stats({group_by:'week',order_by:'key_asc'}).groups,[{key:'2024-03-04',count:3},{key:'2024-03-11',count:2}]);
  assert.deepEqual(stats({group_by:'quarter'},{scope:{kind:'selected',refs:rows.slice(0,3).map(ref)},excludedSources:[ref(rows[1])]}).groups,[{key:'2024-Q1',count:2}]);
  assert.equal(stats({group_by:'month',timezone:'UTC'}).groups[0].key,'2024-03');
  assert.equal(stats({group_by:'year',field:'created_at'}).count,5);
  assert.deepEqual(stats({group_by:'kind'}).groups,[{key:'text',count:5}]);
  assert.equal(stats().count,5);
  assert.equal(stats().groups,undefined);
  assert.equal(JSON.stringify(ranked).includes('Synthetic'),false);
  for(const args of [{top:1},{group_by:'bad'},{group_by:'day',field:'unsupported'},{group_by:'day',top:0},
    {group_by:'day',order_by:'bad'},{group_by:'day',timezone:'UTC',filters:{timezone:'Asia/Tokyo'}}])
    assert.throws(()=>stats(args),error=>error.code.startsWith('invalid_card_'));
});

test('rank pages preserve all tied groups, enforce the byte budget and detect changed aggregates',t=>{
  const {add,run}=fixture(t);
  for(let i=1;i<=28;i++)add('Synthetic '+i,{captured_at:new Date(Date.UTC(2024,1,i)).toISOString()});
  const page=args=>run('tormie_notes_stats',{group_by:'day',top:1,...args},{budget:620});
  const first=page({});
  assert.ok(first.next_offset>0);
  const groups=[];
  for(let result=first;result;){
    assert.ok(size(result)<=620);
    groups.push(...result.groups);
    result=result.next_offset===null?null:page({offset:result.next_offset,revision:result.revision});
  }
  assert.equal(new Set(groups.map(g=>g.key)).size,28);
  assert.equal(groups.length,28);
  add('Synthetic change',{captured_at:'2024-02-08T12:00:00Z'});
  assert.throws(()=>page({offset:first.next_offset,revision:first.revision}),{code:'stats_revision_changed'});
});

test('media filters test actual attachments in mixed notes, preserve grants and work with calendar ranges',t=>{
  const {store,user,run,add}=fixture(t);
  const image=store.createAsset(user.id,{filename:'sample.png',mimeType:'image/png',bytes:Buffer.from('synthetic')});
  const doc=store.createAsset(user.id,{filename:'doc.txt',mimeType:'text/plain',bytes:Buffer.from('synthetic docs')});
  const captured_at='2024-02-29T16:01:00Z';
  const note=add('Synthetic coast',{captured_at,kind:'text',assets:[image,doc]});
  add('No attachment',{captured_at,kind:'text'});
  add('Other attachment',{captured_at,kind:'file',assets:[doc]});
  const filters={media:'image',kinds:['text']};
  const query={date:'2024-03-01',timezone:'Asia/Shanghai',filters};
  assert.deepEqual(run('tormie_notes_on_date',query).items.map(i=>i.ref.record_id),[note.id]);
  assert.equal(run('tormie_notes_on_date',{...query,timezone:'UTC'}).items.length,0);
  assert.equal(run('tormie_notes_search',{query:'coast',filters}).items[0].metadata.attachments_read,false);
  assert.deepEqual(run('tormie_notes_list',{filters}).items.map(i=>i.ref.record_id),[note.id]);
  assert.deepEqual(run('tormie_notes_stats',{group_by:'kind',filters}).groups,[{key:'text',count:1}]);
  for(const [media,count] of Object.entries({attachment:2,file:2,video:0,audio:0,image:1}))
    assert.equal(run('tormie_notes_stats',{filters:{media}}).count,count);
  for(const name of ['tormie_notes_stats','tormie_notes_search','tormie_notes_list'])
    assert.throws(()=>run(name,{filters},{scope:{...library,includeAttachments:false}}),{code:'invalid_card_filter'});
  assert.throws(()=>run('tormie_notes_stats',{filters:{media:'other'}}),{code:'invalid_card_filter'});
});
