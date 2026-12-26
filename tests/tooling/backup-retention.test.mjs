import test from 'node:test';import assert from 'node:assert/strict';import {chmod,mkdtemp,mkdir,writeFile,readFile,symlink,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {backupProductionSnapshot,pruneExpiredSnapshots} from '../../scripts/ops/backup-production.mjs';
import {Store} from '../../server/store.mjs';import {backupWorkspace} from '../../scripts/backup.mjs';
test('production retention deletes only recognized expired complete snapshots, never live, recent, incomplete or linked paths',async()=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-retention-synthetic-'));const now=Date.parse('2026-11-13T00:00:00Z'),day=86400000;
 async function snapshot(name,created,manifest=true){const path=join(root,name);await mkdir(path);if(manifest)await writeFile(join(path,'manifest.json'),JSON.stringify({format:'tormie-server-backup-v1',private:true,created_at:new Date(created).toISOString()}));return path;}
 try{
  const expired=await snapshot('snapshot-'+(now-29*day),now-29*day),recent=await snapshot('snapshot-'+(now-day),now-day),incomplete=await snapshot('snapshot-'+(now-30*day),now-30*day,false),live=await snapshot('data',now-40*day);await symlink(live,join(root,'snapshot-'+(now-40*day)));
  assert.equal(await pruneExpiredSnapshots(root,now),1);await assert.rejects(stat(expired),{code:'ENOENT'});for(const path of [recent,incomplete,live])assert.ok((await stat(path)).isDirectory());assert.equal(await pruneExpiredSnapshots(root,now),0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('production snapshots write a private crash marker and remove it only after independent verification',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-production-snapshot-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new Store(join(root,'live'));t.after(()=>store.close());const user=store.createUser('staging@example.invalid','synthetic-password');store.createRecord(user.id,{text:'Synthetic snapshot original.'},'original');
 // The backup manifest records wall-clock time; keep its synthetic snapshot
 // start in the same supported day instead of expiring this test after Nov 13.
 const at=Date.now(),backups=join(root,'backups'),name='snapshot-'+at;
 const marker={format:'tormie-production-backup-staging-v1',private:true,snapshot:name,created_at:new Date(at).toISOString()};
 const interrupted=join(root,'marked-copy');await backupWorkspace(store.directory,interrupted,{stagingMarker:marker});
 assert.deepEqual(JSON.parse(await readFile(join(interrupted,'staging.json'),'utf8')),marker);
 assert.equal((await stat(join(interrupted,'staging.json'))).mode&0o777,0o600);
 assert.ok((await stat(join(interrupted,'tormie.sqlite'))).isFile());
 const result=await backupProductionSnapshot(store.directory,backups,at);
 assert.equal(result.verified.restored,true);assert.equal(result.manifest.counts.records,1);
 await assert.rejects(stat(join(backups,name,'staging.json')),{code:'ENOENT'});
 assert.equal(await pruneExpiredSnapshots(backups,at+29*86400000),1);
 assert.equal(store.getRecord(user.id,store.listRecords(user.id).records[0].id).record.text,'Synthetic snapshot original.');
});

test('an unsuccessful new production backup still expires recognized old snapshots and preserves unknown directories',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-backup-cleanup-first-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new Store(join(root,'live'));t.after(()=>store.close());const user=store.createUser('failed-production-backup@example.invalid','synthetic-password');store.createRecord(user.id,{text:'Synthetic invalid backup source.'},'original');store.db.prepare('UPDATE revisions SET hash=? WHERE user_id=?').run('synthetic-invalid-checksum',user.id);
 const at=Date.parse('2026-11-13T00:00:00Z'),old=at-29*86400000,backups=join(root,'backups'),name='snapshot-'+old,expired=join(backups,name),unknown=join(backups,'legacy-private-preview');
 await mkdir(expired,{recursive:true});await writeFile(join(expired,'staging.json'),JSON.stringify({format:'tormie-production-backup-staging-v1',private:true,snapshot:name,created_at:new Date(old).toISOString()}),{mode:0o600});await writeFile(join(expired,'tormie.sqlite'),'Synthetic interrupted copy.');await mkdir(unknown);await writeFile(join(unknown,'keep.txt'),'Synthetic unknown archive.');
 await assert.rejects(backupProductionSnapshot(store.directory,backups,at),/Original revision checksum/);
 await assert.rejects(stat(expired),{code:'ENOENT'});await assert.rejects(stat(join(backups,'snapshot-'+at)),{code:'ENOENT'});
 assert.equal(await readFile(join(unknown,'keep.txt'),'utf8'),'Synthetic unknown archive.');
});

test('production retention recognizes expired private crash markers and preserves unknown or mismatched snapshots',async()=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-staging-retention-'));const now=Date.parse('2026-11-13T00:00:00Z'),day=86400000;
 async function staged(age,{patch={},markerMode=0o600,manifest,linked=false}={}){
  const at=now-age*day,name='snapshot-'+at,path=join(root,name);await mkdir(path);await writeFile(join(path,'tormie.sqlite'),'Synthetic interrupted private database.');
  const marker={format:'tormie-production-backup-staging-v1',private:true,snapshot:name,created_at:new Date(at).toISOString(),...patch};
  if(linked){const external=join(root,'external-marker.json');await writeFile(external,JSON.stringify(marker),{mode:0o600});await symlink(external,join(path,'staging.json'));}
  else {
   const markerPath=join(path,'staging.json');
   await writeFile(markerPath,JSON.stringify(marker),{mode:0o600});
   // This fixture exercises the mode on disk independently of the runner's umask.
   await chmod(markerPath,markerMode);
  }
  if(manifest!==undefined)await writeFile(join(path,'manifest.json'),manifest);
  return path;
 }
 try{
  const expired=await staged(29),partialManifest=await staged(30,{manifest:'{"format":'}),recent=await staged(1);
  const wrongName=await staged(31,{patch:{snapshot:'snapshot-0000000000000'}}),wrongTime=await staged(32,{patch:{created_at:new Date(now).toISOString()}}),foreign=await staged(33,{patch:{format:'foreign-staging-v1'}}),notPrivate=await staged(34,{markerMode:0o644}),linked=await staged(35,{linked:true});
  assert.equal(await pruneExpiredSnapshots(root,now),2);
  for(const path of [expired,partialManifest])await assert.rejects(stat(path),{code:'ENOENT'});
  for(const path of [recent,wrongName,wrongTime,foreign,notPrivate,linked])assert.ok((await stat(path)).isDirectory());
  assert.equal(await pruneExpiredSnapshots(root,now),0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('only a verified replacement retires previous copies, without touching foreign, linked or newer directories',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-latest-only-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new Store(join(root,'live'));t.after(()=>store.close());
 const user=store.createUser('latest@example.invalid','synthetic-password');
 store.createRecord(user.id,{text:'Synthetic retained original.'},'original');
 const backups=join(root,'backups'),at=Date.now()-60000,first=join(backups,'snapshot-'+at);
 await backupProductionSnapshot(store.directory,backups,at);
 const unknown=join(backups,'snapshot-'+(at-1)),linked=join(backups,'snapshot-'+(at-2));
 await mkdir(unknown);await symlink(store.directory,linked);
 const future=join(backups,'snapshot-'+(at+3600000));
 await mkdir(future);await writeFile(join(future,'manifest.json'),JSON.stringify({...JSON.parse(await readFile(join(first,'manifest.json'))),created_at:new Date(at+3600000).toISOString()}));
 const hash=store.db.prepare('SELECT hash FROM revisions').get().hash;
 store.db.prepare('UPDATE revisions SET hash=?').run('invalid');
 await assert.rejects(backupProductionSnapshot(store.directory,backups,Date.now()),/Original revision checksum/);
 assert.ok((await stat(join(first,'tormie.sqlite'))).isFile());
 store.db.prepare('UPDATE revisions SET hash=?').run(hash);
 const next=Date.now();
 const result=await backupProductionSnapshot(store.directory,backups,next);
 assert.equal(result.pruned,1);
 await assert.rejects(stat(first),{code:'ENOENT'});
 for(const path of [unknown,linked,future,join(backups,'snapshot-'+next)])assert.ok((await stat(path)).isDirectory());
 assert.equal(result.verified.records,1);
});
