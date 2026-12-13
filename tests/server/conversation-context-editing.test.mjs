import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t, fetchImpl){
 const dir=mkdtempSync(join(tmpdir(),'tormie-context-'));
 const app=createApplication({config:{...configuration({TORMIE_DATA_DIR:dir}),...(fetchImpl?{ai:{enabled:true,key:"synthetic",model:"synthetic",base_url:"https://synthetic.invalid",timeout_ms:10000,input_budget:24000}}:{})},fetchImpl});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();rmSync(dir,{recursive:true,force:true});});
 const owner=app.store.createUser('owner@example.invalid','synthetic-password').id;
 const peer=app.store.createUser('peer@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,owner);
 const token=app.store.issueSession(owner).token;
 async function request(path,method='GET',body,auth=token,key=randomUUID(),extraHeaders={}){
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{...extraHeaders,Authorization:'Bearer '+auth,'Content-Type':'application/json','Idempotency-Key':key},body:body && JSON.stringify(body)});
  return {status:r.status,...await r.json()};
 }
 return {app,owner,peer,token,request};
}

function record(f,text){
 const r=f.app.store.createRecord(f.owner,{text},randomUUID());
 return {record_id:r.id,version:r.version,coordinate:'original_text'};
}
const noAI={request_ai:false,text:'Synthetic human question'};
const asserted=(result,status)=>{assert.equal(result.status,status,JSON.stringify(result));return result;};

test('exact context replacements preserve the anchor, versioned exclusions, ownership and frozen receipts',async t=>{
 const f=await fixture(t),{request,app,owner,peer,token}=f;
 const anchor=record(f,'anchor'),extra=record(f,'extra');
 const card=asserted(await request('/messages','POST',{...noAI,card_context:anchor,sources:[extra]}),201).conversation;
 const path='/conversations/'+card.id+'/context';
 const initial=asserted(await request(path),200).context;
 assert.deepEqual(initial.anchor,anchor);assert.equal(initial.revision,1);
 assert.equal(initial.sources[0].record_id,extra.record_id);assert.deepEqual(initial.excluded_sources,[]);
 assert.equal((await request('/config')).capabilities.conversation_context_management,true);
 const primary=app.store.primaryConversation(owner);
 const edit={expected_revision:1,sources:[],excluded_conversations:[primary.id]};
 const readOnly=app.store.issueSession(owner,{kind:'api',scopes:['messages:read','records:read','space:read']}).token;
 assert.equal((await request(path,'GET',null,readOnly)).status,200);
 assert.equal((await request(path,'GET',null,app.store.issueSession(owner,{kind:'api',scopes:['messages:read']}).token)).status,403);
 assert.equal((await request(path,'GET',null,app.store.issueSession(owner,{kind:'api',scopes:['messages:read','records:read']}).token)).status,403);
 assert.equal((await request(path,'PATCH',edit,readOnly)).status,403);
 assert.equal((await request(path,'PATCH',edit,app.store.issueSession(peer).token)).status,404);
 assert.equal((await request(path,'PATCH',{...edit,excluded_conversations:[app.store.primaryConversation(peer).id]})).status,404);
 assert.equal((await request(path,'PATCH',{...edit,anchor:null})).status,400);
 const accepted={...noAI,conversation_id:card.id,context_revision:1,request_ai:true};
 const originalSend=asserted(await request('/messages','POST',accepted,token,'frozen'),201);
 const removed=asserted(await request(path,'PATCH',edit,token,'remove'),200).context;
 assert.deepEqual(asserted(await request('/messages','POST',accepted,token,'frozen'),201),originalSend);
 assert.deepEqual(removed.excluded_sources,[extra]);assert.deepEqual(removed.anchor,anchor);
 assert.equal((await request(path,'PATCH',edit)).status,409);
 assert.equal((await request('/messages','POST',{...noAI,conversation_id:card.id,context_revision:1})).status,409);
 assert.equal((await request('/messages','POST',{...noAI,conversation_id:card.id,sources:[extra]})).status,409);
 const third=asserted(await request(path,'PATCH',{expected_revision:2,sources:[extra]}),200).context;
 assert.deepEqual(third.excluded_sources,[]);assert.deepEqual(third.excluded_conversations,[primary.id]);
 assert.deepEqual((await request(path,'PATCH',edit,token,'remove')).context,removed);
 assert.equal((await request(path,'PATCH',{...edit,sources:[extra]},token,'remove')).status,409);
 const sent=asserted(await request('/messages','POST',{...noAI,conversation_id:card.id,context_revision:3}),201);
 assert.equal(sent.conversation.context_revision,3);
 assert.deepEqual(sent.message.sources.map(s=>s.record_id),[anchor.record_id,extra.record_id]);
 assert.equal(app.store.db.prepare('SELECT count(*) n FROM runs').get().n,1);
});

function saveSpace(f,changes){
 const previous=f.app.agents.spaces.get(f.owner);
 return f.app.agents.spaces.save(f.owner,{...previous,...changes,expected_version:previous.version},randomUUID());
}
test('updated instructions change the card default on successful send only, and Memory-only versions reuse it',async t=>{
 const f=await fixture(t),anchor=record(f,'frozen');
 const send=(version,overrides={},key)=>f.request('/messages','POST',{...noAI,card_context:{...anchor,...(version!==undefined?{space_version:version}:{})},...overrides},f.token,key);
 const inspect=async id=>asserted(await f.request('/conversations/'+id+'/context'),200).context;
 const first=asserted(await send(undefined,{},'original'),201).conversation;
 assert.equal((await inspect(first.id)).space_version,0);
 saveSpace(f,{prompt:'Saved settings'});
 assert.equal((await inspect(first.id)).configuration_changed,true);
 assert.equal((await send(1,{text:''})).status,400);
 assert.equal((await send()).conversation.id,first.id);
 const secondSend=asserted(await send(1,{},'material'),201);
 const second=secondSend.conversation;
 assert.notEqual(second.id,first.id);assert.equal((await send()).conversation.id,second.id);
 assert.equal((await send(undefined,{},'original')).conversation.id,first.id);
 saveSpace(f,{memory:[{id:randomUUID(),enabled:true,title:'New',text:'Current Memory'}]});
 const current=await inspect(second.id);
 assert.equal(current.space_version,1);assert.equal(current.latest_space_version,2);assert.equal(current.configuration_changed,false);
 assert.equal((await send(2)).conversation.id,second.id);
 assert.equal(asserted(await send(1),201).conversation.id,second.id);
 const lookup=asserted(await f.request('/conversations/card-context?'+new URLSearchParams({...anchor,space_version:1})),200);
 assert.equal(lookup.context.space_version,1);assert.equal(lookup.latest_space_version,2);
 const third=asserted(await f.request('/messages','POST',{...noAI,card_context:{...record(f,'different card'),space_version:1}}),201).conversation;
 assert.equal((await inspect(third.id)).space_version,2);
 saveSpace(f,{prompt:'Different material settings'});
 assert.deepEqual(asserted(await send(1,{},'material'),201),secondSend);
 assert.equal((await send(1)).status,409);
 assert.equal((await send(0)).status,409);
 assert.equal((await inspect(f.app.store.primaryConversation(f.owner).id)).space_version,null);
});

const response=text=>new Response(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}]}),{headers:{'content-type':'application/json'}});
async function terminal(f,id){
 for(let i=0;i<500;i++){
  const run=f.app.runs.get(f.owner,id);
  if(['failed','complete'].includes(run.status))return run;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 throw Error('Run did not finish.');
}
test('actual provider context uses saved instructions, current Memory and eligible indirect evidence',async t=>{
 const calls=[];
 const f=await fixture(t,async(_url,options)=>{calls.push(JSON.parse(options.body));return response('SYNTHETIC_ANSWER_'+calls.length);});
 const anchor=record(f,'ANCHOR'),extra=record(f,'EXCLUDED_ORIGINAL');
 const item={id:randomUUID(),text:'EXCLUDED_MEMORY',enabled:true,sources:[extra]};
 saveSpace(f,{prompt:'FIRST_INSTRUCTIONS',memory:[item]});
 const first=asserted(await f.request('/messages','POST',{text:'FIRST_MESSAGE',card_context:anchor,sources:[extra]}),201);
 assert.equal((await terminal(f,first.run.id)).status,'complete');
 const path='/conversations/'+first.conversation.id+'/context';
 saveSpace(f,{prompt:'LATEST_INSTRUCTIONS',memory:[item,{id:randomUUID(),text:'ADDED_MEMORY',enabled:true}]});
 const send=()=>f.request('/messages','POST',{text:'continue',conversation_id:first.conversation.id});
 const indirect=record(f,'INDIRECT_HISTORY_SOURCE');
 const oneOff=asserted(await f.request('/messages','POST',{...noAI,sources:[indirect],conversation_id:first.conversation.id}),201);
 const second=asserted(await send(),201);const done=await terminal(f,second.run.id);
 assert.equal(done.status,'complete');assert.ok(done.history_sources.some(ref=>ref.record_id===indirect.record_id));
 const page=await f.request('/messages?conversation_id='+first.conversation.id);
 assert.deepEqual(page.messages.find(m=>m.id===done.message_id).history_sources,done.history_sources);
 assert.match(JSON.stringify(calls.at(-1)),/FIRST_INSTRUCTIONS/);assert.match(JSON.stringify(calls.at(-1)),/ADDED_MEMORY/);
 assert.doesNotMatch(JSON.stringify(calls.at(-1)),/LATEST_INSTRUCTIONS/);
 asserted(await f.request(path,'PATCH',{expected_revision:1,sources:[]}),200);
 for(let i=0;i<25;i++)f.app.store.insertMessage(f.owner,{conversation_id:first.conversation.id,text:'padding '+i});
 const third=asserted(await send(),201);assert.equal((await terminal(f,third.run.id)).status,'complete');
 assert.doesNotMatch(JSON.stringify(calls.at(-1)),/EXCLUDED_ORIGINAL|EXCLUDED_MEMORY|SYNTHETIC_ANSWER_[12]|FIRST_MESSAGE/);
 assert.match(JSON.stringify(calls.at(-1)),/ADDED_MEMORY/);
 assert.equal((await f.request('/messages?conversation_id='+first.conversation.id)).messages.find(m=>m.id===oneOff.message.id).sources.length,3);
});

test('an edit or Memory correction during provider execution suppresses stale publication with one dispatch',async t=>{
 let release,started;let count=0;
 const f=await fixture(t,async()=>{count++;started();await new Promise(r=>release=r);return response('STALE');});
 const anchor=record(f,'Anchor');
 const item={id:randomUUID(),text:'OLD_MEMORY',enabled:true};saveSpace(f,{memory:[item]});
 let card;
 for(const change of ['edit','memory']){
  const dispatched=new Promise(r=>started=r);
  const result=asserted(await f.request('/messages','POST',{text:'Wait',...(card?{conversation_id:card.id}:{card_context:anchor})}),201);
  card=result.conversation;await dispatched;
  if(change==='edit')asserted(await f.request('/conversations/'+card.id+'/context','PATCH',{expected_revision:1,sources:[record(f,'changed')]}),200);
  else saveSpace(f,{memory:[{...item,text:'CORRECTED'}]});
  release();
  const failed=await terminal(f,result.run.id);assert.equal(failed.status,'failed');assert.equal(failed.attempt,1);assert.equal(failed.message_id,null);
 }
 assert.equal(count,2);
 assert.equal(f.app.store.listMessages(f.owner,{conversation_id:card.id}).messages.filter(m=>m.role==='assistant').length,0);
});

test('passive exact-card lookup finds archived defaults beyond the first page and never admits a send',async t=>{
 const f=await fixture(t),anchor=record(f,'unused');
 const path='/conversations/card-context?'+new URLSearchParams(anchor);
 const counts=()=>['conversations','conversation_contexts','messages','runs','changes','receipts'].map(table=>f.app.store.db.prepare('SELECT count(*) n FROM '+table).get().n);
 const start=counts();
 const empty=asserted(await f.request(path),200);
 assert.equal(empty.conversation,null);assert.equal(empty.context,null);assert.deepEqual(counts(),start);
 const card=(await f.request('/messages','POST',{...noAI,card_context:anchor})).conversation;
 const other=record(f,'Other note');
 asserted(await f.request('/messages','POST',{...noAI,card_context:other}),201);
 assert.notEqual((await f.request('/conversations?view=workspace&limit=1')).conversations[0].id,card.id);
 assert.equal((await f.request(path)).conversation.id,card.id);
 asserted(await f.request('/conversations/'+card.id,'PATCH',{archived:true}),200);
 saveSpace(f,{prompt:'New settings'});
 const before=counts();
 const saved=asserted(await f.request(path),200);
 assert.equal(saved.conversation.id,card.id);assert.ok(saved.conversation.archived_at);assert.equal(saved.context.space_version,0);
 const missing=asserted(await f.request(path+'&space_version=1'),200);
 assert.equal(missing.context,null);assert.equal(missing.conversation,null);assert.equal(missing.latest_space_version,1);
 assert.equal((await f.request(path,'GET',null,f.app.store.issueSession(f.peer).token)).status,404);
 assert.equal((await f.request(path)).conversation.id,card.id);assert.deepEqual(counts(),before);
});

test('new source-free topics pin instructions while corrected, removed and newly added Memory follow admission',async t=>{
 const calls=[];
 const f=await fixture(t,async(_url,options)=>{calls.push(JSON.parse(options.body));return response('synthetic reply');});
 const memory={id:randomUUID(),text:'PREVIOUS_MEMORY',enabled:true};
 saveSpace(f,{prompt:'TOPIC_INSTRUCTIONS',memory:[memory]});
 const topic=asserted(await f.request('/conversations','POST',{kind:'topic',space_version:1}),201).conversation;
 saveSpace(f,{prompt:'NEW_INSTRUCTIONS',memory:[{...memory,text:'CORRECTED_MEMORY'}]});
 const edit=asserted(await f.request('/conversations/'+topic.id+'/context','PATCH',{sources:[record(f,'Added source')],expected_revision:1}),200);
 assert.equal(edit.context.space_version,1);assert.equal(edit.context.configuration_changed,true);
 const send=async id=>{
  const admitted=asserted(await f.request('/messages','POST',{conversation_id:id,text:'Ask'}),201);
  const finished=await terminal(f,admitted.run.id);assert.equal(finished.status,'complete');return finished;
 };
 const first=await send(topic.id);let body=JSON.stringify(calls.at(-1));
 assert.match(body,/CORRECTED_MEMORY/);assert.match(body,/TOPIC_INSTRUCTIONS/);assert.doesNotMatch(body,/PREVIOUS_MEMORY|NEW_INSTRUCTIONS/);
 assert.equal(first.memory_manifest[0].item_id,memory.id);assert.equal(first.space_version,1);assert.equal(first.memory_space_version,2);
 saveSpace(f,{memory:[]});
 const later=await send(topic.id);assert.deepEqual(later.memory_manifest,[]);assert.doesNotMatch(JSON.stringify(calls.at(-1)),/CORRECTED_MEMORY|synthetic reply/);
 assert.equal((await f.request('/conversations','POST',{kind:'topic',space_version:1})).status,409);
 const updated=asserted(await f.request('/conversations','POST',{kind:'topic',space_version:2}),201).conversation;
 assert.equal((await f.request('/conversations/'+updated.id+'/context')).context.space_version,3);
 assert.notEqual(updated.id,topic.id);assert.equal((await f.request('/messages?conversation_id='+updated.id)).messages.length,0);
 await send(updated.id);assert.match(JSON.stringify(calls.at(-1)),/NEW_INSTRUCTIONS/);
 const daily=f.app.store.primaryConversation(f.owner);
 await send(daily.id);assert.match(JSON.stringify(calls.at(-1)),/NEW_INSTRUCTIONS/);
});

test('source limits reject the whole edit without losing the oldest exclusions',async t=>{
 const f=await fixture(t),anchor=record(f,'Anchor');
 const refs=Array.from({length:101},(_,i)=>record(f,'source '+i));
 const card=(await f.request('/messages','POST',{...noAI,card_context:anchor})).conversation;
 const path='/conversations/'+card.id+'/context';
 const patch=(revision,sources,extra={})=>f.request(path,'PATCH',{expected_revision:revision,sources,...extra});
 assert.equal((await patch(1,refs.slice(0,20))).status,400);
 assert.equal((await patch(1,[anchor])).status,400);
 assert.equal((await patch(1,[],{excluded_conversations:Array(41).fill(card.id)})).status,400);
 let revision=1;
 for(let i=0;i<101;i+=19)asserted(await patch(revision++,refs.slice(i,i+19)),200);
 assert.equal((await patch(revision,[])).error.code,'context_exclusion_limit');
 const preserved=(await f.request(path)).context;
 assert.equal(preserved.revision,revision);assert.equal(preserved.excluded_sources.length,95);assert.equal(preserved.sources.length,6);
 const fixed=asserted(await patch(revision,[refs[0]]),200).context;
 assert.equal(fixed.excluded_sources.length,100);assert.ok(fixed.excluded_sources.every(ref=>ref.record_id!==refs[0].record_id));
});

test('context frozen in the pending run fails before the provider sees a changed selection',async t=>{
 const f=await fixture(t);const {app,owner}=f;
 let calls=0;
 const anchor=record(f,'pending anchor'),extra=record(f,'pending extra');
 const first=asserted(await f.request('/messages','POST',{...noAI,card_context:anchor,sources:[extra]}),201);
 app.runs.fetch=async()=>{calls++;return response('unexpected');};
 Object.assign(app.runs.config.ai,{enabled:true,key:'synthetic',model:'synthetic',base_url:'https://synthetic.invalid'});
 grantSyntheticProcessing(app,owner);
 const run=app.runs.insert(owner,{kind:'conversation',message_id:first.message.id,sources:first.message.sources});
 const input=JSON.parse(app.runs.owned(owner,run.id).input);
 assert.equal(input.context_revision,1);assert.deepEqual(input.context_anchor,anchor);
 assert.equal(input.selected_sources[0].record_id,extra.record_id);assert.deepEqual(input.excluded_sources,[]);
 asserted(await f.request('/conversations/'+first.conversation.id+'/context','PATCH',{expected_revision:1,sources:[]}),200);
 app.runs.wake();
 const failed=await terminal(f,run.id);
 assert.equal(failed.error.code,'context_revision_conflict');assert.equal(failed.error.retryable,false);assert.equal(calls,0);
});

test('conversation tool results and their prior answers respect subsequent source and conversation exclusions',async t=>{
 const f=await fixture(t);const {app,owner}=f;
 const recordA=record(f,'REMOVED_SOURCE');
 const makeTopic=async(sources=[])=>asserted(await f.request('/conversations','POST',{kind:'topic',sources,title:'Fixture'}),201).conversation;
 const current=await makeTopic([recordA]),sourced=await makeTopic([recordA]),unrelated=await makeTopic();
 const send=async(c,text)=>asserted(await f.request('/messages','POST',{...noAI,conversation_id:c.id,text}),201).message;
 const fromSource=await send(sourced,'REMOVED_SOURCE_MESSAGE');
 const other=await send(unrelated,'REMOVED_CONVERSATION_MESSAGE');
 const read='tormie_conversations_read';
 app.conversationTools.save(owner,'tormie',{expected_generation:0,enabled:true,tools:[read],auto_approved_tools:[read]},'grant');
 const session=app.store.issueSession(owner),{sha}=await import('../../server/store.mjs');
 Object.assign(app.runs.config.ai,{model:'synthetic',base_url:'https://synthetic.invalid',key:'synthetic',enabled:true});
 grantSyntheticProcessing(app,owner);
 async function run(message,answer){
  const calls=[['search_tools',{query:read}],[read,{conversation_id:sourced.id}],[read,{conversation_id:unrelated.id}]];
  const bodies=[];
  app.runs.fetch=async(_,options)=>{
   bodies.push(JSON.parse(options.body));
   const next=calls.shift();
   return next?Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:randomUUID(),type:'function',function:{name:next[0],arguments:JSON.stringify(next[1])}}]}}]}):response(answer);
  };
  const run=app.runs.insert(owner,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
  app.runs.wake();const done=await terminal(f,run.id);assert.equal(done.status,'complete',JSON.stringify(done.error));
  return {bodies,done};
 }
 const first=await run(await send(current,'Read synthetic discussions'),'DERIVED_TOOL_OUTPUT');
 assert.ok(first.done.conversation_sources.some(ref=>ref.message_id===fromSource.id));
 assert.ok(first.done.conversation_sources.some(ref=>ref.message_id===other.id));
 const path='/conversations/'+current.id+'/context';
 asserted(await f.request(path,'PATCH',{expected_revision:1,sources:[],excluded_conversations:[unrelated.id]}),200);
 const next=await run(await send(current,'Read again'),'safe');
 assert.doesNotMatch(JSON.stringify(next.bodies),/REMOVED_SOURCE|REMOVED_CONVERSATION_MESSAGE|DERIVED_TOOL_OUTPUT/);
 assert.ok(!next.done.conversation_sources.some(ref=>ref.message_id===other.id||ref.message_id===fromSource.id));
 const raw=await f.request('/messages?conversation_id='+current.id);
 assert.equal(raw.messages.find(message=>message.id===first.done.message_id).text,'DERIVED_TOOL_OUTPUT');
});

test('old associations migrate atomically with byte-identical raw originals, conversations, receipts and runs',async t=>{
 const {Store}=await import('../../server/store.mjs');
 const {AgentModule}=await import('../../server/agents.mjs');
 const directory=mkdtempSync(join(tmpdir(),'tormie-existing-context-'));
 let store=new Store(directory);
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 const owner=store.createUser('old-context@example.invalid','synthetic-password').id;
 const daily=store.primaryConversation(owner);
 const note=store.createRecord(owner,{text:'synthetic original'},'old-original');
 const id=randomUUID(),stamp=new Date().toISOString();
 store.db.prepare('INSERT INTO conversations VALUES(?,?,?,?,0)').run(id,owner,'Original title',stamp);
 store.db.exec(`CREATE TABLE agent_conversations(user_id TEXT NOT NULL,agent_id TEXT NOT NULL,conversation_id TEXT NOT NULL UNIQUE,PRIMARY KEY(user_id,agent_id,conversation_id));
  CREATE TABLE conversation_contexts(conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),user_id TEXT NOT NULL,agent_id TEXT NOT NULL,
  kind TEXT NOT NULL,record_id TEXT,version INTEGER,coordinate TEXT,sources TEXT,archived_at TEXT,UNIQUE(user_id,agent_id,kind,record_id,version,coordinate))`);
 store.db.prepare('INSERT INTO agent_conversations VALUES(?,?,?)').run(owner,'tormie',id);
 store.db.prepare('INSERT INTO conversation_contexts VALUES(?,?,?,?,?,?,?,?,?)').run(id,owner,'tormie','card',note.id,1,'original_text',null,stamp);
 const original=store.createMessage(owner,{conversation_id:id,text:'original human message'},'old-message');
 store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
  .run(randomUUID(),owner,id,'{"legacy":"preserve"}',original.id,stamp,stamp);
 const rawTables=['records','revisions','conversations','messages','runs','receipts','agent_conversations','changes'];
 const raw=()=>rawTables.map(name=>store.db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
 const previous=store.db.prepare('SELECT * FROM conversation_contexts').all(),before=raw();
 // Failure after the copy/drop forces SQLite to roll back the complete table replacement.
 store.db.exec('CREATE INDEX context_default_anchor ON records(user_id)');
 store.close();store=new Store(directory);
 assert.throws(()=>new AgentModule(store),/index context_default_anchor already exists/);
 assert.deepEqual(store.db.prepare('SELECT * FROM conversation_contexts').all(),previous);
 assert.deepEqual(raw(),before);
 store.db.exec('DROP INDEX context_default_anchor');
 const module=new AgentModule(store),ref={record_id:note.id,version:1};
 const lookup=module.contexts.lookupCard(owner,'tormie',ref).conversation;
 assert.equal(lookup.id,id);assert.equal(lookup.archived_at,stamp);
 const settings=module.contexts.settings(owner,lookup);
 assert.equal(settings.space_version,null);assert.equal(settings.configuration_changed,false);
 assert.equal(module.contexts.lookupCard(owner,'tormie',{...ref,space_version:0}).conversation,null);
 assert.equal(store.primaryConversation(owner).id,daily.id);assert.deepEqual(raw(),before);
 assert.equal(store.createMessage(owner,{conversation_id:id,text:'original human message'},'old-message').id,original.id);
 assert.deepEqual(raw(),before);
 store.close();store=new Store(directory);new AgentModule(store);
 assert.deepEqual(raw(),before);
});

test('tool-derived records are inspectable separately and trimmed historical material contributes no evidence',async t=>{
 const f=await fixture(t),{app,owner}=f;
 const records=Array.from({length:12},(_,i)=>record(f,'SOURCE_'+i));
 const topic=app.agents.contexts.topic(owner,'tormie',{title:'Budget'});
 for(let i=0;i<records.length;i++)app.store.insertMessage(owner,{conversation_id:topic.id,text:'preceding turn '+i+' '+('x'.repeat(550)),sources:[records[i]]});
 const m=app.store.insertMessage(owner,{conversation_id:topic.id,text:'latest'});
 const r=app.runs.insert(owner,{kind:'conversation',message_id:m.id});
 const row=app.runs.owned(owner,r.id),input=JSON.parse(row.input);
 app.runs.config.ai.input_budget=3200;
 const compiled=app.runs.context(row,input);
 assert.doesNotMatch(JSON.stringify(compiled.messages),/preceding turn 0 |SOURCE_0"/);
 assert.ok(!input.history_sources.some(s=>s.record_id===records[0].record_id));
 const other=app.agents.contexts.topic(owner,'tormie',{title:'Specific discussion'});
 const target=app.store.insertMessage(owner,{conversation_id:other.id,text:'From another discussion',sources:[records[0]]});
 const tool='tormie_conversations_read';
 app.runs.admitConversationResult(row,input,app.conversationTools.execute(owner,tool,{conversation_id:other.id,message_id:target.id}),tool);
 assert.ok(input.history_sources.some(s=>s.record_id===records[0].record_id));
 assert.ok(input.conversation_sources.some(s=>s.message_id===target.id));
 assert.deepEqual(input.memory_sources,[]);
});

test('conversation search cannot reintroduce an excluded first-turn source through the auto-generated card title',async t=>{
 const f=await fixture(t),anchor=record(f,'Anchor'),extra=record(f,'Additional source');
 const card=asserted(await f.request('/messages','POST',{...noAI,text:'SENSITIVE_SYNTHETIC_FIRST_TURN',card_context:anchor,sources:[extra]}),201).conversation;
 const saved=f.app.conversationTools.execute(f.owner,'tormie_conversations_search',{query:'SENSITIVE_SYNTHETIC_FIRST_TURN'}).matches.find(m=>m.title_hash);
 const citation={location:'account',conversation_id:card.id,title_hash:saved.title_hash};
 const context=asserted(await f.request('/conversations/'+card.id+'/context','PATCH',{expected_revision:1,sources:[]}),200).context;
 assert.throws(()=>f.app.conversationTools.evidence.validate(f.owner,[citation],undefined,context),e=>e.code==='conversation_evidence_changed');
 const search=f.app.conversationTools.execute(f.owner,'tormie_conversations_search',{query:'SENSITIVE_SYNTHETIC_FIRST_TURN'},{context});
 assert.deepEqual(search.matches,[]);
 assert.equal((await f.request('/messages?conversation_id='+card.id)).conversation.title,'SENSITIVE_SYNTHETIC_FIRST_TURN');
});

async function waitingCollection(t,removeBeforeSend=false){
 let argumentsForSave;const bodies=[];
 const name='tormie_collection_save';
 const f=await fixture(t,async(_url,options)=>{
  bodies.push(JSON.parse(options.body));
  const step=bodies.length;
  if(step>2)return response('Fresh synthetic answer');
  const call=step===1?['search_tools',{query:name}]:[name,argumentsForSave];
  return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:randomUUID(),type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}}]});
 });
 const ref=record(f,'Synthetic reviewed source');
 const topic=asserted(await f.request('/conversations','POST',{kind:'topic',sources:[ref]}),201).conversation;
 const path='/conversations/'+topic.id+'/context';
 const remove=()=>f.request(path,'PATCH',{expected_revision:1,sources:[]});
 if(removeBeforeSend)asserted(await remove(),200);
 argumentsForSave={title:'Reviewed collection',reviewed:true,draft:{refs:[ref]},expected_revision:0};
 f.app.cardTools.save(f.owner,'tormie',{expected_generation:0,enabled:true,tools:[name],allow_collection_save:true,scope:{kind:'library'}},randomUUID());
 const sent=asserted(await f.request('/messages','POST',{text:'Review these records',conversation_id:topic.id},f.token,randomUUID(),{'x-tormie-chat-tools':'1'}),201);
 let pending;
 for(let i=0;i<500;i++){
  pending=f.app.runs.get(f.owner,sent.run.id);
  if(pending.status==='awaiting_approval')break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.equal(pending.status,'awaiting_approval',JSON.stringify(pending.error));
 const requestID=pending.tool_requests[0].id;
 const decide=(key=randomUUID())=>f.request('/runs/'+pending.id+'/tools/'+requestID+'/decision','POST',{approved:true},f.token,key);
 const outcomes=()=>[
  'SELECT count(*) n FROM card_collections WHERE user_id=?',
  'SELECT count(*) n FROM card_collection_revisions WHERE user_id=?',
  "SELECT count(*) n FROM changes WHERE user_id=? AND entity='collection'",
  "SELECT count(*) n FROM receipts WHERE user_id=? AND route='card:collection:save'"
 ].map(sql=>f.app.store.db.prepare(sql).get(f.owner).n);
 return {f,topic,remove,decide,pending,bodies,outcomes};
}

test('stale approval terminalizes the run and releases the conversation for a fresh send',async t=>{
 const {f,topic,remove,decide,pending,bodies,outcomes}=await waitingCollection(t);
 asserted(await remove(),200);
 const decision=asserted(await decide('stale-decision'),200).run;
 assert.equal(decision.status,'failed');assert.equal(decision.error.code,'context_revision_conflict');
 assert.equal(decision.error.retryable,false);assert.equal(decision.tool_requests[0].status,'cancelled');
 assert.deepEqual((await decide('stale-decision')).run,decision);
 assert.equal(f.app.runs.get(f.owner,pending.id).message_id,null);
 assert.equal(bodies.length,2);assert.deepEqual(outcomes(),[0,0,0,0]);
 const next=asserted(await f.request('/messages','POST',{conversation_id:topic.id,text:'Fresh question'}),201);
 assert.equal((await terminal(f,next.run.id)).status,'complete');assert.equal(bodies.length,3);
});

test('an approved collection cannot write excluded references or create an operation receipt',async t=>{
 const {f,decide,pending,bodies,outcomes}=await waitingCollection(t,true);
 asserted(await decide(),200);
 const finished=await terminal(f,pending.id);
 assert.deepEqual(outcomes(),[0,0,0,0]);assert.equal(bodies.length,2);
 const events=f.app.store.sync(f.owner,'0',100).changes.filter(c=>c.entity==='run'&&c.id===pending.id);
 assert.ok(events.every(e=>!e.data.tool_requests.some(r=>r.status==='dispatching')));
 assert.equal(finished.status,'failed');assert.equal(finished.error.code,'context_evidence_excluded');
 assert.equal(finished.tool_requests[0].status,'failed');assert.equal(finished.tool_requests[0].result,undefined);
});

test('a committed collection remains a confirmed operation when a later check withholds model evidence',async t=>{
 const {f,topic,decide,pending,bodies,outcomes}=await waitingCollection(t);
 const executor=f.app.cardTools.executor,real=executor.execute.bind(executor);
 executor.execute=(...args)=>{
  const result=real(...args);
  f.app.store.receipt(f.owner,'fixture:edit',randomUUID(),{},()=>f.app.agents.contexts.replace(f.owner,topic,{expected_revision:1,sources:[]}));
  return result;
 };
 asserted(await decide(),200);
 const finished=await terminal(f,pending.id);
 assert.deepEqual(outcomes(),[1,1,1,1]);assert.equal(bodies.length,2);
 assert.equal(finished.status,'failed');assert.equal(finished.error.code,'context_revision_conflict');
 assert.equal(finished.tool_requests[0].status,'complete');
 assert.equal(finished.tool_requests[0].evidence_withheld,true);assert.equal(finished.tool_requests[0].result,undefined);
});

test('restricted sync redacts inherited Space record evidence on message and run changes with an empty Memory manifest',async t=>{
 const f=await fixture(t,async()=>response('Synthetic answer'));
 const ref=record(f,'Space-dependent synthetic source');
 saveSpace(f,{prompt:'Answer concisely',memory:[]});
 const initial=asserted(await f.request('/messages','POST',{text:'Read this',sources:[ref]}),201);
 assert.equal((await terminal(f,initial.run.id)).status,'complete');
 const follow=asserted(await f.request('/messages','POST',{text:'Continue',conversation_id:initial.conversation.id}),201);
 const result=await terminal(f,follow.run.id);
 assert.equal(result.status,'complete');assert.deepEqual(result.memory_manifest,[]);
 assert.ok(result.history_sources.some(s=>s.record_id===ref.record_id));
 const cursor='/sync?cursor=0&limit=100';
 const narrow=f.app.store.issueSession(f.owner,{kind:'api',scopes:['messages:read','records:read']}).token;
 async function check(){
  const restricted=asserted(await f.request(cursor,'GET',null,narrow),200);
  for(const [entity,id] of [['message',result.message_id],['run',result.id]]){
   const change=restricted.changes.findLast(c=>c.entity===entity && c.id===id);
   assert.deepEqual(change.data.history_sources,[],entity);assert.equal(change.data.history_sources_redacted,true);
  }
 }
 await check();
 // Queued sync events from earlier builds lack the run projection flag.
 f.app.store.db.prepare("UPDATE changes SET data=json_remove(data,'$.context_requires_space') WHERE entity='run' AND id=?").run(result.id);
 await check();
});

test('a fresh Send releases a stale unreviewed approval even if the owner never opens its decision',async t=>{
 const {f,topic,remove,pending,bodies,outcomes}=await waitingCollection(t);
 asserted(await remove(),200);
 const next=asserted(await f.request('/messages','POST',{conversation_id:topic.id,text:'Fresh question'}),201);
 assert.equal((await terminal(f,next.run.id)).status,'complete');
 assert.equal(f.app.runs.get(f.owner,pending.id).error.code,'context_revision_conflict');
 assert.equal(bodies.length,3);assert.deepEqual(outcomes(),[0,0,0,0]);
});

test('an interrupted collection with a durable receipt stays confirmed on cancellation and recovery',async t=>{
 const {f,decide,pending,bodies,outcomes}=await waitingCollection(t);
 const executor=f.app.cardTools.executor,real=executor.execute.bind(executor);
 let beforePublication;
 executor.execute=(...args)=>{
  const result=real(...args);
  beforePublication=f.app.runs.owned(f.owner,pending.id);
  f.app.runs.cancel(f.owner,pending.id);
  return result;
 };
 asserted(await decide(),200);
 for(let i=0;i<500&&!beforePublication;i++)await new Promise(resolve=>setTimeout(resolve,10));
 const cancelled=f.app.runs.get(f.owner,pending.id);
 assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.tool_requests[0].status,'complete');assert.equal(cancelled.tool_requests[0].evidence_withheld,true);
 // Reopen the exact persisted in-flight state that existed just after commit.
 await f.app.runs.close();
 f.app.store.db.prepare('UPDATE runs SET input=?,status=?,lease=? WHERE id=?').run(beforePublication.input,beforePublication.status,beforePublication.lease,pending.id);
 const {RunService}=await import('../../server/runs.mjs');
 const recovered=new RunService({store:f.app.store,agents:f.app.agents,cardTools:f.app.cardTools,config:f.app.config,fetchImpl:async()=>assert.fail('No repeated dispatch')});
 try{
  recovered.start();
  const done=recovered.get(f.owner,pending.id);
  assert.equal(done.status,'failed');assert.equal(done.error.code,'tool_evidence_withheld');
  assert.equal(done.tool_requests[0].status,'complete');assert.equal(done.tool_requests[0].result,undefined);
 }finally{await recovered.close();}
 assert.deepEqual(outcomes(),[1,1,1,1]);assert.equal(bodies.length,2);
});

test('interactive result inspection resolves only admitted historical Memory under owned source and space grants',async t=>{
 const f=await fixture(t),ref=record(f,'Memory source'),id=randomUUID();
 const space=saveSpace(f,{memory:[{id,title:'Earlier',text:'Before correction',enabled:true,sources:[ref]},{id:randomUUID(),title:'Other',text:'Never admitted',enabled:true}]});
 const {memoryRevision}=await import('../../server/conversation-evidence.mjs');
 const m=f.app.store.insertMessage(f.owner,{text:'Synthetic answer'},'assistant');
 const input={agent_id:'tormie',space_version:0,memory_space_version:space.version,memory_manifest:[{agent_id:'tormie',item_id:id,revision:memoryRevision(space.memory[0])}]};
 const stamp=new Date().toISOString();
 f.app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(randomUUID(),f.owner,m.conversation_id,JSON.stringify(input),m.id,stamp,stamp);
 saveSpace(f,{memory:[{...space.memory[0],text:'Current correction'}]});
 const path='/messages/'+m.id+'/memory';
 const read=await f.request(path);
 assert.equal(read.status,200);assert.deepEqual(read.items.map(i=>i.text),['Before correction']);
 for(const scopes of [['messages:read'],['messages:read','space:read'],['messages:read','records:read']]){
  const auth=f.app.store.issueSession(f.owner,{kind:'api',scopes}).token;
  assert.equal((await f.request(path,'GET',null,auth)).status,403);
 }
 assert.equal((await f.request(path,'GET',null,f.app.store.issueSession(f.peer).token)).status,404);
});

test('two unbound drafts may converge only when the guarded first send confirms the selected scope',async t=>{
 const calls=[];
 const f=await fixture(t,async(url,opts)=>{calls.push(JSON.parse(opts.body));return response('OK');});
 const anchor=record(f,'Anchor'),extra=record(f,'Only device B chose this note');
 const send=(sources,guard,text,ask=false)=>f.request('/messages','POST',{text,card_context:{...anchor,...(guard?{match_initial_sources:true}:{})},sources,request_ai:ask});
 const prior=await f.request('/conversations/card-context?'+new URLSearchParams(anchor));
 assert.equal(prior.conversation,null);
 const first=asserted(await send([extra],true,'B'),201);
 const count=()=>f.app.store.db.prepare('SELECT count(*) n FROM messages WHERE user_id=?').get(f.owner).n;
 const before=count();
 assert.equal((await send([],true,'A',true)).status,409);
 assert.equal(count(),before);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM runs').get().n,0);
 assert.deepEqual(calls,[]);
 assert.equal(asserted(await send([extra],true,'Equivalent B'),201).conversation.id,first.conversation.id);
 assert.equal(asserted(await send([],false,'Legacy'),201).conversation.id,first.conversation.id);
});

test('Memory edits fence DSH sessions, preserve cited wording and update the live workspace once',async t=>{
 const f=await fixture(t),ref=record(f,'Synthetic original'),id=randomUUID(),other=randomUUID();
 const {memoryAvailable,memoryRevision}=await import('../../server/conversation-evidence.mjs');
 const {DshSessions}=await import('../../server/dsh-sessions.mjs');
 const {agents,store,workspace}=f.app;
 const space=saveSpace(f,{memory:[{id,title:'Time',text:'Before correction',enabled:true,sources:[ref]},
  {id:other,text:'Unrelated memory',enabled:true}]});
 const path='/agents/tormie/space/memory/'+id;
 const cited={agent_id:'tormie',memory_space_version:space.version,memory_manifest:[
  {agent_id:'tormie',item_id:id,revision:memoryRevision(space.memory[0])}]};
 const live=()=>workspace.resolvedState(f.owner,'tormie');
 const original=live();
 const state=saveSpace(f,{prompt:'An unrelated instruction edit'});
 const sessions=new DshSessions(store.db);
 const row={user_id:f.owner,conversation_id:store.primaryConversation(f.owner).id};
 const start=()=>sessions.open(row,{},'synthetic',null,()=>({}));
 const stale=start();
 const first=await f.request(path);
 assert.equal(first.status,200);
 assert.equal(first.version,state.version);
 assert.deepEqual(first.history.map(x=>x.version),[space.version]);
 assert.equal(first.current.revision,cited.memory_manifest[0].revision);
 assert.equal(JSON.stringify(first).includes('Unrelated memory'),false);
 const api=store.issueSession(f.owner,{kind:'api',scopes:['space:read','records:read','messages:read']}).token;
 assert.equal((await f.request(path,'GET',null,api)).status,403);
 assert.equal((await f.request(path,'GET',null,store.issueSession(f.peer).token)).status,404);
 const body={action:'correct',expected_version:first.version,expected_revision:first.current.revision,text:'After correction'};
 assert.equal((await f.request(path,'PATCH',body,api)).status,403);
 assert.equal((await f.request(path,'PATCH',{...body,expected_revision:'wrong'})).status,409);
 assert.equal((await f.request(path,'PATCH',{...body,sources:[]})).status,400);
 sessions.check(stale);
 const key=randomUUID(),edit=()=>f.request(path,'PATCH',body,f.token,key);
 const saved=await edit();
 assert.equal(saved.status,200);
 assert.deepEqual(await edit(),saved);
 assert.equal((await f.request(path,'PATCH',body)).status,409);
 assert.throws(()=>sessions.check(stale),{code:'context_revision_conflict'});
 assert.equal(memoryAvailable(agents.spaces,f.owner,cited.memory_manifest),false);
 assert.equal(agents.spaces.historicalMemory(f.owner,cited)[0].text,'Before correction');
 const corrected=await f.request(path);
 assert.equal(corrected.current.text,'After correction');
 assert.deepEqual(corrected.current.sources,first.current.sources);
 assert.equal(live().revision,original.revision+1);
 assert.deepEqual(agents.spaces.forRun(f.owner,saved.version).memory.map(m=>m.id),[id,other]);
 const next=start();
 const forget={action:'forget',expected_version:saved.version,expected_revision:corrected.current.revision};
 const forgotten=await f.request(path,'PATCH',forget);
 assert.equal(forgotten.status,200);
 assert.throws(()=>sessions.check(next),{code:'context_revision_conflict'});
 const last=await f.request(path);
 assert.equal(last.current,null);
 assert.deepEqual(last.history.map(h=>h.item?.text),[undefined,'After correction','Before correction']);
 assert.deepEqual(agents.spaces.forRun(f.owner,saved.version).memory.map(m=>m.id),[other]);
 assert.equal(agents.spaces.historicalMemory(f.owner,cited)[0].text,'Before correction');
 const head=live();
 const doc=workspace.document(f.owner,'tormie','MEMORY.md',head.paths['MEMORY.md']);
 assert.deepEqual(doc.entries.map(item=>item.id),[other]);
 assert.equal(store.validateSources(f.owner,[ref])[0].source_hash,first.current.sources[0].source_hash);
});
