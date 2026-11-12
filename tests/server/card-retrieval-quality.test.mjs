import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools, cardToolDefinitions } from '../../server/card-tools.mjs';
import { z } from 'zod';

const ref = record => ({ record_id: record.id, version: record.version });
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-retrieval-quality-'));
  const store = new Store(directory), user = store.createUser('quality@example.invalid', 'synthetic-password'), other = store.createUser('other-quality@example.invalid', 'synthetic-password');
  const tools = new CardTools(store); let sequence = 0;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { store, user, other, tools,
    add: (text, extra = {}, owner = user.id) => store.createRecord(owner, { text, ...extra }, `quality-${++sequence}`),
    run: (name, args = {}, options = {}) => tools.execute(user.id, name, args, { scope: { kind: 'library' }, ...options }) };
}

test('search shows a late normalized match with exact original offsets and executable read arguments', t => {
  const { add, run } = fixture(t);
  const record = add('😀 Introduction. '.repeat(80) + 'The Ｔｏｒｍｉｅ ﬁle café is relevant.');
  const found = run('tormie_notes_search', { query: 'Tormie file café', mode: 'literal' });
  const item = found.items[0];
  assert.match(item.preview, /Ｔｏｒｍｉｅ ﬁle café/);
  assert.equal([...record.text].slice(...item.range_codepoints).join(''), item.preview);
  assert.equal(item.match_details[0].matched_text, 'Ｔｏｒｍｉｅ');
  for (const match of item.match_details) assert.equal([...record.text].slice(...match.range_codepoints).join(''), match.matched_text);
  const read = run('tormie_notes_read', item.read_args);
  assert.match(read.text, /Ｔｏｒｍｉｅ ﬁle café/);
  assert.equal(read.ref.source_hash, item.ref.source_hash);
});

test('rich reads use frozen metadata, distinguish recorded timezone provenance and keep arbitrary metadata private', t => {
  const f = fixture(t);
  const record = f.add('Synthetic original.', { captured_at: '2001-01-01T01:00:00Z', tags: ['Research/Agent'], kind: 'audio', meta: { source: 'flomo', timezone: 'Asia/Shanghai', timezone_inferred: true, admin_url: 'SYNTHETIC_SECRET', transcript: { text: 'Synthetic derived.', derived: true, provider: 'synthetic-asr' } } });
  f.store.updateRecord(f.user.id, record.id, { text: 'Synthetic newer.', tags: ['Later'], expected_version: 1 }, 'later');
  const read = f.run('tormie_notes_read', ref(record));
  assert.equal(read.metadata.captured_at, '2001-01-01T01:00:00.000Z');
  assert.equal(read.metadata.created_at, record.created_at);
  assert.equal(read.metadata.updated_at, record.updated_at);
  assert.deepEqual(read.metadata.tags, ['Research/Agent']);
  assert.equal(read.metadata.timezone, 'Asia/Shanghai');
  assert.equal(read.metadata.timezone_provenance, 'inferred');
  assert.deepEqual(read.metadata.available_layers, ['original_text', 'derived_transcript']);
  assert.equal(read.metadata.attachments_read, false);
  assert.doesNotMatch(JSON.stringify(read), /SYNTHETIC_SECRET|Later/);
  const only = f.run('tormie_notes_read', { ...ref(record), metadata_only: true });
  assert.equal(only.text, undefined);
  assert.equal(only.metadata.captured_at, read.metadata.captured_at);
});

test('batch reads reconstruct every exact layer with bounded resumable chunks', t => {
  const f = fixture(t);
  const a = f.add('😀中\\\" A '.repeat(2000));
  const b = f.add('Synthetic caption.', { kind: 'audio', meta: { transcript: { derived: true, text: '😀 Derived words '.repeat(1200) } } });
  const originals = [a.text, b.meta.transcript.text], reconstructed = ['', ''];
  let requests = [{ ...ref(a), length: 20000 }, { ...ref(b), coordinate: 'derived_transcript', length: 20000 }], iterations = 0;
  while (requests.length) {
    const page = f.run('tormie_notes_read', { requests }, { budget: 2200 });
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 2200);
    assert.equal(page.coverage.requested, requests.length);
    for (const item of page.items) {
      const index = item.ref.record_id === a.id ? 0 : 1;
      assert.equal(item.range_codepoints[0], [...reconstructed[index]].length);
      reconstructed[index] += item.text;
    }
    requests = page.next_requests;
    assert.ok(++iterations < 150, 'batch continuation must make progress');
  }
  assert.deepEqual(reconstructed, originals);
});

test('batch validates every requested member before returning any evidence, even members omitted by budget', t => {
  const f = fixture(t), own = f.add('Synthetic owned '.repeat(500)), alien = f.add('Synthetic alien.', {}, f.other.id);
  assert.throws(() => f.run('tormie_notes_read', { requests: [ref(own), ref(alien)] }, { budget: 900 }), { status: 404 });
  assert.throws(() => f.run('tormie_notes_read', { requests: [ref(own), { ...ref(own), source_hash: 'forged' }] }), { code: 'source_hash_mismatch' });
  assert.throws(() => f.run('tormie_notes_read', { ...ref(own), requests: [ref(own)] }), { code: 'invalid_card_arguments' });
  assert.throws(() => f.run('tormie_notes_read', { requests: [] }), { code: 'invalid_card_arguments' });
  assert.throws(() => f.run('tormie_notes_read', { requests: [ref(own), ref(alien)] }, { scope: { kind: 'selected', refs: [ref(own)] } }), { code: 'card_out_of_scope' });
});

test('auto search segments Chinese short words and tolerates conservative spelling transpositions', t => {
  const f = fixture(t);
  const chinese = f.add('Synthetic 我在考虑离职和换工作。');
  const latin = f.add('Synthetic Tormie project notes.');
  assert.equal(f.run('tormie_notes_search', { query: '想换工作' }).items[0].ref.record_id, chinese.id);
  assert.equal(f.run('tormie_notes_search', { query: '工作' }).items[0].ref.record_id, chinese.id);
  const fuzzy = f.run('tormie_notes_search', { query: 'Tormei' });
  assert.equal(fuzzy.items[0].ref.record_id, latin.id);
  assert.equal(fuzzy.items[0].match_kind, 'fuzzy');
  assert.equal(fuzzy.items[0].match_details[0].matched_text, 'Tormie');
  assert.equal(f.run('tormie_notes_search', { query: 'Tormei', mode: 'literal' }).items.length, 0);
  assert.equal(f.run('tormie_notes_search', { query: 'cat' }).items.length, 0, 'short terms do not expand to unrelated words');
  assert.equal(f.run('tormie_notes_search', { query: '焦虑' }).items.length, 0, 'lexical matching never invents semantic synonyms');
});

test('relevance paging retains exact before fuzzy, strict filters, and separate original/transcript matches', t => {
  const f = fixture(t);
  const exact = f.add('Synthetic Tormei exact query.', { captured_at: '2020-01-01T00:00:00Z', tags: ['Research'] });
  const fuzzy = f.add('Synthetic Tormie candidate.', { captured_at: '2026-11-12T00:00:00Z', tags: ['Research'] });
  f.add('Synthetic Tormei alien.', {}, f.other.id);
  f.add('Synthetic Tormie excluded tag.', { tags: ['Other'] });
  const first = f.run('tormie_notes_search', { query: 'Tormei', limit: 1, filters: { tags: ['Research'] } });
  assert.equal(first.items[0].ref.record_id, exact.id);
  assert.equal(first.coverage.matched_revisions, 2);
  const second = f.run('tormie_notes_search', { query: 'Tormei', limit: 1, filters: { tags: ['Research'] }, cursor: first.next_cursor });
  assert.equal(second.items[0].ref.record_id, fuzzy.id);
  assert.equal(second.next_cursor, null);
  assert.throws(() => f.run('tormie_notes_search', { query: 'Tormei', mode: 'literal', filters: { tags: ['Research'] }, cursor: first.next_cursor }), { code: 'invalid_card_cursor' });
  assert.equal(f.run('tormie_notes_search', { query: 'Tormei', filters: { captured_at: { lt: '2021-01-01T00:00:00Z' } } }).items.length, 1);
  assert.equal(f.run('tormie_notes_search', { query: 'Tormei', sort: 'captured_desc', filters: { tags: ['Research'] } }).items[0].ref.record_id, fuzzy.id);
  f.add('Synthetic written caption.', { kind: 'audio', meta: { transcript: { derived: true, text: 'Tormie spoken words.' } } });
  const spoken = f.run('tormie_notes_search', { query: 'Tormei spoken' }).items[0];
  assert.equal(spoken.coordinate, 'derived_transcript');
  assert.equal(f.run('tormie_notes_search', { query: 'written spoken' }).items.length, 0);
});

test('tool schemas guide filters and validate batches rather than leaving opaque objects', t => {
  const search = z.fromJSONSchema(cardToolDefinitions.find(item => item.name === 'tormie_notes_search').inputSchema);
  assert.equal(search.safeParse({ query: '工作', filters: { captured_at: { gte: '2026-11-01T00:00:00Z' }, tags: ['Research'] } }).success, true);
  assert.equal(search.safeParse({ filters: { invented_field: 'x' } }).success, false);
  assert.equal(search.safeParse({ filters: { created_at: { nonsense: 'x' } } }).success, false);
  const read = z.fromJSONSchema(cardToolDefinitions.find(item => item.name === 'tormie_notes_read').inputSchema);
  assert.equal(read.safeParse({ requests: [{ record_id: 'synthetic-id', version: 1, offset: 0, length: 200 }] }).success, true);
});

test('small search budgets keep the actual late hit visible while reporting omitted rich details', t => {
  const f = fixture(t), record = f.add('Synthetic lead '.repeat(200) + 'Tormie at the end.');
  for (const budget of [1300, 1800]) {
    const result = f.run('tormie_notes_search', { query: 'Tormie' }, { budget });
    const item = result.items[0];
    assert.match(item.preview, /Tormie/);
    assert.equal([...record.text].slice(...item.range_codepoints).join(''), item.preview);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= budget);
  }
});

test('case normalization preserves Greek final sigma and bounded metadata discloses omissions', t => {
  const f = fixture(t);
  f.add('Synthetic ΟΣ evidence.', { tags: Array.from({ length: 30 }, (_, i) => `Tag/${i}`), assets: [] });
  const item = f.run('tormie_notes_search', { query: 'ος', mode: 'literal' }).items[0];
  assert.equal(item.match_details[0].matched_text, 'ΟΣ');
  assert.equal(item.metadata.tag_count, 30);
  assert.equal(item.metadata.tags_truncated, true);
  assert.equal(item.metadata.timezone_provenance, 'unspecified');
});

test('explicit related expansions stay whole phrases rather than becoming independent broad words', t => {
  const f = fixture(t), seed = f.add('Synthetic seed.');
  f.add('Synthetic permission only.');
  const whole = f.add('Synthetic permission review.');
  const result = f.run('tormie_notes_related', { seeds: [ref(seed)], query: 'unmatched', expansions: ['permission review'] });
  assert.deepEqual(result.items.map(item => item.ref.record_id), [whole.id]);
});

test('source metadata provides local calendar dates without replacing absolute timestamps', t => {
  const f = fixture(t), record = f.add('Synthetic local calendar.', { captured_at: '2026-11-01T16:30:00Z', meta: { timezone: 'Asia/Singapore' } });
  const read = f.run('tormie_notes_read', ref(record));
  assert.equal(read.metadata.captured_at, '2026-11-01T16:30:00.000Z');
  assert.equal(read.metadata.local_captured_at, '2026-11-02T00:30:00');
  assert.equal(read.metadata.display_timezone, 'Asia/Singapore');
  assert.equal(read.metadata.display_timezone_source, 'stored_metadata');
  const searched = f.run('tormie_notes_search', { query: 'calendar', filters: { timezone: 'America/New_York' } });
  assert.equal(searched.items[0].metadata.local_captured_at, '2026-11-01T11:30:00');
  assert.equal(searched.items[0].metadata.display_timezone_source, 'query');
});

test('normalization spans handle compatibility Hangul composition and partial emoji sequences', t => {
  const f = fixture(t);
  const hangul = f.add('Synthetic ㄱㅏ source.');
  const composed = f.run('tormie_notes_search', { query: '가', mode: 'literal' });
  assert.equal(composed.items[0].ref.record_id, hangul.id);
  assert.equal(composed.items[0].match_details[0].matched_text, 'ㄱㅏ');
  f.add('Ａ 👩‍🚀 source.');
  assert.equal(f.run('tormie_notes_search', { query: '👩', mode: 'literal' }).items[0].match_details[0].matched_text, '👩');
});

test('metadata-only batch pages rich metadata instead of silently completing omitted metadata', t => {
  const f = fixture(t), record = f.add('Synthetic metadata.', { tags: Array.from({ length: 12 }, (_, i) => `${i}${'中'.repeat(98)}`) });
  let requests = Array.from({ length: 10 }, () => ref(record)), inspected = 0;
  while (requests.length) {
    const result = f.run('tormie_notes_read', { requests, metadata_only: true }, { budget: 10000 });
    for (const item of result.items) { assert.ok(item.metadata); assert.equal(item.metadata.tags.length, 12); inspected++; }
    requests = result.next_requests;
  }
  assert.equal(inspected, 10);
});

test('tightly bounded late snippets retain the actual hit rather than only its leading context', t => {
  const f = fixture(t); f.add('a'.repeat(200) + 'Tormie' + 'x'.repeat(250));
  assert.match(f.run('tormie_notes_search', { query: 'Tormie' }, { budget: 874 }).items[0].preview, /Tormie/);
});

test('related retrieval preserves prevalidated long seed terms and phrase-bound cursor identity', t => {
  const f = fixture(t), seed = f.add('Synthetic seed.');
  f.add('beta gamma', { captured_at: '2020-01-01T00:00:00Z' });
  f.add('beta', { captured_at: '2021-01-01T00:00:00Z' });
  f.add('alpha', { captured_at: '2026-01-01T00:00:00Z' });
  const first = f.run('tormie_notes_related', { seeds: [ref(seed)], query: 'alpha', expansions: ['beta gamma'], limit: 1 });
  assert.ok(first.next_cursor);
  assert.throws(() => f.run('tormie_notes_related', { seeds: [ref(seed)], query: 'alpha beta', expansions: ['gamma'], limit: 1, cursor: first.next_cursor }), { code: 'invalid_card_cursor' });
  const longSeed = f.add('中'.repeat(2000));
  assert.doesNotThrow(() => f.run('tormie_notes_related', { seeds: [ref(longSeed)] }));
});

test('literal Chinese phrases are not rejected by unused segmentation limits', t => {
  const f = fixture(t), text = '北京上海广州深圳杭州南京苏州成都重庆天津武汉西安长沙郑州青岛济南厦门福州合肥宁波东莞佛山无锡常州南通昆明贵阳南宁海口三亚兰州西宁银川太原石家庄保定唐山沈阳大连长春哈尔滨温州绍兴嘉兴金华台州湖州珠海中山惠州';
  const record = f.add(text);
  assert.equal(f.run('tormie_notes_search', { query: text, mode: 'literal' }).items[0].ref.record_id, record.id);
});

test('a text-layer hit outranks a tag-only hit on another layer of the same record', t => {
  const f = fixture(t); f.add('Synthetic caption unrelated.', { kind: 'audio', tags: ['Tormie'], meta: { transcript: { derived: true, text: 'Tormie spoken.' } } });
  const item = f.run('tormie_notes_search', { query: 'Tormie' }).items[0];
  assert.equal(item.coordinate, 'derived_transcript');
  assert.equal(item.preview, 'Tormie spoken.');
});

test('metadata-only continuations remain metadata-only when directly replayed', t => {
  const f = fixture(t), record = f.add('Synthetic body should not be returned.', { tags: Array.from({ length: 12 }, (_, i) => `${i}${'中'.repeat(98)}`) });
  const first = f.run('tormie_notes_read', { requests: Array.from({ length: 4 }, () => ref(record)), metadata_only: true }, { budget: 10000 });
  assert.ok(first.next_requests.length);
  const second = f.run('tormie_notes_read', { requests: first.next_requests }, { budget: 10000 });
  assert.equal(second.items[0].text, undefined);
  assert.ok(second.items[0].metadata);
});
