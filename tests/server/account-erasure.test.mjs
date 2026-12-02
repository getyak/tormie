import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { TrashCleanupService } from '../../server/record-trash.mjs';
import { Store } from '../../server/store.mjs';

const config = { ai: {}, voice: {} };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-account-erasure-'));
  let store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const account = label => {
    const user = store.createUser(`${label}@example.invalid`, 'synthetic-password');
    const note = store.createRecord(user.id, { text: `Synthetic original ${label}` }, `note-${label}`);
    const original = join(directory, 'assets', user.id, 'synthetic-original');
    mkdirSync(dirname(original), { recursive: true });
    writeFileSync(original, label);
    return { user, note, original };
  };
  return {
    get store() { return store; },
    account,
    reopen() { store.close(); store = new Store(directory); },
  };
}

test('account erasure refuses an undeclared table before deleting any owned data', t => {
  const { store, account } = fixture(t);
  const { user, note, original } = account('undeclared-owner');
  const privacy = new AccountPrivacy({ store, config });
  store.db.exec('CREATE TABLE synthetic_new_artifacts(owner_id TEXT NOT NULL, payload TEXT NOT NULL)');
  store.db.prepare('INSERT INTO synthetic_new_artifacts VALUES(?,?)').run(user.id, 'Synthetic payload');

  const undeclared = { code: 'account_erasure_schema_unrecognized' };
  assert.throws(() => privacy.assertIdle(user.id), undeclared);
  assert.throws(() => privacy.erase(user.id), undeclared);
  assert.equal(store.publicUser(user.id).id, user.id);
  assert.equal(store.getRecord(user.id, note.id).record.text, 'Synthetic original undeclared-owner');
  assert.equal(existsSync(original), true);
});

test('deletion replay upgrades the old Notes index and erases only the identified account', t => {
  const f = fixture(t);
  const removed = f.account('restored-removed'), kept = f.account('restored-kept');
  const at = '2026-11-13T00:00:00.000Z';
  const deleted = removed.user.id, peer = kept.user.id;
  f.store.db.exec(`
    DROP TRIGGER note_fulltext_insert;
    DROP TRIGGER note_fulltext_update;
    DROP TRIGGER note_fulltext_delete;
    DROP TABLE note_fulltext_pending;
    DROP TABLE note_fulltext;
    CREATE TABLE account_deletions(id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
    CREATE TABLE account_deletion_files(id TEXT PRIMARY KEY);
    CREATE TABLE connection_calls(id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE connection_call_decisions(call_id TEXT NOT NULL, key TEXT NOT NULL, input_hash TEXT NOT NULL);
    CREATE TABLE connection_dispatch_claims(receipt TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    CREATE TABLE agent_workspace_meta(key TEXT PRIMARY KEY);
    INSERT INTO agent_workspace_meta VALUES('shared-migration-marker');
  `);
  f.store.db.prepare('INSERT INTO account_deletions VALUES(?,?)').run(deleted, at);
  for (const id of [deleted, peer]) {
    f.store.db.prepare('INSERT INTO account_deletion_files VALUES(?)').run(id);
    f.store.db.prepare('INSERT INTO connection_calls VALUES(?,?)').run(id, id);
    f.store.db.prepare('INSERT INTO connection_call_decisions VALUES(?,?,?)').run(id, 'test', 'test');
    f.store.db.prepare('INSERT INTO connection_dispatch_claims VALUES(?,?)').run('call:' + id, at);
    f.store.db.prepare('INSERT INTO connection_dispatch_claims VALUES(?,?)').run('run:' + id + ':test', at);
    f.store.db.prepare("INSERT INTO runs(id,user_id,kind,input,status,created_at,updated_at) VALUES(?,?,'conversation','{}','complete',?,?)").run(id, id, at, at);
    f.store.db.prepare('INSERT INTO oauth_flows VALUES(?,?,?)').run(id, JSON.stringify({ linkUserId: id }), at);
  }
  f.reopen();
  const { store } = f;
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM note_fulltext').get().count, 2);
  store.db.prepare('INSERT INTO note_fulltext(record_id,user_id,body) VALUES(?,?,?)').run('orphan', deleted, 'Synthetic stale index row');
  new AccountPrivacy({ store, config });

  assert.throws(() => store.publicUser(deleted), { code: 'unauthorized' });
  assert.equal(existsSync(removed.original), false);
  assert.equal(existsSync(kept.original), true);
  assert.equal(store.getRecord(peer, kept.note.id).record.text, 'Synthetic original restored-kept');
  for (const [table, owner] of [
    ['note_fulltext', 'user_id'], ['connection_calls', 'user_id'],
    ['connection_call_decisions', 'call_id'], ['oauth_flows', 'hash'],
  ]) {
    assert.deepEqual(store.db.prepare(`SELECT ${owner} AS id FROM ${table}`).all().map(row => row.id), [peer]);
  }
  assert.deepEqual(store.db.prepare('SELECT receipt FROM connection_dispatch_claims ORDER BY receipt').all().map(row => row.receipt), ['call:' + peer, 'run:' + peer + ':test']);
  assert.equal(store.db.prepare('SELECT deleted_at FROM account_deletions WHERE id=?').get(deleted).deleted_at, at);
  assert.deepEqual(store.db.prepare('SELECT id FROM account_deletion_files').all().map(row => row.id), [peer]);
  assert.equal(store.db.prepare('SELECT key FROM agent_workspace_meta').get().key, 'shared-migration-marker');
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('filesystem failure preserves the committed receipt and retries without blocking other accounts', t => {
  const { store, account } = fixture(t);
  const delayed = account('cleanup-delayed'), removed = account('cleanup-other'), kept = account('cleanup-kept');
  const privacy = new AccountPrivacy({ store, config });
  const remove = fs.rmSync;
  let offline = true;
  fs.rmSync = (path, options) => {
    if (offline && path === dirname(delayed.original)) throw Object.assign(new Error('Synthetic filesystem error'), { code: 'EACCES' });
    return remove(path, options);
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(privacy.erase(delayed.user.id), { deleted: true, backup_retention_days: 30, originals_cleanup_pending: true });
    assert.throws(() => store.publicUser(delayed.user.id), { code: 'unauthorized' });
    assert.equal(existsSync(delayed.original), true);
    assert.equal(store.db.prepare('SELECT id FROM account_deletion_files WHERE id=?').get(delayed.user.id).id, delayed.user.id);
    assert.deepEqual(privacy.erase(removed.user.id), { deleted: true, backup_retention_days: 30 });
    assert.equal(existsSync(removed.original), false);

    store.privacy = new AccountPrivacy({ store, config });
    const sweep = () => {
      const worker = new TrashCleanupService(store);
      try { worker.tick(); } finally { worker.close(); }
    };
    sweep();
    assert.equal(existsSync(delayed.original), true);
    offline = false;
    sweep();
    assert.equal(existsSync(delayed.original), false);
    assert.equal(existsSync(kept.original), true);
    assert.equal(store.db.prepare('SELECT id FROM account_deletion_files WHERE id=?').get(delayed.user.id), undefined);
    assert.equal(store.db.prepare('SELECT id FROM account_deletions WHERE id=?').get(delayed.user.id).id, delayed.user.id);
  } finally {
    fs.rmSync = remove;
    syncBuiltinESMExports();
  }
});

test('one sweep bounds filesystem attempts and a blocked batch cannot starve a later receipt', t => {
  const { store } = fixture(t);
  const privacy = new AccountPrivacy({ store, config });
  const owners = Array.from({ length: 33 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
  for (const owner of owners) {
    store.db.prepare('INSERT INTO account_deletions VALUES(?,?)').run(owner, '2026-11-13T00:00:00.000Z');
    store.db.prepare('INSERT INTO account_deletion_files VALUES(?)').run(owner);
  }
  let attempts = 0;
  const remove = fs.rmSync;
  fs.rmSync = (path, options) => {
    if (dirname(path) !== join(store.directory, 'assets')) return remove(path, options);
    if (++attempts <= 32) throw Object.assign(new Error('Synthetic filesystem error'), { code: 'EACCES' });
    return remove(path, options);
  };
  syncBuiltinESMExports();
  try {
    assert.equal(privacy.cleanupDeletedOriginals(), true);
    assert.equal(attempts, 32);
    assert.equal(privacy.cleanupDeletedOriginals(), false);
    assert.equal(attempts, 33);
    const pending = store.db.prepare('SELECT id FROM account_deletion_files ORDER BY id').all();
    assert.deepEqual(pending.map(row => row.id), owners.slice(0, 32));
  } finally {
    fs.rmSync = remove;
    syncBuiltinESMExports();
  }
});
