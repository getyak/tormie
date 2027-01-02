import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store, sha } from '../../server/store.mjs';

const tags = await import('../../server/tags.mjs').catch(() => ({}));
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-tags-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('tags-synthetic@example.invalid', 'synthetic-password');
  return { store, user, directory };
}

test('tag membership looks up exact and descendant paths through the owned tag index', t => {
  const { store, user } = fixture(t);
  const direct = store.createRecord(user.id, { text: 'Saved directly', tags: ['#scope', '#scope/children'] }, 'direct');
  const child = store.createRecord(user.id, { text: 'Saved below the scope', tags: ['#scope/项目/一'] }, 'child');
  store.createRecord(user.id, { text: 'Nearby paths', tags: ['#scope0', '#scope-other/child', '#Scope/child'] }, 'nearby');
  const peer = store.createUser('other-tags@example.invalid', 'synthetic-password');
  store.createRecord(peer.id, { text: 'Unrelated workspace', tags: ['#scope/children'] }, 'peer');
  const prepare = store.db.prepare.bind(store.db), plans = [];
  store.db.prepare = sql => {
    const statement = prepare(sql);
    if (/FROM records WHERE/.test(sql) && /record_tags/.test(sql)) {
      const inspect = args => plans.push(...prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).map(row => row.detail));
      return {
        get(...args) { inspect(args); return statement.get(...args); },
        all(...args) { inspect(args); return statement.all(...args); },
      };
    }
    return statement;
  };
  const result = store.listRecords(user.id, { tag: '#scope' });
  assert.equal(result.total, 2);
  assert.deepEqual(new Set(result.records.map(record => record.id)), new Set([direct.id, child.id]));
  assert.ok(plans.some(plan => /tag_owner_path.*user_id=\? AND tag=\?/.test(plan)), plans.join(' · '));
  assert.ok(plans.some(plan => /tag_owner_path.*user_id=\? AND tag>\? AND tag<\?/.test(plan)), plans.join(' · '));
});

test('tag lexer retains Unicode/source spans and ignores URL fragments, word joins and headings', () => {
  assert.equal(typeof tags.tagSpans, 'function');
  const text = '🙂 #工作/项目，#C++ #a_b #50% #🌿/日常 word#joined https://example.invalid/#fragment\n# Heading';
  const spans = tags.tagSpans(text);
  assert.deepEqual(spans.map(x => x.tag), ['#工作/项目', '#C++', '#a_b', '#50%', '#🌿/日常']);
  assert.ok(spans.every(x => text.slice(x.start, x.end) === x.tag));
  assert.deepEqual(tags.extractTags('#one #one #two'), ['#one', '#two']);
});

test('longest imported label wins without interpreting source text or inventing parent labels', () => {
  assert.equal(typeof tags.extractTags, 'function');
  const text = '#parent/child #two words #C++ #unfinished/ #/bad #bad//path <script>literal</script>';
  assert.deepEqual(tags.extractTags(text, ['#parent', '#parent/child', '#two words', '#C++']), ['#parent/child', '#two words', '#C++']);
  assert.equal(tags.normalizeTag('parent/child'), '#parent/child');
  assert.equal(tags.normalizeTag('#bad//path'), null);
});

test('citation link destinations stay provenance instead of personal tags', (t) => {
  assert.deepEqual(tags.extractTags('See [source](#tormie-source/123e4567-e89b-12d3-a456-426614174000/2/original_text) and #real'), ['#real']);
  assert.equal(tags.isInternalSourceTag('#tormie-source/123e4567-e89b-12d3-a456-426614174000/2/original_text'), true);
  assert.equal(tags.isInternalSourceTag('#tormie-source'), true);
  assert.equal(tags.isInternalSourceTag('#Tormie'), false);
  const { store, user } = fixture(t);
  const record = store.createRecord(user.id, { text: 'See [source](#tormie-source/123e4567-e89b-12d3-a456-426614174000/2/original_text) and #real' }, 'cited');
  assert.deepEqual(new Set(record.tags), new Set(['#real']));
  const legacy = store.createRecord(user.id, { text: 'Legacy metadata', tags: ['#tormie-source/123e4567-e89b-12d3-a456-426614174000/1/original_text', '#kept'] }, 'legacy');
  assert.ok(legacy.tags.includes('#kept'));
  const listed = store.listTags(user.id).tags.map(tag => tag.path);
  assert.deepEqual(new Set(listed), new Set(['#kept', '#real']));
});

test('URL queries cannot turn fragments into labels even after tag punctuation', () => {
  assert.deepEqual(tags.extractTags('https://example.invalid/?#fragment https://example.invalid?q=#query ftp://example.invalid/;#file https://example.invalid/foo(#nested www.example.invalid/?#www #real'), ['#real']);
});

test('capture derives tags without changing raw words and edit removes legacy inline tags but keeps metadata labels', t => {
  const { store, user } = fixture(t);
  const raw = '\n Synthetic #工作/项目 and #old.  \n';
  const first = store.createRecord(user.id, { text: raw, tags: ['#metadata'] }, 'capture');
  assert.equal(first.text, raw);
  assert.deepEqual(new Set(first.tags), new Set(['#metadata', '#工作/项目', '#old']));
  const second = store.updateRecord(user.id, first.id, { text: 'Changed #new', tags: first.tags, expected_version: 1 }, 'edit');
  assert.deepEqual(new Set(second.tags), new Set(['#metadata', '#new']));
  assert.equal(store.listRecords(user.id, { tag: '#old' }).total, 0);
  assert.equal(store.listRecords(user.id, { tag: '#new' }).total, 1);
  assert.equal(store.getRecord(user.id, first.id).versions[0].text, raw);
  assert.deepEqual(store.getRecord(user.id, first.id).versions[0].tags, first.tags);
});

test('another record cannot change old inline ownership or reveal hidden taxonomy during capture', t => {
  const { store, user } = fixture(t);
  const old = store.createRecord(user.id, { text: '#two words' }, 'short');
  assert.deepEqual(old.tags, ['#two']);
  store.createRecord(user.id, { text: 'Unrelated metadata.', tags: ['#two words', '#secret project'] }, 'long');
  const edited = store.updateRecord(user.id, old.id, { text: 'No labels now', tags: old.tags, expected_version: 1 }, 'remove');
  assert.deepEqual(edited.tags, []);
  const independent = store.createRecord(user.id, { text: '#secret project' }, 'independent');
  assert.deepEqual(independent.tags, ['#secret']);
});

test('metadata-only PATCH retains the existing exact inline taxonomy without reinterpreting its words', t => {
  const { store, user } = fixture(t);
  const old = store.createRecord(user.id, { text: '#two words', tags: ['#two words'] }, 'multiword');
  const edited = store.updateRecord(user.id, old.id, { tags: ['#metadata'], expected_version: 1 }, 'metadata');
  assert.deepEqual(new Set(edited.tags), new Set(['#metadata', '#two words']));
  assert.equal(store.listRecords(user.id, { tag: '#two words' }).total, 1);
  assert.equal(store.listRecords(user.id, { tag: '#two' }).total, 0);
});

test('an indexed empty result does not cause a full index rewrite on every restart', t => {
  const { store, user, directory } = fixture(t);
  store.createRecord(user.id, { text: '#real' }, 'real');
  store.createRecord(user.id, { text: 'https://example.invalid/#fragment\n# Heading' }, 'empty');
  store.db.exec('CREATE TABLE index_audit(value INTEGER); CREATE TRIGGER index_audit_delete AFTER DELETE ON record_tags BEGIN INSERT INTO index_audit VALUES(1); END;');
  const reopened = new Store(directory);
  try {
    assert.equal(reopened.db.prepare('SELECT count(*) AS n FROM index_audit').get().n, 0);
    assert.equal(reopened.listRecords(user.id, { tag: '#real' }).total, 1);
  } finally { reopened.close(); }
});

test('tag scope matches slash descendants, literal wildcard characters and intersects search before pagination', t => {
  const { store, user } = fixture(t);
  for (const [i, text] of ['target #work', 'target #work/one', 'target #work/two', 'target #workbook', 'other #work', 'target #50%/x', 'target #500/x', 'target #a_b', 'target #axb'].entries()) {
    store.createRecord(user.id, { text, captured_at: new Date(1700000000000 + i * 1000).toISOString() }, 'capture-' + i);
  }
  const first = store.listRecords(user.id, { tag: '#work', q: 'target', limit: 2 });
  assert.equal(first.total, 3);
  assert.equal(first.records.length, 2);
  assert.ok(first.next_cursor);
  const last = store.listRecords(user.id, { tag: '#work', q: 'target', limit: 2, cursor: first.next_cursor });
  assert.equal(last.total, 3);
  assert.equal(last.records.length, 1);
  assert.equal(new Set([...first.records, ...last.records].map(x => x.id)).size, 3);
  assert.equal(store.listRecords(user.id, { tag: '#50%' }).total, 1);
  assert.equal(store.listRecords(user.id, { tag: '#a_b' }).total, 1);
  assert.equal(store.listRecords(user.id, { tag: '#Work' }).total, 0);
  assert.throws(() => store.listRecords(user.id, { tag: '#bad//path' }), error => error.code === 'invalid_tag');
});

test('tag catalog counts each record once per parent and never crosses owners or soft deletion', t => {
  const { store, user } = fixture(t);
  assert.equal(typeof store.listTags, 'function');
  const other = store.createUser('other-tags@example.invalid', 'synthetic-password');
  store.createRecord(user.id, { text: '#work/one #work/two' }, 'one');
  store.createRecord(user.id, { text: '#work', captured_at: '2026-11-26T01:00:00Z' }, 'two');
  const removed = store.createRecord(user.id, { text: '#gone' }, 'removed');
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), removed.id);
  store.createRecord(other.id, { text: '#secret' }, 'other');
  const catalog = store.listTags(user.id).tags;
  assert.deepEqual(catalog.find(x => x.path === '#work'), { path: '#work', name: 'work', parent: null, count: 2, direct_count: 1, implicit: false, last_used_at: '2026-11-26T01:00:00.000Z' });
  assert.equal(catalog.find(x => x.path === '#work/one').parent, '#work');
  assert.ok(!catalog.some(x => x.path === '#gone' || x.path === '#secret'));
  assert.equal(store.listRecords(other.id, { tag: '#work' }).total, 0);
});

test('tag pages deduplicate overlapping descendants and reread membership after edits and deletion', t => {
  const { store, user } = fixture(t);
  const peer = store.createUser('tag-pages-peer@example.invalid', 'synthetic-password');
  const one = store.createRecord(user.id, { text: 'target #scope #scope/a #scope/b' }, 'one');
  const two = store.createRecord(user.id, { text: 'target #scope/a' }, 'two');
  store.createRecord(user.id, { text: 'unmatched #scope' }, 'unmatched');
  store.createRecord(peer.id, { text: 'target #scope' }, 'peer');
  const first = store.listRecords(user.id, { tag: '#scope', q: 'target', limit: 1 });
  const next = store.listRecords(user.id, { tag: '#scope', q: 'target', limit: 1, cursor: first.next_cursor });
  assert.equal(first.total, 2);
  assert.equal(next.total, 2);
  assert.deepEqual(new Set([...first.records, ...next.records].map(record => record.id)), new Set([one.id, two.id]));
  assert.equal(next.next_cursor, null);
  store.updateRecord(user.id, one.id, { text: 'target #elsewhere', expected_version: 1 }, 'move');
  assert.deepEqual(store.listRecords(user.id, { tag: '#scope', q: 'target' }).records.map(record => record.id), [two.id]);
  assert.equal(store.listRecords(user.id, { tag: '#elsewhere' }).total, 1);
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(), two.id);
  assert.equal(store.listRecords(user.id, { tag: '#scope', q: 'target' }).total, 0);
});

test('imported spaces in hierarchy levels survive catalog to filter round trips', t => {
  const { store, user } = fixture(t);
  store.createRecord(user.id, { text: 'Source #work /child', tags: ['#work /child'] }, 'spaces');
  for (const node of store.listTags(user.id).tags) assert.equal(store.listRecords(user.id, { tag: node.path }).total, node.count);
});

test('derived index backfills legacy captures without rewriting record fields or immutable revisions', t => {
  const { store, user, directory } = fixture(t);
  const record = store.createRecord(user.id, { text: 'Legacy #legacy/child', tags: [] }, 'legacy');
  store.db.prepare('UPDATE records SET tags=? WHERE id=?').run('[]', record.id);
  store.db.exec('DROP TABLE record_tags');
  const snapshot = store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=?').get(record.id);
  const reopened = new Store(directory);
  try {
    assert.equal(reopened.listRecords(user.id, { tag: '#legacy' }).total, 1);
    assert.equal(reopened.db.prepare('SELECT tags FROM records WHERE id=?').get(record.id).tags, '[]');
    assert.deepEqual(reopened.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=?').get(record.id), snapshot);
    assert.equal(reopened.listTags(user.id).tags.find(x => x.path === '#legacy').implicit, true);
  } finally { reopened.close(); }
});

test('import source tags and markup remain exact while derived navigation gets hierarchy', t => {
  const { store, user } = fixture(t);
  const input = { text: 'Source #parent/child', tags: ['#parent/child'], meta: { source: 'flomo', source_id: 'synthetic-original', original_html: '<p>Source #parent/child</p>' } };
  const imported = store.importRecords(user.id, [input], 'import');
  store.createRecord(user.id, { text: '#unrelated' }, 'unrelated');
  const record = store.getRecord(user.id, imported.record_ids[0]).record;
  assert.deepEqual(record.tags, input.tags);
  assert.equal(record.meta.original_html, input.meta.original_html);
  assert.equal(store.listRecords(user.id, { tag: '#parent' }).total, 1);
  assert.deepEqual(store.getRecord(user.id, record.id).versions[0].tags, input.tags);
});

test('explicit transcription refreshes tag navigation immediately while retaining the original audio and revisions', t => {
  const { store, user, directory } = fixture(t);
  const assetID = randomUUID(), original = Buffer.from('Synthetic original audio bytes.');
  const path = join(directory, 'assets', user.id, sha(original));
  mkdirSync(join(directory, 'assets', user.id), { recursive: true });
  writeFileSync(path, original);
  store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(assetID, user.id, sha(original), 'Synthetic.wav', 'audio/wav', original.length, path, '2026-11-08T00:00:00.000Z');
  const audio = store.createRecord(user.id, { kind: 'audio', assets: [assetID] }, 'audio');
  const originalRevision = store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=1').get(audio.id);
  const originalAsset = store.asset(user.id, assetID);
  const first = store.saveRecordTranscript(user.id, audio.id, 1, { text: 'Synthetic #Work/child', provider: 'whisper', derived: true }, assetID, 'first-transcript');
  assert.equal(store.listRecords(user.id, { tag: '#Work' }).records[0]?.id, audio.id);
  assert.deepEqual(store.listTags(user.id).tags.map(tag => tag.path), ['#Work', '#Work/child']);
  const firstRevision = store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=2').get(audio.id);
  const second = store.saveRecordTranscript(user.id, audio.id, 2, { text: 'Synthetic #Home', provider: 'whisper', derived: true }, assetID, 'second-transcript');
  assert.equal(store.listRecords(user.id, { tag: '#Work' }).total, 0);
  assert.equal(store.listRecords(user.id, { tag: '#Home' }).records[0]?.id, audio.id);
  assert.deepEqual(store.listTags(user.id).tags.map(tag => tag.path), ['#Home']);
  assert.equal(second.version, 3);
  assert.equal(second.meta.transcript.original_asset_id, assetID);
  assert.deepEqual(first.assets, audio.assets);
  assert.deepEqual(second.assets, audio.assets);
  assert.deepEqual(store.asset(user.id, assetID), originalAsset);
  assert.deepEqual(readFileSync(path), original);
  assert.deepEqual(store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=1').get(audio.id), originalRevision);
  assert.deepEqual(store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=2').get(audio.id), firstRevision);
  assert.deepEqual(store.getRecord(user.id, audio.id).versions.map(record => record.text), ['', 'Synthetic #Work/child', 'Synthetic #Home']);
});

test('capture preserves opaque metadata labels and the first spelling of equivalent supported paths', t => {
  const { store, user } = fixture(t);
  const opaque = ['C#', '#trailing/', 'x'.repeat(200), ''];
  const record = store.createRecord(user.id, { text: 'Synthetic #Work and #Inline', tags: [...opaque, 'Work', '#Work'] }, 'opaque-capture');
  assert.deepEqual(record.tags, [...opaque, 'Work', '#Inline']);
  assert.deepEqual(store.listTags(user.id).tags.map(tag => tag.path), ['#Inline', '#Work']);
  assert.deepEqual(store.getRecord(user.id, record.id).versions[0].tags, [...opaque, 'Work', '#Inline']);
});

test('an imported text edit retains opaque metadata without adding unsupported navigation paths', t => {
  const { store, user } = fixture(t);
  const labels = ['C#', '#trailing/', 'x'.repeat(200), 'Work'];
  const input = { text: 'Synthetic imported words.', tags: labels, meta: { source: 'flomo', source_id: 'opaque-import', original_html: '<p>Synthetic imported words.</p>' } };
  const { record_ids: [id] } = store.importRecords(user.id, [input], 'opaque-import');
  assert.deepEqual(store.getRecord(user.id, id).record.tags, labels);
  const previous = store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=1').get(id);
  const edited = store.updateRecord(user.id, id, { text: 'Synthetic edited words.', expected_version: 1 }, 'opaque-import-edit');
  assert.deepEqual(edited.tags, labels);
  assert.equal(edited.meta.original_html, input.meta.original_html);
  assert.deepEqual(store.listTags(user.id).tags.map(tag => tag.path), ['#Work']);
  assert.deepEqual(store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=1').get(id), previous);
});

test('a legacy text edit preserves accepted opaque metadata and its earlier revision', t => {
  const { store, user } = fixture(t);
  const labels = ['C#', '#trailing/', 'x'.repeat(200), 'Work'];
  const record = store.createRecord(user.id, { text: 'Synthetic legacy words.' }, 'opaque-legacy');
  // Reconstruct an accepted pre-navigation record without relying on the new merge.
  record.tags = labels;
  const snapshot = JSON.stringify(record);
  store.db.prepare('UPDATE records SET tags=? WHERE id=?').run(JSON.stringify(labels), record.id);
  store.db.prepare('UPDATE revisions SET snapshot=?,hash=? WHERE record_id=? AND version=1').run(snapshot, sha(snapshot), record.id);
  const edited = store.updateRecord(user.id, record.id, { text: 'Synthetic legacy words edited.', expected_version: 1 }, 'opaque-legacy-edit');
  assert.deepEqual(edited.tags, labels);
  assert.deepEqual(store.listTags(user.id).tags.map(tag => tag.path), ['#Work']);
  assert.equal(store.getRecord(user.id, record.id).versions[0].tags[0], 'C#');
  const retained = store.db.prepare('SELECT snapshot,hash FROM revisions WHERE record_id=? AND version=1').get(record.id);
  assert.equal(retained.snapshot, snapshot);
  assert.equal(retained.hash, sha(snapshot));
});
