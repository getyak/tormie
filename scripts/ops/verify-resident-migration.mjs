// Test-only: explicit SOURCE roots; every database, token and key below is synthetic.
// CLI: node verify-resident-migration.mjs BASELINE_ROOT CANDIDATE_ROOT [NEW_EVIDENCE_JSON]
// Success: one sanitized JSON result, exit 0; no source, service or provider operations.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const digest = value => createHash('sha256').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
const inside = (root, path) => { const rel = relative(root, path); return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)); };
const TABLES = ['users', 'identities', 'sessions', 'records', 'record_sources', 'revisions', 'assets', 'conversations', 'messages', 'message_reactions', 'changes', 'receipts', 'runs', 'summaries', 'oauth_flows', 'exchange_codes', 'email_tokens'];

async function sourceInventory(value) {
  assert.ok(typeof value === 'string' && value, 'Explicit source root required');
  const root = await realpath(resolve(value)), files = {};
  async function walk(directory) {
    for (const name of (await readdir(directory)).sort()) {
      // .env.example is the tracked public template; never open actual configuration.
      assert.ok(!['.env', '.git', '.private', 'node_modules', 'connections.key'].includes(name));
      assert.ok(!(name.startsWith('.env.') && name !== '.env.example') && !/\.sqlite(?:-wal|-shm)?$/.test(name));
      const path = join(directory, name), info = await lstat(path);
      assert.ok(!info.isSymbolicLink(), 'Source roots must not include private symlinks');
      if (info.isDirectory()) await walk(path);
      else { assert.ok(info.isFile()); files[relative(root, path)] = digest(await readFile(path)); }
    }
  }
  await walk(root);
  assert.ok(files['server/store.mjs'] && files['server/message-reactions.mjs']);
  return { root, files };
}

const snapshot = store => Object.fromEntries(TABLES.map(table => [table, plain(store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())]));
function originalsUnchanged(store, expected) {
  assert.deepEqual(snapshot(store), expected);
  for (const row of store.db.prepare('SELECT snapshot,hash FROM revisions').all()) assert.equal(digest(row.snapshot), row.hash);
}

export async function verifyResidentMigration({ baselineRoot, candidateRoot, evidenceFile } = {}) {
  let temporary, store, phase = 'source-validation';
  try {
    const before = await sourceInventory(baselineRoot), after = await sourceInventory(candidateRoot);
    assert.notEqual(before.root, after.root);
    assert.ok(after.files['server/tags.mjs'] && after.files['scripts/backup.mjs']);
    let evidence;
    if (evidenceFile) {
      evidence = join(await realpath(dirname(resolve(evidenceFile))), resolve(evidenceFile).split(sep).at(-1));
      assert.ok(!inside(before.root, evidence) && !inside(after.root, evidence));
      assert.ok(evidence.endsWith('.json') && !evidence.split(sep).some(part => part.startsWith('.env')));
      try { await lstat(evidence); throw new Error('Evidence destination already exists'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    // Import only audited storage/backup modules: no config loader or application scheduler.
    const { Store: OldStore } = await import(pathToFileURL(join(before.root, 'server/store.mjs')).href);
    const { Store: NewStore } = await import(pathToFileURL(join(after.root, 'server/store.mjs')).href);
    const { backupWorkspace, verifyRestoredWorkspace } = await import(pathToFileURL(join(after.root, 'scripts/backup.mjs')).href);
    temporary = await realpath(await mkdtemp(join(tmpdir(), 'tormie-resident-migration-synthetic-')));
    const live = join(temporary, 'synthetic'), backup = join(temporary, 'backup'), restored = join(temporary, 'restored');
    const openStore = Constructor => { assert.equal(store, undefined); store = new Constructor(live); };
    const closeStore = () => { store?.close(); store = undefined; };
    phase = 'old-fixture'; openStore(OldStore);
    const owner = store.createUser('migration-owner@example.invalid', 'synthetic-migration-only');
    const other = store.createUser('migration-other@example.invalid', 'synthetic-migration-only');
    assert.notEqual(owner.id, other.id);
    const session = store.issueSession(owner.id), api = store.issueSession(owner.id, { kind: 'api', scopes: ['records:read', 'messages:read'], days: 30 });
    // Deterministic fixture expiry avoids wall-clock renewal and never invokes HTTP.
    store.db.prepare('UPDATE sessions SET expires_at=?').run('2099-01-01T00:00:00.000Z');
    const media = Buffer.from('Synthetic preserved original media.\n'), assetID = randomUUID();
    const mediaPath = join(live, 'assets', owner.id, digest(media));
    await mkdir(dirname(mediaPath), { recursive: true, mode: 0o700 });
    await writeFile(mediaPath, media, { mode: 0o600, flag: 'wx' });
    // Fixture SQL only: Store has no public asset-upload API without HTTP.
    store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(assetID, owner.id, digest(media), 'synthetic.txt', 'text/plain', media.length, mediaPath, '2026-11-08T00:00:00.000Z');
    const importedInput = { text: '\n  Synthetic #Imported/child.  \n', tags: ['#Imported/child', 'C#'], assets: [assetID], meta: { source: 'flomo', source_id: 'synthetic-import', original_html: '<p>  Synthetic #Imported/child.  </p>', timezone: 'UTC' } };
    const importedID = store.importRecords(owner.id, [importedInput], 'synthetic-import-batch').record_ids[0];
    const imported = store.getRecord(owner.id, importedID).record;
    assert.equal(imported.text, importedInput.text); assert.deepEqual(imported.tags, importedInput.tags);
    assert.equal(imported.meta.original_html, importedInput.meta.original_html);
    const capture = store.createRecord(owner.id, { text: 'Synthetic #Inline/child', tags: ['C#', 'Work'] }, 'synthetic-capture');
    store.updateRecord(owner.id, capture.id, { text: 'Synthetic #Inline/child\nExplicit old edit.', expected_version: 1 }, 'synthetic-old-edit');
    const message = store.createMessage(owner.id, { text: 'Synthetic reaction target.', sources: [{ record_id: importedID, version: 1 }] }, 'synthetic-message');
    store.setMessageReaction(owner.id, message.id, '👍', 'user');
    store.setMessageReaction(owner.id, message.id, '🌿', 'assistant');
    store.setMessageReaction(owner.id, message.id, null, 'assistant');
    const connectionKey = Buffer.alloc(32, 19);
    await writeFile(join(live, 'connections.key'), connectionKey, { mode: 0o600, flag: 'wx' });
    const original = snapshot(store), originalAsset = plain(store.asset(owner.id, assetID));
    const reactionHistory = plain(store.listMessages(owner.id).messages[0]);
    const verifyIdentityAndMedia = async current => {
      assert.equal(current.authenticate(session.token).user_id, owner.id);
      assert.equal(current.authenticate(api.token).expires_at, '2099-01-01T00:00:00.000Z');
      assert.equal(current.authenticate(session.token).expires_at, '2099-01-01T00:00:00.000Z');
      assert.deepEqual(current.publicUser(other.id), other);
      assert.deepEqual(plain(current.asset(owner.id, assetID)), originalAsset);
      assert.deepEqual(await readFile(mediaPath), media);
      assert.deepEqual(plain(current.listMessages(owner.id).messages[0]), reactionHistory);
      assert.equal(current.listRecords(other.id).total, 0);
    };
    closeStore(); phase = 'new-backfill'; openStore(NewStore);
    originalsUnchanged(store, original); await verifyIdentityAndMedia(store);
    assert.equal(store.listRecords(owner.id, { tag: '#Imported' }).total, 1);
    assert.equal(store.listRecords(owner.id, { tag: '#Inline' }).total, 1);
    assert.equal(store.listRecords(other.id, { tag: '#Imported' }).total, 0);
    closeStore(); phase = 'exact-old-rollback'; openStore(OldStore);
    originalsUnchanged(store, original); await verifyIdentityAndMedia(store);
    const rollbackInput = { text: 'Synthetic #Rollback/old', tags: ['C#'] };
    const rollback = store.createRecord(owner.id, rollbackInput, 'synthetic-rollback-create');
    store.updateRecord(owner.id, rollback.id, { text: 'Synthetic #Rollback/new', expected_version: 1 }, 'synthetic-rollback-edit');
    const rollbackSnapshot = snapshot(store);
    const rollbackStoredTags = JSON.parse(rollbackSnapshot.records.find(row => row.id === rollback.id).tags);
    for (const table of TABLES) assert.deepEqual(rollbackSnapshot[table].slice(0, original[table].length), original[table]);
    closeStore(); phase = 'new-catchup'; openStore(NewStore);
    originalsUnchanged(store, rollbackSnapshot); await verifyIdentityAndMedia(store);
    assert.equal(store.listRecords(owner.id, { tag: '#Rollback/new' }).total, 1);
    assert.equal(store.listRecords(owner.id, { tag: '#Rollback/old' }).total, 0);
    assert.deepEqual(store.getRecord(owner.id, rollback.id).record.tags, rollbackStoredTags);
    assert.equal(store.createRecord(owner.id, rollbackInput, 'synthetic-rollback-create').id, rollback.id);
    originalsUnchanged(store, rollbackSnapshot);
    // Persisted audit triggers detect unnecessary derived writes on the next startup.
    store.db.exec('CREATE TABLE migration_index_audit(value INTEGER NOT NULL)');
    for (const table of ['record_tags', 'record_tag_indexed']) for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      store.db.exec(`CREATE TRIGGER audit_${table}_${operation} AFTER ${operation} ON ${table} BEGIN INSERT INTO migration_index_audit VALUES(1); END`);
    }
    closeStore(); phase = 'new-idempotent-startup'; openStore(NewStore);
    originalsUnchanged(store, rollbackSnapshot); await verifyIdentityAndMedia(store);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM migration_index_audit').get().n, 0);
    phase = 'online-backup';
    const manifest = await backupWorkspace(live, backup); // Store is still open in WAL mode.
    assert.equal(manifest.assets, 1); assert.equal(manifest.counts.users, 2);
    assert.equal(manifest.counts.records, 3); assert.equal(manifest.counts.revisions, 5);
    assert.equal(manifest.media_verified, true); assert.equal(manifest.original_revisions_verified, true);
    assert.equal(manifest.connection_key_copied, true);
    await assert.rejects(() => backupWorkspace(live, backup), /exist/i);
    closeStore(); await cp(backup, restored, { recursive: true, errorOnExist: true, force: false });
    // A restore must stand alone: neither the live nor backup media remains reachable.
    await rename(join(live, 'assets'), join(live, 'unavailable-originals'));
    await rename(join(backup, 'assets'), join(backup, 'unavailable-originals'));
    phase = 'independent-restore';
    assert.deepEqual(await verifyRestoredWorkspace(restored), { restored: true, assets_verified: 1, records: 3 });
    store = new NewStore(restored);
    const restoredSnapshot = snapshot(store), expectedRestored = structuredClone(rollbackSnapshot);
    expectedRestored.assets[0].path = join(restored, 'assets', owner.id, digest(media));
    assert.deepEqual(restoredSnapshot, expectedRestored);
    assert.ok(inside(restored, store.asset(owner.id, assetID).path));
    assert.deepEqual(await readFile(store.asset(owner.id, assetID).path), media);
    assert.deepEqual(await readFile(join(restored, 'connections.key')), connectionKey);
    assert.equal((await stat(join(restored, 'connections.key'))).mode & 0o777, 0o600);
    closeStore();
    await rename(join(restored, 'connections.key'), join(restored, 'unavailable-key'));
    await assert.rejects(() => verifyRestoredWorkspace(restored), /connection key/i);
    phase = 'source-immutability';
    assert.deepEqual((await sourceInventory(before.root)).files, before.files);
    assert.deepEqual((await sourceInventory(after.root)).files, after.files);
    const result = { synthetic: true, passed: true, transitions: ['old', 'new', 'exact-old', 'new', 'new'], accounts: 2, records: 3, revisions: 5, assets: 1, originals_preserved: true, sessions_preserved: true, reaction_history_preserved: true, rollback_writes_indexed: true, second_startup_index_writes: 0, backup_restored_independently: true, connection_key_preserved: true, missing_restore_key_rejected: true, source_roots_unchanged: true, baseline_source_sha256: digest(JSON.stringify(before.files)), candidate_source_sha256: digest(JSON.stringify(after.files)), original_state_sha256: digest(JSON.stringify(original)), restored_state_sha256: digest(JSON.stringify(restoredSnapshot)) };
    if (evidence) await writeFile(evidence, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return result;
  } catch { throw new Error('Synthetic migration drill failed at ' + phase + '; no fixture values are logged.'); }
  finally {
    try { store?.close(); } finally {
      if (temporary) {
        assert.ok(inside(await realpath(tmpdir()), temporary) && temporary.split(sep).at(-1).startsWith('tormie-resident-migration-synthetic-'));
        await rm(temporary, { recursive: true, force: true });
      }
    }
  }
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [baselineRoot, candidateRoot, evidenceFile, extra] = process.argv.slice(2);
  if (!baselineRoot || !candidateRoot || extra) { console.error('Usage: node verify-resident-migration.mjs BASELINE_ROOT CANDIDATE_ROOT [NEW_EVIDENCE_JSON]'); process.exitCode = 1; }
  else try { console.log(JSON.stringify(await verifyResidentMigration({ baselineRoot, candidateRoot, evidenceFile }))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
