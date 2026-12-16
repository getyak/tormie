import {Agenda} from './agenda.mjs';
import {relatedNoteTerms} from '../apps/web/note-filter-terms.mjs';
import {randomUUID} from 'node:crypto';
import {fail,sha,Fault} from './store.mjs';

const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateAt=(at,timezone)=>{
  const fields=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
  return {day:fields.year+'-'+fields.month+'-'+fields.day,time:fields.hour+':'+fields.minute};
};
const defaultMode={enabled:false,start:'',end:'',timezone:'UTC',cards:false};
const invalid=()=>fail(400,'invalid_proactive_mode','Use valid optional times and a valid time zone. If you choose both times, they must differ.');
function validate(input){
  if(!input || typeof input.enabled!=='boolean'||typeof input.cards!=='boolean'||
    ![input.start,input.end].every(t=>typeof t==='string'&&(!t||clock.test(t)))||(input.start&&input.start===input.end)||
    typeof input.timezone!=='string'||!input.timezone||input.timezone.length>100)invalid();
  try{dateAt(Date.now(),input.timezone);}catch{invalid();}
  const {enabled,start,end,timezone,cards}=input;
  return {enabled,start,end,timezone,cards};
}

export class ProactiveMode {
  constructor(store,runs,wake){
    Object.assign(this,{store,db:store.db,runs,wake});
    this.db.exec(`CREATE TABLE IF NOT EXISTS proactive_settings(
      user_id TEXT PRIMARY KEY REFERENCES users(id),settings TEXT NOT NULL,revision INTEGER NOT NULL,
      since TEXT NOT NULL,last_sent TEXT);
      CREATE TABLE IF NOT EXISTS proactive_notes(
        user_id TEXT NOT NULL,record_id TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,at TEXT NOT NULL,pending INTEGER NOT NULL,signal TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS proactive_schedule(
        record_id TEXT NOT NULL REFERENCES proactive_notes(record_id) ON DELETE CASCADE,
        wake_at TEXT NOT NULL,PRIMARY KEY(record_id,wake_at));
      CREATE INDEX IF NOT EXISTS proactive_next ON proactive_schedule(wake_at);
      CREATE TABLE IF NOT EXISTS proactive_terms(
        user_id TEXT NOT NULL,term TEXT NOT NULL,record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id,term,record_id));
      CREATE INDEX IF NOT EXISTS proactive_term_notes ON proactive_terms(record_id);
      DROP TRIGGER IF EXISTS proactive_forget;
      CREATE TRIGGER proactive_forget AFTER DELETE ON proactive_notes BEGIN
        DELETE FROM proactive_terms WHERE record_id=OLD.record_id;
        DELETE FROM proactive_schedule WHERE record_id=OLD.record_id;
      END;
      CREATE INDEX IF NOT EXISTS proactive_pending ON proactive_notes(pending,user_id);
      CREATE INDEX IF NOT EXISTS proactive_recent ON proactive_notes(user_id,at DESC);
      CREATE TRIGGER IF NOT EXISTS proactive_remove AFTER UPDATE OF deleted_at ON records
        WHEN NEW.deleted_at IS NOT NULL BEGIN DELETE FROM proactive_notes WHERE record_id=NEW.id; END;`);
    this.agenda=new Agenda(this);
    // A previous local build stored dates without a time. Let the Agent pick
    // an instant for these plans on upgrade rather than guessing a contact hour.
    if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proactive_wakes'").get()){
      this.db.exec(`INSERT OR IGNORE INTO proactive_schedule SELECT w.record_id,w.day FROM proactive_wakes w
        JOIN proactive_notes n ON n.record_id=w.record_id AND n.user_id=w.user_id;
        DROP TABLE proactive_wakes;`);
    }
  }
  row(user){return this.db.prepare('SELECT * FROM proactive_settings WHERE user_id=?').get(user);}
  preference(user,first){
    const row=this.row(user);
    if(row)return {...JSON.parse(row.settings),configured:true};
    // A returning account can still have an untouched guide. Opening it must
    // never enroll a populated workspace or cover the user's existing notes.
    const fresh=first&&!this.db.prepare('SELECT 1 FROM records WHERE user_id=? LIMIT 1').get(user)
      &&!this.db.prepare('SELECT 1 FROM messages WHERE user_id=? LIMIT 1').get(user);
    return {...defaultMode,enabled:fresh,configured:false};
  }
  notice(user){
    const row=this.row(user);
    if(row?.last_sent && row.last_sent>=row.since && JSON.parse(row.settings).enabled && this.store.privacy.read(user).ai_processing)
      return row.last_sent;
  }
  paused(user){
    const row=this.row(user);
    return !!row&&!JSON.parse(row.settings).enabled;
  }
  save(user,input){
    const next=validate(input),prior=this.row(user);
    const settings=JSON.stringify(next);
    if(prior?.settings===settings)return;
    const since=prior&&JSON.parse(prior.settings).enabled&&next.enabled?prior.since:new Date().toISOString();
    this.db.prepare(`INSERT INTO proactive_settings(user_id,settings,revision,since) VALUES(?,?,1,?)
      ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings,revision=revision+1,since=excluded.since`).run(user,settings,since);
    // A preference change invalidates in-flight text. Reconsider its cause
    // under the new preferences when enabled, including after a pause.
    this.db.prepare(`UPDATE proactive_notes SET pending=1 WHERE user_id=? AND pending=0 AND record_id IN (
      SELECT json_extract(input,'$.sources[0].record_id') FROM runs WHERE user_id=? AND kind='scheduled'
      AND status IN ('running','pending') AND json_extract(input,'$.proactive') IS NOT NULL)`).run(user,user);
    if(!next.enabled){
      // Pause existing plans. A disabled account cannot trigger a run or
      // enroll new sources. Revoking AI access separately forgets the plans.
      this.db.prepare('DELETE FROM agent_task_inbox WHERE user_id=?').run(user);
      this.db.prepare('DELETE FROM panel_jobs WHERE user_id=?').run(user);
      this.db.prepare("UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL WHERE user_id=? AND status IN ('queued','processing')").run(user);
    }
    this.wake();
  }
  clear(user){
    this.db.prepare('DELETE FROM proactive_notes WHERE user_id=?').run(user);
    this.db.prepare('UPDATE proactive_settings SET revision=revision+1,last_sent=NULL WHERE user_id=?').run(user);
  }
  grant(user){
    const cards=this.runs.cardTools;
    const frozen=cards.snapshot(user,'tormie');
    const policy=cards.scopedResearchReadPolicy(user,'tormie',frozen);
    if(policy.scope.kind!=='library')return null;
    return frozen.generation;
  }
  capture(user,note,intent){
    const row=this.row(user);
    if(!row)return;
    const previous=this.db.prepare('SELECT * FROM proactive_notes WHERE user_id=? AND record_id=?').get(user,note.id);
    if(!previous && (note.version!==1 || !['new','digest'].includes(intent)))return;
    const forget=()=>this.db.prepare('DELETE FROM proactive_notes WHERE user_id=? AND record_id=?').run(user,note.id);
    if(!JSON.parse(row.settings).enabled||note.kind!=='text'||!note.text.trim()||note.assets.length||note.meta.source_id||
      note.meta.conversation_attachment||!['web','macos','ios'].includes(note.meta.source)||
      note.meta.text_layer==='derived_transcript'||note.meta.transcript?.derived||note.meta.transcripts||
      (!previous&&note.captured_at<row.since)||this.store.library?.isExcluded(user,note.id)||!this.store.privacy.read(user).ai_processing)
      return forget();
    try{if(this.grant(user)==null)return forget();}catch(error){if(error instanceof Fault)return forget();throw error;}
    // Keep the agenda attached to the logical note across ordinary edits.
    // A concurrent run must still validate its own source revisions.
    this.enroll(user,note,intent==='digest'?2:1);
    this.wake();
  }
  enroll(user,note,pending){
    this.db.prepare(`INSERT INTO proactive_notes VALUES(?,?,?,?,?,?)
      ON CONFLICT(record_id) DO UPDATE SET version=excluded.version,pending=excluded.pending,signal=excluded.signal`)
      .run(user,note.id,note.version,note.captured_at,pending,sha(note.text));
    this.db.prepare('DELETE FROM proactive_terms WHERE record_id=?').run(note.id);
    const index=this.db.prepare('INSERT OR IGNORE INTO proactive_terms VALUES(?,?,?)');
    for(const term of relatedNoteTerms(note.text))index.run(user,sha(term),note.id);
  }
  tick(at,processOne){
    const ready=this.db.prepare(`WITH ready AS (
      SELECT record_id FROM proactive_notes WHERE pending>0 UNION
      SELECT record_id FROM proactive_schedule WHERE wake_at<=?)
      SELECT DISTINCT n.user_id FROM ready JOIN proactive_notes n USING(record_id)
      JOIN proactive_settings s ON s.user_id=n.user_id
      JOIN records r ON r.id=n.record_id AND r.version=n.version AND r.deleted_at IS NULL
      WHERE json_extract(s.settings,'$.enabled')=1`).all(at);
    for(const {user_id} of ready)processOne(()=>this.review(user_id,at));
  }
  review(user,at){
    const row=this.row(user);
    if(!row||!this.store.privacy.read(user).ai_processing||this.runs.admissionError(user))return;
    const mode=JSON.parse(row.settings);
    if(!mode.enabled)return;
    // Serialize decisions per owner so the next turn sees the committed plan and last contact.
    if(this.db.prepare(`SELECT 1 FROM runs WHERE user_id=? AND status IN ('pending','running')
      AND kind='scheduled' AND json_extract(input,'$.proactive') IS NOT NULL`).get(user))return;
    let grant;
    try{grant=this.grant(user);}catch(error){if(error instanceof Fault)return;throw error;}
    if(grant==null)return;
    const eligible=`SELECT n.* FROM proactive_notes n JOIN records r ON r.id=n.record_id AND r.user_id=n.user_id
      WHERE n.user_id=? AND n.version=r.version AND r.deleted_at IS NULL`;
    const first=this.db.prepare(eligible+` AND (n.pending>0 OR EXISTS
      (SELECT 1 FROM proactive_schedule w WHERE w.record_id=n.record_id AND w.wake_at<=?))
      ORDER BY n.at,n.record_id LIMIT 1`).get(user,at);
    if(!first)return;
    // One message can cite up to 20 sources. Other due work stays in the queue.
    const selected=[first,...this.db.prepare(eligible+` AND n.record_id<>? AND
      (n.record_id IN (SELECT other.record_id FROM proactive_terms seed JOIN proactive_terms other
        ON other.user_id=seed.user_id AND other.term=seed.term WHERE seed.record_id=?)
      OR (?=0 AND n.at>=?)) ORDER BY n.at DESC LIMIT 19`)
      .all(user,first.record_id,first.record_id,first.pending,first.at)];
    const share=Math.floor(this.runs.inputBudget({})/Math.max(4,selected.length*2));
    const plans=this.db.prepare('SELECT wake_at FROM proactive_schedule WHERE record_id=? ORDER BY wake_at');
    const context=[],stamps=[];
    const sources=selected.map(n=>{
      const {reference,original}=this.store.readAgentSourceRevision(user,n.record_id,n.version);
      const quote=Buffer.from(original.text).subarray(0,share).toString('utf8').replace(/\uFFFD$/u,'');
      stamps.push(this.agenda.item(user,n.record_id).stamp);
      const {event,edited}=this.agenda.read(user,n);
      context.push({event,owner_edited:edited,at:n.at,author:original.meta?.source==='tormie'?'Tormie':'owner',
        scheduled:plans.all(n.record_id).map(w=>w.wake_at)});
      return {...reference,quote};
    });
    const event=['self-wake','note saved or edited','note saved with separate feedback or routing'][first.pending];
    const local=dateAt(at,mode.timezone);
    const prompt=JSON.stringify({event,now:at,local,timezone:mode.timezone,preferred_hours:mode.start||mode.end?{from:mode.start||null,until:mode.end||null}:null,
      last_contact:row.last_sent,can_save_reflection:mode.cards});
    this.db.prepare('DELETE FROM proactive_schedule WHERE record_id=? AND wake_at<=?').run(first.record_id,at);
    stamps[0]=this.agenda.item(user,first.record_id).stamp;
    const run=this.runs.insert(user,{kind:'scheduled',task_id:randomUUID(),task_title:'Tormie',task_prompt:prompt,
      task_trigger:first.pending?'proactive.note':'proactive.checkin',proactive:{revision:row.revision,grant,context,stamps,at},
      sources,include_space:true,agent_id:'tormie'});
    this.db.prepare('UPDATE proactive_notes SET pending=0 WHERE user_id=? AND record_id=?').run(user,first.record_id);
    return run;
  }
  verify(user,input){
    const row=this.row(user);
    if(!row||!JSON.parse(row.settings).enabled||row.revision!==input.proactive.revision||this.grant(user)!==input.proactive.grant||
      input.sources.some(s=>!this.db.prepare(`SELECT 1 FROM proactive_notes n JOIN records r ON n.record_id=r.id
        WHERE n.user_id=? AND n.record_id=? AND n.version=? AND n.version=r.version AND r.deleted_at IS NULL`).get(user,s.record_id,s.version)))
      fail(409,'proactive_changed','The note or Proactive Mode changed. Nothing was sent.');
    return row;
  }
  deliver(user,input,decision,at=new Date().toISOString()){
    const row=this.verify(user,input),mode=JSON.parse(row.settings);
    const invalid=()=>fail(400,'invalid_task_result','Choose an available source and valid future wake times.');
    const {schedule={},card}=decision;
    const unchanged=input.sources.map((s,i)=>!input.proactive.stamps||this.agenda.item(user,s.record_id).stamp===input.proactive.stamps[i]);
    const anchor=input.sources[0];
    if(decision.event!==undefined && unchanged[0] && !this.agenda.read(user,anchor).edited)
      this.agenda.put(user,anchor,this.agenda.event(decision.event),false);
    if(!schedule||typeof schedule!=='object'||Array.isArray(schedule))invalid();
    if(card!==undefined){
      if(!mode.cards||!card||typeof card.text!=='string'||!card.text.trim()||
        !Array.isArray(card.sources)||!card.sources.length)invalid();
      const refs=[...new Set(card.sources)].map(index=>{
        if(!Number.isInteger(index)||!input.sources[index-1])invalid();
        const {record_id,version,source_hash}=input.sources[index-1];
        return {record_id,version,source_hash};
      });
      const note=this.store.insertRecord(user,{text:card.text.trim(),
        meta:{source:'tormie',proactive_sources:refs},tags:['#Tormie']});
      input.proactive.card_id=note.id;
      if(schedule.card?.length)this.enroll(user,note,0);
    }
    // The run, message, reflection and schedule share the same transaction.
    for(const [key,times] of Object.entries(schedule)){
      const id=key==='card'?input.proactive.card_id:/^[1-9]\d*$/.test(key)?input.sources[Number(key)-1]?.record_id:null;
      if(!id||!Array.isArray(times))invalid();
      if(key!=='card'&&(!unchanged[Number(key)-1]||this.agenda.read(user,input.sources[Number(key)-1]).edited))continue;
      this.db.prepare('DELETE FROM proactive_schedule WHERE record_id=?').run(id);
      for(const time of times){
        if(typeof time!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(time)||
          !Number.isFinite(Date.parse(time))||new Date(time.slice(0,10)).toISOString().slice(0,10)!==time.slice(0,10)||
          Date.parse(time)<=Math.max(Date.parse(input.proactive.at??at),Date.parse(at)))invalid();
        this.db.prepare('INSERT OR IGNORE INTO proactive_schedule VALUES(?,?)').run(id,new Date(time).toISOString());
      }
    }
    if(Object.keys(schedule).length)input.proactive.schedule=schedule;
    if(!decision.quiet)this.db.prepare('UPDATE proactive_settings SET last_sent=? WHERE user_id=?').run(at,user);
    return decision;
  }
}
