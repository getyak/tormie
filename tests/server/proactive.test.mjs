import {createServer} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createApplication} from '../../server/http.mjs';
import {ProactiveMode} from '../../server/proactive.mjs';
import {configuration} from '../../server/config.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const time=offset=>new Date(Date.now()+offset*60000).toISOString().slice(11,16);
const mode=()=>({enabled:true,start:time(-10),end:time(10),timezone:'UTC',cards:false});
function fixture(t,settings={}){
  const dir=mkdtempSync(join(tmpdir(),'proactive-'));
  const config=configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic',...settings});
  const calls=[],replies=[];
  const app=createApplication({config,startBackgroundWork:false,fetchImpl:async(_,o)=>{
    calls.push(JSON.parse(o.body));
    const reply=await (replies.shift()??{decision:'quiet'});
    if(reply.tool_calls)return Response.json({choices:[{message:reply,finish_reason:'tool_calls'}]});
    const content=JSON.stringify(reply);
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const {store,onboarding,tasks}=app;
  const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
  const set=proactive=>onboarding.save(user,{expected_version:onboarding.get(user).version,proactive},randomUUID());
  const note=(text,options={})=>store.createRecord(user,{text,task_capture:'new',...options},randomUUID(),{interactive:true});
  const rows=()=>store.db.prepare('SELECT * FROM runs WHERE user_id=? ORDER BY rowid').all(user);
  const messages=()=>store.db.prepare('SELECT * FROM messages WHERE user_id=?').all(user);
  const check=async at=>{
    tasks.tick(at);
    for(let i=0;i<300&&rows().some(r=>['pending','running'].includes(r.status));i++)await wait(10);
    for(const r of rows())assert.equal(r.status,'complete',r.error);
  };
  return {app,user,store,onboarding,set,note,rows,calls,replies,messages,check};
}
const use=(name,args)=>({tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const readNote=note=>use('tormie_notes_read',{record_id:note.id,version:note.version,coordinate:'original_text'});
const send={decision:'send',text:'Synthetic grounded reflection.',sources:[1]};

const future=minutes=>new Date(Date.now()+minutes*60000).toISOString();
const plans=f=>f.store.db.prepare('SELECT wake_at FROM proactive_schedule ORDER BY wake_at').all().map(row=>row.wake_at);

test('onboarding defaults on without granting AI, persists an off choice even after restarting',async t=>{
  const f=fixture(t);
  assert.equal(f.onboarding.get(f.user).proactive.enabled,true);
  assert.throws(()=>f.set({...mode(),start:'88:99'}),{code:'invalid_proactive_mode'});
  f.set(mode());f.note('Before permission');
  grantSyntheticProcessing(f.app,f.user);
  f.note('Save only',{task_capture:undefined});
  f.note('Derived',{meta:{text_layer:'derived_transcript'}});
  f.note('Import',{meta:{source:'flomo'}});
  f.set({...mode(),enabled:false});
  f.note('I watched “Synthetic”.');
  const progress=f.onboarding.save(f.user,{expected_version:2,status:'skipped'},randomUUID());
  assert.equal(progress.proactive.enabled,false);
  assert.equal(f.onboarding.save(f.user,{expected_version:3,restart:true},randomUUID()).proactive.enabled,false);
  f.set(mode());await f.check();
  assert.equal(f.calls.length,0);
});
test('hours are a preference and the Agent sees the current version and prior contact',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  const hours={...mode(),start:time(30),end:time(60)};
  f.set(hours);
  f.note('NEW_TEXT',{meta:{source:'ios'}});
  f.replies.push(send,{...send,text:'Another timely observation.'});
  await f.check();
  assert.equal(f.calls.length,1);
  assert.match(JSON.stringify(f.calls),/NEW_TEXT/);
  assert.doesNotMatch(JSON.stringify(f.calls),/OLD_TEXT/);
  assert.match(JSON.stringify(f.calls),/preferred_hours/);
  const first=f.store.proactive.notice(f.user);
  assert.ok(first);
  f.note('Second synthetic discovery');
  await f.check();
  assert.equal(f.messages().length,2);
  assert.ok(JSON.stringify(f.calls[1]).includes(first));
  f.set({...hours,enabled:false});
  assert.equal(f.store.proactive.notice(f.user),undefined);
  assert.equal(f.messages().length,2);
});

test('an Agent may save quietly and choose a later review of its own card',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),cards:true});
  const n=f.note('Synthetic new diary',{task_capture:'digest'});
  const when=future(35);
  f.replies.push({decision:'quiet',card:{text:'Synthetic reflection',sources:[1]},schedule:{card:[when]}},send);
  await f.check();
  assert.equal(f.messages().length,0);
  const id=JSON.parse(f.rows()[0].input).proactive.card_id;
  const card=f.store.getCurrentRecord(f.user,id);
  assert.equal(card.meta.source,'tormie');
  assert.equal(card.meta.proactive_sources[0].record_id,n.id);
  await f.check(future(34));
  assert.equal(f.calls.length,1);
  await f.check(when);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].record_id,id);
  assert.match(JSON.stringify(f.calls[1]),/Synthetic reflection/);
  assert.equal(JSON.parse(f.rows()[1].input).proactive.context[0].author,'Tormie');
  await f.check(future(1440));
  assert.equal(f.calls.length,2);
});

test('same-day wakes can reschedule after a send or a quiet result and cancel remaining plans',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const a=future(4),b=future(8),c=future(12);
  f.replies.push({...send,schedule:{1:[a,b]}},{decision:'quiet',schedule:{1:[b,c]}},
    {...send,schedule:{1:[]}});
  const n=f.note('Synthetic brief');
  await f.check();
  assert.deepEqual(plans(f),[a,b]);
  await f.check(a);
  assert.deepEqual(plans(f),[b,c]);
  assert.equal(f.messages().length,1);
  assert.equal(JSON.parse(f.rows()[1].input).sources[0].record_id,n.id);
  await f.check(b);
  assert.deepEqual(plans(f),[]);
  await f.check(c);
  await f.check(future(1440));
  assert.equal(f.rows().length,3);
  assert.equal(f.messages().length,2);
});

test('edits retain the plan without triggering review and a pause suspends overdue checks',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const when=future(20);
  f.replies.push({decision:'quiet',schedule:{1:[when]}},send);
  const n=f.note('Original plan');
  await f.check();
  f.store.updateRecord(f.user,n.id,{text:'Revised plan',expected_version:1},randomUUID(),{interactive:true});
  await f.check();
  assert.equal(f.calls.length,1);
  assert.deepEqual(plans(f),[when]);
  f.set({...mode(),enabled:false});
  await f.check(when);
  assert.equal(f.calls.length,1);
  f.set(mode());
  await f.check(future(40));
  assert.equal(f.calls.length,2);
  assert.match(JSON.stringify(f.calls[1]),/Revised plan/);
  assert.doesNotMatch(JSON.stringify(f.calls[1]),/Original plan/);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].version,2);
});

test('a late decision cannot publish after opt-out and reactivation',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  f.note('Synthetic pending decision');
  f.app.tasks.tick();
  for(let i=0;i<300&&!f.calls.length;i++)await wait(10);
  assert.equal(f.calls.length,1);
  f.set({...mode(),enabled:false});f.set(mode());
  finish(send);
  for(let i=0;i<300&&f.rows()[0].status==='running';i++)await wait(10);
  assert.equal(f.rows()[0].status,'failed');
  assert.equal(f.messages().length,0);
});

test('only related admitted notes supply context, removing a source clears its deferred check',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),start:time(30),end:time(60)});
  f.note('Unrelated_SYNTHETIC',{task_capture:'digest'});await f.check();
  const old=f.note('SUBTITLES matter to Mom',{task_capture:'digest'});await f.check();
  const source=f.note('Watch a film with Mom');
  f.replies.push(use('tormie_notes_search',{query:'Mom'}),readNote(old),{...send,sources:[1,2],schedule:{1:[future(30)]}});
  const start=f.calls.length;
  await f.check();
  assert.doesNotMatch(JSON.stringify(f.calls[start]),/SUBTITLES/);
  assert.match(JSON.stringify(f.calls[start+1]),/SUBTITLES/);
  const payload=JSON.stringify(f.calls.at(-1));
  assert.match(payload,/citation_number/);
  assert.equal(JSON.parse(f.messages().at(-1).sources)[1].record_id,old.id);
  assert.match(payload,/SUBTITLES/);
  assert.doesNotMatch(payload,/Unrelated_SYNTHETIC/);
  assert.equal(plans(f).length,1);
  f.store.deleteRecord(f.user,source.id,{expected_version:1},randomUUID());
  assert.equal(plans(f).length,0);
});

test('a long capture leaves space for a split search receipt in a small provider window',async t=>{
  const f=fixture(t,{TORMIE_CONTEXT_INPUT_BYTES:'36000'});
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  f.note('最初同意公开。'+'背景段落。'.repeat(400)+'我希望可以选择谁能看到通讯录。'+'更多内容。'.repeat(800)+'后来撤回。');
  f.replies.push(use('tormie_notes_search',{query:'通讯录'}),{decision:'quiet'});
  await f.check();
  assert.equal(f.calls.length,2);
  const result=JSON.parse(f.calls[1].messages.findLast(t=>t.role==='tool').content).result;
  const [item]=result.items;
  assert.ok(item.text_truncated && !item.exact_text && !item.citation_number);
  assert.match(item.opening.text,/最初同意公开/);
  assert.match(item.preview,/通讯录/);
  assert.match(item.ending.text,/后来撤回/);
  assert.equal(item.unread_ranges.length,2);
  assert.ok(JSON.parse(f.rows()[0].metrics).context_input_bytes<=36000);
});

test('complete historical hits supply citation numbers with no separate read',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const old=f.note('Class directory restricted to pupils.',{task_capture:'digest'});
  await f.check();
  f.calls.length=0;
  f.note('Who has access to my personal information?');
  f.replies.push(use('tormie_notes_search',{query:'directory'}),{...send,sources:[1,2]});
  await f.check();
  assert.equal(f.calls.length,2);
  const hit=JSON.parse(f.calls[1].messages.findLast(m=>m.role==='tool').content).result.items[0];
  assert.equal(hit.citation_number,2);
  assert.equal(hit.preview,old.text);
  assert.equal(JSON.parse(f.messages().at(-1).sources)[1].record_id,old.id);
});

test('capture searches authorized history on demand without silently sending a web request',async t=>{
  const f=fixture(t,{TORMIE_WEB_SEARCH_ENABLED:'1'});
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  f.store.createRecord(f.user,{text:'old alias OUTSIDE_CAPTURE'},randomUUID());
  const prior=f.note('old alias in a class directory',{task_capture:'digest'});
  await f.check();
  f.note('感觉今天衣服很暖和',{task_capture:'digest'});
  await f.check();
  f.calls.length=0;
  f.note('隐私保护感觉变得更重要了');
  f.replies.push(use('web_search',{queries:['synthetic']}),use('tormie_notes_search',{query:'old alias'}),
    readNote(prior),{decision:'quiet'});
  await f.check();
  assert.equal(f.calls.length,4);
  const names=f.calls[0].tools.map(t=>t.function.name);
  for(const n of ['search_tools','web_search','web_fetch','tormie_notes_search','tormie_notes_read','tormie_notes_related'])assert.ok(names.includes(n),n);
  assert.doesNotMatch(JSON.stringify(f.calls[0]),/class directory|衣服/);
  assert.match(JSON.stringify(f.calls[1]),/needs_interactive_approval/);
  assert.match(JSON.stringify(f.calls[2]),/class directory/);
  assert.doesNotMatch(JSON.stringify(f.calls[0]),/OUTSIDE_CAPTURE/);
  assert.match(JSON.stringify(f.calls[2]),/OUTSIDE_CAPTURE/);
  assert.equal(f.messages().length,0);
  assert.equal(JSON.parse(f.rows().at(-1).metrics).initial_tool_count,names.length);
  assert.deepEqual(JSON.parse(f.rows().at(-1).metrics).tool_activity,
    {scene:'capture',prefetched:0,discovery:0,requested:3,completed:2});
});

test('a pre-mode note can be cited without enrollment or a separate read',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  const prior=f.store.createRecord(f.user,{text:'SYNTHETIC_ALUMNI_DIRECTORY',captured_at:'2009-10-01T00:00:00Z'},randomUUID());
  f.set(mode());
  const anchor=f.note('Contact details and consent');
  f.replies.push(use('tormie_notes_search',{query:'SYNTHETIC_ALUMNI_DIRECTORY'}),{...send,sources:[1,2]});
  await f.check();
  assert.equal(f.calls.length,2);
  assert.deepEqual(JSON.parse(f.messages()[0].sources).map(s=>s.record_id),[anchor.id,prior.id]);
  assert.deepEqual(f.store.db.prepare('SELECT record_id FROM proactive_notes WHERE user_id=?').all(f.user).map(s=>s.record_id),[anchor.id]);
});

const discover=query=>use('search_tools',{query});
test('capture can discover and use Memory and approved conversations without preloading either',async t=>{
  const f=fixture(t),{user,app,store}=f;
  grantSyntheticProcessing(app,user);
  const ref=store.createRecord(user,{text:'SYNTHETIC_MEMORY_SOURCE'},randomUUID());
  const memory={id:randomUUID(),title:'Directory',text:'SYNTHETIC_MEMORY_MATCH',enabled:true,sources:[{record_id:ref.id,version:1,quote:ref.text}]};
  app.runs.agents.writeSpace(user,{expected_version:0,profile:{name:'Tormie'},memory:[memory]},randomUUID());
  store.createMessage(user,{text:'SYNTHETIC_HISTORY_MATCH directory'},randomUUID());
  f.set(mode());
  f.note('Where should contacts be stored?');
  f.replies.push(discover('tormie_memory_search'),use('tormie_memory_search',{query:'Directory'}),
    discover('tormie_conversations_search'),use('tormie_conversations_search',{query:'directory'}),send);
  await f.check();
  assert.doesNotMatch(JSON.stringify(f.calls[0]),/SYNTHETIC_MEMORY_MATCH|SYNTHETIC_HISTORY_MATCH/);
  assert.match(JSON.stringify(f.calls[2].messages.at(-1)),/SYNTHETIC_MEMORY_MATCH/);
  assert.match(JSON.stringify(f.calls[4].messages.at(-1)),/SYNTHETIC_HISTORY_MATCH/);
  const input=JSON.parse(f.rows()[0].input);
  assert.ok(input.memory_manifest.some(m=>m.item_id===memory.id));
  assert.ok(input.conversation_sources.length);
});

test('capture exposes private read tools gradually and returns a receipt for interactive operations',async t=>{
  const f=fixture(t),{app,user}=f;
  grantSyntheticProcessing(app,user);
  app.library.setSettings(user,{agent_read_enabled:true});
  app.library.pages.access(user,'edit');
  app.library.collections.settings(user,{mode:'edit'});
  f.set(mode());
  f.note('Consider the directory.');
  const reads=[['tormie_library_recall',{question:'Which directory?'}],['tormie_page_list',{}],
    ['tormie_collection_browse',{}],['tormie_agent_workspace',{action:'list'}]];
  const interactive=[['tormie_page_create',{title:'Synthetic',format:'markdown',content:'Not saved'}],
    ['tormie_agent_workspace',{action:'propose'}],['tormie_collection_save',{}],['tormie_create_note',{text:'Not saved'}]];
  const tools=[...reads,...interactive];
  for(const [name,args] of tools)f.replies.push(discover(name),use(name,args));
  f.replies.push({decision:'quiet'});
  await f.check();
  assert.equal(f.calls.length,tools.length*2+1);
  const names=i=>f.calls[i].tools.map(t=>t.function.name);
  for(const [index,[name]] of tools.entries()){
    assert.ok(!names(0).includes(name),name);
    assert.ok(names(2*index+1).includes(name),name);
    const result=JSON.stringify(f.calls[2*index+2].messages.at(-1));
    assert.equal(result.includes('needs_interactive_approval'),index>=reads.length,name);
  }
  assert.equal(f.messages().length,0);
});

test('an approval-only history tool stays discoverable without returning data or suspending a review',async t=>{
  const f=fixture(t),{app,user,store}=f;
  grantSyntheticProcessing(app,user);
  const tool='tormie_conversations_search';
  app.runs.conversationTools.save(user,'tormie',{enabled:true,tools:[tool],auto_approved_tools:[],expected_generation:0},randomUUID());
  store.createMessage(user,{text:'SYNTHETIC_PRIVATE_HISTORY directory'},randomUUID());
  f.set(mode());
  f.note('Contact details');
  f.replies.push(discover(tool),use(tool,{query:'directory'}),discover('tormie_notes_list'),use('tormie_notes_list',{}),{decision:'quiet'});
  await f.check();
  assert.match(JSON.stringify(f.calls[2].messages.at(-1)),/needs_interactive_approval/);
  assert.doesNotMatch(JSON.stringify(f.calls),/SYNTHETIC_PRIVATE_HISTORY/);
  assert.equal(f.calls.length,5);
});

test('capture discovers granted MCP schemas without reviewing or sending a connector request',async t=>{
  const f=fixture(t),{user,app}=f;
  grantSyntheticProcessing(app,user);
  const {capabilities,connections}=app.runs;
  const resolve=capabilities.resolve.bind(capabilities);
  const tool={name:'directory_lookup',function_name:'mcp_synthetic_directory',service:'Synthetic directory',
    description:'Synthetic lookup',inputSchema:{type:'object',properties:{}},connection_id:'synthetic-mcp',generation:1,schema_hash:'v1'};
  capabilities.resolve=(...args)=>{
    const manifest=resolve(...args);
    return {...manifest,connections:[...manifest.connections,{id:tool.connection_id,name:tool.service,kind:'mcp',
      status:'connected',location:'account',generation:1,tools:[{name:tool.name,schemaHash:tool.schema_hash}]}]};
  };
  connections.searchTools=()=>[tool,{...tool,name:'private_lookup',function_name:'mcp_hidden'}];
  let attempts=0;
  connections.reviewTool=connections.invokeTool=()=>{attempts++;};
  f.set(mode());
  f.note('What changed?');
  f.replies.push(use('search_tools',{namespace:'connections'}),discover('directory_lookup'),
    use(tool.function_name,{}),{decision:'quiet'});
  await f.check();
  assert.match(JSON.stringify(f.calls[1].messages.at(-1)),/Synthetic directory/);
  assert.ok(f.calls[2].tools.some(t=>t.function.name===tool.function_name));
  assert.doesNotMatch(JSON.stringify(f.calls),/mcp_hidden/);
  assert.match(JSON.stringify(f.calls[3].messages.at(-1)),/needs_interactive_approval/);
  assert.equal(attempts,0);
});

test('automatic recall respects removals from an existing discussion before dispatch',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const old=f.note('directory HIDDEN_ALIAS',{task_capture:'digest'});
  await f.check();
  f.calls.length=0;
  const note=f.note('Who published my directory entry?');
  const {contexts}=f.app.agents;
  const thread=contexts.card(f.user,'tormie',{record_id:note.id,version:1,coordinate:'original_text'});
  const hidden=f.store.createMessage(f.user,{text:'directory HIDDEN_HISTORY'},randomUUID());
  const edit=sources=>contexts.replace(f.user,contexts.get(f.user,thread.id),{
    expected_revision:contexts.state(f.user,thread.id).revision,sources,excluded_conversations:[hidden.conversation_id]});
  edit([{record_id:old.id,version:old.version,coordinate:'original_text'}]);
  edit([]);
  f.replies.push(use('tormie_notes_search',{query:'directory'}),discover('tormie_conversations_search'),
    use('tormie_conversations_search',{query:'directory'}),{decision:'quiet'});
  await f.check();
  assert.equal(f.calls.length,4);
  assert.doesNotMatch(JSON.stringify(f.calls),/HIDDEN_ALIAS|HIDDEN_HISTORY/);
});

test('an in-flight response pauses cleanly and reconsiders on resume without replaying the old text',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  f.note('Synthetic changing plans');
  f.app.tasks.tick();
  for(let i=0;i<300&&!f.calls.length;i++)await wait(10);
  assert.equal(f.calls.length,1);
  f.set({...mode(),enabled:false});
  finish(send);
  for(let i=0;i<300&&f.rows()[0].status==='running';i++)await wait(10);
  assert.equal(f.messages().length,0);
  f.app.tasks.tick();
  assert.equal(f.calls.length,1);
  f.set(mode());
  f.replies.push({decision:'quiet'});
  f.app.tasks.tick();
  for(let i=0;i<300&&f.rows()[1]?.status!=='complete';i++)await wait(10);
  assert.equal(f.rows()[1].status,'complete');
  assert.equal(f.messages().length,0);
});

test('revoking AI clears plans and malformed scheduling rolls back all actions',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),cards:true});
  f.replies.push({decision:'quiet',schedule:{1:[future(12)]}});
  f.note('Synthetic commitment');
  await f.check();
  assert.equal(plans(f).length,1);
  f.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false,disclosure_version:f.store.privacy.disclosure().version});
  assert.deepEqual(plans(f),[]);
  grantSyntheticProcessing(f.app,f.user);
  f.note('A second synthetic commitment');
  f.replies.push({...send,card:{text:'Should not persist',sources:[1]},schedule:{card:[future(5)],1:['not a date']}});
  f.app.tasks.tick();
  for(let i=0;i<300&&f.rows()[1]?.status!=='failed';i++)await wait(10);
  assert.equal(f.rows()[1].status,'failed');
  assert.equal(f.rows()[1].conversation_id,null);
  assert.equal(f.store.db.prepare("SELECT COUNT(*) n FROM conversation_contexts WHERE kind='card'").get().n,0);
  assert.deepEqual(plans(f),[]);
  assert.equal(f.messages().length,0);
  assert.equal(f.store.listRecords(f.user).total,2);
});

test('a quiet meeting proposal is independent of follow-up time, scoped and editable',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user); f.set(mode());
  const start=future(60),end=future(90),later=future(135);
  const event={title:'Synthetic trial',start,end};
  f.replies.push({decision:'quiet',event,schedule:{1:[later]}});
  const n=f.note('Meeting in one hour');
  await f.check();
  const a=f.store.proactive.agenda;
  const [plan]=a.list(f.user).plans;
  assert.deepEqual(plan.event,event);
  assert.deepEqual(plan.checks,[later]);
  assert.equal(f.messages().length,0);
  const other=f.store.createUser('other@example.invalid',randomUUID()).id;
  assert.deepEqual(a.list(other).plans,[]);
  assert.throws(()=>a.item(other,n.id));
  const changes={record:n.id,stamp:plan.stamp,checks:[future(80)],event:{...event,title:'Trial'}};
  const key=randomUUID();
  const next=a.save(f.user,changes,key).plan;
  assert.deepEqual(a.save(f.user,changes,key).plan,next);
  assert.equal(next.event.title,'Trial');
  assert.throws(()=>a.save(f.user,changes,randomUUID()),{code:'agenda_changed'});
  assert.throws(()=>a.save(f.user,{...changes,stamp:next.stamp,event:{...event,end:start}},randomUUID()),{code:'invalid_agenda_time'});
  a.save(f.user,{record:n.id,stamp:next.stamp,checks:[],event:null},randomUUID());
  assert.deepEqual(a.list(f.user).plans,[]);
});

test('editing a source expires the old meeting, and late answers cannot overwrite manual changes',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const a=f.store.proactive.agenda;
  const event={title:'Research',start:future(50)};
  const n=f.note('Synthetic plan');
  f.replies.push({decision:'quiet',event});
  await f.check();
  assert.equal(a.list(f.user).plans[0].event.start,event.start);
  f.store.updateRecord(f.user,n.id,{expected_version:1,text:'The plan changed'},randomUUID(),{interactive:true});
  assert.equal(a.list(f.user).plans.length,0);
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  const due=future(5);
  a.save(f.user,{...a.item(f.user,n.id),checks:[due],event:null},randomUUID());
  const pending=f.check(due);
  while(f.calls.length<2)await wait(10);
  const plan=a.item(f.user,n.id);
  const saved=a.save(f.user,{...plan,checks:[future(120)],event:{title:'Manual',start:future(60)}},randomUUID()).plan;
  finish({decision:'quiet',event,schedule:{1:[future(55)]}});
  await pending;
  assert.deepEqual(a.item(f.user,n.id),saved);
  f.store.deleteRecord(f.user,n.id,{expected_version:2},randomUUID());
  assert.deepEqual(a.list(f.user).plans,[]);
});

test('a quiet review is detached even while running and leaves the Main composer free',async t=>{
  const f=fixture(t), {agents,runs,tasks}=f.app;
  grantSyntheticProcessing(f.app,f.user); f.set(mode());
  const main=agents.sharedConversation(f.user);
  const count=()=>f.store.db.prepare('SELECT count(*) n FROM conversations').get().n;
  const before=count();
  let release;
  f.replies.push(new Promise(resolve=>{release=resolve;}));
  const n=f.note('Synthetic quiet note');
  tasks.tick();
  try {
    for(let i=0;i<300&&!f.calls.length;i++)await wait(10);
    assert.equal(f.calls.length,1);
    assert.equal(runs.get(f.user,f.rows()[0].id).conversation_id,null);
    assert.doesNotThrow(()=>agents.assertConversationIdle(f.user,main.id));
  } finally {release({decision:'quiet',schedule:{1:[future(10)]}});}
  await f.check();
  assert.equal(f.rows()[0].conversation_id,null);
  assert.equal(count(),before);
  assert.equal(agents.contexts.lookupCard(f.user,'tormie',{record_id:n.id,version:1}).conversation,null);
  assert.equal(f.messages().length,0);
});

test('the triggering version owns the first response even when only another note is cited',async t=>{
  const f=fixture(t),{agents,runs}=f.app;
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const main=agents.sharedConversation(f.user);
  f.store.createMessage(f.user,{conversation_id:main.id,text:'MAIN_UNRELATED'},randomUUID());
  const prior=f.note('Synthetic retrieval baseline');await f.check();
  const later=future(30);
  f.replies.push(readNote(prior),{...send,sources:[2],schedule:{1:[later]}},{...send,text:'A new observation.'});
  const n=f.note('Synthetic retrieval change');await f.check();
  const ref={record_id:n.id,version:n.version,coordinate:'original_text'};
  const {conversation}=agents.contexts.lookupCard(f.user,'tormie',ref);
  assert.equal(conversation.kind,'card');
  assert.equal(f.rows()[1].conversation_id,conversation.id);
  assert.equal(JSON.parse(f.messages()[1].sources)[0].record_id,prior.id);
  assert.deepEqual(f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.map(m=>m.role),['assistant']);
  await f.check(later);
  assert.equal(f.rows()[2].conversation_id,conversation.id);
  assert.equal(agents.contexts.workspace(f.user,{directory_scope:'notes'}).conversations.length,1);
  const work=agents.contexts.work(f.user,{recordIDs:[n.id]});
  assert.equal(work.length,1);
  assert.equal(work[0].kind,'conversation');
  assert.equal(work[0].conversation_id,conversation.id);
  assert.equal(f.store.listMessages(f.user,{conversation_id:main.id}).messages.length,1);
  const turn=target=>{
    const message=f.store.createMessage(f.user,{conversation_id:target.id,text:'Continue.'},randomUUID());
    const run=runs.insert(f.user,{kind:'conversation',conversation_id:target.id,message_id:message.id,
      tools_authorized:true,include_space:true,include_workspace:true,space_sources_authorized:true});
    const row=runs.owned(f.user,run.id),input=JSON.parse(row.input);
    return {input,text:JSON.stringify(runs.context(row,input).messages)};
  };
  const card=turn(conversation),daily=turn(main);
  assert.match(card.text,/A new observation/);
  assert.doesNotMatch(card.text,/MAIN_UNRELATED|Most notes need no reply/);
  assert.doesNotMatch(daily.text,/A new observation|Most notes need no reply/);
  assert.equal(card.input.tools_authorized,true);
  for(const key of ['capability_manifest','conversation_tool_grant','workspace_tools_authorized','page_access','collection_access'])
    assert.deepEqual(card.input[key],daily.input[key],key);
  assert.deepEqual(card.input.card_tool_grant.tools,daily.input.card_tool_grant.tools);
});

test('owner edits in AGENTS.md reach only the review turn and survive switching off and on',async t=>{
  const f=fixture(t),{agents,workspace}=f.app;
  grantSyntheticProcessing(f.app,f.user);
  const old=agents.readSpace(f.user);
  agents.writeSpace(f.user,{...old,expected_version:old.version,prompt:'Existing owner instructions.'},randomUUID());
  const guide=()=>workspace.current(f.user).files.find(x=>x.path==='AGENTS.md');
  assert.equal(guide().content,'Existing owner instructions.');
  f.set(mode());
  assert.match(guide().content,/Existing owner instructions\.\n\n## Proactive Mode/);
  const write=content=>workspace.commit(f.user,'tormie',{expected_revision:workspace.current(f.user).revision,
    changes:[{op:'replace',path:'AGENTS.md',content,base_hash:guide().hash}]},randomUUID());
  write('Existing owner instructions.\n\n## Proactive Mode\nSYN_REVIEW_ONLY\n\n## General\nSYN_GENERAL');
  f.note('SYN_NOTE');await f.check();
  const messages=f.calls[0].messages;
  assert.match(JSON.stringify(messages.filter(m=>m.role==='user')),/SYN_REVIEW_ONLY/);
  assert.doesNotMatch(JSON.stringify(messages.filter(m=>m.role==='system')),/SYN_REVIEW_ONLY/);
  assert.doesNotMatch(JSON.stringify(messages),/Most notes need no reply/);
  const normal=workspace.context(f.user,'tormie').instructions;
  assert.match(normal,/SYN_GENERAL/);assert.doesNotMatch(normal,/SYN_REVIEW_ONLY/);
  write('Only my own rules.');
  f.set({...mode(),enabled:false});f.set(mode());
  f.note('Another synthetic note');await f.check();
  assert.match(JSON.stringify(f.calls[1]),/Only my own rules/);
  assert.doesNotMatch(JSON.stringify(f.calls[1]),/SYN_REVIEW_ONLY|Most notes need no reply/);
});

test('routed capture suppresses a second reply but allows a future independent review',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const later=future(60);
  f.replies.push({...send,schedule:{1:[later]}},send);
  const n=f.note('Synthetic routed original',{task_capture:'digest'});await f.check();
  assert.equal(f.messages().length,0);assert.equal(f.rows()[0].conversation_id,null);
  assert.equal(f.store.proactive.notice(f.user),undefined);
  const ref={record_id:n.id,version:1,coordinate:'original_text'};
  const existing=f.app.agents.contexts.card(f.user,'tormie',ref);
  await f.check(later);
  assert.equal(f.messages()[0].conversation_id,existing.id);
});

test('upgrading an existing account appends the starter once and preserves a later deletion',async t=>{
  const f=fixture(t),{agents,runs,workspace}=f.app;
  const write=prompt=>{
    const prior=agents.readSpace(f.user);
    agents.writeSpace(f.user,{...prior,expected_version:prior.version,prompt},randomUUID());
  };
  f.set(mode());
  write('Existing account instructions.');
  f.store.db.exec('ALTER TABLE proactive_settings DROP COLUMN guide_seeded');
  const restart=()=>new ProactiveMode(f.store,runs,()=>{});
  restart();
  const file=()=>workspace.current(f.user).files.find(x=>x.path==='AGENTS.md').content;
  assert.match(file(),/^Existing account instructions\.\n\n## Proactive Mode/);
  const seeded=file();restart();
  assert.equal(file(),seeded);
  write('Existing account instructions.');
  restart();
  assert.equal(file(),'Existing account instructions.');
});

test('edits and deletion never dispatch, and the original discussion keeps its citations',async t=>{
  const f=fixture(t),{agents}=f.app;
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  f.replies.push(send);
  const n=f.note('Draft one');await f.check();
  const thread=version=>agents.contexts.lookupCard(f.user,'tormie',{record_id:n.id,version}).conversation;
  const original=thread(1).id;
  for(const version of [2,3]){
    f.store.updateRecord(f.user,n.id,{text:'Revision '+version,expected_version:version-1},randomUUID(),{interactive:true});
    await f.check();
    assert.equal(thread(version).id,original);
    assert.equal(thread(version).anchor.version,version);
  }
  const work=agents.contexts.work(f.user,{recordIDs:[n.id]});
  assert.equal(work.length,1);
  assert.equal(work[0].source_version,1);
  assert.equal(work[0].version,3);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].version,1);
  f.store.deleteRecord(f.user,n.id,{expected_version:3},randomUUID());
  await f.check();
  assert.equal(f.calls.length,1);
  assert.equal(f.rows().length,1);
});

test('edits cancel unstarted save reviews even when the new text has tags',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const n=f.note('Before editing');
  f.store.updateRecord(f.user,n.id,{expected_version:1,text:'Updated #action'},randomUUID(),{interactive:true});
  await f.check();
  assert.equal(f.calls.length,0);
});

async function reflectionAPI(t,f){
  const server=createServer(f.app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const token=f.store.issueSession(f.user).token;
  return async(body,key=randomUUID(),tools='1')=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/messages',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',
        'Idempotency-Key':key,'X-Tormie-Chat-Tools':tools},body:JSON.stringify(body)});
    return {status:response.status,...await response.json()};
  };
}

const explore=n=>({id:randomUUID(),agent_id:'tormie',request_ai:true,text:'Explore this note',
  card_reflection:'start',card_context:{record_id:n.id,version:n.version,coordinate:'original_text'}});

test('reflection requires explicit card access, deduplicates the first click and consumes only the pending save check',async t=>{
  const f=fixture(t),post=await reflectionAPI(t,f);
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const n=f.note('Synthetic field note');
  const body=explore(n),key=randomUUID();
  const main=f.app.agents.sharedConversation(f.user).id;
  const pending=()=>f.store.db.prepare('SELECT pending FROM proactive_notes WHERE record_id=?').get(n.id).pending;
  assert.equal((await post(body,randomUUID(),'read')).status,400);
  assert.equal((await post({...body,card_context:undefined})).status,400);
  assert.equal((await post({...body,card_reflection:'further',card_context:undefined,conversation_id:main,context_revision:1})).status,409);
  assert.equal(f.rows().length,0);
  assert.equal(pending(),1);
  const result=await post(body,key);
  assert.equal(result.status,201,JSON.stringify(result.error));
  assert.equal(pending(),0);
  assert.equal((await post(body,key)).run.id,result.run.id);
  assert.equal((await post(explore(n))).error.code,'reflection_exists');
  await f.check();
  assert.equal(f.rows().length,1);
  assert.notEqual(result.run.conversation_id,main);
  assert.equal(f.calls.length,1);
  assert.match(JSON.stringify(f.calls[0].messages),/## Deep Reflection/);
  assert.doesNotMatch(JSON.stringify(f.calls[0].messages),/## Proactive Mode/);
});

test('manual reflection wins a race with an unfinished save review and preserves its wake time',async t=>{
  const f=fixture(t),post=await reflectionAPI(t,f);
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const n=f.note('Synthetic invitation'),wake=future(10);
  const gate=Promise.withResolvers();
  f.replies.push(gate.promise);
  f.app.tasks.tick();
  try{
    while(!f.calls.length)await wait(10);
    assert.doesNotMatch(JSON.stringify(f.calls[0].messages),/## Deep Reflection/);
    const result=await post(explore(n));
    assert.equal(result.status,201,JSON.stringify(result.error));
  }finally{gate.resolve({...send,schedule:{1:[wake]}});}
  await f.check();
  assert.deepEqual(plans(f),[wake]);
  assert.equal(f.rows().length,2);
  assert.equal(f.messages().length,2);
  assert.equal(f.messages().some(m=>m.text===send.text),false);
});

test('SOURCE-01 capture intent respects the different platform scopes of proactive mode and custom tasks', t => {
  const f = fixture(t);
  grantSyntheticProcessing(f.app, f.user);
  f.set(mode());
  const tasks = f.app.tasks;
  const task = tasks.save(f.user, {
    title:'Synthetic source boundary', prompt:'Check the new note.', timezone:'UTC',
    hour:9, minute:0, weekdays:[1,2,3,4,5,6,7], trigger:'note.created'
  }, randomUUID());
  tasks.save(f.user, {...task, enabled:true, expected_version:task.version}, randomUUID());
  const builtIn = f.store.db.prepare('SELECT record_id FROM proactive_notes WHERE user_id=?');
  const custom = f.store.db.prepare('SELECT record_id FROM agent_task_inbox WHERE user_id=? AND task_id=?');
  const enrolled = [], triggered = [];
  for (const source of ['web','macos','ios']) {
    const note = f.note('Synthetic capture from ' + source, {meta:{source}});
    enrolled.push(note.id);
    if (source !== 'ios') triggered.push(note.id);
    f.note('Save only', {meta:{source}, task_capture:undefined});
    f.note('Derived transcript', {meta:{source, text_layer:'derived_transcript'}});
  }
  assert.deepEqual(builtIn.all(f.user).map(row => row.record_id).sort(), enrolled.sort());
  assert.deepEqual(custom.all(f.user, task.id).map(row => row.record_id).sort(), triggered.sort());
  for(const id of enrolled){
    f.store.updateRecord(f.user,id,{expected_version:1,text:'Changed #tag'},randomUUID(),{interactive:true});
  }
  assert.deepEqual(custom.all(f.user,task.id),[]);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM proactive_notes WHERE pending>0').get().n,0);
  for(const id of enrolled)f.store.deleteRecord(f.user,id,{expected_version:2},randomUUID());
  assert.deepEqual(custom.all(f.user,task.id),[]);
  assert.deepEqual(builtIn.all(f.user),[]);
  assert.equal(f.calls.length, 0);
});

function voiceFixture(f){
  const id=randomUUID();
  f.store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(id,f.user,createHash('sha256').update(id).digest('hex'),
    'private-name.wav','audio/wav',64,'/synthetic/voice.wav',new Date().toISOString());
  const transcript={provider:'doubao',derived:true,original_asset_id:id};
  const meta={source:'web',text_layer:'derived_transcript',transcript};
  const audio={kind:'audio',assets:[id],meta};
  return {id,audio,meta,transcript};
}

test('an opted-in voice note gets the ordinary quiet decision, with a small provenance hint and no original media',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const {audio}=voiceFixture(f);
  const note=f.note('SYNTHETIC_SPOKEN_WORDS',audio);
  await f.check();
  assert.equal(f.calls.length,1);
  const input=JSON.parse(f.rows()[0].input);
  assert.equal(input.task_trigger,'proactive.note');
  assert.deepEqual(input.sources.map(s=>[s.record_id,s.coordinate,s.version]),[[note.id,'derived_transcript',1]]);
  const request=JSON.stringify(f.calls[0]);
  assert.equal(request.split('SYNTHETIC_SPOKEN_WORDS').length,2);
  assert.match(request,/Speech recognition may have misheard some words/);
  assert.doesNotMatch(request,/private-name.wav|synthetic\/voice.wav/);
  assert.deepEqual(f.messages(),[]);
  f.store.updateRecord(f.user,note.id,{expected_version:1,text:'Corrected words'},randomUUID(),{interactive:true});
  f.replies.push(send);
  await f.check();
  assert.equal(f.calls.length,1);
  assert.equal(f.messages().length,0);
});

test('a typed caption and spoken text stay separately quotable in one new-note decision',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const {audio,transcript}=voiceFixture(f);
  f.note('Written detail',{...audio,meta:{source:'macos',transcript:{...transcript,text:'Spoken detail'}}});
  f.replies.push({...send,sources:[2]});
  await f.check();
  assert.equal(f.calls.length,1);
  assert.deepEqual(JSON.parse(f.rows()[0].input).sources.map(s=>[s.coordinate,s.quote]),
    [['original_text','Written detail'],['derived_transcript','Spoken detail']]);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].coordinate,'derived_transcript');
});

test('the initial pending recording releases one decision after ASR, even after service reconstruction',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const {audio,id}=voiceFixture(f);
  const note=f.note('',{...audio,meta:{source:'ios'}});
  await f.check();assert.equal(f.calls.length,0);
  const jobs=f.app.voiceJobs;
  jobs.recognize=async()=>({text:'SYNTHETIC_FILE_TRANSCRIPT',provider:'doubao',derived:true});
  const {job}=jobs.submit(f.user,note.id,{expected_version:1,asset_id:id},'synthetic-job');
  const prior=f.store.proactive;
  f.store.proactive=new ProactiveMode(f.store,prior.runs,prior.wake);
  await jobs.run();
  assert.equal(jobs.get(f.user,note.id).job.status,'complete');
  await f.check();
  assert.equal(f.calls.length,1);
  assert.equal(JSON.parse(f.rows()[0].input).sources[0].version,2);
  assert.match(JSON.stringify(f.calls),/SYNTHETIC_FILE_TRANSCRIPT/);
  assert.equal(jobs.submit(f.user,note.id,{expected_version:1,asset_id:id},'synthetic-job').job.id,job.id);
  await f.check();assert.equal(f.calls.length,1);
});

test('voice review respects save only, imported or unattached words, chat, paused capture and a separate reply',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const {audio,meta,transcript,id}=voiceFixture(f);
  f.note('OMIT',{...audio,task_capture:undefined});
  f.note('OMIT',{...audio,meta:{...meta,source:'flomo'}});
  f.note('OMIT',{...audio,meta:{...meta,conversation_attachment:true}});
  f.note('OMIT',{...audio,meta:{...meta,transcript:{...transcript,original_asset_id:randomUUID()}}});
  f.store.createRecord(f.user,{...audio,text:'OMIT',task_capture:'new'},randomUUID());
  const waiting=f.note('',{...audio,meta:{source:'ios'}});
  f.set({...mode(),enabled:false});f.set(mode());
  f.store.saveRecordTranscript(f.user,waiting.id,1,{text:'OMIT',derived:true,provider:'doubao'},id,'late');
  f.note('Separate feedback',{...audio,task_capture:'digest'});
  f.replies.push(send);await f.check();
  assert.equal(f.calls.length,1);
  assert.doesNotMatch(JSON.stringify(f.calls),/OMIT/);
  assert.equal(f.messages().length,0);
});

test('a failed job or revoked consent cannot reactivate review on a later explicit transcription',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const record=()=>{
    const {id,audio}=voiceFixture(f);
    const note=f.note('',{...audio,meta:{source:'web'}});
    return text=>f.store.saveRecordTranscript(f.user,note.id,1,
      {text,derived:true,provider:'doubao'},id,randomUUID());
  };
  const {id,audio}=voiceFixture(f);
  const failed=f.note('',{...audio,meta:{source:'ios'}});
  const jobs=f.app.voiceJobs;
  jobs.recognize=async()=>{throw Error('Synthetic failure');};
  jobs.submit(f.user,failed.id,{expected_version:1,asset_id:id},randomUUID());
  await jobs.run();
  assert.equal(jobs.get(f.user,failed.id).job.status,'failed');
  f.store.saveRecordTranscript(f.user,failed.id,1,{text:'OMIT_RETRY',derived:true,provider:'doubao'},id,randomUUID());
  const revoked=record();
  f.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false,disclosure_version:f.store.privacy.disclosure().version});
  grantSyntheticProcessing(f.app,f.user);
  revoked('OMIT_REVOKED');
  record()('SYNTHETIC_FIRST_TRANSCRIPTION');
  await f.check();
  assert.equal(f.calls.length,1);
  assert.match(JSON.stringify(f.calls),/SYNTHETIC_FIRST_TRANSCRIPTION/);
  assert.doesNotMatch(JSON.stringify(f.calls),/OMIT_/);
});
