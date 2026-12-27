import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';

function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'tormie-trash-synthetic-'));
  let instant=Date.parse('2026-11-11T01:00:00.000Z');
  const store=new Store(directory,{clock:()=>new Date(instant)});
  const user=store.createUser('trash-synthetic@example.test','synthetic-pass');
  const other=store.createUser('trash-other@example.test','synthetic-pass');
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
  return {store,user,other,directory,at:value=>{instant=Date.parse(value);}};
}
const expectCode=code=>error=>error.code===code;
const restore=(store,user,note,receipt,key='restore')=>store.restoreRecord(user.id,note.id,{expected_deleted_at:receipt.deleted_at},key);

test('move to Trash preserves exact originals, versions and dates; Restore publishes the same identity and version',t=>{
  const {store,user}=fixture(t);
  const note=store.createRecord(user.id,{text:'  Synthetic original\n#Work',captured_at:'2025-01-02T03:04:05Z'},'create');
  const edited=store.updateRecord(user.id,note.id,{text:'  Synthetic edited original\n#Work',expected_version:1},'edit');
  const receipt=store.deleteRecord(user.id,note.id,{expected_version:2},'delete');
  assert.equal(receipt.deleted_at,'2026-11-11T01:00:00.000Z');
  assert.equal(receipt.expires_at,'2026-11-18T01:00:00.000Z');
  assert.equal(receipt.sync_seq,store.sync(user.id,'0').changes.at(-1).seq);
  assert.equal(store.listRecords(user.id).total,0);assert.equal(store.listTags(user.id).tags.length,0);
  assert.throws(()=>store.getRecord(user.id,note.id),expectCode('not_found'));
  const trash=store.listTrashedRecords(user.id);assert.equal(trash.total,1);assert.equal(trash.retention_days,7);
  assert.equal(trash.records[0].text,edited.text);assert.equal(trash.records[0].expires_at,receipt.expires_at);
  const result=restore(store,user,note,receipt);assert.equal(result.restored,true);
  assert.equal(result.record.id,note.id);assert.equal(result.record.version,2);assert.equal(result.record.text,edited.text);
  assert.ok(result.sync_seq>receipt.sync_seq);
  assert.equal(result.record.captured_at,note.captured_at);assert.equal(result.record.deleted_at,null);
  assert.equal(store.getRecord(user.id,note.id).versions.length,2);assert.equal(store.listTags(user.id).tags[0].path,'#Work');
  assert.equal(store.listTrashedRecords(user.id).total,0);
  assert.equal(store.sync(user.id,'0').changes.at(-1).operation,'upsert');
});

test('a lost Restore response replays current content with its authoritative record sequence',t=>{
  const {store,user}=fixture(t),note=store.createRecord(user.id,{text:'Synthetic first version'},'create');
  const receipt=store.deleteRecord(user.id,note.id,{},'delete'),first=restore(store,user,note,receipt);
  const edited=store.updateRecord(user.id,note.id,{text:'Synthetic later version',expected_version:1},'later-edit');
  const replay=restore(store,user,note,receipt);
  assert.equal(replay.record.version,edited.version);assert.equal(replay.record.text,edited.text);
  assert.ok(replay.sync_seq>first.sync_seq);assert.equal(replay.sync_seq,store.recordChangeSequence(user.id,note.id));
});

test('same-millisecond delete cycles reject old Undo and old receipts without undoing a later action',t=>{
  const {store,user}=fixture(t),note=store.createRecord(user.id,{text:'Synthetic cycles'},'create');
  const first=store.deleteRecord(user.id,note.id,{expected_version:1},'delete-one');
  const undone=restore(store,user,note,first,'undo-one');assert.equal(undone.record.id,note.id);
  assert.throws(()=>store.deleteRecord(user.id,note.id,{expected_version:1},'delete-one'),expectCode('stale_deletion'));
  const second=store.deleteRecord(user.id,note.id,{expected_version:1},'delete-two');assert.notEqual(first.deleted_at,second.deleted_at);
  assert.throws(()=>restore(store,user,note,first,'undo-one'),expectCode('stale_deletion'));
  assert.throws(()=>restore(store,user,note,first,'fresh-old-undo'),expectCode('stale_deletion'));
  assert.equal(store.listTrashedRecords(user.id).records[0].deleted_at,second.deleted_at);
  restore(store,user,note,second,'undo-two');
});

test('expiry is exact, successful Restore remains retryable, and old historical tombstones are never backfilled or purged',t=>{
  const {store,user,at}=fixture(t);
  const old=store.createRecord(user.id,{text:'Synthetic pre-feature tombstone'},'legacy');
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run('2020-01-01T00:00:00.000Z',old.id);
  const note=store.createRecord(user.id,{text:'Synthetic seven-day boundary'},'create');
  const deleted=store.deleteRecord(user.id,note.id,{},'delete');
  at('2026-11-18T00:59:59.999Z');assert.equal(store.listTrashedRecords(user.id).total,1);
  restore(store,user,note,deleted);
  at('2026-11-19T01:00:00.000Z');assert.equal(restore(store,user,note,deleted).restored,true);
  const again=store.deleteRecord(user.id,note.id,{},'delete-again');
  at(again.expires_at);assert.equal(store.listTrashedRecords(user.id).total,0);
  assert.throws(()=>restore(store,user,note,again,'expired'),expectCode('trash_expired'));
  const cleaned=store.recordTrash.purgeExpired();assert.equal(cleaned.purged,1);
  assert.equal(store.db.prepare('SELECT text FROM records WHERE id=?').get(old.id).text,'Synthetic pre-feature tombstone');
});

test('T-10 a delayed deletion page identifies a newer restore without disclosing note content',t=>{
  const {store,user,other}=fixture(t);
  const item=store.createRecord(user.id,{text:'Synthetic recovered recording caption'},'create-split');
  const first=store.deleteRecord(user.id,item.id,{},'delete-split');
  const page=()=>store.sync(user.id,String(first.sync_seq-1),1);
  assert.equal(page().changes[0].data.restored_at,undefined);
  const recovered=store.restoreRecord(user.id,item.id,{expected_deleted_at:first.deleted_at},'restore-split');
  const split=page();
  assert.equal(split.has_more,true);
  assert.equal(split.changes[0].operation,'delete');
  assert.equal(split.changes[0].data.restored_at,recovered.record.updated_at);
  assert.equal(split.changes[0].data.text,undefined);
  assert.equal(store.sync(other.id,'0').changes.some(change=>change.id===item.id),false);
  assert.equal(store.sync(user.id,split.cursor,1).changes[0].seq,recovered.sync_seq);
  const second=store.deleteRecord(user.id,item.id,{},'delete-again');
  assert.deepEqual(page().changes[0].data,{id:item.id,deleted_at:second.deleted_at});
  const next=store.restoreRecord(user.id,item.id,{expected_deleted_at:second.deleted_at},'restore-again');
  assert.notEqual(next.record.updated_at,recovered.record.updated_at);
  assert.equal(page().changes[0].data.restored_at,next.record.updated_at);
});

test('Trash pages and exact-cycle restores are owner-scoped and version guarded',t=>{
  const {store,user,other}=fixture(t),all=[];
  for(let index=0;index<4;index++){const note=store.createRecord(user.id,{text:'Synthetic page '+index},'create-'+index);all.push(note);store.deleteRecord(user.id,note.id,{expected_version:1},'delete-'+index);}
  const a=store.listTrashedRecords(user.id,{limit:2}),b=store.listTrashedRecords(user.id,{limit:2,cursor:a.next_cursor});
  assert.equal(a.total,4);assert.equal(a.records.length,2);assert.equal(b.records.length,2);
  assert.equal(new Set([...a.records,...b.records].map(n=>n.id)).size,4);assert.equal(b.next_cursor,null);
  assert.equal(store.listTrashedRecords(other.id).total,0);
  assert.throws(()=>store.restoreRecord(other.id,all[0].id,{expected_deleted_at:a.records[0].deleted_at},'cross-owner'),expectCode('not_found'));
  assert.throws(()=>store.listTrashedRecords(user.id,{cursor:'not-json'}),expectCode('invalid_cursor'));
});

function asset(store,user,name='synthetic.bin',bytes='Synthetic original bytes'){
  const hash=sha(bytes),directory=join(store.directory,'assets',user.id);mkdirSync(directory,{recursive:true});
  const path=join(directory,hash),id=randomUUID();writeFileSync(path,bytes);
  store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id,user.id,hash,name,'application/octet-stream',Buffer.byteLength(bytes),path,'2026-11-01T00:00:00.000Z');
  return store.asset(user.id,id);
}

test('purge removes originals, revisions, voice copies and replay payloads, while preserving tombstones and import identity',t=>{
  const {store,user,at}=fixture(t),file=asset(store,user);
  const input={text:'Synthetic confidential original',kind:'file',assets:[file],meta:{source:'flomo',source_id:'synthetic-source'}};
  const note=store.createRecord(user.id,input,'create');
  store.db.exec('CREATE TABLE record_voice_jobs(id TEXT,user_id TEXT,record_id TEXT,partial_results TEXT,result_text TEXT,status TEXT)');
  store.db.prepare('INSERT INTO record_voice_jobs VALUES(?,?,?,?,?,?)').run('voice',user.id,note.id,'Synthetic partial','Synthetic transcript','complete');
  const deleted=store.deleteRecord(user.id,note.id,{},'delete');
  // Even a one-change sync page cannot transiently replay a deleted original.
  const replay=store.sync(user.id,'0',1).changes[0];assert.equal(replay.operation,'delete');assert.equal(replay.data.text,undefined);
  at(deleted.expires_at);store.recordTrash.purgeExpired();
  assert.equal(store.db.prepare('SELECT text FROM records WHERE id=?').get(note.id).text,'');
  assert.equal(store.db.prepare('SELECT count(*) n FROM revisions WHERE record_id=?').get(note.id).n,0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM record_voice_jobs WHERE record_id=?').get(note.id).n,0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM record_sources WHERE record_id=?').get(note.id).n,1);
  assert.equal(existsSync(file.path),false);
  assert.throws(()=>store.asset(user.id,file.id),expectCode('not_found'));
  assert.throws(()=>store.createRecord(user.id,input,'create'),expectCode('record_expired'));
  assert.throws(()=>store.lookupReceipt(user.id,'records:create','create',input),expectCode('record_expired'));
  const imported=store.importRecords(user.id,[input],'new-import');assert.equal(imported.duplicates,1);assert.equal(imported.imported,0);
  for(const change of store.sync(user.id,'0').changes.filter(c=>c.entity==='record')){assert.equal(change.operation,'delete');assert.equal(change.data.text,undefined);}
});

test('cleanup keeps shared originals, historical revisions, message copies, aliases and unrelated uploads',t=>{
  const {store,user,at}=fixture(t);
  const shared=asset(store,user,'shared'),alias=asset(store,user,'alias'),unattached=asset(store,user,'unattached','Other independent bytes');
  const removed=store.createRecord(user.id,{text:'Synthetic removed',assets:[shared]},'removed');
  const kept=store.createRecord(user.id,{text:'Synthetic kept',assets:[shared]},'kept');
  store.updateRecord(user.id,kept.id,{text:'Synthetic newer kept',expected_version:1,assets:[]},'edit-kept');
  const onlyAlias=store.createRecord(user.id,{text:'Synthetic alias',assets:[alias]},'alias-note');
  const removedReceipt=store.deleteRecord(user.id,removed.id,{},'remove');
  const aliasReceipt=store.deleteRecord(user.id,onlyAlias.id,{},'remove-alias');
  at(aliasReceipt.expires_at);store.recordTrash.purgeExpired();
  assert.equal(store.asset(user.id,shared.id).id,shared.id,'past live revisions protect their original asset');
  assert.equal(existsSync(shared.path),true,'two metadata IDs can share a physical blob');
  assert.equal(store.asset(user.id,unattached.id).id,unattached.id,'unrelated unattached uploads are outside this cleanup');
  assert.throws(()=>store.asset(user.id,alias.id),expectCode('not_found'));
});

test('custom metadata cannot nominate unrelated uploads for destruction',t=>{
  const {store,user,at}=fixture(t),unrelated=asset(store,user,'independent-upload');
  const note=store.createRecord(user.id,{text:'Synthetic custom metadata',meta:{custom:{assets:[unrelated]},viewing_copy:{derived:true,asset_id:unrelated.id,source_asset_id:randomUUID()}}},'custom');
  const receipt=store.deleteRecord(user.id,note.id,{},'delete');at(receipt.expires_at);store.recordTrash.purgeExpired();
  assert.equal(store.asset(user.id,unrelated.id).id,unrelated.id);assert.equal(existsSync(unrelated.path),true);
});

test('a saved message preserves its independently captured attachment after original expiry',t=>{
  const {store,user,at}=fixture(t),file=asset(store,user,'saved-source');
  const note=store.createRecord(user.id,{text:'Synthetic source with a saved message',assets:[file]},'source');
  store.createMessage(user.id,{text:'Synthetic independent message',sources:[{record_id:note.id,version:1}]},'message');
  const receipt=store.deleteRecord(user.id,note.id,{},'delete');at(receipt.expires_at);store.recordTrash.purgeExpired();
  assert.equal(store.asset(user.id,file.id).id,file.id);assert.equal(existsSync(file.path),true);
});

test('fresh uploads stay queued until their bounded reuse hold ends',t=>{
  const {store,user,at}=fixture(t),file=asset(store,user,'held-upload');
  const note=store.createRecord(user.id,{text:'Synthetic held upload',assets:[file]},'held');
  const receipt=store.deleteRecord(user.id,note.id,{},'delete');at(receipt.expires_at);store.recordTrash.holdUpload(user.id,file.id);
  const first=store.recordTrash.purgeExpired();assert.equal(first.more,false);assert.equal(existsSync(file.path),true);
  assert.equal(store.db.prepare('SELECT count(*) n FROM trash_asset_gc').get().n,1);
  at(new Date(Date.parse(receipt.expires_at)+3600000).toISOString());store.recordTrash.purgeExpired();
  assert.equal(existsSync(file.path),false);assert.equal(store.db.prepare('SELECT count(*) n FROM trash_asset_gc').get().n,0);
  assert.throws(()=>store.deleteRecord(user.id,note.id,{},'delete'),expectCode('trash_expired'));
});

test('failed physical cleanup remains durable and retries after backoff',t=>{
  const {store,user,at}=fixture(t),file=asset(store,user,'retry-file');
  const note=store.createRecord(user.id,{text:'Synthetic file retry',assets:[file]},'retry-note'),receipt=store.deleteRecord(user.id,note.id,{},'delete');
  rmSync(file.path);mkdirSync(file.path);
  at(receipt.expires_at);assert.equal(store.recordTrash.purgeExpired().more,false);
  assert.equal(store.db.prepare('SELECT count(*) n FROM trash_file_gc').get().n,1);
  rmSync(file.path,{recursive:true});writeFileSync(file.path,'Synthetic original bytes');
  at(new Date(Date.parse(receipt.expires_at)+3600000).toISOString());store.recordTrash.purgeExpired();
  assert.equal(existsSync(file.path),false);assert.equal(store.db.prepare('SELECT count(*) n FROM trash_file_gc').get().n,0);
});

test('fractional limits are bounded to a valid page size and queued shared ASR prevents deletion',t=>{
  const {store,user}=fixture(t),note=store.createRecord(user.id,{text:'Synthetic busy source'},'create');
  store.db.exec('CREATE TABLE record_voice_jobs(user_id TEXT,record_id TEXT,status TEXT)');
  store.db.prepare('INSERT INTO record_voice_jobs VALUES(?,?,?)').run(user.id,note.id,'queued');
  assert.throws(()=>store.deleteRecord(user.id,note.id,{},'busy'),expectCode('record_busy'));
  store.db.prepare("UPDATE record_voice_jobs SET status='failed'").run();store.deleteRecord(user.id,note.id,{},'allowed');
  assert.equal(store.listTrashedRecords(user.id,{limit:1.5}).records.length,1);
});
