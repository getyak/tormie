import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {fail,sha} from './store.mjs';
import {memoryAgent,privateMaterial} from './personal-memory-tools.mjs';
import {PersonalMemoryCards} from './memory-cards.mjs';

const json=JSON.stringify;
const defaults={notes:false,messages:false,chat:false,timezone:'UTC'};
const normalize=value=>value.trim().normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
const valueKey=(value,scope='')=>normalize(value)+'\0'+normalize(scope||'');
const hashText=value=>sha(normalize(value));
const pending="status IN ('queued','processing','failed')";
function valueTerms(value){
  const text=normalize(value);
  const terms=new Set();
  for(const match of text.matchAll(/[\p{Script=Latin}\p{N}]+/gu))if(match[0].length>1)terms.add(match[0]);
  for(const match of text.matchAll(/\p{Script=Han}+/gu)){
    const chars=[...match[0]];
    if(chars.length===1)terms.add(chars[0]);
    for(let i=0;i<chars.length-1;i++)terms.add(chars[i]+chars[i+1]);
  }
  return terms;
}
function similarity(a,b){
  if(valueKey(a.value,a.scope)===valueKey(b.value,b.scope))return 1;
  const A=valueTerms(a.value),B=valueTerms(b.value);
  if(!A.size||!B.size)return 0;
  let shared=0;for(const term of A)if(B.has(term))shared++;
  return shared/(A.size+B.size-shared);
}
const schema=`
CREATE TABLE IF NOT EXISTS personal_settings(user_id TEXT PRIMARY KEY, settings TEXT, disclosure TEXT);
CREATE TABLE IF NOT EXISTS personal_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,source TEXT NOT NULL,source_id TEXT NOT NULL,
 version INTEGER NOT NULL,digest TEXT,time TEXT,zone TEXT,disclosure TEXT,status TEXT,
 ready INTEGER,lease TEXT,attempts INTEGER DEFAULT 0,actions TEXT,origin TEXT DEFAULT 'capture',
 UNIQUE(user_id,source,source_id));
CREATE INDEX IF NOT EXISTS personal_pending ON personal_jobs(status,ready);
CREATE TABLE IF NOT EXISTS personal_items(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,revision INTEGER,section TEXT,basis TEXT,
 value TEXT,until TEXT,updated TEXT,job TEXT,start INTEGER,end INTEGER,prior TEXT,status TEXT,retired_at TEXT);
CREATE INDEX IF NOT EXISTS personal_owner ON personal_items(user_id,status);
CREATE TABLE IF NOT EXISTS personal_grants(user_id TEXT NOT NULL,hash TEXT PRIMARY KEY,selection TEXT,last_read_at TEXT,last_revision TEXT);
CREATE TABLE IF NOT EXISTS personal_suppressions(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,value TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(user_id,kind,value));
CREATE TRIGGER IF NOT EXISTS personal_revise AFTER UPDATE OF version,deleted_at ON records
 WHEN NEW.version<>OLD.version OR NEW.deleted_at IS NOT NULL BEGIN
 UPDATE personal_jobs SET status='withdrawn',lease=NULL WHERE user_id=OLD.user_id AND source='notes' AND source_id=OLD.id;
 END;
CREATE TRIGGER IF NOT EXISTS personal_remove AFTER DELETE ON records BEGIN
 UPDATE personal_jobs SET status='withdrawn',lease=NULL WHERE user_id=OLD.user_id AND source='notes' AND source_id=OLD.id;
 END;
CREATE TRIGGER IF NOT EXISTS personal_hide AFTER INSERT ON library_exclusions BEGIN
 UPDATE personal_jobs SET status='withdrawn',lease=NULL WHERE user_id=NEW.user_id AND source='notes' AND source_id=NEW.record_id;
 END;
CREATE TRIGGER IF NOT EXISTS personal_message_remove AFTER DELETE ON messages BEGIN
 UPDATE personal_jobs SET status='withdrawn',lease=NULL WHERE user_id=OLD.user_id AND source='messages' AND source_id=OLD.id;
 END;
CREATE TRIGGER IF NOT EXISTS personal_message_change AFTER UPDATE OF text,status ON messages
 WHEN NEW.text<>OLD.text OR NEW.status<>OLD.status BEGIN
 UPDATE personal_jobs SET status='withdrawn',lease=NULL WHERE user_id=OLD.user_id AND source='messages' AND source_id=OLD.id;
 END;
CREATE TRIGGER IF NOT EXISTS personal_revoke AFTER DELETE ON sessions WHEN OLD.kind='api' BEGIN
 DELETE FROM personal_grants WHERE hash=OLD.hash AND user_id=OLD.user_id;
 END;`;

export class PersonalMemory {
  constructor(store,ai,fetchImpl){
    this.store=store;
    this.db=store.db;
    this.agent=memoryAgent(ai,fetchImpl);
    this.timeout=ai.timeout_ms||180000;
    this.concurrency=ai.concurrency||1;
    this.active=new Map();
    this.workers=new Set();
    this.provider=ai.provider;
    this.db.exec(schema);
    const columns=new Set(this.db.prepare("SELECT name FROM pragma_table_info('personal_items')").all().map(c=>c.name));
    for(const [name,type] of [['scope','TEXT'],['topic','TEXT'],['merged_into','TEXT'],['retired_at','TEXT']])
      if(!columns.has(name))this.db.exec(`ALTER TABLE personal_items ADD COLUMN ${name} ${type}`);
    const jobColumns=new Set(this.db.prepare("SELECT name FROM pragma_table_info('personal_jobs')").all().map(c=>c.name));
    if(!jobColumns.has('origin'))this.db.exec("ALTER TABLE personal_jobs ADD COLUMN origin TEXT DEFAULT 'capture'");
    const grantColumns=new Set(this.db.prepare("SELECT name FROM pragma_table_info('personal_grants')").all().map(c=>c.name));
    for(const [name,type] of [['last_read_at','TEXT'],['last_revision','TEXT']])
      if(!grantColumns.has(name))this.db.exec(`ALTER TABLE personal_grants ADD COLUMN ${name} ${type}`);
    this.cards=new PersonalMemoryCards(this);
    this.db.exec(`DROP TRIGGER IF EXISTS personal_withdraw;
      CREATE TRIGGER personal_withdraw AFTER UPDATE OF status ON personal_jobs WHEN NEW.status='withdrawn' BEGIN
       UPDATE personal_items SET status='withdrawn',value=NULL,scope=NULL,topic=NULL,merged_into=NULL
        WHERE job=NEW.id AND user_id=NEW.user_id;
      END;`);
  }

  settings(user){
    const row=this.db.prepare('SELECT * FROM personal_settings WHERE user_id=?').get(user);
    if(!row||row.disclosure!==this.store.privacy.disclosure().version)return {...defaults};
    return JSON.parse(row.settings);
  }

  configure(user,settings){
    const active=settings.notes||settings.messages||settings.chat;
    if(active){
      this.store.privacy.require(user,'ai_processing');
      if(!this.agent)fail(409,'ai_unavailable','Configure an AI provider first.');
    }
    try{new Intl.DateTimeFormat('en',{timeZone:settings.timezone});}
    catch{fail(400,'invalid_timezone','Choose a valid time zone.');}
    this.db.prepare('INSERT OR REPLACE INTO personal_settings VALUES(?,?,?)')
      .run(user,json(settings),this.store.privacy.disclosure().version);
    for(const kind of ['notes','messages']){
      if(settings[kind])continue;
      this.db.prepare(`UPDATE personal_jobs SET status='cancelled',lease=NULL WHERE user_id=? AND source=? AND ${pending}`).run(user,kind);
      for(const [job,controller] of this.active)
        if(job.user_id===user&&job.source===kind)controller.abort();
      if(kind==='notes')this.db.prepare("DELETE FROM personal_jobs WHERE user_id=? AND origin='history' AND status='cancelled'").run(user);
    }
  }

  revoke(user){this.configure(user,defaults);}

  // Called inside the existing capture / chat receipt transaction. Store a
  // reference only. An edit, import or retried receipt cannot re-enqueue it.
  enqueue(user,source,item){
    const settings=this.settings(user);
    if(!settings[source]||!this.agent||!item.text?.trim()||this.store.proactive?.paused(user))return;
    if(source==='notes'&&(!this.store.library.isOriginalText(item)||item.meta?.source_id||
      ['flomo','markdown','day-one','google-keep','api','cli','import'].includes(item.meta?.source)))return;
    const privacy=this.store.privacy.read(user);
    if(!privacy.ai_processing||privateMaterial(item.text))return;
    this.db.prepare(`INSERT OR IGNORE INTO personal_jobs
      (id,user_id,source,source_id,version,digest,time,zone,disclosure,status,ready)
      VALUES(?,?,?,?,?,?,?,?,?,'queued',?)`).run(randomUUID(),user,source,item.id,item.version||1,sha(item.text),
        item.captured_at||item.created_at,settings.timezone,privacy.disclosure.version,Date.now());
    this.wake();
  }

  historyReady(user){
    this.store.privacy.require(user,'ai_processing');
    if(!this.agent)fail(409,'ai_unavailable','Configure an AI provider first.');
    if(!this.settings(user).notes)fail(409,'history_not_enrolled','Turn on learning from new text notes first.');
    if(this.store.proactive?.paused(user))fail(409,'proactive_paused','Resume automatic activity before reviewing past notes.');
  }
  historyCandidates(user){
    const rows=this.db.prepare(`SELECT r.* FROM records r
      WHERE r.user_id=? AND r.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM personal_jobs j WHERE j.user_id=r.user_id AND j.source='notes' AND j.source_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM library_exclusions x WHERE x.user_id=r.user_id AND x.record_id=r.id)
      ORDER BY COALESCE(r.captured_at,r.created_at) ASC,r.id ASC`).all(user);
    const candidates=[];
    for(const row of rows){
      let record;
      try{record=this.store.record(row);}catch{continue;}
      if(!this.store.library.isOriginalText(record))continue;
      if(record.meta?.source_id||record.meta?.capture_mode==='save_only'||
        ['flomo','markdown','day-one','google-keep','api','cli','import'].includes(record.meta?.source))continue;
      if(privateMaterial(record.text))continue;
      candidates.push(record);
    }
    return candidates;
  }
  historyPreview(user){
    this.historyReady(user);
    const all=this.historyCandidates(user),batch=all.slice(0,20);
    const at=record=>record.captured_at||record.created_at;
    return {eligible:all.length,batch:batch.length,provider:this.provider,batch_limit:20,
      range:all.length?{from:at(all[0]),to:at(all.at(-1))}:null,
      batch_range:batch.length?{from:at(batch[0]),to:at(batch.at(-1))}:null,
      sample:batch.slice(0,3).map(record=>({captured_at:at(record),
        preview:record.text.replace(/\s+/gu,' ').trim().slice(0,160)}))};
  }
  backfill(user,limit=20){
    this.historyReady(user);
    const count=Math.max(1,Math.min(20,Number.isInteger(limit)?limit:20));
    const batch=this.historyCandidates(user).slice(0,count);
    if(!batch.length)return;
    const privacy=this.store.privacy.read(user),settings=this.settings(user),now=Date.now();
    for(const record of batch){
      this.db.prepare(`INSERT OR IGNORE INTO personal_jobs
        (id,user_id,source,source_id,version,digest,time,zone,disclosure,status,ready,origin)
        VALUES(?,?,?,?,?,?,?,?,?,'queued',?,'history')`).run(randomUUID(),user,'notes',record.id,record.version,
        sha(record.text),record.captured_at||record.created_at,settings.timezone,privacy.disclosure.version,now);
    }
    this.wake();
  }
  cancelHistory(user){
    for(const [job,controller] of this.active)
      if(job.user_id===user&&job.origin==='history')controller.abort();
    this.db.prepare("DELETE FROM personal_jobs WHERE user_id=? AND origin='history' AND status IN ('queued','processing')").run(user);
  }
  allowTopic(user,topic){
    const key=normalize(topic);
    if(!/^[a-z][a-z0-9_.-]{0,63}$/.test(key))fail(400,'invalid_topic','Choose a stopped topic.');
    const result=this.db.prepare("DELETE FROM personal_suppressions WHERE user_id=? AND kind='topic' AND value=?").run(user,key);
    if(!result.changes)fail(404,'topic_not_stopped','This topic is not stopped.');
  }

  original(job){
    const args=[job.user_id,job.source_id];
    const row=job.source==='notes'
      ?this.db.prepare('SELECT text FROM records WHERE user_id=? AND id=? AND version=? AND deleted_at IS NULL').get(...args,job.version)
      :this.db.prepare("SELECT text FROM messages WHERE user_id=? AND id=? AND role='user' AND status='complete'").get(...args);
    if(!row||sha(row.text)!==job.digest||job.source==='notes'&&this.store.library.isExcluded(...args))return;
    return row.text;
  }

  source(user,row){
    if(!row?.job)return null;
    const job=this.db.prepare("SELECT * FROM personal_jobs WHERE id=? AND user_id=? AND status='complete'").get(row.job,user);
    const text=job&&this.original(job);
    if(!text||row.start==null||row.end==null)return null;
    return {type:job.source,id:job.source_id,version:job.version,time:job.time,quote:text.slice(row.start,row.end),
      start:row.start,end:row.end,unit:'utf16'};
  }

  suppress(user,kind,value){
    if(!value)return;
    this.db.prepare('INSERT OR IGNORE INTO personal_suppressions VALUES(?,?,?,?,?)')
      .run(randomUUID(),user,kind,value,new Date().toISOString());
  }

  suppressions(user){
    const sets={value:new Set(),phrase:new Set(),topic:new Set()};
    for(const row of this.db.prepare('SELECT kind,value FROM personal_suppressions WHERE user_id=?').all(user))
      if(sets[row.kind])sets[row.kind].add(row.value);
    return sets;
  }

  rows(user){
    return this.db.prepare(`SELECT id,revision,value,basis,section,until,updated,scope,topic FROM personal_items
      WHERE user_id=? AND status='active' AND (until IS NULL OR until>?) ORDER BY updated DESC,rowid DESC`)
      .all(user,new Date().toISOString());
  }

  // Read current items at prompt compilation. Nothing is copied to workspace files.
  chat(user){
    if(!this.settings(user).chat||!this.store.privacy.read(user).ai_processing)return [];
    return this.rows(user).filter(r=>r.basis==='owner'||r.basis==='stated')
      .map(({value,section,until,basis,scope})=>({value,section,until,basis,...(scope?{scope}:{})}));
  }

  retired(user){
    return this.db.prepare(`SELECT id,revision,section,basis,value,updated,scope,retired_at,until FROM personal_items
      WHERE user_id=? AND status='replaced' AND retired_at IS NOT NULL AND value IS NOT NULL
      ORDER BY retired_at DESC,rowid DESC LIMIT 50`).all(user);
  }

  conflicts(user){
    const now=new Date().toISOString();
    const rows=this.db.prepare(`SELECT * FROM personal_items
      WHERE user_id=? AND status='conflict' ORDER BY updated DESC,rowid DESC`).all(user);
    const result=[];
    for(const row of rows){
      const current=this.db.prepare(`SELECT id,revision,value,basis,section,until,updated,scope
        FROM personal_items WHERE user_id=? AND id=? AND status='active' AND (until IS NULL OR until>?)`)
        .get(user,row.prior,now);
      const source=this.source(user,row);
      if(!current||!source||row.until&&row.until<=now)continue;
      result.push({id:row.id,revision:row.revision,value:row.value,basis:row.basis,section:row.section,
        until:row.until,scope:row.scope,updated:row.updated,source,current});
    }
    return result;
  }

  inspect(user){
    const jobs=this.db.prepare(`SELECT status,count(*) AS n FROM personal_jobs WHERE user_id=? AND ${pending} GROUP BY status`).all(user);
    const recent=this.db.prepare(`SELECT source,time,status,actions FROM personal_jobs WHERE user_id=? AND status IN ('complete','skipped','failed')
      ORDER BY rowid DESC LIMIT 1`).get(user);
    const grants=this.db.prepare(`SELECT substr(s.hash,1,24) AS id,s.name,s.expires_at,g.selection,g.last_read_at,g.last_revision
      FROM personal_grants g JOIN sessions s ON s.hash=g.hash AND s.user_id=g.user_id WHERE g.user_id=? AND s.expires_at>?`)
      .all(user,new Date().toISOString());
    const historyRows=this.db.prepare(`SELECT status,count(*) AS n FROM personal_jobs
      WHERE user_id=? AND origin='history' AND status IN ('queued','processing') GROUP BY status`).all(user);
    const history={queued:0,processing:0};
    for(const row of historyRows)history[row.status]=row.n;
    const stopped=this.db.prepare(`SELECT value AS topic,created FROM personal_suppressions
      WHERE user_id=? AND kind='topic' ORDER BY created DESC,value`).all(user);
    return {settings:this.settings(user),provider:this.provider,configured:!!this.agent,
      ai_allowed:this.store.privacy.read(user).ai_processing,paused:!!this.store.proactive?.paused(user),
      items:this.rows(user),conflicts:this.conflicts(user),retired:this.retired(user),jobs:Object.fromEntries(jobs.map(x=>[x.status,x.n])),
      history,stopped,
      last:recent?{...recent,actions:JSON.parse(recent.actions||'[]')}:null,
      grants:grants.map(({selection,...grant})=>({...grant,selection:JSON.parse(selection)}))};
  }

  similar(user,target){
    const now=new Date().toISOString();
    const rows=this.db.prepare(`SELECT id,revision,value,basis,section,until,updated,scope,topic FROM personal_items
      WHERE user_id=? AND status='active' AND id<>? AND (until IS NULL OR until>?)`).all(user,target.id,now);
    return rows.filter(row=>row.section===target.section&&normalize(row.scope||'')===normalize(target.scope||'')
      &&(row.section!=='now'||row.until===target.until)
      &&['owner','stated'].includes(row.basis)===['owner','stated'].includes(target.basis))
      .map(row=>({row,score:similarity(row,target)}))
      .filter(({score})=>score>=0.5)
      .sort((a,b)=>b.score-a.score||String(b.row.updated).localeCompare(String(a.row.updated))||a.row.id.localeCompare(b.row.id))
      .slice(0,3)
      .map(({row})=>({id:row.id,revision:row.revision,value:row.value,basis:row.basis,section:row.section,
        until:row.until,scope:row.scope,updated:row.updated}));
  }

  detail(user,id){
    const root=id,history=[];
    while(id){
      const row=this.db.prepare(`SELECT * FROM personal_items WHERE user_id=? AND id=? AND status IN ('active','replaced')`).get(user,id);
      if(!row||!history.length&&row.status!=='active')break;
      const source=row.job?this.source(user,row):null;
      if(row.job&&!source)break;
      history.push({value:row.value,basis:row.basis,updated:row.updated,...(row.scope?{scope:row.scope}:{}),source});
      id=row.prior;
    }
    if(!history.length)fail(404,'memory_missing','This memory is unavailable.');
    const merged=[];
    for(const row of this.db.prepare(`SELECT * FROM personal_items
      WHERE user_id=? AND merged_into=? AND status='merged' ORDER BY rowid`).all(user,root)){
      const source=row.job?this.source(user,row):null;
      if(row.job&&!source)continue;
      merged.push({id:row.id,revision:row.revision,value:row.value,basis:row.basis,section:row.section,
        updated:row.updated,...(row.scope?{scope:row.scope}:{}),source});
    }
    const target=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='active'")
      .get(user,root);
    return {history,merged,similar:target?this.similar(user,target):[]};
  }

  add(user,item,job=null,prior=null,status='active'){
    const id=randomUUID();
    this.db.prepare(`INSERT INTO personal_items
      (id,user_id,revision,section,basis,value,until,updated,job,start,end,prior,status,scope,topic,merged_into)
      VALUES(?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`)
      .run(id,user,item.section,item.basis,item.value,item.until?new Date(item.until).toISOString():null,new Date().toISOString(),
        job,item.start??null,item.end??null,prior,status,item.scope||null,item.topic||null);
    return id;
  }

  edit(user,input){
    const previous=input.id&&this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status IN ('active','replaced')").get(user,input.id);
    const retiredForget=input.action==='forget'&&previous?.status==='replaced'&&previous.retired_at&&previous.value;
    const allowed=previous?.status==='active'||retiredForget;
    if(input.id&&(!allowed||previous.revision!==input.revision))fail(409,'memory_changed','Refresh Memory before changing this item.');
    if(input.action==='forget'){
      const rows=[],queue=[previous.id],seen=new Set();
      while(queue.length){
        const id=queue.shift();
        if(!id||seen.has(id))continue;
        seen.add(id);
        const row=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status IN ('active','replaced','merged')").get(user,id);
        if(!row)continue;
        rows.push(row);
        if(row.prior)queue.push(row.prior);
        for(const child of this.db.prepare("SELECT id FROM personal_items WHERE user_id=? AND merged_into=? AND status='merged'").all(user,id))
          queue.push(child.id);
      }
      for(const row of rows){
        if(row.value)this.suppress(user,'value',hashText(row.value));
        const source=this.source(user,row);
        if(source?.quote)this.suppress(user,'phrase',hashText(source.quote));
        if(input.prevent_again&&row.topic)this.suppress(user,'topic',normalize(row.topic));
      }
      for(const id of seen){
        this.db.prepare(`UPDATE personal_items SET status='forgotten',value=NULL,scope=NULL,topic=NULL,merged_into=NULL,retired_at=NULL
          WHERE user_id=? AND id=?`).run(user,id);
        this.db.prepare(`UPDATE personal_items SET status='withdrawn',value=NULL,scope=NULL,topic=NULL,merged_into=NULL
          WHERE user_id=? AND status='conflict' AND prior=?`).run(user,id);
      }
      for(const [job,controller] of this.active)if(job.user_id===user)controller.abort();
      return;
    }
    if(input.section==='now'&&(!input.until||Date.parse(input.until)<=Date.now())||input.section==='ongoing'&&input.until)
      fail(400,'invalid_expiry','Give a current item a future end date only.');
    if(privateMaterial(input.value))fail(400,'private_memory','Leave private contact details, keys and links out of Memory.');
    const scope=input.scope?.trim()||null;
    if(scope&&(scope.length>80||privateMaterial(scope)||/[\r\n<>]/u.test(scope)))
      fail(400,'invalid_scope','Choose a short scope without private details or markup.');
    if(!previous)return this.add(user,{...input,scope,basis:'owner',topic:null});
    const until=input.until?new Date(input.until).toISOString():null;
    const unchanged=previous.value===input.value&&previous.section===input.section&&
      (previous.scope||null)===scope&&(previous.until||null)===until;
    if(unchanged){
      if(previous.basis!=='owner')
        this.db.prepare("UPDATE personal_items SET basis='owner',revision=revision+1,updated=? WHERE user_id=? AND id=?")
          .run(new Date().toISOString(),user,previous.id);
      return;
    }
    // Keep a previous wording for the owner. Exact grants no longer match.
    const prior=this.add(user,previous,previous.job,previous.prior);
    this.db.prepare("UPDATE personal_items SET status='replaced',updated=? WHERE user_id=? AND id=?").run(previous.updated,user,prior);
    this.db.prepare(`UPDATE personal_items SET value=?,revision=revision+1,basis='owner',section=?,scope=?,until=?,updated=?,prior=? WHERE user_id=? AND id=?`)
      .run(input.value,input.section,scope,until,new Date().toISOString(),prior,user,previous.id);
  }

  reopen(user,input){
    const row=this.db.prepare(`SELECT * FROM personal_items
      WHERE user_id=? AND id=? AND status='replaced' AND retired_at IS NOT NULL`).get(user,input.id);
    if(!row||row.revision!==input.revision||!row.value)fail(409,'memory_changed','Refresh Memory before restoring this item.');
    const now=new Date().toISOString();
    if(row.section==='now'&&(!row.until||row.until<=now))
      fail(400,'invalid_expiry','This closed item has expired and cannot be restored.');
    this.db.prepare(`UPDATE personal_items SET status='active',basis='owner',topic=NULL,retired_at=NULL,revision=revision+1,updated=?
      WHERE user_id=? AND id=? AND status='replaced' AND retired_at IS NOT NULL`).run(now,user,row.id);
  }

  resolve(user,input){
    const row=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='conflict'").get(user,input.id);
    if(!row||row.revision!==input.revision)fail(409,'memory_changed','Refresh Memory before deciding this change.');
    if(input.resolution==='discard'){
      this.db.prepare("DELETE FROM personal_items WHERE user_id=? AND id=?").run(user,row.id);
      return;
    }
    const now=new Date().toISOString();
    if(row.until&&row.until<=now)
      fail(409,'memory_changed','This proposed Memory has expired. Refresh before deciding.');
    const target=this.db.prepare(`SELECT * FROM personal_items
      WHERE user_id=? AND id=? AND status='active' AND (until IS NULL OR until>?)`).get(user,row.prior,now);
    if(!target||!this.source(user,row))
      fail(409,'memory_changed','This Memory changed. Refresh before deciding.');
    if(input.resolution==='replace'){
      const prior=this.add(user,target,target.job,target.prior);
      this.db.prepare("UPDATE personal_items SET status='replaced',updated=? WHERE user_id=? AND id=?").run(target.updated,user,prior);
      this.db.prepare(`UPDATE personal_items SET value=?,section=?,until=?,scope=?,topic=?,job=?,start=?,end=?,
        basis='owner',revision=revision+1,updated=?,prior=? WHERE user_id=? AND id=?`)
        .run(row.value,row.section,row.until,row.scope,row.topic,row.job,row.start,row.end,new Date().toISOString(),prior,user,target.id);
      this.db.prepare("DELETE FROM personal_items WHERE user_id=? AND id=?").run(user,row.id);
      return;
    }
    this.db.prepare("UPDATE personal_items SET status='active',basis='owner',prior=NULL WHERE user_id=? AND id=?").run(user,row.id);
    this.db.prepare("UPDATE personal_items SET topic=NULL WHERE user_id=? AND id IN (?,?)").run(user,target.id,row.id);
  }

  merge(user,input){
    if(input.id===input.into)fail(400,'invalid_memory','Choose two different memories.');
    const source=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='active'").get(user,input.id);
    const target=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='active'").get(user,input.into);
    if(!source||!target||source.revision!==input.revision||target.revision!==input.into_revision)
      fail(409,'memory_changed','Refresh Memory before merging.');
    const now=new Date().toISOString();
    if(source.until&&source.until<=now||target.until&&target.until<=now||source.section!==target.section
      ||normalize(source.scope||'')!==normalize(target.scope||'')||source.until!==target.until
      ||['owner','stated'].includes(source.basis)!==['owner','stated'].includes(target.basis))
      fail(409,'memory_incompatible','Merge memories with the same review state, section, scope and timing.');
    this.db.prepare("UPDATE personal_items SET status='merged',merged_into=? WHERE user_id=? AND id=? AND status='active'")
      .run(target.id,user,source.id);
  }

  split(user,input){
    const source=this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='merged'").get(user,input.id);
    if(!source||source.revision!==input.revision)fail(409,'memory_changed','Refresh Memory before splitting.');
    const target=source.merged_into&&this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=?").get(user,source.merged_into);
    this.db.prepare("UPDATE personal_items SET status='active',merged_into=NULL WHERE user_id=? AND id=?")
      .run(user,source.id);
    // Keep each side's topic. Only clear a topic they would now duplicate.
    if(target&&source.topic&&target.topic&&normalize(source.topic)===normalize(target.topic)
      &&normalize(source.scope||'')===normalize(target.scope||''))
      this.db.prepare("UPDATE personal_items SET topic=NULL WHERE user_id=? AND id IN (?,?)").run(user,source.id,target.id);
  }


  start(){
    if(this.timer)return;
    this.timer=setInterval(()=>this.wake(),1200);
    this.timer.unref();
    this.wake();
  }
  async stop(){
    clearInterval(this.timer);
    this.timer=null;
    for(const controller of this.active.values())controller.abort();
    await Promise.allSettled([...this.workers]);
  }
  wake(){
    // Capture calls this inside its own transaction. Claim only after commit.
    if(!this.timer||this.scheduled)return;
    this.scheduled=true;
    setImmediate().then(()=>{
      this.scheduled=false;
      this.drain();
    }).catch(error=>console.error('Memory worker:',error.code||error.name));
  }
  drain(){
    // Borrow the configured AI concurrency across owners. claim() keeps
    // each owner's corrections in receipt order, including pending retries.
    while(this.timer&&this.workers.size<this.concurrency){
      const job=this.claim();
      if(!job)return;
      const worker=this.processClaim(job)
        .catch(error=>console.error('Memory worker:',error.code||error.name))
        .finally(()=>{this.workers.delete(worker);this.wake();});
      this.workers.add(worker);
    }
  }
  claim(){
    const now=Date.now();
    return this.store.transaction(()=>{
      const job=this.db.prepare(`SELECT * FROM personal_jobs j WHERE j.status IN ('queued','processing') AND ready<=?
        AND NOT EXISTS (SELECT 1 FROM personal_jobs p WHERE p.user_id=j.user_id AND p.status IN ('queued','processing') AND p.rowid<j.rowid)
        ORDER BY ready,rowid LIMIT 1`).get(now);
      if(!job)return;
      job.lease=randomUUID();
      this.db.prepare("UPDATE personal_jobs SET status='processing',ready=?,lease=? WHERE id=?")
        .run(now+this.timeout+30000,job.lease,job.id);
      return job;
    });
  }
  authorized(job){
    const user=job.user_id;
    if(!this.db.prepare("SELECT 1 FROM personal_jobs WHERE id=? AND status='processing' AND lease=?").get(job.id,job.lease))return false;
    const privacy=this.store.privacy.read(user);
    return this.settings(user)[job.source]&&privacy.ai_processing&&privacy.disclosure.version===job.disclosure
      && !this.store.proactive?.paused(user)&&!!this.original(job);
  }
  finish(job,status,actions=[],delay=0){
    this.db.prepare(`UPDATE personal_jobs SET status=?,lease=NULL,actions=?,ready=?,attempts=attempts+1 WHERE id=? AND lease=?`)
      .run(status,json(actions),Date.now()+delay,job.id,job.lease);
  }
  previous(user){
    // Only include observations from active learning channels. A separately
    // added manual preference is never sent to the extraction worker.
    const settings=this.settings(user);
    return this.db.prepare(`SELECT i.id,i.value,i.section,i.until,i.revision,i.scope,i.topic,j.source,j.time FROM personal_items i
      JOIN personal_jobs j ON i.job=j.id AND i.user_id=j.user_id
      WHERE i.user_id=? AND i.status='active' AND i.basis='stated' AND (i.until IS NULL OR i.until>?)
      ORDER BY i.updated DESC,i.rowid DESC`).all(user,new Date().toISOString()).filter(x=>settings[x.source]);
  }
  commit(job,items,previous){
    if(!this.authorized(job))return this.finish(job,'cancelled');
    const user=job.user_id;
    if(json(previous)!==json(this.previous(user)))return this.finish(job,'queued');
    const rows=this.rows(user);
    const seen=new Set(rows.map(row=>valueKey(row.value,row.scope)));
    const suppressed=this.suppressions(user);
    const byTopic=new Map();
    for(const row of rows){
      if(!row.topic||!['owner','stated'].includes(row.basis))continue;
      const key=normalize(row.topic)+'\0'+normalize(row.scope||'');
      if(!byTopic.has(key))byTopic.set(key,row);
    }
    const actions=[];
    const changed=new Set();
    for(const item of items){
      if(item.until&&Date.parse(item.until)<=Date.now())continue;
      if(item.value&&suppressed.value.has(hashText(item.value)))continue;
      if(item.quote&&suppressed.phrase.has(hashText(item.quote)))continue;
      if(item.topic&&suppressed.topic.has(normalize(item.topic)))continue;
      const target=item.id||item.replaces;
      const before=target&&previous.find(x=>x.id===target);
      if(target&&(!before||changed.has(target)||Date.parse(job.time)<Date.parse(before.time)))continue;
      if(item.replaces&&(item.basis!=='stated'||item.section!==before.section||item.section==='now'&&!item.until))continue;
      // The wording may be identical when only a deadline was corrected.
      // Still require an explicit, eligible predecessor and fresh evidence.
      if(item.value&&seen.has(valueKey(item.value,item.scope))){
        const changedDeadline=before?.section==='now' && item.until && normalize(before.value)===normalize(item.value)
          && normalize(before.scope||'')===normalize(item.scope||'') && Date.parse(before.until)!==Date.parse(item.until);
        if(!changedDeadline)continue;
      }
      if(!target&&item.basis==='stated'&&item.topic){
        const key=normalize(item.topic)+'\0'+normalize(item.scope||'');
        const existing=byTopic.get(key);
        if(existing){
          // Hold a conflicting statement for the owner. The current memory
          // stays active, so chat and shared views never see both at once.
          this.add(user,item,job.id,existing.id,'conflict');
          actions.push(item.tool);
          continue;
        }
      }
      if(target){
        changed.add(target);
        for(const [key,row] of byTopic)if(row.id===target)byTopic.delete(key);
        if(item.value)this.db.prepare("UPDATE personal_items SET status='replaced' WHERE id=? AND user_id=? AND status='active'").run(target,user);
        else this.db.prepare("UPDATE personal_items SET status='replaced',retired_at=? WHERE id=? AND user_id=? AND status='active'").run(new Date().toISOString(),target,user);
      }
      if(item.value){
        const id=this.add(user,item,job.id,target);
        seen.add(valueKey(item.value,item.scope));
        if(item.topic){
          const key=normalize(item.topic)+'\0'+normalize(item.scope||'');
          byTopic.set(key,{id,value:item.value,scope:item.scope||null,section:item.section,until:item.until||null,
            basis:item.basis,topic:item.topic,updated:new Date().toISOString()});
        }
      }
      actions.push(item.tool);
    }
    this.finish(job,actions.length?'complete':'skipped',actions);
  }
  async processNext(){
    const job=this.claim();
    if(!job)return false;
    return this.processClaim(job);
  }

  async processClaim(job){
    const controller=new AbortController();
    this.active.set(job,controller);
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(this.timeout)]);
    try{
      if(!this.authorized(job)){this.finish(job,'cancelled');return true;}
      const previous=this.previous(job.user_id);
      const source={source:job.source,text:this.original(job),time:job.time,timezone:job.zone,previous};
      const items=await this.agent(source,job.id,{signal,authorized:()=>this.authorized(job)&&json(previous)===json(this.previous(job.user_id))});
      signal.throwIfAborted();
      this.store.transaction(()=>this.commit(job,items,previous));
    }catch{
      if(controller.signal.aborted)this.finish(job,'queued');
      else if(!this.authorized(job))this.finish(job,'cancelled');
      else if(signal.aborted)this.finish(job,'queued',[],Math.min(300000,2000*2**job.attempts));
      else this.finish(job,'failed');
    }finally{
      this.active.delete(job);
    }
    return true;
  }

  retry(user){
    this.db.prepare("UPDATE personal_jobs SET status='queued',ready=? WHERE user_id=? AND status='failed'").run(Date.now(),user);
    this.wake();
  }

  selectable(user,selection){
    const rows=this.rows(user),ids=new Set(),allowed=[];
    for(const field of selection){
      const row=rows.find(r=>r.id===field.id);
      if(ids.has(field.id)||!row||row.revision!==field.revision||!['owner','stated'].includes(row.basis))
        fail(409,'memory_changed','Review the current wording before sharing.');
      ids.add(field.id);
      allowed.push({...field,follow:field.follow??false});
    }
    return {rows,allowed};
  }
  projected(rows,allowed){
    const items=rows.filter(row=>allowed.some(rule=>rule.id===row.id&&
      (rule.revision===row.revision||rule.follow&&row.basis==='owner'))&&['owner','stated'].includes(row.basis))
      .map(({section,value,until,scope})=>({section,value,...(scope?{scope}:{}),...(until?{valid_until:until}:{})}));
    return {schema:'profile.v1',revision:sha(json(items)),items};
  }
  previewShare(user,selection){
    const {rows,allowed}=this.selectable(user,selection);
    return this.projected(rows,allowed);
  }
  issue(user,{name,selection,days}){
    const {allowed}=this.selectable(user,selection);
    const token=this.store.issueSession(user,{kind:'api',scopes:['profile:read'],name,days});
    this.db.prepare('INSERT INTO personal_grants(user_id,hash,selection) VALUES(?,?,?)').run(user,sha(token.token),json(allowed));
    return token;
  }
  profile(session){
    const grant=this.db.prepare('SELECT selection FROM personal_grants WHERE user_id=? AND hash=?').get(session.user_id,session.hash);
    if(!grant)fail(403,'profile_denied','This connection cannot read Memory.');
    const view=this.projected(this.rows(session.user_id),JSON.parse(grant.selection));
    this.db.prepare('UPDATE personal_grants SET last_read_at=?,last_revision=? WHERE user_id=? AND hash=?')
      .run(new Date().toISOString(),view.revision,session.user_id,session.hash);
    return view;
  }
}
