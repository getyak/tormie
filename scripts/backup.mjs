import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, copyFile, chmod, readFile, lstat, open, writeFile, rm } from 'node:fs/promises';
import { createReadStream, realpathSync, constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

async function hashFile(path) { const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex'); }

async function privateConnectionKey(directory,optional=false,keyName='connections.key') {
  let file;
  try {
    file=await open(join(directory,keyName),constants.O_RDONLY|constants.O_NOFOLLOW);
    const info=await file.stat();
    if(!info.isFile()||info.size!==32||(process.getuid&&info.uid!==process.getuid()))throw new Error('Invalid key');
    return await file.readFile();
  } catch(error) {
    if(optional&&error.code==='ENOENT')return null;
    throw new Error('The private connection key is missing or invalid. Restore it with the database.');
  } finally {await file?.close();}
}

export async function backupWorkspace(dataDirectory, destination, {stagingMarker} = {}) {
  const source = resolve(dataDirectory); const output = resolve(destination);
  if (output === source || !relative(source, output).startsWith('..')) throw new Error('Backup must be outside the live data directory.');
  const connectionKey=await privateConnectionKey(source,true);
  const appleKey=await privateConnectionKey(source,true,'apple-credentials.key');
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  await mkdir(output, { mode: 0o700 }); // Never overwrite an existing backup.
  const created = await lstat(output);
  try {
    if(stagingMarker)await writeFile(join(output,'staging.json'),JSON.stringify(stagingMarker)+'\n',{mode:0o600,flag:'wx',flush:true});
    const live = new DatabaseSync(join(source, 'tormie.sqlite'), { readOnly: true });
    try { await backup(live, join(output, 'tormie.sqlite')); } finally { live.close(); }
    await chmod(join(output, 'tormie.sqlite'), 0o600);
    if(appleKey)await writeFile(join(output,'apple-credentials.key'),appleKey,{mode:0o600,flag:'wx'});
    if(connectionKey)await writeFile(join(output,'connections.key'),connectionKey,{mode:0o600,flag:'wx'});
    const copy = new DatabaseSync(join(output, 'tormie.sqlite'));
    let assets = 0, bytes = 0;
    try {
      if(!connectionKey&&copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_connections'").get()&&copy.prepare("SELECT 1 FROM agent_connections WHERE credentials IS NOT NULL AND credentials!='' LIMIT 1").get())throw new Error("The private connection key must be backed up with the database.");
      if(!appleKey&&copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='apple_credentials'").get()&&copy.prepare("SELECT 1 FROM apple_credentials LIMIT 1").get())throw new Error("The Apple credential key must be backed up with the database.");
      for (const asset of copy.prepare('SELECT * FROM assets').all()) {
        const path = resolve(asset.path);
        if (!relative(join(source, 'assets'), path) || relative(join(source, 'assets'), path).startsWith('..') || (await lstat(path)).isSymbolicLink()) throw new Error('Asset path is outside the original media store.');
        const target = join(output, 'assets', asset.user_id, asset.sha256);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await copyFile(path, target); await chmod(target, 0o600);
        if (await hashFile(target) !== asset.sha256 || (await lstat(target)).size !== asset.size_bytes) throw new Error('Original media checksum failed during backup.');
        copy.prepare('UPDATE assets SET path=? WHERE id=?').run(target, asset.id);
        assets++; bytes += asset.size_bytes;
      }
      for (const revision of copy.prepare('SELECT snapshot,hash FROM revisions').all()) if (createHash('sha256').update(revision.snapshot).digest('hex') !== revision.hash) throw new Error('Original revision checksum failed.');
      const integrity = copy.prepare('PRAGMA integrity_check').get();
      if (Object.values(integrity)[0] !== 'ok') throw new Error('SQLite integrity check failed.');
      const counts = Object.fromEntries(['users', 'records', 'revisions', 'messages', 'runs'].map(table => [table, copy.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));
      const manifest = { format: 'tormie-server-backup-v1', created_at: new Date().toISOString(), counts, assets, asset_bytes: bytes, sqlite_integrity: 'ok', media_verified: true, original_revisions_verified: true, connection_key_copied:!!connectionKey, apple_key_copied:!!appleKey, private: true };
      await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      return manifest;
    } finally { copy.close(); }
  } catch(error) {
    // Incomplete snapshots have no retention manifest. Remove only the directory
    // created by this call, never an existing destination or a replacement link.
    const current = await lstat(output).catch(missing => { if(missing.code!=='ENOENT')throw missing; });
    if(current?.isDirectory()&&!current.isSymbolicLink()&&current.dev===created.dev&&current.ino===created.ino)await rm(output,{recursive:true,force:true});
    throw error;
  }
}

// Restoring to a different location must rebind paths to the copied originals,
// never accidentally pass a drill by reading files from the live service.
export async function verifyRestoredWorkspace(directory) {
  const root = resolve(directory);
  let manifest;try {manifest=JSON.parse(await readFile(join(root,'manifest.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(manifest?.connection_key_copied)await privateConnectionKey(root);
  if(manifest?.apple_key_copied)await privateConnectionKey(root,false,'apple-credentials.key');
  const db = new DatabaseSync(join(root, 'tormie.sqlite'));
  try {
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_connections'").get()&&db.prepare("SELECT 1 FROM agent_connections WHERE credentials IS NOT NULL AND credentials!='' LIMIT 1").get())await privateConnectionKey(root);
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='apple_credentials'").get()&&db.prepare('SELECT 1 FROM apple_credentials LIMIT 1').get())await privateConnectionKey(root,false,'apple-credentials.key');
    for (const asset of db.prepare('SELECT * FROM assets').all()) {
      const file = join(root, 'assets', asset.user_id, asset.sha256);
      if (await hashFile(file) !== asset.sha256 || (await lstat(file)).size !== asset.size_bytes) throw new Error('Restored original checksum failed.');
      db.prepare('UPDATE assets SET path=? WHERE id=?').run(file, asset.id);
    }
    if (Object.values(db.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('Restored database integrity failed.');
    return { restored: true, assets_verified: db.prepare('SELECT count(*) AS n FROM assets').get().n, records: db.prepare('SELECT count(*) AS n FROM records').get().n };
  } finally { db.close(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, source, destination] = process.argv.slice(2);
  if (command === 'create' && source && destination) console.log(JSON.stringify(await backupWorkspace(source, destination)));
  else if (command === 'verify' && source) console.log(JSON.stringify(await verifyRestoredWorkspace(source)));
  else { console.error('Usage: node scripts/backup.mjs create DATA_DIR NEW_BACKUP_DIR | verify RESTORED_DIR'); process.exitCode = 1; }
}
