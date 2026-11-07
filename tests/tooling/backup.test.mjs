import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';
import { backupWorkspace, verifyRestoredWorkspace } from '../../scripts/backup.mjs';

test('an online backup restores original revisions and actual copied media at a different root', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tormie-backup-')); t.after(() => rm(root, { recursive: true, force: true }));
  const store = new Store(join(root, 'live')); t.after(() => store.close());
  const user = store.createUser('synthetic@example.invalid', 'synthetic-backup');
  const bytes = Buffer.from('Synthetic original bytes.'); const hash = sha(bytes); const id = randomUUID();
  const path = join(root, 'live/assets', user.id, hash); await mkdir(join(root, 'live/assets', user.id), { recursive: true }); await writeFile(path, bytes);
  store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id, user.id, hash, 'original.txt', 'text/plain', bytes.length, path, new Date().toISOString());
  const original = store.createRecord(user.id, { text: '\n Original. \n', assets: [id] }, 'record');
  store.updateRecord(user.id, original.id, { text: 'Explicit edit.', expected_version: 1 }, 'edit');
  const manifest = await backupWorkspace(join(root, 'live'), join(root, 'backup'));
  assert.equal(manifest.counts.revisions, 2); assert.equal(manifest.assets, 1);
  await cp(join(root, 'backup'), join(root, 'restored'), { recursive: true });
  await rm(path); // The restore check must not depend on the live original.
  assert.deepEqual(await verifyRestoredWorkspace(join(root, 'restored')), { restored: true, assets_verified: 1, records: 1 });
  const restored = new Store(join(root, 'restored')); t.after(() => restored.close());
  assert.equal(restored.getRecord(user.id, original.id).versions[0].text, '\n Original. \n');
  assert.deepEqual(await readFile(restored.asset(user.id, id).path), bytes);
  await assert.rejects(() => backupWorkspace(join(root, 'live'), join(root, 'live/nested')), /outside/);
});

test('private connection keys survive backup and a missing restore key is detected',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-connection-backup-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new Store(join(root,'live'));t.after(()=>store.close());
 const key=Buffer.alloc(32,7);await writeFile(join(root,'live','connections.key'),key,{mode:0o600});
 const manifest=await backupWorkspace(join(root,'live'),join(root,'backup'));
 assert.equal(manifest.connection_key_copied,true);
 assert.deepEqual(await readFile(join(root,'backup','connections.key')),key);
 assert.equal((await stat(join(root,'backup','connections.key'))).mode&0o777,0o600);
 await verifyRestoredWorkspace(join(root,'backup'));
 await rm(join(root,'backup','connections.key'));
 await assert.rejects(()=>verifyRestoredWorkspace(join(root,'backup')),/connection key/i);
});
