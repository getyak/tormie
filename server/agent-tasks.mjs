import {parseSchedule} from './dsh-schedule.mjs';
import {ProactiveMode} from './proactive.mjs';
import {reviewedTrigger,TaskInbox} from './agent-initiative.mjs';
import {randomUUID} from 'node:crypto';
import {Fault,fail,sha,validateID} from './store.mjs';
import {parseWorkspaceHeartbeat} from './agent-workspace.mjs';

const days={Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6,Sun:7};
const clockFields={hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
const utcClock=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',...clockFields});
function formatter(timezone) {
  try { return new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',...clockFields}); }
  catch { fail(400,'invalid_timezone','Choose a valid time zone.'); }
}
const local=(format,date)=>Object.fromEntries(format.formatToParts(date).map(x=>[x.type,x.value]));
const slotOf=parts=>`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
const sourceKey=source=>`${source.record_id}:${source.version}:${source.coordinate}:${source.source_hash}`;
const sourceKeys=sources=>(sources||[]).map(sourceKey).sort().join('|');
export function nextOccurrence(task,after,lastSlot=null) {
  const format=formatter(task.timezone);const began=Date.parse(after);
  if(!Number.isFinite(began)) fail(400,'invalid_schedule','Choose a valid schedule time.');
  if(!Number.isInteger(task.hour)||task.hour<0||task.hour>23||!Number.isInteger(task.minute)||task.minute<0||task.minute>59)
    fail(400,'invalid_schedule','No future occurrence was found.');
  const targetClock=utcClock.format(Date.UTC(2000,0,1,task.hour,task.minute));
  const formatClock=new Intl.DateTimeFormat('en-US',{timeZone:task.timezone,...clockFields}).format;
  // Visit every UTC minute so gaps, folds and historical offsets keep the
  // same ordering. Only matching wall-clock minutes need calendar parts.
  for(let at=Math.floor(began/60000)*60000+60000,end=at+(task.month_day?65:22)*86400000;at<end;at+=60000) {
    if(formatClock(at)!==targetClock) continue;
    const parts=local(format,at);const slot=slotOf(parts);
    const applies=task.month_day ? Number(parts.day)===Math.min(task.month_day,new Date(Date.UTC(+parts.year,+parts.month,0)).getUTCDate())
      : task.weekdays.includes(days[parts.weekday]);
    if(Number(parts.hour)===task.hour&&Number(parts.minute)===task.minute&&applies&&slot!==lastSlot) return {at:new Date(at).toISOString(),slot};
  }
  fail(400,'invalid_schedule','No future occurrence was found.');
}

export class AgentTaskService {
  constructor({store,runs}) {
    this.store=store;this.runs=runs;this.timer=null;
    runs.tasks=this;
    store.db.exec(`CREATE TABLE IF NOT EXISTS agent_tasks(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),body TEXT NOT NULL,version INTEGER NOT NULL,enabled INTEGER NOT NULL,next_run_at TEXT,last_slot TEXT,updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS agent_tasks_due ON agent_tasks(enabled,next_run_at);
      CREATE TABLE IF NOT EXISTS agent_task_occurrences(task_id TEXT NOT NULL,user_id TEXT NOT NULL,slot TEXT NOT NULL,run_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(task_id,slot));`);
    this.inbox=store.taskInbox=new TaskInbox(store,()=>this.wake(),()=>runs.inputBudget({}));
    store.proactive=new ProactiveMode(store,runs,()=>this.wake());
    runs.onTaskSettled=()=>this.wake();
  }
  start() { this.started=true; this.wake(); }
  wake(delay=0) {
    if(!this.started)return;
    const deadline=Date.now()+delay;
    if(this.timer && this.deadline<=deadline)return;
    if(this.timer)clearTimeout(this.timer);
    this.deadline=deadline;
    this.timer=setTimeout(()=>{
      this.timer=null;
      try {
        this.tick();
        const next=this.store.db.prepare(`SELECT min(at) at FROM (
          SELECT min(next_run_at) at FROM agent_tasks WHERE enabled=1 AND next_run_at IS NOT NULL
          UNION ALL SELECT min(wake_at) at FROM proactive_schedule WHERE wake_at>?
        )`).get(new Date().toISOString()).at;
        if(!this.timer)this.wake(next && this.runs.config.ai?.enabled ? Math.max(1,Math.min(15000,Date.parse(next)-Date.now())) : 15000);
      } catch { this.wake(15000); } // Retry durable work without logging task or note content.
    },delay);
    this.timer.unref();
  }
  close() { this.started=false;if(this.timer)clearTimeout(this.timer);this.timer=null; }
  get(user,id) {
    validateID(id);const row=this.store.db.prepare('SELECT * FROM agent_tasks WHERE id=? AND user_id=?').get(id,user);
    if(!row) fail(404,'not_found','Task not found.');
    return {...JSON.parse(row.body),version:row.version,enabled:!!row.enabled,next_run_at:row.next_run_at,updated_at:row.updated_at,last_run:this.history(user,id,1)[0]||null};
  }
  list(user,agentID='tormie') { return this.store.db.prepare("SELECT id FROM agent_tasks WHERE user_id=? ORDER BY updated_at DESC,id").all(user).map(row=>this.get(user,row.id)).filter(task=>(task.agent_id||'tormie')===agentID&&!task.archived); }
  scheduleCatalog(user) {
    return this.store.db.prepare(`SELECT body,version,enabled,next_run_at,updated_at FROM agent_tasks
      WHERE user_id=? AND json_extract(body,'$.agent_id')='tormie' AND json_extract(body,'$.rrule') IS NOT NULL
      AND json_extract(body,'$.archived') IS NOT 1`).all(user)
      .map(({body,enabled,...row})=>({...JSON.parse(body),...row,enabled:!!enabled}));
  }
  // Only expose links from an actual completed run. A model's reply text,
  // quoted message or local draft can never mint a task card.
  messageCards(user,messageId) {
    const run=this.store.db.prepare(`SELECT kind,json_extract(input,'$.schedule_ids') ids,
      json_extract(input,'$.task_id') task FROM runs
      WHERE user_id=? AND message_id=? AND status='complete' ORDER BY rowid DESC LIMIT 1`).get(user,messageId);
    if(!run)return [];
    const ids=run.kind==='scheduled'?[run.task]:JSON.parse(run.ids||'[]');
    if(!ids.length)return [];
    const wanted=new Set(ids);
    return this.scheduleCatalog(user).filter(t=>wanted.has(t.id)).map(t=>({
      id:t.id,title:t.title,timezone:t.timezone,rrule:t.rrule,version:t.version,
      state:t.ended?'ended':t.enabled?'active':t.pending_review?'draft':'paused',
      scheduled_at:t.next_run_at??t.scheduled_at
    }));
  }
  summary(user) {
    return this.store.db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE enabled=0) AS paused,
      min(next_run_at) AS next FROM agent_tasks WHERE user_id=? AND json_extract(body,'$.agent_id')='tormie'
      AND json_extract(body,'$.archived') IS NOT 1 AND json_extract(body,'$.ended') IS NOT 1`).get(user);
  }
  history(user,id,limit=20) {
    if(!this.store.db.prepare('SELECT id FROM agent_tasks WHERE id=? AND user_id=?').get(id,user)) fail(404,'not_found','Task not found.');
    return this.store.db.prepare('SELECT * FROM agent_task_occurrences WHERE task_id=? AND user_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(id,user,limit)
      .map(row=>({slot:row.slot,created_at:row.created_at,run:this.runs.get(user,row.run_id)}));
  }
  save(user,input,key,at=new Date().toISOString()) {
    return this.store.receipt(user,'agent-tasks:save',key,input,()=>this.saveTask(user,input,at));
  }
  saveRule(user,id,input,existing,at,heartbeat) {
    const prior=existing&&JSON.parse(existing.body);
    if(heartbeat||prior&&(!prior.rrule||prior.archived)||input.agent_id!=='tormie'||input.trigger||input.sources?.length||input.source_mode||input.workspace_enabled)
      fail(400,'invalid_schedule','Review the original schedule in Tormie Tasks.');
    const rule=parseSchedule(input.rrule);
    const enabled=!!existing&&input.enabled===true;
    const next=rule.next(Date.parse(at));
    if(!next && (enabled||!prior||prior.rrule!==rule.expression))fail(400,'not_future','Choose a future occurrence.');
    const task={id,agent_id:'tormie',title:input.title.trim(),prompt:input.prompt,rrule:rule.expression,
      scheduled_at:next??prior.scheduled_at,timezone:rule.timeZone,workspace_enabled:false,created_at:prior?.created_at??at,ended:!next,
      pending_review:!enabled&&!!next&&(!prior||prior.pending_review===true)};
    const stamp=existing&&existing.updated_at>=at?new Date(Date.parse(existing.updated_at)+1).toISOString():at;
    this.store.db.prepare(`INSERT INTO agent_tasks(id,user_id,body,version,enabled,next_run_at,updated_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET body=excluded.body,version=excluded.version,enabled=excluded.enabled,
        next_run_at=excluded.next_run_at,updated_at=excluded.updated_at`)
      .run(id,user,JSON.stringify(task),(existing?.version??0)+1,enabled?1:0,enabled?next:null,stamp);
    this.wake();
    return this.get(user,id);
  }
  saveTask(user,input,at,heartbeat=null) {
      const id=validateID(input.id||randomUUID());
      const existing=this.store.db.prepare('SELECT * FROM agent_tasks WHERE id=?').get(id);
      if(existing&&existing.user_id!==user) fail(404,'not_found','Task not found.');
      if(existing&&JSON.parse(existing.body).workspace_heartbeat&&!heartbeat)
        fail(409,'workspace_heartbeat_managed','Review this definition in the Agent workspace.');
      if(existing&&input.expected_version!==existing.version) fail(409,'version_conflict','This task has a newer version. Reload it before saving.');
      if(!existing&&this.store.db.prepare("SELECT count(*) n FROM agent_tasks WHERE user_id=? AND json_extract(body,'$.archived') IS NOT 1 AND json_extract(body,'$.ended') IS NOT 1").get(user).n>=20) fail(400,'task_limit','Keep at most 20 scheduled tasks.');
      this.runs.agents.resolve(user,input.agent_id||'tormie');
      if(existing&&(JSON.parse(existing.body).agent_id||'tormie')!==(input.agent_id||'tormie')) fail(400,'agent_task_mismatch','A task cannot move between agents.');
      const title=typeof input.title==='string'?input.title.trim():'';
      if(!title||title.length>100||typeof input.prompt!=='string'||!input.prompt.trim()||Buffer.byteLength(input.prompt)>8000) fail(400,'invalid_task','Give the task a short title and a bounded prompt.');
      if(Object.hasOwn(input,'rrule')||existing&&JSON.parse(existing.body).rrule)
        return this.saveRule(user,id,input,existing,at,heartbeat);
      // Event-only definitions need no clock. Keep the saved fields readable by older task lists.
      if(input.trigger==='note.created')input={timezone:'UTC',hour:0,minute:0,weekdays:[1,2,3,4,5,6,7],...input};
      formatter(input.timezone);
      const weekdays=input.weekdays;
      if(!Number.isInteger(input.hour)||input.hour<0||input.hour>23||!Number.isInteger(input.minute)||input.minute<0||input.minute>59||!Array.isArray(weekdays)||!weekdays.length||weekdays.length>7||weekdays.some(x=>!Number.isInteger(x)||x<1||x>7)) fail(400,'invalid_schedule','Choose a time and at least one weekday.');
      // Creation is always paused. Enable is a separate intentional edit.
      const enabled=(!!existing||!!heartbeat)&&input.enabled===true;
      const prior=existing?JSON.parse(existing.body):null;
      if(prior?.archived)fail(409,'scheduled_task_changed','This task has been removed.');
      const trigger=reviewedTrigger(input,prior,enabled);
      let destination;
      if(trigger==='space.monthly'){
        const pageID=validateID(input.page_id??prior?.page_id);
        if(heartbeat || (input.agent_id||'tormie')!=='tormie' || prior && pageID!==prior.page_id ||
           !Number.isInteger(input.month_day)||input.month_day<1||input.month_day>31 ||
           enabled && (input.page_id!==pageID || input.review_space_update!==true))
          fail(400,'invalid_task_trigger','Review the monthly Space update and its note access.');
        const pages=this.runs.library.pages;
        const page=pages.get(user,pageID);
        if((enabled||!prior) && (pages.access(user)!=='edit'||page.deleted))
          fail(403,'pages_denied','Choose an active Space and enable Space editing.');
        destination={page_id:pageID,page_title:page.title,month_day:input.month_day};
      }
      if(trigger && enabled)this.store.privacy?.require(user,'ai_processing');
      let sources=prior?.sources;
      const selected=Object.hasOwn(input,'sources')?input.sources:enabled?sources:undefined;
      if(selected!==undefined) {
       if(!Array.isArray(selected) || selected.length>20 ||
          selected.some(ref=>!ref || !Number.isSafeInteger(ref.version) || ref.version<1 ||
            (ref.coordinate!==undefined && !['original_text','derived_transcript'].includes(ref.coordinate))))
        fail(400,'invalid_scheduled_sources','Select at most twenty exact note versions.');
       const sameSelection=sources?.length===selected.length && selected.every((ref,index)=>
        ref.record_id===sources[index].record_id && ref.version===sources[index].version &&
        (ref.coordinate===undefined || ref.coordinate===sources[index].coordinate));
       if(enabled || !sameSelection) {
        const refs=selected.map(({record_id,version,coordinate})=>({record_id,version,coordinate,quote:''}));
        sources=this.store.validateSources(user,refs).map(({record_id,version,coordinate,source_hash})=>({record_id,version,coordinate,source_hash}));
       }
      }
      const sourceMode=Object.hasOwn(input,'source_mode')?input.source_mode:prior?.source_mode??'exact';
      if(!['exact','watch'].includes(sourceMode) || sourceMode==='watch' && !sources?.length)
        fail(400,'invalid_scheduled_sources','A note watch needs at least one selected note version.');
      const sameWatch=prior?.source_mode==='watch' && sourceKeys(prior.sources)===sourceKeys(sources);
      const watchID=sourceMode==='watch' ? (sameWatch && prior.watch_id || randomUUID()) : null;
      if(Object.hasOwn(input,'workspace_enabled')&&typeof input.workspace_enabled!=='boolean')
        fail(400,'invalid_workspace_task','Choose whether this task uses the Agent workspace.');
      const workspaceEnabled=input.workspace_enabled??prior?.workspace_enabled;
      const task={...destination,...(trigger?{trigger}:{}),...(sources?.length?{sources}:{}),...(watchID?{source_mode:sourceMode,watch_id:watchID}:{}),...(heartbeat?{workspace_heartbeat:heartbeat}:{}),
        ...(workspaceEnabled!==undefined?{workspace_enabled:workspaceEnabled}:{}),
        id,agent_id:input.agent_id||'tormie',title,prompt:input.prompt,timezone:input.timezone,
        hour:input.hour,minute:input.minute,weekdays:[...new Set(weekdays)].sort(),created_at:prior?.created_at??at};
      const next=enabled&&trigger!=='note.created'?nextOccurrence(task,at,existing?.last_slot):null;
      this.store.db.prepare('INSERT INTO agent_tasks VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,version=excluded.version,enabled=excluded.enabled,next_run_at=excluded.next_run_at,updated_at=excluded.updated_at').run(id,user,JSON.stringify(task),(existing?.version||0)+1,enabled?1:0,next?.at||null,existing?.last_slot||null,at);
      if(trigger && existing) {
        // A clock-only edit keeps the current review window. A new purpose must not inherit old notes.
        if(enabled && existing.enabled && prior.prompt===task.prompt && prior.workspace_enabled===task.workspace_enabled)
          this.store.db.prepare('UPDATE agent_task_inbox SET task_version=? WHERE user_id=? AND task_id=?').run(existing.version+1,user,id);
        else this.inbox.clear(user,id);
      }
      this.wake();
      return this.get(user,id);
  }
  remove(user,id,key) {
    return this.store.receipt(user,'agent-tasks:remove:'+id,key,{id},()=>{
      this.inbox.clear(user,id);
      // Keep past occurrence records for inspection, stop future dispatch.
      const task=this.get(user,id);
      if(task.workspace_heartbeat)fail(409,'workspace_heartbeat_managed','Remove this definition from the Agent workspace.');
      this.store.db.prepare('UPDATE agent_tasks SET enabled=0,next_run_at=NULL,body=? WHERE id=? AND user_id=?').run(JSON.stringify({...task,archived:true}),id,user);
      return {ok:true};
    });
  }
  workspaceBindings(user,agent) {
    return this.store.db.prepare(`SELECT id,body,version,enabled FROM agent_tasks WHERE user_id=?
      AND json_extract(body,'$.workspace_heartbeat.owner_agent')=? ORDER BY rowid DESC`).all(user,agent)
      .map(row=>({...row,task:JSON.parse(row.body)}));
  }
  workspaceHeartbeat(user,agent,workspace) {
    const head = workspace.snapshot(user,agent);
    const file = head.files.find(file=>file.path==='HEARTBEAT.md');
    const definitions = parseWorkspaceHeartbeat(file?.content || '');
    const bindings = this.workspaceBindings(user,agent);
    return definitions.map(definition=>{
      const binding = bindings.find(({task})=>task.workspace_heartbeat.key===definition.key&&!task.archived);
      return {...definition, workspace_revision:head.revision, file_revision:file?.revision??null,
        task_id:binding?.id??null, enabled:!!binding?.enabled&&binding.task.workspace_heartbeat.definition_hash===sha(JSON.stringify(definition)),
        runner_agent_id:binding?.task.agent_id??null};
    });
  }
  setWorkspaceHeartbeat(user,agent,taskKey,input,key,workspace) {
    return this.store.receipt(user,'workspace-heartbeat:'+agent+':'+taskKey,key,input,()=>{
      if(typeof input.enabled!=='boolean'||!Number.isSafeInteger(input.expected_revision))
        fail(400,'invalid_workspace_heartbeat','Review the workspace revision and choose whether to enable this task.');
      const head=workspace.snapshot(user,agent);
      if(head.revision!==input.expected_revision)
        fail(409,'workspace_revision_conflict','The workspace changed. Review the task before updating it.');
      const file=head.files.find(file=>file.path==='HEARTBEAT.md');
      const definition=parseWorkspaceHeartbeat(file?.content||'').find(value=>value.key===taskKey);
      if(!definition)fail(404,'not_found','This heartbeat definition is unavailable.');
      const prior=this.workspaceBindings(user,agent).find(({task})=>task.workspace_heartbeat.key===taskKey&&!task.archived);
      const owner=this.runs.agents.resolve(user,agent);
      if(!input.enabled){
        if(prior)this.pauseWorkspaceBinding(user,prior);
        return this.workspaceHeartbeat(user,agent,workspace);
      }
      const runner=input.runner_agent_id??prior?.task.agent_id??(owner.location==='mac'?null:agent);
      if(!runner||this.runs.agents.resolve(user,runner).location==='mac')
        fail(400,'workspace_heartbeat_runner','Choose a service-hosted Agent to run this task.');
      const sameRunner=prior?.task.agent_id===runner;
      if(prior&&!sameRunner)this.pauseWorkspaceBinding(user,prior,true);
      const {key: definitionKey,...task}=definition;
      this.saveTask(user,{...task,...(sameRunner?{id:prior.id,expected_version:prior.version}:{}),agent_id:runner,enabled:true},
        new Date().toISOString(),{owner_agent:agent,key:definitionKey,definition_hash:sha(JSON.stringify(definition)),file_revision:file.revision});
      return this.workspaceHeartbeat(user,agent,workspace);
    });
  }
  pauseWorkspaceBinding(user,binding,archive=false) {
    const task=archive?{...binding.task,archived:true}:binding.task;
    this.store.db.prepare(`UPDATE agent_tasks SET enabled=0,next_run_at=NULL,version=version+1,body=?,updated_at=?
      WHERE user_id=? AND id=?`).run(JSON.stringify(task),new Date().toISOString(),user,binding.id);
  }
  reconcileWorkspaceHeartbeat(user,agent,file) {
    const definitions=new Map(parseWorkspaceHeartbeat(file?.content||'').map(task=>[task.key,sha(JSON.stringify(task))]));
    for(const binding of this.workspaceBindings(user,agent)){
      if(binding.task.archived)continue;
      const heartbeat=binding.task.workspace_heartbeat;
      const hash=definitions.get(heartbeat.key);
      if(!hash||binding.enabled&&hash!==heartbeat.definition_hash)this.pauseWorkspaceBinding(user,binding,!hash);
    }
  }
  insertRun(user,task,slot,at,{version=task.version,automatic=false}={}) {
    if(task.archived || task.workspace_heartbeat && !task.enabled && !automatic)
      fail(409,'scheduled_task_changed','This scheduled task was paused or archived.');
    if(task.trigger && (!automatic || !task.sources?.length))
      fail(409,'task_trigger_required','This task runs on new notes. Wait for the next eligible capture or review.');
    let sources=task.sources||[];
    if(sources.length && !task.trigger){
      try{
        const checked=this.store.validateSources(user,sources);
        if(checked.some((source,index)=>source.source_hash!==sources[index].source_hash))
          fail(409,'scheduled_source_unavailable','A selected source changed.');
        if(task.source_mode==='watch') {
          const refs=sources.map(({record_id,coordinate})=>({record_id,coordinate,version:this.store.getRecord(user,record_id).record.version}));
          sources=this.store.validateSources(user,refs);
          if(automatic){
            const latest=this.store.db.prepare(`SELECT r.input FROM agent_task_occurrences o JOIN runs r ON r.id=o.run_id
              WHERE o.task_id=? AND o.user_id=? AND r.status='complete' AND json_extract(r.input,'$.task_watch_id')=?
              ORDER BY o.created_at DESC,o.rowid DESC LIMIT 1`).get(task.id,user,task.watch_id);
            const baseline=latest?JSON.parse(latest.input).sources:task.sources;
            if(sourceKeys(sources)===sourceKeys(baseline))return null;
          }
        }
      }catch(error){
        if(!(error instanceof Fault))throw error;
        fail(409,'scheduled_source_unavailable','A scheduled source is unavailable. Review its selected versions.');
      }
    }
    const agent=task.agent_id||'tormie';
    const includeWorkspace=!!(task.workspace_heartbeat || (task.workspace_enabled??this.runs.workspace?.configured?.(user,agent)));
    let update;
    if(task.trigger==='space.monthly'){
      const pages=this.runs.library.pages;
      const page=pages.get(user,task.page_id);
      if(page.deleted||pages.access(user)!=='edit')fail(409,'scheduled_source_unavailable','Space editing is unavailable.');
      update={id:page.id,revision:page.revision};
    }
    const run=this.runs.insert(user,{kind:'scheduled',task_space:update,task_id:task.id,task_title:task.title,task_prompt:task.prompt,
      task_version:version,task_trigger:task.trigger,task_watch_id:task.watch_id,task_automatic:automatic,sources,agent_id:agent,include_space:!update,include_workspace:!update&&includeWorkspace,
      task_workspace_proposals:task.workspace_heartbeat?.owner_agent,space_sources_authorized:!sources.length});
    this.store.db.prepare('INSERT INTO agent_task_occurrences VALUES(?,?,?,?,?)').run(task.id,user,slot,run.id,at);
    return run;
  }
  skipRun(user,task,slot,at,reason) {
    // A terminal receipt is visible in history, but can never enter the provider
    // queue if this account grants processing permission again later.
    const id=randomUUID(),input={task_id:task.id,agent_id:task.agent_id||'tormie'};
    const error={code:reason.code,message:reason.code==='ai_consent_required'
      ?'This scheduled occurrence was skipped because AI processing permission is off. Review Privacy & account before a future scheduled run.'
      :reason.message,retryable:false};
    this.store.db.prepare("INSERT INTO runs(id,user_id,kind,input,status,error,created_at,updated_at) VALUES(?,?,'scheduled',?,'failed',?,?,?)").run(id,user,JSON.stringify(input),JSON.stringify(error),at,at);
    this.store.db.prepare('INSERT INTO agent_task_occurrences VALUES(?,?,?,?,?)').run(task.id,user,slot,id,at);
    this.store.event(user,'run',id,this.runs.get(user,id));
  }
  runNow(user,id,key,expectedVersion) {
    const receipt=expectedVersion===undefined?{id}:{id,expected_version:expectedVersion};
    const result=this.store.receipt(user,'agent-tasks:run:'+id,key,receipt,()=>{
      const task=this.get(user,id);
      if(task.rrule && expectedVersion!==task.version)
        fail(409,'version_conflict','This task changed. Refresh and review its instructions before running.');
      const active=this.active(user,id);
      if(active) fail(409,'task_active','This task already has an active run. Wait for it or cancel it before running again.');
      return this.insertRun(user,task,'manual:'+key,new Date().toISOString());
    });
    this.runs.wake();return result;
  }
  active(user,id) {
    return this.store.db.prepare(`SELECT 1 FROM agent_task_occurrences o JOIN runs r ON r.id=o.run_id AND r.user_id=o.user_id
      WHERE o.task_id=? AND o.user_id=? AND r.status IN ('pending','running','awaiting_approval','waiting_for_agent') LIMIT 1`).get(id,user);
  }
  admit(row,task,slot,at) {
    try {
      return this.insertRun(row.user_id,task,slot,at,{version:row.version,automatic:true});
    } catch(error) {
      if(!(error instanceof Fault)||!['ai_consent_required','scheduled_source_unavailable'].includes(error.code))throw error;
      this.skipRun(row.user_id,task,slot,at,error);
    }
  }
  checkRule(row,task,at) {
    // One shared clock. Never replay a backlog. UTC instants distinguish
    // sub-hourly occurrences even across a change of local clock.
    const slot='rrule:'+row.next_run_at;
    const paused=this.store.proactive.paused(row.user_id);
    const missed=Date.parse(at)-Date.parse(row.next_run_at)>300000;
    let run;
    if(paused || missed || this.active(row.user_id,row.id)){
      this.skipRun(row.user_id,task,slot,at,{code:'scheduled_skip',message:paused?'Proactive Mode is off.':missed?'The scheduled time passed.':'The previous run was still active.'});
    }else run=this.admit(row,task,slot,at);
    const next=parseSchedule(task.rrule).next(Date.parse(at));
    const updated={...task,ended:!next,scheduled_at:next??row.next_run_at};
    this.store.db.prepare('UPDATE agent_tasks SET body=?,enabled=?,next_run_at=?,last_slot=? WHERE user_id=? AND id=?')
      .run(JSON.stringify(updated),next?1:0,next??null,slot,row.user_id,row.id);
    return run;
  }
  checkSchedule(row,at) {
    const current=this.store.db.prepare('SELECT * FROM agent_tasks WHERE id=? AND user_id=? AND enabled=1 AND version=? AND next_run_at=?')
      .get(row.id,row.user_id,row.version,row.next_run_at);
    if(!current)return;
    const task=JSON.parse(current.body);
    if(task.rrule)return this.checkRule(current,task,at);
    const slot=slotOf(local(formatter(task.timezone),new Date(current.next_run_at)));
    const missed=this.store.proactive.paused(row.user_id)||Date.parse(at)-Date.parse(current.next_run_at)>300000;
    let run;
    if(task.trigger) this.inbox.release(current,slot,missed);
    else if(!missed && !this.active(row.user_id,row.id) &&
      !this.store.db.prepare('SELECT 1 FROM agent_task_occurrences WHERE task_id=? AND slot=?').get(task.id,slot))
      run=this.admit(current,task,slot,at);
    const next=nextOccurrence(task,at,slot);
    this.store.db.prepare('UPDATE agent_tasks SET next_run_at=?,last_slot=? WHERE id=? AND user_id=? AND enabled=1')
      .run(next.at,slot,task.id,row.user_id);
    return run;
  }
  drain({user_id,task_id},at) {
    const row=this.store.db.prepare('SELECT * FROM agent_tasks WHERE id=? AND user_id=? AND enabled=1').get(task_id,user_id);
    if(!row || this.active(user_id,task_id))return;
    const task=JSON.parse(row.body);
    if(!task.trigger || this.runs.admissionError(user_id))return;
    const batch=this.inbox.take(row);
    if(batch?.error)return this.skipRun(user_id,task,batch.slot,at,batch.error);
    if(!batch?.sources.length)return;
    return this.admit(row,{...task,sources:batch.sources},batch.slot,at);
  }
  tick(at=new Date().toISOString()) {
    if(!this.runs.config.ai?.enabled)return;
    let dispatched=false, failure;
    const processOne=work=>{
      try { if(this.store.transaction(work))dispatched=true; }
      catch(error){failure??=error;}
    };
    // Isolate a broken definition. Still admit and wake other owners' work.
    const due=this.store.db.prepare('SELECT id,user_id,version,next_run_at FROM agent_tasks WHERE enabled=1 AND next_run_at<=? ORDER BY next_run_at,rowid').all(at);
    for(const row of due)processOne(()=>this.checkSchedule(row,at));
    for(const item of this.inbox.ready())processOne(()=>this.drain(item,at));
    this.store.proactive.tick(at,processOne);
    if(dispatched)this.runs.wake();
    if(failure)throw failure;
  }
}
