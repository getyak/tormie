import {unlinkSync,lstatSync,realpathSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fail} from './store.mjs';

export const TRASH_RETENTION_DAYS=7;
const RETENTION_MS=TRASH_RETENTION_DAYS*86400000;
function fault(status,code,message){fail(status,code,message);}
const encode=value=>JSON.stringify(value);
const validTime=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const boundedLimit=(value,fallback=60,max=100)=>Math.min(max,Math.max(1,Math.floor(Number.isFinite(Number(value))?Number(value)||fallback:fallback)));
const snapshotAssets=row=>{
  let view=null;try{view=row.view?JSON.parse(row.view):null;}catch{ /* Arbitrary custom metadata is not an asset reference. */ }
  return {assets:row.assets?JSON.parse(row.assets):[],meta:{viewing_copy:view}};
};

function assetIDs(value,ids=new Set(),savedSource=false){
  if(!value||typeof value!=='object')return ids;
  const originals=new Set((Array.isArray(value.assets)?value.assets:[]).map(asset=>typeof asset==='string'?asset:asset?.id).filter(id=>typeof id==='string'));
  for(const id of originals)ids.add(id);
  const view=value.meta?.viewing_copy;
  if(view?.derived===true&&typeof view.asset_id==='string'&&originals.has(view.source_asset_id))ids.add(view.asset_id);
  if(savedSource&&typeof value.viewing_asset?.id==='string')ids.add(value.viewing_asset.id);
  return ids;
}

/** Retention applies only to explicit admissions, never legacy tombstones. */
export class RecordTrash {
  constructor(store,{clock=()=>new Date()}={}){
    this.store=store;this.clock=clock;
    store.db.exec(`CREATE TABLE IF NOT EXISTS record_trash(
      record_id TEXT PRIMARY KEY REFERENCES records(id),user_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,expires_at TEXT NOT NULL,restored_at TEXT,purged_at TEXT);
      CREATE INDEX IF NOT EXISTS record_trash_expiry ON record_trash(expires_at,purged_at,restored_at);
      CREATE TABLE IF NOT EXISTS trash_asset_gc(asset_id TEXT PRIMARY KEY,user_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trash_file_gc(path TEXT PRIMARY KEY,user_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS asset_upload_holds(asset_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,until_at TEXT NOT NULL);`);
    for(const table of ['trash_asset_gc','trash_file_gc'])if(!store.db.prepare('PRAGMA table_info('+table+')').all().some(column=>column.name==='retry_at'))store.db.exec("ALTER TABLE "+table+" ADD COLUMN retry_at TEXT NOT NULL DEFAULT ''");
  }
  now(){return this.clock().toISOString();}
  deletionTime(id){
    const previous=this.store.db.prepare('SELECT deleted_at FROM record_trash WHERE record_id=?').get(id);
    return new Date(Math.max(this.clock().getTime(),previous?Date.parse(previous.deleted_at)+1:0)).toISOString();
  }
  admit(user,id,deletedAt){
    const expiresAt=new Date(Date.parse(deletedAt)+RETENTION_MS).toISOString();
    this.store.db.prepare(`INSERT INTO record_trash VALUES(?,?,?,?,NULL,NULL) ON CONFLICT(record_id)
      DO UPDATE SET deleted_at=excluded.deleted_at,expires_at=excluded.expires_at,restored_at=NULL,purged_at=NULL WHERE record_trash.user_id=excluded.user_id`).run(id,user,deletedAt,expiresAt);
    return {deleted_at:deletedAt,expires_at:expiresAt};
  }
  list(user,{limit=60,cursor=null}={},{agent=false}={}){
    limit=boundedLimit(limit);
    const where=['t.user_id=?','r.user_id=t.user_id','r.deleted_at=t.deleted_at','t.restored_at IS NULL','t.purged_at IS NULL','t.expires_at>?'];
    if(agent)where.push(this.store.agentSourcePredicate('r'));
    const args=[user,this.now()];
    const total=this.store.db.prepare(`SELECT count(*) n FROM record_trash t JOIN records r ON r.id=t.record_id WHERE ${where.join(' AND ')}`).get(...args).n;
    if(cursor){
      let position;try{position=JSON.parse(Buffer.from(cursor,'base64url').toString());}catch{}
      if(!Array.isArray(position)||position.length!==2||!validTime(position[0])||typeof position[1]!=='string'||!/^[a-f0-9-]{36}$/i.test(position[1]))fault(400,'invalid_cursor','Invalid Trash cursor.');
      where.push('(t.deleted_at<? OR (t.deleted_at=? AND t.record_id<?))');args.push(position[0],position[0],position[1]);
    }
    const rows=this.store.db.prepare(`SELECT r.*,t.expires_at FROM record_trash t JOIN records r ON r.id=t.record_id WHERE ${where.join(' AND ')} ORDER BY t.deleted_at DESC,t.record_id DESC LIMIT ?`).all(...args,limit+1);
    const records=rows.slice(0,limit).map(row=>this.store.record(row)),last=records.at(-1);
    return {records,total,next_cursor:rows.length>limit?Buffer.from(encode([last.deleted_at,last.id])).toString('base64url'):null,retention_days:TRASH_RETENTION_DAYS};
  }
  restore(user,id,input,key){
    if(!input||typeof input!=='object')fault(400,'invalid_deletion','Choose a saved deletion to restore.');
    const expected=input.expected_deleted_at;
    if(!validTime(expected))fault(400,'invalid_deletion','Choose a saved deletion to restore.');
    return this.store.transaction(()=>{
      const ledger=this.store.db.prepare('SELECT * FROM record_trash WHERE user_id=? AND record_id=?').get(user,id);
      const row=this.store.db.prepare('SELECT * FROM records WHERE user_id=? AND id=?').get(user,id);
      if(!ledger||!row)fault(404,'not_found','Trashed note not found.');
      if(ledger.deleted_at!==expected)fault(409,'stale_deletion','This note has a different deletion. Refresh Trash before restoring.');
      const payload={expected_deleted_at:expected},route='records:restore:'+id;
      const prior=this.store.lookupReceipt(user,route,key,payload);
      if(prior&&ledger.restored_at&&!row.deleted_at)return {restored:true,record:this.store.record(row),sync_seq:this.store.recordChangeSequence(user,id)};
      if(ledger.purged_at||Date.parse(ledger.expires_at)<=this.clock().getTime())fault(410,'trash_expired','The seven-day recovery period has ended.');
      if(!row.deleted_at||ledger.restored_at)fault(409,'already_restored','This note was already restored. Refresh your notes.');
      if(row.deleted_at!==expected)fault(409,'stale_deletion','This note has a different deletion. Refresh Trash before restoring.');
      // Undo keeps the content version. Its timestamp must still invalidate
      // any offline intent captured before this deletion, even on a tied clock.
      const stamp=new Date(Math.max(this.clock().getTime(),(Date.parse(row.updated_at)||0)+1)).toISOString();
      this.store.db.prepare('UPDATE records SET deleted_at=NULL,updated_at=? WHERE id=? AND user_id=?').run(stamp,id,user);
      this.store.db.prepare('UPDATE record_trash SET restored_at=? WHERE record_id=? AND user_id=?').run(stamp,id,user);
      const record=this.store.record({...row,deleted_at:null,updated_at:stamp});this.store.indexTags(record);
      const sync_seq=this.store.event(user,'record',id,record);
      const result={restored:true,record,sync_seq};
      // The outer transaction owns mutation, exact-cycle check and receipt together.
      this.store.db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(user,route,key,this.store.receiptHash(payload),encode(result));
      return result;
    });
  }
  holdUpload(user,id){
    const until=new Date(this.clock().getTime()+3600000).toISOString();
    this.store.db.prepare('INSERT INTO asset_upload_holds VALUES(?,?,?) ON CONFLICT(asset_id) DO UPDATE SET until_at=excluded.until_at WHERE asset_upload_holds.user_id=excluded.user_id').run(id,user,until);
  }
  protectedAssets(user){
    const ids=new Set();
    for(const row of this.store.db.prepare("SELECT assets,json_extract(meta,'$.viewing_copy') view FROM records WHERE user_id=?").iterate(user))assetIDs(snapshotAssets(row),ids);
    for(const row of this.store.db.prepare("SELECT json_extract(snapshot,'$.assets') assets,json_extract(snapshot,'$.meta.viewing_copy') view FROM revisions WHERE user_id=?").iterate(user))assetIDs(snapshotAssets(row),ids);
    for(const row of this.store.db.prepare("SELECT json_extract(s.value,'$.assets') assets,json_extract(s.value,'$.viewing_asset.id') viewing_id FROM messages m,json_each(m.sources) s WHERE m.user_id=?").iterate(user)){assetIDs(snapshotAssets(row),ids);if(typeof row.viewing_id==='string')ids.add(row.viewing_id);}
    return ids;
  }
  purgeExpired({limit=100}={}){
    limit=boundedLimit(limit,100);
    const db=this.store.db,stamp=this.now(),retry=new Date(this.clock().getTime()+3600000).toISOString();let purged=0;
    this.store.transaction(()=>{
      const due=db.prepare(`SELECT t.* FROM record_trash t JOIN records r ON r.id=t.record_id AND r.user_id=t.user_id AND r.deleted_at=t.deleted_at
        WHERE t.restored_at IS NULL AND t.purged_at IS NULL AND t.expires_at<=? ORDER BY t.expires_at LIMIT ?`).all(stamp,limit);
      const hasVoice=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='record_voice_jobs'").get();
      for(const entry of due){
        const id=entry.record_id,user=entry.user_id,record=db.prepare("SELECT assets,json_extract(meta,'$.viewing_copy') view FROM records WHERE id=? AND user_id=?").get(id,user);
        const ids=assetIDs(snapshotAssets(record));
        for(const row of db.prepare("SELECT json_extract(snapshot,'$.assets') assets,json_extract(snapshot,'$.meta.viewing_copy') view FROM revisions WHERE record_id=? AND user_id=?").iterate(id,user))assetIDs(snapshotAssets(row),ids);
        for(const asset of ids)if(db.prepare('SELECT 1 FROM assets WHERE id=? AND user_id=?').get(asset,user))db.prepare('INSERT OR IGNORE INTO trash_asset_gc(asset_id,user_id) VALUES(?,?)').run(asset,user);
        const tombstone={id,deleted_at:entry.deleted_at,purged_at:stamp};
        db.prepare("UPDATE records SET text='',tags='[]',assets='[]',meta='{}' WHERE id=? AND user_id=?").run(id,user);
        db.prepare('DELETE FROM revisions WHERE record_id=? AND user_id=?').run(id,user);
        db.prepare('DELETE FROM record_bundle_imports WHERE record_id=? AND user_id=?').run(id,user);
        db.prepare('DELETE FROM record_tags WHERE record_id=? AND user_id=?').run(id,user);
        db.prepare('DELETE FROM record_tag_indexed WHERE record_id=? AND user_id=?').run(id,user);
        if(hasVoice)db.prepare('DELETE FROM record_voice_jobs WHERE record_id=? AND user_id=?').run(id,user);
        db.prepare("UPDATE changes SET operation='delete',data=? WHERE entity='record' AND id=? AND user_id=?").run(encode(tombstone),id,user);
        db.prepare("UPDATE receipts SET result=? WHERE user_id=? AND route LIKE 'records:%' AND (json_extract(result,'$.id')=? OR json_extract(result,'$.record.id')=?)").run(encode({record_expired:true,record_id:id}),user,id,id);
        db.prepare('UPDATE record_trash SET purged_at=? WHERE record_id=? AND user_id=?').run(stamp,id,user);
        this.store.event(user,'record',id,tombstone,'delete');purged++;
      }
      const protectedByUser=new Map();
      for(const candidate of db.prepare('SELECT * FROM trash_asset_gc WHERE retry_at<=? ORDER BY retry_at,asset_id LIMIT 1000').all(stamp)){
        const user=candidate.user_id,id=candidate.asset_id;
        if(!protectedByUser.has(user))protectedByUser.set(user,this.protectedAssets(user));
        if(protectedByUser.get(user).has(id)){db.prepare('DELETE FROM trash_asset_gc WHERE asset_id=?').run(id);continue;}
        const held=db.prepare('SELECT until_at FROM asset_upload_holds WHERE asset_id=? AND user_id=? AND until_at>?').get(id,user,stamp);
        if(held){db.prepare('UPDATE trash_asset_gc SET retry_at=? WHERE asset_id=?').run(held.until_at,id);continue;}
        const asset=db.prepare('SELECT * FROM assets WHERE id=? AND user_id=?').get(id,user);
        if(asset){
          const path=join(this.store.directory,'assets',user,asset.sha256);
          if(!/^[a-f0-9-]{36}$/i.test(user)||!/^[a-f0-9]{64}$/.test(asset.sha256)||resolve(asset.path)!==resolve(path)){db.prepare('UPDATE trash_asset_gc SET retry_at=? WHERE asset_id=?').run(retry,id);continue;}
          db.prepare('DELETE FROM assets WHERE id=? AND user_id=?').run(id,user);
          db.prepare('INSERT OR IGNORE INTO trash_file_gc(path,user_id) VALUES(?,?)').run(path,user);
          if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audio_waveforms'").get()&&!db.prepare('SELECT 1 FROM assets WHERE user_id=? AND sha256=?').get(user,asset.sha256))db.prepare('DELETE FROM audio_waveforms WHERE user_id=? AND asset_sha256=?').run(user,asset.sha256);
          if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='image_previews'").get()&&!db.prepare('SELECT 1 FROM assets WHERE user_id=? AND sha256=?').get(user,asset.sha256))db.prepare('DELETE FROM image_previews WHERE user_id=? AND asset_sha256=?').run(user,asset.sha256);
          db.prepare("UPDATE receipts SET result=? WHERE user_id=? AND route='voice:transcribe' AND json_extract(result,'$.asset.id')=?").run(encode({record_expired:true}),user,id);
        }
        db.prepare('DELETE FROM trash_asset_gc WHERE asset_id=?').run(id);db.prepare('DELETE FROM asset_upload_holds WHERE asset_id=?').run(id);
      }
    });
    // No await between the reference recheck and unlink. Upload promotion/INSERT
    // has the same synchronous boundary, and failed file removals stay durable.
    for(const pending of db.prepare('SELECT * FROM trash_file_gc WHERE retry_at<=? ORDER BY retry_at,path LIMIT 1000').all(stamp)){
      if(db.prepare('SELECT 1 FROM assets WHERE path=?').get(pending.path)){db.prepare('DELETE FROM trash_file_gc WHERE path=?').run(pending.path);continue;}
      try{
        const expected=join(realpathSync(this.store.directory),'assets',pending.user_id);
        if(realpathSync(dirname(pending.path))!==expected||lstatSync(pending.path).isSymbolicLink()){db.prepare('UPDATE trash_file_gc SET retry_at=? WHERE path=?').run(retry,pending.path);continue;}
        unlinkSync(pending.path);
      }catch(error){if(error.code!=='ENOENT'){db.prepare('UPDATE trash_file_gc SET retry_at=? WHERE path=?').run(retry,pending.path);continue;}}
      db.prepare('DELETE FROM trash_file_gc WHERE path=?').run(pending.path);
    }
    const more=purged>=limit||!!db.prepare('SELECT 1 FROM trash_asset_gc WHERE retry_at<=? LIMIT 1').get(stamp)||!!db.prepare('SELECT 1 FROM trash_file_gc WHERE retry_at<=? LIMIT 1').get(stamp);
    return {purged,more};
  }
}

export class TrashCleanupService {
  constructor(store,{intervalMs=3600000}={}){this.store=store;this.intervalMs=intervalMs;this.timer=null;this.closed=false;}
  start(){this.tick();}
  tick(){
    if(this.closed)return;
    let more=false;try{more=this.store.recordTrash.purgeExpired().more;}catch{ /* Retain pending work for the next pass. */ }
    let moreOriginals=false;try{moreOriginals=this.store.privacy?.cleanupDeletedOriginals();}catch{ /* Keep account cleanup independent of Trash. */ }
    this.timer=setTimeout(()=>this.tick(),more||moreOriginals?0:this.intervalMs);this.timer.unref?.();
  }
  close(){this.closed=true;clearTimeout(this.timer);}
}
