import {randomUUID} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {fail,sha} from './store.mjs';
import {memoryAgent,privateMaterial} from './personal-memory-tools.mjs';

const json=JSON.stringify;
const defaults={notes:false,messages:false,chat:false,timezone:'UTC'};
const normalize=value=>value.trim().normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
const pending="status IN ('queued','processing','failed')";
const schema=`
CREATE TABLE IF NOT EXISTS personal_settings(user_id TEXT PRIMARY KEY, settings TEXT, disclosure TEXT);
CREATE TABLE IF NOT EXISTS personal_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,source TEXT NOT NULL,source_id TEXT NOT NULL,
 version INTEGER NOT NULL,digest TEXT,time TEXT,zone TEXT,disclosure TEXT,status TEXT,
 ready INTEGER,lease TEXT,attempts INTEGER DEFAULT 0,actions TEXT,
 UNIQUE(user_id,source,source_id));
CREATE INDEX IF NOT EXISTS personal_pending ON personal_jobs(status,ready);
CREATE TABLE IF NOT EXISTS personal_items(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL,revision INTEGER,section TEXT,basis TEXT,
 value TEXT,until TEXT,updated TEXT,job TEXT,start INTEGER,end INTEGER,prior TEXT,status TEXT);
CREATE INDEX IF NOT EXISTS personal_owner ON personal_items(user_id,status);
CREATE TABLE IF NOT EXISTS personal_grants(user_id TEXT NOT NULL,hash TEXT PRIMARY KEY,selection TEXT);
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
CREATE TRIGGER IF NOT EXISTS personal_withdraw AFTER UPDATE OF status ON personal_jobs WHEN NEW.status='withdrawn' BEGIN
 UPDATE personal_items SET status='withdrawn',value=NULL WHERE job=NEW.id AND user_id=NEW.user_id;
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

  original(job){
    const args=[job.user_id,job.source_id];
    const row=job.source==='notes'
      ?this.db.prepare('SELECT text FROM records WHERE user_id=? AND id=? AND version=? AND deleted_at IS NULL').get(...args,job.version)
      :this.db.prepare("SELECT text FROM messages WHERE user_id=? AND id=? AND role='user' AND status='complete'").get(...args);
    if(!row||sha(row.text)!==job.digest||job.source==='notes'&&this.store.library.isExcluded(...args))return;
    return row.text;
  }

  rows(user){
    return this.db.prepare(`SELECT id,revision,value,basis,section,until,updated FROM personal_items
      WHERE user_id=? AND status='active' AND (until IS NULL OR until>?) ORDER BY updated DESC,rowid DESC`)
      .all(user,new Date().toISOString());
  }

  // Read current items at prompt compilation. Nothing is copied to workspace files.
  chat(user){
    if(!this.settings(user).chat||!this.store.privacy.read(user).ai_processing)return [];
    return this.rows(user).filter(r=>r.basis==='owner'||r.basis==='stated')
      .map(({value,section,until,basis})=>({value,section,until,basis}));
  }

  inspect(user){
    const jobs=this.db.prepare(`SELECT status,count(*) AS n FROM personal_jobs WHERE user_id=? AND ${pending} GROUP BY status`).all(user);
    const recent=this.db.prepare(`SELECT source,time,status,actions FROM personal_jobs WHERE user_id=? AND status IN ('complete','skipped','failed')
      ORDER BY rowid DESC LIMIT 1`).get(user);
    const grants=this.db.prepare(`SELECT substr(s.hash,1,24) AS id,s.name,s.expires_at,g.selection FROM personal_grants g JOIN sessions s
      ON s.hash=g.hash AND s.user_id=g.user_id WHERE g.user_id=? AND s.expires_at>?`).all(user,new Date().toISOString());
    return {settings:this.settings(user),provider:this.provider,configured:!!this.agent,
      ai_allowed:this.store.privacy.read(user).ai_processing,paused:!!this.store.proactive?.paused(user),
      items:this.rows(user),jobs:Object.fromEntries(jobs.map(x=>[x.status,x.n])),
      last:recent?{...recent,actions:JSON.parse(recent.actions||'[]')}:null,
      grants:grants.map(({selection,...grant})=>({...grant,selection:JSON.parse(selection)}))};
  }

  detail(user,id){
    const history=[];
    while(id){
      const row=this.db.prepare(`SELECT * FROM personal_items WHERE user_id=? AND id=? AND status IN ('active','replaced')`).get(user,id);
      if(!row||!history.length&&row.status!=='active')break;
      let source;
      if(row.job){
        const job=this.db.prepare("SELECT * FROM personal_jobs WHERE id=? AND user_id=? AND status='complete'").get(row.job,user);
        const text=job&&this.original(job);
        if(!text)break;
        source={type:job.source,id:job.source_id,version:job.version,time:job.time,quote:text.slice(row.start,row.end),
          start:row.start,end:row.end,unit:'utf16'};
      }
      history.push({value:row.value,basis:row.basis,updated:row.updated,source});
      id=row.prior;
    }
    if(!history.length)fail(404,'memory_missing','This memory is unavailable.');
    return {history};
  }

  add(user,item,job=null,prior=null){
    const id=randomUUID();
    this.db.prepare(`INSERT INTO personal_items VALUES(?,?,1,?,?,?,?,?,?,?,?,?,'active')`)
      .run(id,user,item.section,item.basis,item.value,item.until?new Date(item.until).toISOString():null,new Date().toISOString(),
        job,item.start??null,item.end??null,prior);
    return id;
  }

  edit(user,input){
    const previous=input.id&&this.db.prepare("SELECT * FROM personal_items WHERE user_id=? AND id=? AND status='active'").get(user,input.id);
    if(input.id&&(!previous||previous.revision!==input.revision))fail(409,'memory_changed','Refresh Memory before changing this item.');
    if(input.action==='forget'){
      let id=previous.id;
      while(id){
        const next=this.db.prepare("UPDATE personal_items SET value=NULL,status='forgotten' WHERE user_id=? AND id=? RETURNING prior").get(user,id);
        id=next?.prior;
      }
      for(const [job,controller] of this.active)if(job.user_id===user)controller.abort();
      return;
    }
    if(input.section==='now'&&(!input.until||Date.parse(input.until)<=Date.now())||input.section==='ongoing'&&input.until)
      fail(400,'invalid_expiry','Give a current item a future end date only.');
    if(privateMaterial(input.value))fail(400,'private_memory','Leave private contact details, keys and links out of Memory.');
    if(!previous)return this.add(user,{...input,basis:'owner'});
    // Keep a previous wording for the owner. Exact grants no longer match.
    const prior=this.add(user,previous,previous.job,previous.prior);
    this.db.prepare("UPDATE personal_items SET status='replaced',updated=? WHERE user_id=? AND id=?").run(previous.updated,user,prior);
    this.db.prepare(`UPDATE personal_items SET value=?,revision=revision+1,basis='owner',section=?,until=?,updated=?,prior=? WHERE user_id=? AND id=?`)
      .run(input.value,input.section,input.until?new Date(input.until).toISOString():null,new Date().toISOString(),prior,user,previous.id);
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
    return this.db.prepare(`SELECT i.id,i.value,i.section,i.until,i.revision,j.source,j.time FROM personal_items i
      JOIN personal_jobs j ON i.job=j.id AND i.user_id=j.user_id
      WHERE i.user_id=? AND i.status='active' AND i.basis='stated' AND (i.until IS NULL OR i.until>?)
      ORDER BY i.updated DESC,i.rowid DESC`).all(user,new Date().toISOString()).filter(x=>settings[x.source]);
  }
  commit(job,items,previous){
    if(!this.authorized(job))return this.finish(job,'cancelled');
    const user=job.user_id;
    if(json(previous)!==json(this.previous(user)))return this.finish(job,'queued');
    const rows=this.rows(user);
    const seen=new Set(rows.map(row=>normalize(row.value)));
    const actions=[];
    const changed=new Set();
    for(const item of items){
      if(item.until&&Date.parse(item.until)<=Date.now())continue;
      const target=item.id||item.replaces;
      const before=target&&previous.find(x=>x.id===target);
      if(target&&(!before||changed.has(target)||Date.parse(job.time)<Date.parse(before.time)))continue;
      if(item.replaces&&(item.basis!=='stated'||item.section!==before.section||item.section==='now'&&!item.until))continue;
      // The wording may be identical when only a deadline was corrected.
      // Still require an explicit, eligible predecessor and fresh evidence.
      if(item.value&&seen.has(normalize(item.value))){
        const changedDeadline=before?.section==='now' && item.until && normalize(before.value)===normalize(item.value)
          && Date.parse(before.until)!==Date.parse(item.until);
        if(!changedDeadline)continue;
      }
      if(target){
        changed.add(target);
        this.db.prepare("UPDATE personal_items SET status='replaced' WHERE id=? AND user_id=? AND status='active'").run(target,user);
      }
      if(item.value){
        this.add(user,item,job.id,target);
        seen.add(normalize(item.value));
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

  issue(user,{name,selection,days}){
    const rows=this.rows(user);
    const ids=new Set();
    for(const field of selection){
      const row=rows.find(r=>r.id===field.id);
      if(ids.has(field.id)||!row||row.revision!==field.revision||!['owner','stated'].includes(row.basis))
        fail(409,'memory_changed','Review the current wording before sharing.');
      ids.add(field.id);
    }
    const token=this.store.issueSession(user,{kind:'api',scopes:['profile:read'],name,days});
    this.db.prepare('INSERT INTO personal_grants VALUES(?,?,?)').run(user,sha(token.token),json(selection));
    return token;
  }
  profile(session){
    const grant=this.db.prepare('SELECT selection FROM personal_grants WHERE user_id=? AND hash=?').get(session.user_id,session.hash);
    if(!grant)fail(403,'profile_denied','This connection cannot read Memory.');
    const allowed=JSON.parse(grant.selection);
    const items=this.rows(session.user_id).filter(row=>allowed.some(rule=>rule.id===row.id&&
      (rule.revision===row.revision||rule.follow&&row.basis==='owner'))&&['owner','stated'].includes(row.basis))
      .map(({section,value,until})=>({section,value,...(until?{valid_until:until}:{})}));
    return {schema:'profile.v1',revision:sha(json(items)),items};
  }
}
