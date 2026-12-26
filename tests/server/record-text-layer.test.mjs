import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordBodyLayer, derivedRecordBody, readableNoteText, searchableNoteBody } from '../../apps/web/record-text-layer.mjs';
import { recordTextLayer } from '../../server/record-text.mjs';
import { Store } from '../../server/store.mjs';

const legacyMeta = (layer) => ({ source: 'ios', ...(layer === undefined ? {} : { text_layer: layer }), transcript: { derived: true, text: '去 北 京 看 展 览。' } });

test('one passed classifier handles missing, null, empty, explicit, edited and malformed layers', () => {
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta() }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta(null) }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta('') }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta('derived_transcript') }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta('original_text') }), 'original_text');
  for (const malformed of ['Derived_Transcript', 'derived_transcript\u0000suffix', ' derived_transcript', 0, 1, false, true, {}, []])
    assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta(malformed) }), 'original_text', 'malformed ' + JSON.stringify(malformed));
  assert.equal(recordBodyLayer({ kind: 'audio', meta: { source: 'web', transcript: { derived: true } } }), 'original_text');
  assert.equal(recordBodyLayer({ kind: 'text', meta: legacyMeta() }), 'original_text');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: { source: 'ios', transcript: { derived: 1 } } }), 'original_text');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: { source: 'ios', transcript: { derived: 'true' } } }), 'original_text');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta('derived_transcript'), derivedTranscript: false }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: legacyMeta('original_text'), derivedTranscript: true }), 'original_text');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: { transcript: { derived: true } }, derivedTranscript: true }), 'derived_transcript');
  assert.equal(recordBodyLayer({ kind: 'audio', meta: { source: 'ios', transcript: { derived: true, edited: true, provider: 'user-edited' } } }), 'derived_transcript');
  assert.equal(derivedRecordBody({ kind: 'audio', meta: legacyMeta(null) }), true);
  assert.equal(readableNoteText({ text: '去 北 京 看 展 览。', kind: 'audio', meta: legacyMeta(null) }), '去北京看展览。');
  assert.equal(readableNoteText({ text: 'Synthetic caption.', kind: 'audio', meta: legacyMeta('original_text') }), 'Synthetic caption.');
  assert.equal(readableNoteText({ text: 'Malformed bytes.', kind: 'audio', meta: legacyMeta('bad') }), 'Malformed bytes.');
  assert.equal(readableNoteText({ text: 'Pending text', kind: 'audio', meta: legacyMeta(''), pendingEdit: { status: 'pending', text: 'Pending text' } }), 'Pending text');
  assert.equal(searchableNoteBody({ text: 'Malformed bytes.', kind: 'audio', meta: legacyMeta('bad') }), 'Malformed bytes.');
});

test('service storage, search and history follow the same layer rule without rewriting records', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'record-layer-'));
  const store = new Store(directory);
  const user = store.createUser('record-layer@example.invalid', 'synthetic-password').id;
  const other = store.createUser('record-layer-other@example.invalid', 'synthetic-password').id;
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const raw = '去 北 京 看 展 览。';
  const legacyNull = store.createRecord(user, { text: raw, kind: 'audio', meta: { source: 'ios', text_layer: null, transcript: { derived: true, text: raw } } }, 'legacy-null');
  const legacyEmpty = store.createRecord(user, { text: raw, kind: 'audio', meta: { source: 'ios', text_layer: '', transcript: { derived: true, text: raw } } }, 'legacy-empty');
  const malformed = store.createRecord(user, { text: 'Malformed original bytes.', kind: 'audio', meta: { source: 'ios', text_layer: 'derived_transcript\u0000suffix', transcript: { derived: true, text: 'Synthetic attached transcript.' } } }, 'malformed-layer');
  const malformedPlain = store.createRecord(user, { text: 'Malformed without transcript.', kind: 'audio', meta: { source: 'ios', text_layer: 0 } }, 'malformed-no-transcript');
  const dual = store.createRecord(user, { text: 'Synthetic caption.', kind: 'audio', meta: { source: 'ios', text_layer: 'original_text', transcript: { derived: true, text: 'Synthetic attached words.' } } }, 'dual-layer');
  const edited = store.createRecord(user, { text: '去北京看展览。', kind: 'audio', meta: { source: 'ios', text_layer: 'derived_transcript', transcript: { derived: true, edited: true, provider: 'user-edited', text: '去北京看展览。' } } }, 'edited-derived');

  assert.deepEqual(recordTextLayer(legacyNull), { text: raw, coordinate: 'derived_transcript' });
  assert.deepEqual(recordTextLayer(legacyEmpty), { text: raw, coordinate: 'derived_transcript' });
  assert.throws(() => recordTextLayer(legacyNull, 'original_text'), { status: 409, code: 'source_coordinate_missing' });
  assert.throws(() => recordTextLayer(legacyEmpty, 'original_text'), { status: 409, code: 'source_coordinate_missing' });
  assert.deepEqual(recordTextLayer(malformed), { text: 'Malformed original bytes.', coordinate: 'original_text' });
  assert.deepEqual(recordTextLayer(malformed, 'derived_transcript'), { text: 'Synthetic attached transcript.', coordinate: 'derived_transcript' });
  assert.deepEqual(recordTextLayer(malformedPlain), { text: 'Malformed without transcript.', coordinate: 'original_text' });
  assert.throws(() => recordTextLayer(malformedPlain, 'derived_transcript'), { status: 409, code: 'source_coordinate_missing' });
  assert.deepEqual(recordTextLayer(dual), { text: 'Synthetic caption.', coordinate: 'original_text' });
  assert.deepEqual(recordTextLayer(dual, 'derived_transcript'), { text: 'Synthetic attached words.', coordinate: 'derived_transcript' });
  assert.deepEqual(recordTextLayer(edited), { text: '去北京看展览。', coordinate: 'derived_transcript' });
  assert.throws(() => recordTextLayer(dual, 'other'), { status: 400, code: 'invalid_source_coordinate' });

  const keyword = q => store.listRecords(user, { q, match: 'keywords' }).records.map(record => record.id);
  assert.deepEqual(keyword('北京').sort(), [edited.id, legacyEmpty.id, legacyNull.id].sort());
  assert.deepEqual(keyword('Malformed original'), [malformed.id]);
  const literal = store.listRecords(user, { q: raw, match: 'literal' }).records.map(record => record.id).sort();
  assert.deepEqual(literal, [legacyEmpty.id, legacyNull.id].sort());
  assert.equal(store.listRecords(other, { q: '北京' }).records.length, 0);

  for (const record of [legacyNull, legacyEmpty, malformed, malformedPlain, dual, edited]) {
    const saved = store.getRecord(user, record.id);
    assert.equal(saved.record.version, 1);
    assert.equal(saved.record.text, record.text);
    assert.deepEqual(saved.record.meta, record.meta);
    assert.equal(saved.versions.length, 1);
    assert.deepEqual(saved.versions[0].meta ?? saved.versions[0].snapshot.meta, record.meta);
  }
  assert.equal(store.db.prepare("SELECT count(*) AS count FROM note_index_meta WHERE name='speech-search-v2'").get().count, 1);
});

test('legacy iOS captions remain originals when an edit makes the two layers identical', t => {
  const directory = mkdtempSync(join(tmpdir(), 'record-layer-edit-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('edit@example.invalid', 'synthetic-password').id;
  for (const field of ['text', 'transcript_text']) {
    const note = store.createRecord(user, { kind: 'audio', text: 'Typed', meta: {
      source: 'ios', transcript: { derived: true, text: 'Spoken' }
    } }, 'create-' + field);
    const same = field === 'text' ? 'Spoken' : 'Typed';
    store.updateRecord(user, note.id, { expected_version: 1, [field]: same }, 'match-' + field);
    const edited = store.updateRecord(user, note.id, { expected_version: 2, transcript_text: 'Corrected' }, 'edit-' + field);
    assert.equal(edited.text, same);
    assert.equal(recordTextLayer(edited).coordinate, 'original_text');
    assert.equal(recordTextLayer(edited, 'derived_transcript').text, 'Corrected');
    assert.deepEqual(store.getRecord(user, note.id).versions[0].meta, note.meta);
  }
});
