import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { recordTextLayer } from '../../server/record-text.mjs';

const raw = '去 北 京 看 展 览。';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'note-search-'));
  const store = new Store(directory);
  const user = store.createUser('note-search@example.invalid', 'synthetic-password').id;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { directory, store, user };
}

const ids = (store, user, q, options = {}) =>
  store.listRecords(user, { q, match: 'keywords', ...options }).records.map(record => record.id);

test('keyword search follows displayed automatic speech while preserving literal originals', t => {
  const { store, user } = fixture(t);
  const derived = store.createRecord(user, {
    text: raw, kind: 'audio',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'doubao', text: raw } },
  }, 'derived');
  const edited = store.createRecord(user, {
    text: raw, kind: 'audio',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'user-edited', edited: true, text: raw } },
  }, 'edited');
  const corrected = store.createRecord(user, {
    text: '去北京看展览。', kind: 'audio',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'user-edited', edited: true, text: '去北京看展览。' } },
  }, 'corrected');
  const attached = store.createRecord(user, {
    text: '手写原文 保留 空格', kind: 'audio',
    meta: { source: 'web', text_layer: 'original_text', transcript: { derived: true, provider: 'doubao', text: '这里 有 一段， 里面有 New York 和 42 个例子。' } },
  }, 'attached');

  assert.equal(derived.meta.transcript.text, raw);
  assert.deepEqual(ids(store, user, '北京').sort(), [corrected.id, derived.id].sort());
  assert.deepEqual(ids(store, user, '北 京').sort(), [corrected.id, derived.id, edited.id].sort());
  assert.deepEqual(ids(store, user, '北').sort(), [corrected.id, derived.id, edited.id].sort());
  assert.deepEqual(ids(store, user, '北京', { search_order: 'exact_first' }).sort(), [corrected.id, derived.id].sort());
  assert.deepEqual(ids(store, user, '这里有一'), [attached.id]);
  assert.deepEqual(ids(store, user, '一段'), [attached.id]);
  assert.deepEqual(ids(store, user, 'New York'), [attached.id]);
  assert.equal(ids(store, user, '保留空格').length, 0);
  assert.deepEqual(ids(store, user, '北京', { match: 'literal' }), [corrected.id]);
  assert.deepEqual(ids(store, user, '北 京', { match: 'literal' }).sort(), [derived.id, edited.id].sort());
  assert.equal(ids(store, user, '北京').includes(edited.id), false);
  assert.equal(ids(store, user, '北京').includes(attached.id), false);

  const saved = store.getRecord(user, derived.id).record;
  assert.equal(saved.text, raw);
  assert.equal(saved.meta.transcript.text, raw);
  assert.deepEqual(recordTextLayer(saved, 'derived_transcript'), { text: raw, coordinate: 'derived_transcript' });
  assert.equal(store.getRecordVersion(user, derived.id, 1).record.text, raw);
});

test('existing indexed rows are rebuilt once for displayed speech search', t => {
  const directory = mkdtempSync(join(tmpdir(), 'note-search-'));
  const store = new Store(directory);
  const user = store.createUser('note-search-migrate@example.invalid', 'synthetic-password').id;
  let reopened;
  t.after(() => { reopened?.close(); rmSync(directory, { recursive: true, force: true }); });
  const derived = store.createRecord(user, {
    text: raw, kind: 'audio',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'doubao', text: raw } },
  }, 'derive');
  const edited = store.createRecord(user, {
    text: raw, kind: 'audio',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'user-edited', edited: true, text: raw } },
  }, 'edit');
  // Simulate the previous release's raw-only FTS rows and missing migration mark.
  store.db.prepare("DELETE FROM note_index_meta WHERE name='note-search-v3'").run();
  store.db.exec('DELETE FROM note_fulltext; DELETE FROM note_fulltext_pending;');
  store.db.prepare('INSERT INTO note_fulltext(record_id,user_id,body,transcript,tags,assets,han_pairs) VALUES(?,?,?,?,?,?,?)')
    .run(derived.id, user, '去 北 京 看 展 览。', '去 北 京 看 展 览。', '', '', '');
  store.close();

  reopened = new Store(directory);
  assert.equal(reopened.db.prepare('SELECT count(*) AS count FROM note_fulltext').get().count, 2);
  assert.equal(reopened.db.prepare("SELECT count(*) AS count FROM note_index_meta WHERE name='note-search-v3'").get().count, 1);
  assert.deepEqual(ids(reopened, user, '北京'), [derived.id]);
  assert.deepEqual(ids(reopened, user, '北 京').sort(), [derived.id, edited.id].sort());
  assert.equal(reopened.getRecord(user, derived.id).record.text, raw);
  assert.equal(reopened.db.prepare("SELECT v FROM note_fulltext_config WHERE k='secure-delete'").get().v, 1);
  reopened.db.prepare('UPDATE records SET text=? WHERE id=?').run('Synthetic replacement', derived.id);
  assert.equal(reopened.db.prepare('SELECT count(*) AS n FROM note_fulltext WHERE record_id=?').get(derived.id).n, 0);
  assert.equal(reopened.db.prepare('SELECT count(*) AS n FROM note_fulltext_pending WHERE record_id=?').get(derived.id).n, 1);
});

test('list keyword search matches pure media type queries by kind and attachment MIME', t => {
  const directory = mkdtempSync(join(tmpdir(), 'note-search-media-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('note-search-media@example.invalid', 'synthetic-password').id;
  const other = store.createUser('note-search-media-peer@example.invalid', 'synthetic-password').id;
  const audio = store.createRecord(user, { text: '周六录音', kind: 'audio' }, 'media-audio');
  const image = store.createRecord(user, { text: '周末散步', kind: 'image' }, 'media-image');
  const pdf = store.createAsset(user, { filename: '归档.bin', mimeType: 'application/pdf', bytes: Buffer.from('pdf') });
  const file = store.createRecord(user, { text: '材料', kind: 'file', assets: [pdf] }, 'media-file');
  const text = store.createRecord(user, { text: '关于语音的笔记。' }, 'media-text');
  const peer = store.createRecord(other, { text: '周末录音', kind: 'audio' }, 'media-peer');
  const keyword = q => store.listRecords(user, { q, match: 'keywords' }).records.map(record => record.id).sort();
  assert.deepEqual(keyword('语音'), [audio.id, text.id].sort());
  assert.deepEqual(keyword('我的照片'), [image.id]);
  assert.deepEqual(keyword('附件'), [file.id]);
  assert.deepEqual(keyword('语音 咖啡'), []);
  assert.deepEqual(store.listRecords(user, { q: '语音', match: 'literal' }).records.map(record => record.id), [text.id]);
  assert.equal(keyword('语音').includes(peer.id), false);
});

test('list keyword search resolves saved People aliases in both directions when collections are readable', t => {
  const directory = mkdtempSync(join(tmpdir(), 'note-search-alias-'));
  const store = new Store(directory), library = new Library(store);
  store.library = library;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('note-search-alias@example.invalid', 'synthetic-password').id;
  const other = store.createUser('note-search-alias-peer@example.invalid', 'synthetic-password').id;
  const canonical = store.createRecord(user, { text: '林知秋喜欢桂花茶。' }, 'canonical-person');
  const aliasOnly = store.createRecord(user, { text: '小秋约我周末喝茶。' }, 'alias-person');
  store.createRecord(other, { text: '林知秋 隔壁账号' }, 'other-alias');
  library.collections.settings(user, { mode: 'read' });
  library.contacts.decide(user, 'save', {
    profile: { name: '林知秋', alias: '小秋', tags: [], relationship: '', company: '', email: '', phone: '', notes: '' }
  }, randomUUID());
  const keyword = (q, options = {}) => store.listRecords(user, { q, match: 'keywords', ...options }).records.map(record => record.id).sort();
  const expected = [canonical.id, aliasOnly.id].sort();
  assert.deepEqual(keyword('小秋'), expected);
  assert.deepEqual(keyword('林知秋'), expected);
  assert.deepEqual(keyword('小秋', { search_order: 'exact_first' }), expected);
  library.collections.settings(user, { mode: 'off' });
  assert.deepEqual(keyword('小秋'), [aliasOnly.id]);
  assert.deepEqual(keyword('林知秋'), [canonical.id]);
  assert.deepEqual(store.listRecords(user, { q: '小秋', match: 'literal' }).records.map(record => record.id), [aliasOnly.id]);
});

test('list keyword search combines a media kind with remaining clues and preserves literal matches', t => {
 const directory = mkdtempSync(join(tmpdir(), 'note-search-mixed-media-'));
 const store = new Store(directory);
 t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
 const user = store.createUser('note-search-mixed@example.invalid', 'synthetic-password').id;
 const audio = store.createRecord(user, { text: '随手记', kind: 'audio', meta: { text_layer: 'original_text', transcript: { text: '早上买咖啡，收据放在桌上。', derived: true, provider: 'doubao' } } }, 'mixed-audio');
 const image = store.createRecord(user, { text: '收据归档', kind: 'image' }, 'mixed-image');
 const text = store.createRecord(user, { text: '咖啡清单' }, 'mixed-text');
 const literal = store.createRecord(user, { text: '语音 咖啡记录' }, 'mixed-literal');
 const keyword = q => store.listRecords(user, { q, match: 'keywords' }).records.map(record => record.id).sort();
 assert.deepEqual(keyword('语音 咖啡'), [audio.id, literal.id].sort());
 assert.deepEqual(keyword('照片 收据'), [image.id]);
 assert.deepEqual(keyword('语音 收据'), [audio.id]);
 assert.equal(keyword('语音 咖啡').includes(text.id), false);
 assert.equal(keyword('语音 咖啡').includes(image.id), false);
});

test('text attachment content is indexed as a derived layer and refreshed on replacement', t => {
 const directory = mkdtempSync(join(tmpdir(), 'note-search-asset-text-'));
 const store = new Store(directory);
 t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
 const user = store.createUser('note-search-asset-text@example.invalid', 'synthetic-password').id;
 const memo = store.createAsset(user, { filename: 'memo.txt', mimeType: 'text/plain', bytes: Buffer.from('周末备忘：去青岛看海，带相机。') });
 const page = store.createAsset(user, { filename: 'plan.html', mimeType: 'text/html', bytes: Buffer.from('<h1>计划</h1><p>买蓝莓和酸奶</p>') });
 const file = store.createRecord(user, { text: '附件归档', kind: 'file', assets: [memo] }, 'asset-memo');
 const html = store.createRecord(user, { text: '网页附件', kind: 'file', assets: [page] }, 'asset-html');
 const keyword = q => store.listRecords(user, { q, match: 'keywords' }).records.map(record => record.id).sort();
 assert.deepEqual(keyword('青岛'), [file.id]);
 assert.deepEqual(keyword('蓝莓'), [html.id]);
 assert.equal(keyword('h1').includes(html.id), false);
 store.captureAssetText(user, memo.id, Buffer.from('更新：去苏州看园林。'));
 assert.deepEqual(keyword('青岛'), []);
 assert.deepEqual(keyword('苏州'), [file.id]);
});
