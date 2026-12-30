import {exactSearchText} from './citation-sources.mjs';
import {seedReviewGuide,seedReflectionGuide} from './proactive-guide.mjs';
import {Agenda} from './agenda.mjs';
import {randomUUID} from 'node:crypto';
import {fail,sha,Fault} from './store.mjs';
import {derivedRecordBody} from '../apps/web/record-text-layer.mjs';

const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateAt=(at,timezone)=>{
  const fields=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
  return {day:fields.year+'-'+fields.month+'-'+fields.day,time:fields.hour+':'+fields.minute};
};
// Only a completed transcript bound to all the recording's owned audio
// assets is evidence. Live previews never enter the review or its index.
function voiceText(note) {
  const t=note.meta.transcript;
  if(t?.derived!==true)return '';
  const ids=t.original_asset_ids ?? [t.original_asset_id];
  if(!Array.isArray(ids)||ids.length!==note.assets.length||
    !note.assets.every(asset=>ids.includes(asset.id)))return '';
  const text=derivedRecordBody(note)?note.text:t.text;
  return typeof text==='string'?text:'';
}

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
    this.db.exec(`CREATE TABLE IF NOT EXISTS reflection_guides(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS proactive_settings(
      user_id TEXT PRIMARY KEY REFERENCES users(id),settings TEXT NOT NULL,revision INTEGER NOT NULL,
      since TEXT NOT NULL,last_sent TEXT,guide_seeded INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS proactive_voice_pending(
        user_id TEXT NOT NULL,record_id TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
        intent TEXT NOT NULL,grant_generation INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS proactive_voice_remove AFTER UPDATE OF deleted_at ON records
        WHEN NEW.deleted_at IS NOT NULL BEGIN DELETE FROM proactive_voice_pending WHERE record_id=NEW.id; END;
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
    // Seed once, including pre-existing accounts. Removing the section in
    // AGENTS.md is an owner edit and must survive a restart or a toggle.
    this.store.transaction(()=>{
      // Older builds left edit-triggered decisions in the inbox. Preserve only
      // the first automatic transcript of a recording awaiting its initial text.
      this.db.exec(`UPDATE proactive_notes SET pending=0 WHERE pending>0 AND version>1
          AND NOT (version=2 AND EXISTS(SELECT 1 FROM revisions v JOIN revisions original
           ON original.user_id=v.user_id AND original.record_id=v.record_id AND original.version=1
           WHERE v.user_id=proactive_notes.user_id AND v.record_id=proactive_notes.record_id AND v.version=2
           AND json_extract(original.snapshot,'$.meta.transcript') IS NULL
           AND json_extract(v.snapshot,'$.meta.transcript.derived')=1
           AND json_extract(v.snapshot,'$.meta.transcript.edited') IS NOT 1));`);
      if(!this.db.prepare('PRAGMA table_info(proactive_settings)').all().some(c=>c.name==='guide_seeded'))
        this.db.exec('ALTER TABLE proactive_settings ADD COLUMN guide_seeded INTEGER NOT NULL DEFAULT 0');
      for(const row of this.db.prepare('SELECT user_id FROM proactive_settings WHERE guide_seeded=0').all())
        seedReviewGuide(this.runs.agents.spaces,row.user_id);
      this.db.exec('UPDATE proactive_settings SET guide_seeded=1 WHERE guide_seeded=0');
      for(const {user_id} of this.db.prepare('SELECT user_id FROM proactive_settings EXCEPT SELECT user_id FROM reflection_guides').all())
        seedReflectionGuide(this.runs.agents.spaces,user_id);
    });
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
    return {...defaultMode,enabled:fresh,cards:!!this.store.hasAgentDefaults?.(user),configured:false};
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
    if(!prior){
      seedReviewGuide(this.runs.agents.spaces,user);
      seedReflectionGuide(this.runs.agents.spaces,user);
    }
    const since=prior&&JSON.parse(prior.settings).enabled&&next.enabled?prior.since:new Date().toISOString();
    this.db.prepare(`INSERT INTO proactive_settings(user_id,settings,revision,since,guide_seeded) VALUES(?,?,1,?,1)
      ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings,revision=revision+1,since=excluded.since`).run(user,settings,since);
    // A preference change invalidates in-flight text. Reconsider its cause
    // under the new preferences when enabled, including after a pause.
    const active=this.db.prepare(`SELECT json_extract(input,'$.sources[0].record_id') record,
      json_extract(input,'$.sources[0].version') version,json_extract(input,'$.proactive.separateFeedback') routed FROM runs WHERE user_id=? AND kind='scheduled'
      AND status IN ('running','pending') AND json_extract(input,'$.proactive') IS NOT NULL`).get(user);
    if(active)this.db.prepare('UPDATE proactive_notes SET pending=? WHERE user_id=? AND pending=0 AND record_id=? AND version=?')
      .run(active.routed?2:1,user,active.record,active.version);
    if(!next.enabled){
      // Pause existing plans. A disabled account cannot trigger a run or
      // enroll new sources. Revoking AI access separately forgets the plans.
      this.cancelVoice(user);
      this.db.prepare('DELETE FROM agent_task_inbox WHERE user_id=?').run(user);
      this.db.prepare('DELETE FROM panel_jobs WHERE user_id=?').run(user);
      this.db.prepare("UPDATE library_jobs SET status='not_requested',lease=NULL,lease_until=NULL WHERE user_id=? AND status IN ('queued','processing')").run(user);
    }
    this.wake();
  }
  cancelVoice(user,id){
    if(id)this.db.prepare('DELETE FROM proactive_voice_pending WHERE user_id=? AND record_id=?').run(user,id);
    else this.db.prepare('DELETE FROM proactive_voice_pending WHERE user_id=?').run(user);
  }
  clear(user){
    this.cancelVoice(user);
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
  completeVoice(user,note){
    // Only finish an enrolled capture. Corrections and retranscription never enroll.
    const held=this.db.prepare('DELETE FROM proactive_voice_pending WHERE user_id=? AND record_id=? RETURNING *').get(user,note.id);
    if(held && note.version===2)this.collect(user,note,held.intent,held.grant_generation);
  }
  capture(user,note,intent){
    // A visible writing observation already used the immediate reply. Keep future checks.
    if(intent==='accompanied'&&note.meta?.source==='macos')intent='digest';
    if(note.version===1 && ['new','digest'].includes(intent))this.collect(user,note,intent);
  }
  revised(user,note){
    // Keep existing calendar checks current without queuing a new review.
    const previous=this.db.prepare('SELECT version FROM proactive_notes WHERE user_id=? AND record_id=?').get(user,note.id);
    if(previous && previous.version<note.version)this.collect(user,note,null);
  }
  collect(user,note,intent,generation){
    const row=this.row(user);
    if(!row)return;
    const forget=()=>this.db.prepare('DELETE FROM proactive_notes WHERE user_id=? AND record_id=?').run(user,note.id);
    const audio=note.assets.length>0 && note.assets.every(a=>a.mime_type.startsWith('audio/'));
    const plain=note.kind==='text' && !note.assets.length && note.text.trim() &&
      note.meta.text_layer!=='derived_transcript' && !note.meta.transcript?.derived && !note.meta.transcripts;
    const privacy=this.store.privacy.read(user);
    if((intent&&!JSON.parse(row.settings).enabled)||(!plain&&!audio)||note.meta.source_id||note.meta.annotation_source||
      note.meta.conversation_attachment||!['web','macos','ios'].includes(note.meta.source)||
      (intent&&note.captured_at<row.since)||this.store.library?.isExcluded(user,note.id)||!privacy.ai_processing)
      return forget();
    let grant;
    try{grant=this.grant(user);}catch(error){if(error instanceof Fault)return forget();throw error;}
    if(grant==null||(generation!==undefined&&generation!==grant))return forget();
    if(audio&&!voiceText(note).trim()){
      if(note.version===1 && privacy.voice_transcription && !note.meta.transcript?.edited && !note.meta.transcription_failed &&
        (!note.meta.transcript || note.assets.length>1))
        this.db.prepare('INSERT OR IGNORE INTO proactive_voice_pending VALUES(?,?,?,?)').run(user,note.id,intent,grant);
      return forget();
    }
    // Keep the agenda attached to the logical note across ordinary edits.
    // A concurrent run must still validate its own source revisions.
    this.enroll(user,note,intent==='digest'?2:intent?1:0);
    if(intent)this.wake();
  }
  enroll(user,note,pending){
    const spoken=note.assets.length && note.meta.text_layer!=='derived_transcript' && voiceText(note);
    const evidence=spoken ? note.text+'\n'+spoken : note.text;
    this.db.prepare(`INSERT INTO proactive_notes VALUES(?,?,?,?,?,?)
      ON CONFLICT(record_id) DO UPDATE SET version=excluded.version,pending=excluded.pending,signal=excluded.signal`)
      .run(user,note.id,note.version,note.captured_at,pending,sha(evidence));
    this.db.prepare('DELETE FROM proactive_terms WHERE record_id=?').run(note.id);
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
    // Start from the trigger alone. The model decides what historical
    // evidence could change the reply, including on scheduled revisits.
    const {reference,original}=this.store.readAgentSourceRevision(user,first.record_id,first.version);
    // A caption and a recording have independent coordinates on one revision.
    const spoken=original.assets.length && reference.coordinate==='original_text' && voiceText(original);
    const sources=[];
    if(original.text.trim())sources.push({...reference,quote:original.text});
    if(spoken)sources.push({...reference,coordinate:'derived_transcript',quote:spoken});
    const detail=this.agenda.read(user,first);
    const scheduled=this.db.prepare('SELECT wake_at FROM proactive_schedule WHERE record_id=? ORDER BY wake_at')
      .all(first.record_id).map(w=>w.wake_at);
    const context=sources.map(()=>({event:detail.event,owner_edited:detail.edited,at:first.at,
      author:original.meta?.source==='tormie'?'Tormie':'owner',scheduled}));
    const share=Math.floor(this.runs.inputBudget({})/Math.max(4,sources.length*2));
    for(const s of sources)s.quote=Buffer.from(s.quote).subarray(0,share).toString('utf8').replace(/\uFFFD$/u,'');
    const event=['self-wake','note created','note created with separate feedback or routing'][first.pending];
    const local=dateAt(at,mode.timezone);
    const prompt=JSON.stringify({event,now:at,local,timezone:mode.timezone,preferred_hours:mode.start||mode.end?{from:mode.start||null,until:mode.end||null}:null,
      last_contact:row.last_sent,can_save_reflection:mode.cards});
    this.db.prepare('DELETE FROM proactive_schedule WHERE record_id=? AND wake_at<=?').run(first.record_id,at);
    const currentStamp=this.agenda.item(user,first.record_id).stamp;
    const stamps=sources.map(()=>currentStamp);
    const run=this.runs.insert(user,{kind:'scheduled',task_id:randomUUID(),task_title:'Tormie',task_prompt:prompt,
      task_trigger:first.pending?'proactive.note':'proactive.checkin',proactive:{retrieval:true,catalog:'card',revision:row.revision,grant,context,stamps,at,separateFeedback:first.pending===2},
      sources,include_space:true,agent_id:'tormie'});
    this.db.prepare('UPDATE proactive_notes SET pending=0 WHERE user_id=? AND record_id=?').run(user,first.record_id);
    return run;
  }
  // Only verified reads acquire citation numbers. A search preview cannot
  // become evidence, change the trigger or create a calendar permission.
  registerRead(user,input,result,search=false){
    const refs=input.proactive.reads??=[];
    for(const item of result.items??[result]){
      const quote=search?exactSearchText(item):item.text;
      if(!quote || !item.ref)continue;
      const source={...item.ref,quote};
      this.store.validateSources(user,[source]);
      const original=input.sources.findIndex(r=>r.record_id===source.record_id && r.version===source.version &&
        r.coordinate===source.coordinate && r.quote===source.quote);
      if(original>=0){item.citation_number=original+1;continue;}
      let index=refs.findIndex(r=>r.record_id===source.record_id && r.version===source.version &&
        r.coordinate===source.coordinate && r.quote===source.quote);
      if(index<0)index=refs.push(source)-1;
      item.citation_number=input.sources.length+index+1;
    }
  }
  evidence(user,input){
    const reads=input.proactive.reads??[],sources=[];
    for(let i=0;i<reads.length;i+=20)sources.push(...this.store.validateSources(user,reads.slice(i,i+20)));
    return sources;
  }
  // Respect a discussion's removals without creating a thread or loading
  // its conversation history for an automatic review.
  exclusions(user,source){
    const {record_id,version,coordinate,source_hash}=source;
    const contexts=this.runs.agents.contexts;
    const {conversation}=contexts.lookupCard(user,'tormie',{record_id,version,coordinate,source_hash,reuse_across_agents:true});
    const state=conversation && contexts.state(user,conversation.id);
    return {excluded_sources:state?.excluded_sources??[],excluded_conversations:state?.excluded_conversations??[]};
  }
  verify(user,input){
    const row=this.row(user);
    if(!row||!JSON.parse(row.settings).enabled||row.revision!==input.proactive.revision||this.grant(user)!==input.proactive.grant||
      // Enrollment governs triggers and scheduling. Evidence discovered with
      // the card catalog is validated against its own frozen grants and version.
      (input.proactive.catalog==='card'?input.sources:[...input.sources,...(input.proactive.reads??[]),...(input.card_record_sources??[])]).some(s=>!this.db.prepare(`SELECT 1 FROM proactive_notes n JOIN records r ON n.record_id=r.id
        WHERE n.user_id=? AND n.record_id=? AND n.version=? AND n.version=r.version AND r.deleted_at IS NULL`).get(user,s.record_id,s.version)))
      fail(409,'proactive_changed','The note or Proactive Mode changed. Nothing was sent.');
    if(input.proactive.retrieval){
      const {excluded_sources,excluded_conversations}=this.exclusions(user,input.sources[0]);
      if(JSON.stringify(excluded_sources)!==JSON.stringify(input.excluded_sources??[]) ||
         input.proactive.catalog==='card' && JSON.stringify(excluded_conversations)!==JSON.stringify(input.excluded_conversations??[]))
        fail(409,'proactive_changed','The discussion’s excluded sources changed. Nothing was sent.');
      this.runs.requireAllowed({excluded_sources,excluded_conversations},[...input.sources,...(input.proactive.reads??[]),...(input.card_record_sources??[])],input.conversation_sources);
    }
    return row;
  }
  // Called inside the final message transaction, after validation. The first
  // input, never the model's citation order, owns the discussion.
  discussion(user,input){
    const contexts=this.runs.agents.contexts;
    const {record_id,version,coordinate,source_hash}=input.sources[0];
    const ref={record_id,version,coordinate,source_hash,reuse_across_agents:true};
    const {conversation}=contexts.lookupCard(user,'tormie',ref);
    if(conversation?.archived_at)fail(409,'proactive_changed','This discussion was archived.');
    const thread=conversation??contexts.card(user,'tormie',ref,'card','Note discussion');
    this.runs.requireAllowed(contexts.state(user,thread.id),[...input.sources,...(input.card_record_sources||[]),...(input.space_references||[]),...(input.conversation_record_sources||[])],input.conversation_sources);
    return thread;
  }
  deliver(user,input,decision,at=new Date().toISOString()){
    const row=this.verify(user,input),mode=JSON.parse(row.settings);
    const invalid=()=>fail(400,'invalid_task_result','Choose an available source and valid future wake times.');
    // A capture with its own response route may still plan another look.
    // Do not race the explicit reply with a second unsolicited message.
    const anchor=input.sources[0];
    // A manual invitation can arrive while a save-time review is in flight.
    // Preserve scheduling, but only publish the explicitly requested turn.
    if(input.proactive.separateFeedback || input.task_trigger==='proactive.note' && this.db.prepare(`
      SELECT 1 FROM conversation_contexts c JOIN runs r ON r.conversation_id=c.conversation_id AND r.user_id=c.user_id
      WHERE c.user_id=? AND c.kind='card' AND c.record_id=?
      AND json_extract(r.input,'$.card_reflection') IS NOT NULL LIMIT 1`).get(user,anchor.record_id))
      decision={...decision,quiet:true};
    const {schedule={},card}=decision;
    const unchanged=input.sources.map((s,i)=>!input.proactive.stamps||this.agenda.item(user,s.record_id).stamp===input.proactive.stamps[i]);
    if(decision.event!==undefined && unchanged[0] && !this.agenda.read(user,anchor).edited)
      this.agenda.put(user,anchor,this.agenda.event(decision.event),false);
    if(!schedule||typeof schedule!=='object'||Array.isArray(schedule))invalid();
    if(card!==undefined){
      if(!mode.cards||!card||typeof card.text!=='string'||!card.text.trim()||
        !Array.isArray(card.sources)||!card.sources.length)invalid();
      const evidence=[...input.sources,...(input.proactive.reads??[])];
      const refs=[...new Set(card.sources)].map(index=>{
        if(!Number.isInteger(index)||!evidence[index-1])invalid();
        const {record_id,version,source_hash}=evidence[index-1];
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
