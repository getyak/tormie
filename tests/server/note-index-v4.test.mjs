import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store.mjs';

test('existing note index databases rebuild simplified folding under note-search-v4', t => {
  const directory = mkdtempSync(join(tmpdir(), 'note-index-v4-'));
  let store = new Store(directory);
  const user = store.createUser('index-v4@example.invalid', 'synthetic-password').id;
  const record = store.createRecord(user, { text: '整理年度預算表。' }, 'budget');
  store.db.prepare("UPDATE note_index_meta SET name='note-search-v3' WHERE name='note-search-v4'").run();
  store.db.prepare('DELETE FROM note_fulltext WHERE record_id=?').run(record.id);
  store.close();

  store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const row = store.db.prepare('SELECT body FROM note_fulltext WHERE record_id=?').get(record.id);
  assert.ok(row);
  assert.match(row.body, /预算/);
  assert.equal(row.body.includes('預算'), false);
  assert.deepEqual(store.listRecords(user, { q: '预算', match: 'keywords' }).records.map(item => item.id), [record.id]);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM note_index_meta WHERE name='note-search-v4'").get().n, 1);
});
