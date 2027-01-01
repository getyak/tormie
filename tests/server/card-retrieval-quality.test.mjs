import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { CardTools, cardToolDefinitions, resolveRelativeRange } from '../../server/card-tools.mjs';
import { Library } from '../../server/library.mjs';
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

test('Chinese feed filters combine literal keyword intersections, hierarchical tags and dates', t => {
  const f = fixture(t);
  const old = f.add('合成笔记，旅行去了北京。', { tags: ['Trips/China'], captured_at: '2026-11-20T00:00:00Z' });
  f.add('北京出差。', { tags: ['Trips/China'], captured_at: '2026-11-20T00:00:00Z' });
  f.add('在北京旅行。', { tags: ['Work'], captured_at: '2026-11-20T00:00:00Z' });
  f.add('在北京旅行。', { tags: ['Trips/China'], captured_at: '2026-11-24T00:00:00Z' });
  f.add('在北京旅行。', { tags: ['Trips/China'], captured_at: '2026-11-20T00:00:00Z' }, f.other.id);
  const options = { q: '请帮我找一下关于北京旅行的笔记', match: 'keywords', tag: 'Trips',
    captured_from: '2026-11-20T08:00:00+08:00', captured_before: '2026-11-21T08:00:00+08:00' };
  assert.deepEqual(f.store.listRecords(f.user.id, options).records.map(note => note.id), [old.id]);
  assert.equal(f.store.listRecords(f.user.id, { ...options, match: '' }).total, 0);
  f.store.updateRecord(f.user.id, old.id, { text: '合成记录，去上海旅行。', expected_version: 1 }, 'travel-edit');
  assert.equal(f.store.listRecords(f.user.id, options).total, 0);
});

test('auto and hybrid find notes by media kind and attachment type while literal stays text-only', t => {
  const f = fixture(t);
  const audio = f.add('周六录音', { kind: 'audio' });
  const image = f.add('周末散步', { kind: 'image' });
  const pdf = f.store.createAsset(f.user.id, { filename: '归档.bin', mimeType: 'application/pdf', bytes: Buffer.from('pdf') });
  const fileNote = f.add('材料', { kind: 'file', assets: [pdf] });
  const textNote = f.add('关于语音的笔记。');
  const peerAudio = f.add('周末录音', { kind: 'audio' }, f.other.id);
  const found = f.run('tormie_notes_search', { query: '语音', mode: 'hybrid' }, { budget: 10000 });
  assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([audio.id, textNote.id]));
  assert.equal(found.items.find(item => item.ref.record_id === audio.id).match_kind, 'media');
  assert.equal(found.items.find(item => item.ref.record_id === textNote.id).match_kind, 'literal');
  assert.equal(found.items.some(item => item.ref.record_id === peerAudio.id), false);
  const photos = f.run('tormie_notes_search', { query: '我的照片', mode: 'hybrid' }, { budget: 10000 });
  assert.deepEqual(photos.items.map(item => item.ref.record_id), [image.id]);
  const attachments = f.run('tormie_notes_search', { query: '附件', mode: 'hybrid' }, { budget: 10000 });
  assert.deepEqual(attachments.items.map(item => item.ref.record_id), [fileNote.id]);
  assert.equal(attachments.items[0].match_kind, 'media');
  assert.deepEqual(f.run('tormie_notes_search', { query: '语音', mode: 'literal' }, { budget: 10000 }).items.map(item => item.ref.record_id), [textNote.id]);
  assert.equal(f.run('tormie_notes_search', { query: '语音 咖啡', mode: 'hybrid' }, { budget: 10000 }).items.length, 0);
});

test('auto and hybrid search match saved place associations without widening literal search or accounts', t => {
  const f = fixture(t);
  const placeOnly = f.add('今天散步很舒服。');
  const textNote = f.add('银沙滩晨跑。');
  const peerNote = f.add('今天散步也很舒服。', {}, f.other.id);
  const placeRow = (owner, record) => f.store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)')
    .run(owner, record.id, 'captured', 'osm:node/1', JSON.stringify({ id: 'osm:node/1', label: '银沙滩', aliases: ['银沙滩'] }), JSON.stringify(['银沙滩', 'yinshatan']));
  placeRow(f.user.id, placeOnly);
  placeRow(f.other.id, peerNote);
  const found = f.run('tormie_notes_search', { query: '银沙滩', mode: 'hybrid' }, { budget: 10000 });
  assert.deepEqual(found.items.map(item => [item.ref.record_id, item.match_kind]), [[textNote.id, 'literal'], [placeOnly.id, 'place']]);
  assert.equal(found.items.some(item => item.ref.record_id === peerNote.id), false);
  const auto = f.run('tormie_notes_search', { query: '银沙滩' }, { budget: 10000 });
  assert.deepEqual(new Set(auto.items.map(item => item.ref.record_id)), new Set([textNote.id, placeOnly.id]));
  assert.equal(f.run('tormie_notes_search', { query: '银沙滩', mode: 'literal' }, { budget: 10000 }).items.length, 1);
  const later = f.add('未写地名的新记录。');
  f.run('tormie_notes_search', { query: '银沙滩', mode: 'hybrid' }, { budget: 10000 });
  placeRow(f.user.id, later);
  f.store.event(f.user.id, 'record_place', later.id, { id: later.id });
  const refreshed = f.run('tormie_notes_search', { query: '银沙滩', mode: 'hybrid' }, { budget: 10000 });
  assert.ok(refreshed.items.some(item => item.ref.record_id === later.id && item.match_kind === 'place'));
});

test('selected card search keeps later place associations out of a frozen revision', t => {
  const f = fixture(t);
  const original = f.add('合成记录，清晨散步。');
  const scope = { kind: 'selected', refs: [ref(original)] };
  f.store.updateRecord(f.user.id, original.id, { text: '合成记录，傍晚散步。', expected_version: 1 }, 'revised');
  f.store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)').run(
    f.user.id, original.id, 'captured', 'osm:node/1',
    JSON.stringify({ id: 'osm:node/1', label: '银沙滩' }), JSON.stringify(['银沙滩'])
  );
  for (const mode of ['auto', 'hybrid']) {
    const search = (query, options) => f.run('tormie_notes_search', { query, mode }, options).items.map(item => item.ref.version);
    assert.deepEqual(search('银沙滩', { scope }), []);
    assert.deepEqual(search('银沙滩 散步', { scope }), []);
    assert.deepEqual(search('清晨', { scope }), [1]);
    assert.deepEqual(search('银沙滩 散步'), [2]);
  }
});

test('auto and hybrid search match capture place metadata and place-plus-content clues', t => {
  const f = fixture(t);
  const typed = f.add('随手记录见闻。', { meta: { capture_context: { place_text: '老码头' } } });
  const selected = f.add('傍晚沿着堤岸散步。', { meta: { capture_context: { selected_place: { id: 'osm:node/77', label: '云栖公园', detail: '湖畔步道', category: 'park', aliases: ['云栖绿地'], latitude: 31.2, longitude: 121.4, precision: 'place' } } } });
  const city = f.add('临时出差行程。', { meta: { capture_context: { place: { city: '杭州', district: '西湖区' } } } });
  const peer = f.add('随手记录见闻。', { meta: { capture_context: { place_text: '老码头' } } }, f.other.id);
  const photo = f.add('随手拍摄。', { kind: 'image', meta: { capture_context: { place_text: '老码头' } } });
  const audio = f.add('周会记录。', { kind: 'audio', meta: { capture_context: { selected_place: { id: 'osm:node/78', label: '云栖公园', detail: '湖畔步道', category: 'park', aliases: ['云栖绿地'], latitude: 31.2, longitude: 121.4, precision: 'place' } } } });
  const attachment = f.store.createAsset(f.user.id, { filename: '发票扫描.pdf', mimeType: 'application/pdf', bytes: Buffer.from('synthetic') });
  const fileNote = f.add('附件归档。', { kind: 'file', assets: [attachment], meta: { capture_context: { place_text: '老码头' } } });
  const found = (query, mode = 'auto') => f.run('tormie_notes_search', { query, mode }, { budget: 10000 }).items.map(item => item.ref.record_id);
  assert.ok(found('老码头').includes(typed.id));
  assert.ok(found('老码头 见闻').includes(typed.id));
  assert.equal(found('老码头 见闻').includes(peer.id), false);
  assert.ok(found('湖畔步道').includes(selected.id));
  assert.ok(found('park').includes(selected.id));
  assert.ok(found('杭州 出差').includes(city.id));
  assert.ok(found('云栖绿地 散步', 'hybrid').includes(selected.id));
  assert.ok(found('老码头 照片').includes(photo.id));
  assert.equal(found('老码头 照片').includes(typed.id), false);
  assert.ok(found('云栖公园 语音').includes(audio.id));
  assert.ok(found('老码头 发票').includes(fileNote.id));
  assert.equal(found('老码头 发票').includes(typed.id), false);
  assert.equal(found('老码头', 'literal').length, 0);
});

test('related note seeds only use live places for current library revisions', t => {
  const f = fixture(t);
  const seed = f.add('Windmills spinning slowly.');
  const target = f.add('Hiddenharbor promenade.');
  const selected = { kind: 'selected', refs: [ref(seed), ref(target)] };
  const related = (record, scope) => f.run('tormie_notes_related', { seeds: [ref(record)] },
    { scope, budget: 10000 });
  const library = { kind: 'library' };
  f.store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)').run(
    f.user.id, seed.id, 'captured', 'osm:node/9',
    JSON.stringify({ id: 'osm:node/9', label: 'Hiddenharbor' }), JSON.stringify(['hiddenharbor'])
  );
  assert.deepEqual(related(seed, library).items.map(item => item.ref.record_id), [target.id]);
  const pinned = related(seed, selected);
  assert.deepEqual(pinned.items, []);
  assert.doesNotMatch(JSON.stringify(pinned), /hiddenharbor/i);
  f.store.updateRecord(f.user.id, seed.id, { text: 'Waves crashing.', expected_version: 1 }, 'revised');
  const historical = related(seed, library);
  assert.deepEqual(historical.items, []);
  assert.doesNotMatch(JSON.stringify(historical), /hiddenharbor/i);
});

test('related notes follow capture place metadata from a seed without widening unrelated places', t => {
  const f = fixture(t);
  const seed = f.add('今天散步很舒服。', { meta: { capture_context: { place_text: '老码头' } } });
  const target = f.add('傍晚风很大。', { meta: { capture_context: { place_text: '老码头' } } });
  const other = f.add('另一处风景。', { meta: { capture_context: { place_text: '山坡' } } });
  const found = f.run('tormie_notes_related', { seeds: [ref(seed)], limit: 10 }, { budget: 10000 });
  assert.ok(found.items.some(item => item.ref.record_id === target.id));
  assert.equal(found.items.some(item => item.ref.record_id === other.id), false);
});

test('card search combines People aliases and relationships with capture place metadata', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-alias-place-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('alias-place@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  let sequence = 0;
  const add = (text, extra = {}) => store.createRecord(owner, { text, ...extra }, 'alias-place-' + (++sequence));
  const found = (query, mode = 'auto') => tools.execute(owner, 'tormie_notes_search', { query, mode, limit: 10 }, { scope: { kind: 'library' }, budget: 10000 }).items;
  const note = add('林晚秋推荐的散步路线。', { meta: { capture_context: { place_text: '老码头' } } });
  const photo = add('林晚秋拍的傍晚。', { kind: 'image', meta: { capture_context: { place_text: '老码头' } } });
  const other = add('林晚秋的会议记录。', { kind: 'audio', meta: { capture_context: { place_text: '老码头' } } });
  library.collections.settings(owner, { mode: 'read' });
  library.contacts.decide(owner, 'save', { profile: { name: '林晚秋', alias: '阿晚', relationship: '书友', tags: [], company: '', email: '', phone: '', notes: '' } }, randomUUID());
  assert.ok(found('阿晚 老码头').some(item => item.ref.record_id === note.id));
  assert.ok(found('书友 老码头').some(item => item.ref.record_id === note.id));
  assert.ok(found('阿晚 老码头 照片').some(item => item.ref.record_id === photo.id));
  assert.equal(found('阿晚 老码头 照片').some(item => item.ref.record_id === other.id), false);
  assert.equal(found('阿晚 老码头', 'literal').length, 0);
  library.collections.settings(owner, { mode: 'off' });
  assert.equal(found('阿晚 老码头').length, 0);
});

test('hybrid relaxed partial matches keep mixed media constraints and place metadata aliases', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-alias-place-media-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('alias-place-media@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  let sequence = 0;
  const add = (text, extra = {}) => store.createRecord(owner, { text, ...extra }, 'alias-place-media-' + (++sequence));
  const found = (query, mode) => tools.execute(owner, 'tormie_notes_search', { query, mode, limit: 10 }, { scope: { kind: 'library' }, budget: 10000 }).items.map(item => item.ref.record_id);
  library.collections.settings(owner, { mode: 'read' });
  library.contacts.decide(owner, 'save', { profile: { name: '林晚秋', alias: '阿晚', relationship: '书友', tags: [], company: '', email: '', phone: '', notes: '' } }, randomUUID());
  const ferry = add('青石湾的渡轮晚点两小时，只好改坐慢船。');
  const linked = add('傍晚在堤边散步。', { meta: { capture_context: { place_text: '青石湾' } } });
  const photo = add('林晚秋拍的海边照片。', { kind: 'image', meta: { capture_context: { place_text: '青石湾' } } });
  store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)')
    .run(owner, linked.id, 'captured', 'osm:node/9', JSON.stringify({ id: 'osm:node/9', label: '青石湾', aliases: ['青石湾'] }), JSON.stringify(['青石湾']));
  for (const mode of ['auto', 'hybrid']) {
    const items = found('阿晚 青石湾 照片', mode);
    assert.ok(items.includes(photo.id), mode);
    assert.equal(items.includes(ferry.id), false, mode);
  }
  assert.equal(found('阿晚 青石湾 照片', 'literal').length, 0);
});

test('relative capture ranges resolve deterministic local calendar windows and reject ambiguous combinations', t => {
  const f = fixture(t);
  const at = Date.parse('2026-12-31T12:00:00Z');
  assert.deepEqual(resolveRelativeRange('today', 'UTC', at), { gte: '2026-12-31T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('yesterday', 'UTC', at), { gte: '2026-12-30T00:00:00.000Z', lt: '2026-12-31T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('last_7_days', 'UTC', at), { gte: '2026-12-25T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('last_30_days', 'UTC', at), { gte: '2026-12-02T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('this_week', 'UTC', at), { gte: '2026-12-28T00:00:00.000Z', lt: '2027-01-04T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('last_week', 'UTC', at), { gte: '2026-12-21T00:00:00.000Z', lt: '2026-12-28T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('this_month', 'UTC', at), { gte: '2026-12-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('last_month', 'UTC', at), { gte: '2026-11-01T00:00:00.000Z', lt: '2026-12-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('this_year', 'UTC', at), { gte: '2026-01-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('last_year', 'UTC', at), { gte: '2025-01-01T00:00:00.000Z', lt: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(resolveRelativeRange('today', 'Asia/Shanghai', at), { gte: '2026-12-30T16:00:00.000Z', lt: '2026-12-31T16:00:00.000Z' });
  const realNow = Date.now;
  Date.now = () => at;
  try {
    const inside = f.add('Synthetic recent note.', { captured_at: '2026-12-30T12:00:00Z' });
    f.add('Synthetic older note.', { captured_at: '2026-12-20T12:00:00Z' });
    const found = f.run('tormie_notes_search', { query: 'Synthetic', filters: { relative: { range: 'last_7_days' }, timezone: 'UTC' } });
    assert.deepEqual(found.items.map(item => item.ref.record_id), [inside.id]);
    assert.deepEqual(found.resolved_bounds, { field: 'captured_at', timezone: 'UTC', gte: '2026-12-25T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' });
    assert.throws(() => f.run('tormie_notes_search', { query: 'Synthetic', filters: { relative: { range: 'today' }, captured_at: { gte: '2026-12-01T00:00:00Z' } } }), { code: 'invalid_card_filter' });
    assert.throws(() => f.run('tormie_notes_search', { query: 'Synthetic', filters: { relative: { range: 'today', timezone: 'UTC' }, timezone: 'Asia/Shanghai' } }), { code: 'invalid_card_filter' });
    assert.throws(() => f.run('tormie_notes_search', { query: 'Synthetic', filters: { relative: { range: 'bogus' } } }), { code: 'invalid_card_filter' });
    const search = z.fromJSONSchema(cardToolDefinitions.find(item => item.name === 'tormie_notes_search').inputSchema);
    assert.equal(search.safeParse({ query: '工作', filters: { relative: { range: 'last_month', timezone: 'Asia/Shanghai' } } }).success, true);
    assert.equal(search.safeParse({ query: '工作', filters: { relative: { range: 'never' } } }).success, false);
  } finally { Date.now = realNow; }
});

test('related notes connect shared People names and aliases across notes without widening selected scopes', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-related-people-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('related-people@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  const seed = store.createRecord(owner, { text: '林知秋第一次和我在松柏桥晨跑。' }, randomUUID());
  const tea = store.createRecord(owner, { text: '林知秋喜欢桂花茶，跑完常去桥头那家茶馆。' }, randomUUID());
  const aliasOnly = store.createRecord(owner, { text: '小秋约我周末去喝茶。' }, randomUUID());
  const unrelated = store.createRecord(owner, { text: '今天天气不错。' }, randomUUID());
  library.collections.settings(owner, { mode: 'read' });
  library.contacts.decide(owner, 'save', {
    profile: { name: '林知秋', alias: '小秋', tags: [], relationship: '', company: '', email: '', phone: '', notes: '' }
  }, randomUUID());
  const run = (options = {}) => tools.execute(owner, 'tormie_notes_related',
    { seeds: [{ record_id: seed.id, version: 1 }], limit: 10 }, { scope: { kind: 'library' }, budget: 10000, ...options });
  const found = run();
  assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([tea.id, aliasOnly.id]));
  assert.equal(found.items.some(item => item.ref.record_id === unrelated.id), false);
  const selected = { kind: 'selected', refs: [seed, tea, aliasOnly].map(record => ({ record_id: record.id, version: 1 })) };
  assert.equal(run({ scope: selected }).items.length, 0);
  library.collections.settings(owner, { mode: 'off' });
  assert.equal(run().items.length, 0);
});

test('auto and hybrid resolve saved People aliases in both directions while literal stays strict', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-alias-bidirectional-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('alias-both@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  const run = (args, options = {}) => tools.execute(owner, 'tormie_notes_search', { limit: 10, ...args }, { scope: { kind: 'library' }, budget: 10000, ...options });
  const savePerson = (name, alias) => library.contacts.decide(owner, 'save', {
    profile: { name, alias, tags: [], relationship: '', company: '', email: '', phone: '', notes: '' }
  }, randomUUID());
  const canonical = store.createRecord(owner, { text: '林知秋喜欢桂花茶。' }, randomUUID());
  const aliasOnly = store.createRecord(owner, { text: '小秋约我周末去喝茶。' }, randomUUID());
  library.collections.settings(owner, { mode: 'read' });
  savePerson('林知秋', '小秋');
  for (const args of [{ query: '小秋', mode: 'hybrid' }, { query: '小秋' }, { query: '林知秋', mode: 'hybrid' }, { query: '林知秋' }]) {
    const found = run(args);
    assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([canonical.id, aliasOnly.id]), JSON.stringify(args));
  }
  assert.deepEqual(run({ query: '小秋', mode: 'literal' }).items.map(item => item.ref.record_id), [aliasOnly.id]);
  assert.deepEqual(run({ query: '林知秋', mode: 'literal' }).items.map(item => item.ref.record_id), [canonical.id]);
  savePerson('林秋', '小秋');
  assert.deepEqual(run({ query: '林知秋', mode: 'hybrid' }).items.map(item => item.ref.record_id), [canonical.id]);
});

test('local bilingual concepts recall everyday paraphrases without widening literal or constrained queries', t => {
  const f = fixture(t);
  const cases = [
    [f.add('最近晚上总是失眠，凌晨三点还睡不着。'), '翻来覆去睡不着'],
    [f.add('房东说下个月房租涨了，要重新记账。'), '租房预算'],
    [f.add('明天去诊所挂号，牙有点疼。'), '去医院看牙'],
    [f.add('朋友生日我准备了伴手礼。'), '生日礼物'],
    [f.add('小猫今天不吃饭，宠物医院说可能感冒。'), '狗狗生病了'],
    [f.add('明天有个工作面试，要准备自我介绍。'), '面试准备'],
  ];
  for (const [note, query] of cases) {
    const found = f.run('tormie_notes_search', { query, mode: 'hybrid' });
    assert.equal(found.items[0]?.ref.record_id, note.id, query);
    assert.equal(found.items[0].match_kind, 'concept', query);
    assert.equal(f.run('tormie_notes_search', { query, mode: 'literal' }).items.length, 0, query);
  }
  assert.equal(f.run('tormie_notes_search', { query: '看病 咖啡 合同', mode: 'hybrid' }).items.length, 0);
});

test('search finds notes by attachment filename while respecting attachment metadata scope', t => {
  const f = fixture(t);
  const asset = f.store.createAsset(f.user.id, { filename: '2026年发票-扫描.pdf', mimeType: 'application/pdf', bytes: Buffer.from('Synthetic PDF') });
  const note = f.add('这是一张带有附件的记录。', { assets: [asset] });
  const found = f.run('tormie_notes_search', { query: '发票 扫描', mode: 'hybrid' });
  assert.equal(found.items[0].ref.record_id, note.id);
  assert.equal(found.items[0].match_kind, 'attachment');
  assert.equal(found.items[0].metadata.attachments[0].filename, '2026年发票-扫描.pdf');
  assert.deepEqual(f.store.listRecords(f.user.id, { q: '发票', match: 'keywords' }).records.map(record => record.id), [note.id]);
  const hidden = f.run('tormie_notes_search', { query: '发票 扫描', mode: 'hybrid' }, { scope: { kind: 'library', includeAttachments: false } });
  assert.equal(hidden.items.length, 0);
  const literal = f.run('tormie_notes_search', { query: '扫描.pdf', mode: 'literal' });
  assert.equal(literal.items[0].ref.record_id, note.id);
  const expanded = f.run('tormie_notes_search', { query: '报销材料', mode: 'hybrid', expansions: ['扫描.pdf'] });
  assert.equal(expanded.items[0].ref.record_id, note.id);
  assert.equal(expanded.items[0].matched_expansion, '扫描.pdf');
  const receipt = f.store.createAsset(f.user.id, { filename: '报销单.pdf', mimeType: 'application/pdf', bytes: Buffer.from('Synthetic receipt') });
  f.store.updateRecord(f.user.id, note.id, { expected_version: 1, append_asset_ids: [receipt.id] }, 'append-receipt');
  const appended = f.run('tormie_notes_search', { query: '报销单', mode: 'hybrid' });
  assert.equal(appended.items[0].ref.record_id, note.id);
  assert.equal(appended.items[0].ref.version, 2);
  assert.equal(appended.items[0].match_kind, 'attachment');
});

test('explicit expansions merge independent clue matches after original results and mark their source', t => {
  const f = fixture(t);
  const filmPlan = f.add('想看《千与千寻》，小林推荐的。');
  const filmView = f.add('Spirited Away 看过了，配乐很喜欢。');
  const otherFilm = f.add('Spirited Away from another account.', {}, f.other.id);
  const plain = f.run('tormie_notes_search', { query: '千与千寻', mode: 'hybrid' });
  assert.deepEqual(plain.items.map(item => item.ref.record_id), [filmPlan.id]);
  const withExpansion = f.run('tormie_notes_search', { query: '千与千寻', mode: 'hybrid', expansions: ['Spirited Away'] });
  assert.deepEqual(new Set(withExpansion.items.map(item => item.ref.record_id)), new Set([filmPlan.id, filmView.id]));
  assert.deepEqual(withExpansion.expanded_queries, ['Spirited Away']);
  assert.equal(withExpansion.items.some(item => item.ref.record_id === otherFilm.id), false);
  assert.equal(withExpansion.items.find(item => item.ref.record_id === filmView.id).matched_expansion, 'Spirited Away');
  assert.ok(withExpansion.items.findIndex(item => item.ref.record_id === filmPlan.id) <
    withExpansion.items.findIndex(item => item.ref.record_id === filmView.id));
  const expense = f.add('弄坏了陶瓷盖子，花了三百五。');
  const paraphrase = f.run('tormie_notes_search', { query: '替换餐具的开销', mode: 'hybrid', expansions: ['陶瓷盖子 三百五'] });
  const expenseItem = paraphrase.items.find(item => item.ref.record_id === expense.id);
  assert.equal(expenseItem.match_kind, 'concept');
  assert.equal(expenseItem.matched_expansion, undefined);
  assert.throws(() => f.run('tormie_notes_search', { query: '千与千寻', expansions: 'Spirited Away' }), { code: 'invalid_card_arguments' });
  assert.throws(() => f.run('tormie_notes_search', { query: '千与千寻', expansions: Array.from({ length: 11 }, (_, i) => 'clue ' + i) }), { code: 'invalid_card_arguments' });
  assert.throws(() => f.run('tormie_notes_search', { query: '千与千寻', expansions: [''] }), { code: 'invalid_card_arguments' });
  assert.throws(() => f.run('tormie_notes_search', { query: '千与千寻', expansions: ['x'.repeat(101)] }), { code: 'invalid_card_arguments' });
});

test('hybrid reranks exact wording before bilingual concepts and returns exact spans', t => {
  const f = fixture(t);
  const precise = f.add('A synthetic note about career change.');
  const concept = f.add('合成笔记，想跳槽。', { captured_at: '2026-11-26T00:00:00Z' });
  f.add('Synthetic record from another account about job search.', {}, f.other.id);
  const found = f.run('tormie_notes_search', { query: 'What did I write about career change?', mode: 'hybrid' });
  assert.deepEqual(found.items.map(item => item.ref.record_id), [precise.id, concept.id]);
  assert.equal(found.items[1].match_kind, 'concept');
  assert.equal(found.items[1].match_details[0].matched_text, '跳槽');
  assert.match(f.run('tormie_notes_read', found.items[1].read_args).text, /跳槽/);
  assert.equal(f.run('tormie_notes_search', { query: 'opaqueidentifier', mode: 'semantic' }).query_info.fallback_reason, 'no_supported_concept');
  assert.ok(f.run('tormie_notes_search', { query: '我想换工作', mode: 'hybrid' }).items.some(item => item.ref.record_id === precise.id));
  const beijing = f.add('我去年在北京旅游，逛了故宫。');
  f.add('合成笔记：我的笔记里说下一次准备去上海旅游。');
  for (const query of ['北京旅行怎么安排的？', '我的笔记里有哪些内容和「北京旅行」相关？'])
    assert.deepEqual(f.run('tormie_notes_search', { query, mode: 'hybrid' }).items.map(item => item.ref.record_id), [beijing.id]);
  const rollout = f.add('Synthetic Tormie deployment.');
  f.add('Synthetic Leafhour deployment in 2025.');
  for (const query of ['What do my notes say about “Tormie rollout”?', 'What did I write about the 2025 Tormie rollout?'])
    assert.deepEqual(f.run('tormie_notes_search', { query, mode: 'hybrid' }).items.map(item => item.ref.record_id), [rollout.id]);
  const long = 'Could you please search everything that I might have written at various moments over a number of years and find what I need about career change?';
  assert.doesNotThrow(() => f.run('tormie_notes_search', { query: long, mode: 'hybrid' }));
});

test('hybrid resolves saved People aliases by word segment without widening scope or guessing namesakes', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-alias-search-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('alias-owner@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('alias-peer@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  const add = (text, extra = {}, user = owner) => store.createRecord(user, { text, ...extra }, randomUUID());
  const run = (args, options = {}) => tools.execute(owner, 'tormie_notes_search', { limit: 10, ...args }, { scope: { kind: 'library' }, budget: 10000, ...options });
  const savePerson = (name, alias) => library.contacts.decide(owner, 'save', {
    profile: { name, alias, tags: [], relationship: '', company: '', email: '', phone: '', notes: '' }
  }, randomUUID());
  const runNote = add('林知秋第一次和我在松柏桥晨跑。');
  const tea = add('林知秋喜欢桂花茶，跑完常去桥头那家茶馆。');
  const voice = add('周六录音', { kind: 'audio', meta: { text_layer: 'original_text', transcript: { text: '下次给林知秋带合照，记得洗两张。', derived: true, provider: 'doubao' } } });
  const other = add('林秋喜欢红茶，不喜欢桂花茶。');
  const decoy = add('林知秋千的笔记。');
  add('林知秋 隔壁账号', {}, peer);
  // Without People access an alias is only an ordinary literal term.
  assert.equal(run({ query: '小秋', mode: 'hybrid' }).items.length, 0);
  library.collections.settings(owner, { mode: 'read' });
  savePerson('林知秋', '小秋');
  const found = run({ query: '小秋', mode: 'hybrid' });
  assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([runNote.id, tea.id, voice.id, decoy.id]));
  assert.equal(found.effective_mode, 'hybrid');
  assert.deepEqual(found.resolved_aliases, [{ term: '小秋', name: '林知秋' }]);
  assert.ok(found.items.every(item => item.match_kind === 'alias'));
  assert.equal(found.items.find(item => item.ref.record_id === voice.id).coordinate, 'derived_transcript');
  assert.equal(found.items.some(item => item.ref.record_id === other.id), false);
  // Literal mode stays exact and selected scopes do not consult People.
  assert.equal(run({ query: '小秋', mode: 'literal' }).items.length, 0);
  const selected = { kind: 'selected', refs: [{ record_id: tea.id, version: 1 }] };
  assert.equal(run({ query: '小秋', mode: 'hybrid' }, { scope: selected }).items.length, 0);
  // Other terms still require a match, and aliases also resolve inside a phrase.
  assert.deepEqual(run({ query: '小秋 桂花茶', mode: 'hybrid' }).items.map(item => item.ref.record_id), [tea.id]);
  assert.deepEqual(run({ query: '小秋的桂花茶', mode: 'hybrid' }).items.map(item => item.ref.record_id), [tea.id]);
  assert.equal(run({ query: '小秋 咖啡', mode: 'hybrid' }).items.length, 0);
  // An alias prefix inside an unrelated longer word is not substituted.
  assert.equal(run({ query: '小秋千', mode: 'hybrid' }).items.length, 0);
  // Latin multi-word aliases resolve on token boundaries.
  savePerson('陈默', 'Xiao Qiu');
  const latinNote = add('陈默 sent photos from the trip.');
  const latin = run({ query: 'Xiao Qiu photos', mode: 'hybrid' });
  assert.deepEqual(latin.items.map(item => item.ref.record_id), [latinNote.id]);
  assert.deepEqual(latin.resolved_aliases, [{ term: 'Xiao Qiu', name: '陈默' }]);
  // Turning People access off removes expansion; cached results follow the setting.
  library.collections.settings(owner, { mode: 'off' });
  assert.equal(run({ query: '小秋', mode: 'hybrid' }).items.length, 0);
  library.collections.settings(owner, { mode: 'read' });
  assert.equal(run({ query: '小秋', mode: 'hybrid' }).items.length, 4);
  // A second person sharing the alias makes it ambiguous; search never guesses.
  savePerson('林秋', '小秋');
  assert.equal(run({ query: '小秋', mode: 'hybrid' }).items.length, 0);
});

test('Chinese why questions retrieve both dated approval decisions with exact sources', t => {
  const f = fixture(t);
  const old = f.add('Agent 审批：任何涉及金额的操作都必须审批。', { captured_at: '2026-09-02T00:00:00Z' });
  const current = f.add('Agent 审批：MVP 只要求在实际支付或转账前审批。金额计算直接执行。', { captured_at: '2026-10-02T00:00:00Z' });
  f.add('我之前为什么决定要继续读书？');
  f.add('请审批办公室装修颜色。');
  f.add('Agent 审批：所有金额仍要审批。', {}, f.other.id);
  for (const query of ['我之前为什么决定涉及金额的操作要人工审批？', '我上次为什么决定金额相关操作要审批？']) {
    const found = f.run('tormie_notes_search', { query, mode: 'hybrid' });
    assert.deepEqual(new Set(found.items.map(item => item.ref.record_id)), new Set([old.id, current.id]));
    assert.ok(found.coverage.indexed_revisions > 0);
    for (const item of found.items) {
      const original = item.ref.record_id === old.id ? old : current;
      assert.equal(item.match_kind, 'partial');
      assert.equal(item.ref.version, 1);
      assert.equal(f.run('tormie_notes_read', item.read_args).text, original.text);
    }
    assert.equal(f.run('tormie_notes_search', { query, mode: 'literal' }).items.length, 0);
  }
});

test('cached searches reapply grant exclusions and live data on replay', t => {
  const f = fixture(t);
  const work = f.add('Synthetic alpha work note.');
  const query = { query: 'alpha', mode: 'hybrid' };
  const search = options => f.run('tormie_notes_search', query, { budget: 10000, ...options });
  assert.equal(search().items[0].ref.record_id, work.id);
  assert.equal(search({ excludedSources: [{ ...ref(work), coordinate: 'original_text' }] }).items.length, 0);
  assert.equal(search({ scope: { kind: 'selected', refs: [] } }).items.length, 0);
  f.store.updateRecord(f.user.id, work.id, { text: 'Synthetic revised.', expected_version: 1 }, 'cached-edit');
  assert.equal(search().items.length, 0);
});

test('full-text index backfills prior records and repairs changes written by an older connection', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const directory = mkdtempSync(join(tmpdir(), 'tormie-index-upgrade-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const initial = new Store(directory);
  const user = initial.createUser('index-upgrade@example.invalid', 'synthetic-password').id;
  const record = initial.createRecord(user, { text: '合成北京短词。' }, 'prior-record');
  // Removing only derived search state recreates the schema an older service leaves.
  initial.db.exec(`DROP TRIGGER note_fulltext_insert; DROP TRIGGER note_fulltext_update; DROP TRIGGER note_fulltext_delete;
    DROP TABLE note_fulltext; DROP TABLE note_fulltext_pending;`);
  initial.close();
  const current = new Store(directory);
  t.after(() => current.close());
  const older = new DatabaseSync(join(directory, 'tormie.sqlite'));
  t.after(() => older.close());
  const query = q => current.listRecords(user, { q, match: 'keywords' }).total;
  assert.equal(query('北京'), 1);
  older.prepare('UPDATE records SET text=? WHERE id=?').run('合成上海短词。', record.id);
  assert.equal(query('北京'), 0);
  assert.equal(query('上海'), 1);
  older.prepare('UPDATE records SET deleted_at=? WHERE id=?').run('2026-11-27T00:00:00Z', record.id);
  assert.equal(query('上海'), 0);
  assert.equal(current.db.prepare('SELECT count(*) AS n FROM note_fulltext WHERE record_id=?').get(record.id).n, 0);
});

test('progressive Notes search pages exact results before spelling matches within the same scope', async t => {
  const f = fixture(t);
  const before = '2026-12-01T00:00:00Z';
  const first = f.add('Tormei', { tags: ['Research'], captured_at: '2026-11-04T00:00:00Z' });
  const second = f.add('Ｔｏｒｍｅｉ', { tags: ['Research'], captured_at: '2026-11-03T00:00:00Z' });
  const typo = f.add('Synthetic original.', { tags: ['Research'], captured_at: '2026-11-06T00:00:00Z', meta: { transcript: { text: 'Tormie' } } });
  f.add('Tormie', { tags: ['Other'] });
  f.add('Tormie', { tags: ['Research'], captured_at: before });
  f.add('Tormei', { tags: ['Research'] }, f.other.id);
  const args = {q:'Tormei', match:'keywords', search_order:'exact_first', limit:1, tag:'#Research', captured_before:before};
  const read = options => f.store.listRecords(f.user.id, { ...args, ...options }, {revisionEpoch:'test'});
  const page = await read();
  assert.equal(page.search_stage, 'exact');
  assert.equal(page.next_search_stage, 'exact');
  assert.deepEqual(page.records.map(note => note.id), [first.id]);
  const next = await read({cursor:page.next_cursor});
  assert.equal(next.next_search_stage, 'spelling');
  assert.deepEqual(next.records.map(note => note.id), [second.id]);
  const additional = await read({cursor:next.next_cursor});
  assert.equal(additional.search_stage,'spelling');
  assert.equal(additional.notes_revision,page.notes_revision);
  assert.deepEqual(additional.records.map(note => note.id), [typo.id]);
  assert.equal(additional.next_cursor,null);
  await assert.rejects(async () => read({q:'Another',cursor:next.next_cursor}), {code:'invalid_cursor'});
  const typoOnly = await read({q:'Tromei'});
  assert.equal(typoOnly.records.length,0);
  assert.equal(typoOnly.next_search_stage,'spelling');
  const requested = await read({if_revision:page.notes_revision});
  assert.equal(requested.unchanged,true);
});

test('progressive Notes search preserves normalized exact matches in multiple scripts', async t => {
  const f = fixture(t);
  for (const [sample, query] of [
    ['后续安排已确认', '安排'], ['京都で桜を見た', '京都'], ['서울에서 만났어요', '서울'],
    ['Café à Paris', 'CAFÉ'], ['Прогулка в Москве', 'МОСКВЕ'], ['بغداد صباحاً', 'بغداد'],
    ['दिल्ली का सफर', 'दिल्ली'], ['กรุงเทพมหานคร', 'กรุงเทพ'], ['Tel Aviv תל אביב', 'אביב'],
  ]) {
    const note = f.add(sample);
    const page = await f.store.listRecords(f.user.id,{q:query,match:'keywords',search_order:'exact_first'});
    assert.equal(page.search_stage,'exact',query);
    assert.deepEqual(page.records.map(record => record.id),[note.id],query);
    assert.equal(page.next_cursor,null,query);
  }
});

test('hybrid retrieval keeps the named place and both concepts when searching a paraphrased travel disruption',t=>{
  const {add,run}=fixture(t);
  const target=add('青岛渡轮延期');
  add('青岛航班晚点');
  add('厦门渡轮延期');
  add('青岛渡轮准点');
  for(const query of ['青岛轮渡晚点','青岛船班误点','青岛 ferry delayed']){
    const response=run('tormie_notes_search',{mode:'hybrid',query});
    assert.deepEqual(response.items.map(x=>x.ref.record_id),[target.id]);
    assert.equal(response.items[0].preview,target.text);
  }
  assert.equal(run('tormie_notes_search',{mode:'literal',query:'青岛轮渡晚点'}).items.length,0);
});

test('a unique distinctive relationship resolves to a saved person while generic, ambiguous and literal cases do not', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-relationship-search-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('relationship-owner@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  const add = text => store.createRecord(owner, { text }, randomUUID());
  const run = (args, options = {}) => tools.execute(owner, 'tormie_notes_search', { limit: 10, ...args }, { scope: { kind: 'library' }, budget: 10000, ...options });
  const savePerson = (name, alias, relationship) => library.contacts.decide(owner, 'save', {
    profile: { name, alias, tags: [], relationship, company: '', email: '', phone: '', notes: '' }
  }, randomUUID());
  library.collections.settings(owner, { mode: 'read' });
  savePerson('林知秋', '小秋', '跑友');
  savePerson('陈默', '', '同事');
  savePerson('周予安', '', '邻居');
  const tea = add('林知秋喜欢桂花茶。');
  add('周予安送了我陶瓷盖子。');
  const found = run({ query: '跑友 桂花茶', mode: 'hybrid' });
  assert.deepEqual(found.items.map(item => item.ref.record_id), [tea.id]);
  assert.deepEqual(found.resolved_aliases, [{ term: '跑友', name: '林知秋' }]);
  assert.ok(found.items.every(item => item.match_kind === 'alias'));
  assert.deepEqual(run({ query: '跑友', mode: 'hybrid' }).items.map(item => item.ref.record_id), [tea.id]);
  assert.equal(run({ query: '同事 陶瓷盖子', mode: 'hybrid' }).items.length, 0);
  assert.equal(run({ query: '跑友 桂花茶', mode: 'literal' }).items.length, 0);
  savePerson('另一位邻居', '', '邻居');
  assert.equal(run({ query: '邻居 陶瓷盖子', mode: 'hybrid' }).items.length, 0);
  library.collections.settings(owner, { mode: 'off' });
  assert.equal(run({ query: '跑友 桂花茶', mode: 'hybrid' }).items.length, 0);
});

test('saved place associations combine with content clues and natural place phrasing', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-place-clue-search-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = store.createUser('place-clue@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('place-clue-peer@example.invalid', 'synthetic-password').id;
  const tools = new CardTools(store);
  const add = (text, extra = {}, user = owner) => store.createRecord(user, { text, ...extra }, randomUUID());
  const run = (args, options = {}) => tools.execute(owner, 'tormie_notes_search', { limit: 10, ...args }, { scope: { kind: 'library' }, budget: 10000, ...options });
  const placeOnly = add('今天散步很舒服。'), other = add('银沙滩附近新开了咖啡店。'), peerNote = add('今天散步很舒服。', {}, peer);
  const placeRow = (record, user) => store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)')
    .run(user, record.id, 'captured', 'osm:node/1', JSON.stringify({ id: 'osm:node/1', label: '银沙滩', aliases: ['银沙滩'] }), JSON.stringify(['银沙滩', 'yinshatan']));
  placeRow(placeOnly, owner); placeRow(other, owner); placeRow(peerNote, peer);
  const exact = run({ query: '银沙滩', mode: 'hybrid' });
  assert.deepEqual(new Set(exact.items.map(item => item.ref.record_id)), new Set([placeOnly.id, other.id]));
  const mixed = run({ query: '银沙滩 散步', mode: 'hybrid' });
  assert.ok(mixed.items.some(item => item.ref.record_id === placeOnly.id));
  assert.equal(mixed.items.some(item => item.ref.record_id === other.id), false);
  assert.equal(mixed.items.some(item => item.ref.record_id === peerNote.id), false);
  assert.equal(mixed.query_info.place_filter, '银沙滩');
  assert.ok(run({ query: '在银沙滩散步', mode: 'hybrid' }).items.some(item => item.ref.record_id === placeOnly.id));
  const phrase = run({ query: '在银沙滩', mode: 'hybrid' });
  assert.deepEqual(new Set(phrase.items.map(item => item.ref.record_id)), new Set([placeOnly.id, other.id]));
  assert.ok(phrase.items.every(item => item.match_kind === 'place'));
  assert.equal(run({ query: '银沙滩 散步', mode: 'literal' }).items.length, 0);
  assert.equal(run({ query: '银沙滩 咖啡', mode: 'hybrid' }).items.some(item => item.ref.record_id === placeOnly.id), false);
});

test('combined place and media constraints find place-linked media without text clues', t => {
  const { store, user, add, run } = fixture(t);
  const imageAt = add('黄昏海边', { kind: 'image' });
  const imageElsewhere = add('海边日落', { kind: 'image' });
  const textAt = add('今天散步很舒服。');
  const placeRow = record => store.db.prepare('INSERT INTO record_places VALUES(?,?,?,?,?,?)')
    .run(user.id, record.id, 'captured', 'osm:node/1', JSON.stringify({ id: 'osm:node/1', label: '银沙滩', aliases: ['银沙滩'] }), JSON.stringify(['银沙滩', 'yinshatan']));
  placeRow(imageAt); placeRow(textAt);
  const noClue = run('tormie_notes_search', { query: '银沙滩 照片', mode: 'hybrid' });
  assert.deepEqual(new Set(noClue.items.map(item => item.ref.record_id)), new Set([imageAt.id]));
  assert.deepEqual(noClue.query_info.combined_filter, { media: 'image', place: '银沙滩' });
  const withClue = run('tormie_notes_search', { query: '银沙滩 照片 海边', mode: 'hybrid' });
  assert.deepEqual(new Set(withClue.items.map(item => item.ref.record_id)), new Set([imageAt.id]));
  assert.equal(withClue.items.some(item => item.ref.record_id === imageElsewhere.id), false);
  const natural = run('tormie_notes_search', { query: '银沙滩的照片', mode: 'hybrid' });
  assert.deepEqual(new Set(natural.items.map(item => item.ref.record_id)), new Set([imageAt.id]));
  assert.equal(run('tormie_notes_search', { query: '银沙滩 照片', mode: 'literal' }).items.length, 0);
});

test('shared client concept matcher agrees with the service concept layer', async () => {
  const { conceptQuery, matchConceptLayer } = await import('../../server/card-search.mjs');
  const { conceptTextMatches } = await import('../../apps/web/retrieval-concepts.mjs');
  const samples = [
    ['budgeting', '整理房租、预算和押金清单。', true],
    ['budgeting coffee', '整理房租、预算和押金清单。', false],
    ['lessons learned', '季度复盘计划', true],
    ['换工作', '我准备跳槽了。', true],
    ['替换餐具的开销', '陶瓷盖子摔坏了，花了三百五。', true],
    ['opaqueidentifier', '整理房租、预算和押金清单。', false],
  ];
  for (const [query, text, expected] of samples) {
    const concept = conceptQuery(query);
    assert.equal(Boolean(matchConceptLayer(text, [], concept)), expected, query);
    assert.equal(conceptTextMatches(text, [], concept), expected, query);
  }
});
