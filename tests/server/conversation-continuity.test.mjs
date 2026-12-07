import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {Store,sha} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {AgentCollaboration} from '../../server/agent-collaboration.mjs';
import {RunService} from '../../server/runs.mjs';
import {RemoteAgentChat} from '../../server/remote-agent-chat.mjs';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-continuity-')),store=new Store(directory);
 const user=store.createUser('continuity@synthetic.invalid','synthetic-password').id;
 const peer=store.createUser('other@synthetic.invalid','synthetic-password').id;
 const agents=new AgentModule(store),runs=new RunService({store,agents,config:{ai:{enabled:true,key:'synthetic',base_url:'http://127.0.0.1:9',model:'synthetic'}}});
 const hosts=new AgentCollaboration({store,agents,runs}),chat=new RemoteAgentChat({store,agents,hosts,runs});hosts.remoteChat=chat;
 t.after(()=>{chat.close();hosts.close();runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,peer,agents,runs,hosts,chat};
}

test('explicit shared conversation admits owned responders while retaining legacy histories and account boundaries',t=>{
 const f=fixture(t),one=f.agents.create(f.user,{name:'One'},'one'),two=f.agents.create(f.user,{name:'Two'},'two');
 const legacy=f.agents.conversation(f.user,one.id);
 f.store.createMessage(f.user,{conversation_id:legacy.id,text:'Keep this original legacy conversation.'},'old');
 const shared=f.agents.sharedConversation(f.user);
 assert.equal(shared.id,f.store.primaryConversation(f.user).id);
 assert.equal(f.agents.conversation(f.user,one.id,shared.id).id,shared.id);
 assert.equal(f.agents.conversation(f.user,two.id,shared.id).id,shared.id);
 assert.equal(f.agents.conversation(f.user,one.id).id,legacy.id);
 assert.equal(f.store.listMessages(f.user,{conversation_id:legacy.id}).messages.length,1);
 assert.equal(f.store.listMessages(f.user,{conversation_id:shared.id}).messages.length,0);
 assert.throws(()=>f.agents.conversation(f.peer,'tormie',shared.id),e=>e.status===404);
 assert.throws(()=>f.agents.conversation(f.user,randomUUID(),shared.id),e=>e.status===404);
 assert.throws(()=>f.agents.conversation(f.user,two.id,legacy.id),e=>e.code==='agent_conversation_mismatch');
});

test('a completed shared turn retains its frozen responder name after another Agent is selected or renamed',t=>{
 const f=fixture(t),one=f.agents.create(f.user,{name:'Original responder'},'one'),two=f.agents.create(f.user,{name:'Second responder'},'two');
 const conversation=f.agents.sharedConversation(f.user);
 const original=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'A synthetic question.'},'message');
 const run=f.runs.insert(f.user,{kind:'conversation',agent_id:one.id,message_id:original.id,conversation_id:conversation.id});
 f.agents.conversation(f.user,two.id,conversation.id);
 const space=f.agents.spaces.get(f.user,one.id);
 f.agents.spaces.save(f.user,{...space,profile:{...space.profile,name:'Renamed later'},expected_version:space.version},'rename',one.id);
 const lease=randomUUID();f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(lease,run.id);
 const row=f.runs.owned(f.user,run.id);f.runs.complete(row,JSON.parse(row.input),'An answer by the original responder.',{});
 const answer=f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.find(x=>x.role==='assistant');
 assert.equal(answer.agent_id,one.id);assert.equal(answer.agent_name,'Original responder');
 assert.equal(f.runs.get(f.user,run.id).agent_id,one.id);
 assert.equal(f.runs.get(f.user,run.id).agent_name,'Original responder');
 assert.equal(f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.length,2);
});

test('a confirmed remote answer enters the next cloud responders causal context',t=>{
 const f=fixture(t),session=sha(f.store.issueSession(f.user).token),host=randomUUID(),local=randomUUID();
 f.hosts.registerHost(f.user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Pi',kind:'pi',revision:1,enabled:true,ready:true,busy:false}]});
 const pi=f.chat.list(f.user)[0],conversation=f.agents.sharedConversation(f.user);
 f.chat.send(f.user,session,{agent_id:pi.id,conversation_id:conversation.id,text:'First question',sources:[]});
 const task=f.chat.claim(f.user,session,host).task;
 f.chat.complete(f.user,session,host,task.id,{lease_id:task.lease_id,status:'complete',text:'Remember this confirmed Pi result.'});
 const next=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'Continue the same discussion with Tormie.'},'next');
 const run=f.runs.insert(f.user,{kind:'conversation',conversation_id:conversation.id,message_id:next.id});
 const row=f.runs.owned(f.user,run.id),context=f.runs.context(row,JSON.parse(row.input));
 assert.match(JSON.stringify(context.messages),/Remember this confirmed Pi result/);
 assert.match(JSON.stringify(context.messages),/Pi/);
});

test('shared greetings publish only after the complete reply passes grounding',t=>{
 const f=fixture(t),conversation=f.agents.sharedConversation(f.user);
 for(const [index,text,allowed]of [[1,'Hi! I’m here.',true],[2,'Hi! You always work best late at night.',false]]){
  const message=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'hi'},'greeting-'+index);
  const run=f.runs.insert(f.user,{kind:'conversation',message_id:message.id,conversation_id:conversation.id});
  f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(randomUUID(),run.id);
  const row=f.runs.owned(f.user,run.id),input=JSON.parse(row.input);
  f.runs.progress(row,input,'Hi!',{});
  assert.equal(f.runs.get(f.user,run.id).partial_text,'');
  f.runs.progress(row,input,text,{});
  assert.equal(f.runs.get(f.user,run.id).partial_text,'');
  f.runs.complete(row,input,text,{});
  const completed=f.runs.get(f.user,run.id);
  assert.equal(completed.status,'complete');
  assert.equal(completed.grounding.state,'unavailable');
  assert.equal(completed.partial_text===text,allowed);
  assert.equal(completed.grounding.response_basis==='brief_acknowledgement',allowed);
  const answer=f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.find(item=>item.id===completed.message_id);
  assert.deepEqual(answer.sources,[]);
 }
});

test('retry preserves the exact user turn after equal-sequence scheduled replies fill the recent page',t=>{
 const f=fixture(t),conversation=f.agents.sharedConversation(f.user);
 const original=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'SYNTHETIC_EXACT_RETRY_PROMPT'},'retry-with-schedules');
 const first=f.runs.insert(f.user,{kind:'conversation',message_id:original.id,conversation_id:conversation.id});
 f.runs.cancel(f.user,first.id);
 for(let index=0;index<21;index++){
  const scheduled=f.runs.insert(f.user,{kind:'scheduled',conversation_id:conversation.id,task_id:randomUUID(),
   task_title:'Synthetic scheduled activity',task_prompt:'Provide a brief synthetic reminder.'});
  f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(randomUUID(),scheduled.id);
  const row=f.runs.owned(f.user,scheduled.id);
  f.runs.complete(row,JSON.parse(row.input),`Scheduled response ${index}.`,{});
 }
 const retry=f.runs.retry(f.user,first.id);
 const row=f.runs.owned(f.user,retry.id);
 const context=f.runs.context(row,JSON.parse(row.input));
 assert.deepEqual(context.messages.at(-1),{role:'user',content:'SYNTHETIC_EXACT_RETRY_PROMPT'});
 assert.ok(!context.optional_messages.includes(context.messages.at(-1)));
});

test('shared admission keeps later remote or cloud sends from overtaking an existing turn',t=>{
 const f=fixture(t),session=sha(f.store.issueSession(f.user).token),host=randomUUID(),local=randomUUID();
 f.hosts.registerHost(f.user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Pi',kind:'pi',revision:1,enabled:true,ready:true,busy:false}]});
 const pi=f.chat.list(f.user)[0],conversation=f.agents.sharedConversation(f.user);
 const one=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'Earlier cloud question.'},'first');
 const first=f.runs.insert(f.user,{kind:'conversation',message_id:one.id,conversation_id:conversation.id});
 const count=f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.length;
 assert.throws(()=>f.chat.send(f.user,session,{agent_id:pi.id,conversation_id:conversation.id,text:'Later Mac question.',sources:[]}),e=>e.code==='conversation_busy');
 assert.equal(f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.length,count);
 f.runs.cancel(f.user,first.id);
 const sent=f.chat.send(f.user,session,{agent_id:pi.id,conversation_id:conversation.id,text:'Now admit the Mac turn.',sources:[]});
 assert.throws(()=>f.store.receipt(f.user,'synthetic-cloud-admission','later',{},()=>{const later=f.store.insertMessage(f.user,{conversation_id:conversation.id,text:'Keep this draft until idle.'});return f.runs.insert(f.user,{kind:'conversation',message_id:later.id,conversation_id:conversation.id});}),e=>e.code==='conversation_busy');
 assert.equal(f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.length,count+1);
 assert.equal(f.chat.claim(f.user,session,host).task.id,JSON.parse(f.runs.owned(f.user,sent.run.id).input).remote_task_id);
});

test('opt-in admission saves a quick follow-up before the earlier reply completes', t => {
 const f = fixture(t), conversation = f.agents.sharedConversation(f.user);
 const send = (text, key, accept_while_replying = false) => f.store.receipt(f.user, 'direct-chat-test', key, {text}, () => {
  const message = f.store.insertMessage(f.user, {conversation_id: conversation.id, text});
  const run = f.runs.insert(f.user, {kind:'conversation', conversation_id: conversation.id, message_id: message.id, accept_while_replying});
  return {message, run};
 });
 const first = send('Synthetic first turn.', 'first');
 assert.throws(() => send('Synthetic old client turn.', 'old'), {code:'conversation_busy'});
 const second = send('Synthetic immediate follow-up.', 'follow-up', true);
 assert.equal(first.run.status, 'pending');
 assert.equal(second.run.status, 'pending');
 assert.notEqual(first.message.id, second.message.id);
 assert.deepEqual(send('Synthetic immediate follow-up.', 'follow-up', true), second);
 assert.equal(f.store.listMessages(f.user, {conversation_id: conversation.id}).messages.length, 2);
});

test('rapid cloud and Mac turns run in admission order and refresh only causal history',async t=>{
 const f=fixture(t),session=sha(f.store.issueSession(f.user).token),host=randomUUID(),local=randomUUID();
 f.hosts.registerHost(f.user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Pi',kind:'pi',revision:1,enabled:true,ready:true,busy:false}]});
 const pi=f.chat.list(f.user)[0],conversation=f.agents.sharedConversation(f.user),note=f.store.createRecord(f.user,{text:'Synthetic selected source.'},'source');
 const first=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'Earlier cloud question.'},'first');
 const cloud=f.runs.insert(f.user,{kind:'conversation',message_id:first.id,conversation_id:conversation.id,sources:[{record_id:note.id,version:1}]});
 const sendMac=text=>f.chat.send(f.user,session,{agent_id:pi.id,conversation_id:conversation.id,text,sources:[]},undefined,{acceptWhileReplying:true});
 const macFirst=sendMac('The first queued Pi question.');
 const macSecond=sendMac('The second Pi question must not leak backward.');
 const macID=id=>JSON.parse(f.runs.owned(f.user,id).input).remote_task_id;
 // A clock correction must not reorder already admitted messages.
 f.store.db.prepare("UPDATE remote_chat_tasks SET created_at='2000-01-01' WHERE id=?").run(macID(macSecond.run.id));
 const future=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'A still later message must not leak backward.'},'future');
 const cloudLater=f.runs.insert(f.user,{kind:'conversation',message_id:future.id,conversation_id:conversation.id,accept_while_replying:true});
 assert.equal(f.chat.claim(f.user,session,host).task,null);
 let started,release;const gate=new Promise(resolve=>{release=resolve;});
 f.runs.execute=async row=>{started=row.id;await gate;};
 f.runs.start();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(started,cloud.id,'a later waiting Mac turn cannot deadlock the earlier cloud worker');
 const row=f.runs.owned(f.user,cloud.id);f.runs.complete(row,JSON.parse(row.input),'The earlier confirmed cloud result.',{});release();
 await new Promise(resolve=>setImmediate(resolve));
 const task=f.chat.claim(f.user,session,host).task;
 assert.equal(task?.id,macID(macFirst.run.id));
 assert.ok(task.history.some(x=>x.role==='assistant'&&x.text==='The earlier confirmed cloud result.'));
 assert.equal(JSON.stringify(task.history).includes('must not leak backward'),false);
 assert.ok(task.history.some(x=>x.sources?.some(ref=>ref.record_id===note.id&&ref.version===1)));
 f.chat.complete(f.user,session,host,task.id,{lease_id:task.lease_id,status:'complete',text:'First Mac result.'});
 const next=f.chat.claim(f.user,session,host).task;
 assert.equal(next?.id,macID(macSecond.run.id));
 assert.ok(next.history.some(x=>x.role==='assistant'&&x.text==='First Mac result.'));
 f.chat.complete(f.user,session,host,next.id,{lease_id:next.lease_id,status:'complete',text:'Second Mac result.'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(started,cloudLater.id,'the cloud worker wakes when the last earlier Mac turn completes');
 f.runs.cancel(f.user,cloudLater.id);
});

test('remote responders use one admitted conversation and receive previous reply attribution',t=>{
 const f=fixture(t),session=sha(f.store.issueSession(f.user).token),host=randomUUID(),local=randomUUID();
 f.hosts.registerHost(f.user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false}]});
 const codex=f.chat.list(f.user)[0],shared=f.agents.sharedConversation(f.user);
 const first=f.chat.send(f.user,session,{agent_id:codex.id,conversation_id:shared.id,text:'First synthetic question',sources:[]});
 const task=f.chat.claim(f.user,session,host).task;
 f.chat.complete(f.user,session,host,task.id,{lease_id:task.lease_id,status:'complete',text:'First confirmed Codex reply.'});
 const answer=f.store.listMessages(f.user,{conversation_id:shared.id}).messages.find(x=>x.role==='assistant');
 assert.equal(first.message.conversation_id,shared.id);assert.equal(answer.agent_id,codex.id);assert.equal(answer.agent_name,'Codex');
 f.chat.send(f.user,session,{agent_id:codex.id,conversation_id:shared.id,text:'Continue the same history',sources:[]});
 const next=f.chat.claim(f.user,session,host).task;
 assert.ok(next.history.some(x=>x.role==='assistant'&&x.agent_id===codex.id&&x.agent_name==='Codex'));
});

test('shared conversation HTTP endpoint is authenticated and advertises compatible routing',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-continuity-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+server.address().port;
 const user=app.store.createUser('shared-http@synthetic.invalid','synthetic-password'),token=app.store.issueSession(user.id).token;
 const request=path=>fetch(origin+'/api/v1'+path,{headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id}});
 assert.equal((await fetch(origin+'/api/v1/conversation')).status,401);
 assert.equal((await (await request('/config')).json()).capabilities.shared_agent_conversation,true);
 const response=await request('/conversation');assert.equal(response.status,200);
 const {conversation}=await response.json();assert.equal(conversation.user_id,user.id);
 assert.equal((await (await request('/conversation')).json()).conversation.id,conversation.id);
});

test('shared replies with no note evidence publish an explicit source-access outcome',t=>{
 const f=fixture(t),conversation=f.agents.sharedConversation(f.user);
 const message=f.store.createMessage(f.user,{conversation_id:conversation.id,text:'What do my notes say about focus?'},'question');
 const run=f.runs.insert(f.user,{kind:'conversation',message_id:message.id,conversation_id:conversation.id});
 f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(randomUUID(),run.id);
 const row=f.runs.owned(f.user,run.id);f.runs.complete(row,JSON.parse(row.input),'Your notes say you always focus at midnight.',{});
 const answer=f.store.listMessages(f.user,{conversation_id:conversation.id}).messages.find(x=>x.role==='assistant');
 assert.equal(answer.text.includes('always focus at midnight'),false);
 assert.equal(f.runs.get(f.user,run.id).grounding.state,'unavailable');
});

test('a retry preserves the original turn and exact versions even when a cancelled completion arrives late',t=>{
 const {store,user,peer,runs,agents}=fixture(t);
 const record=store.createRecord(user,{text:'Frozen source'},'retry-source');
 const conversation=agents.sharedConversation(user);
 const original=store.createMessage(user,{conversation_id:conversation.id,text:'Compare this.',sources:[{record_id:record.id,version:1}]},'retry-message');
 const first=runs.insert(user,{kind:'conversation',conversation_id:conversation.id,message_id:original.id});
 store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(randomUUID(),first.id);
 const old=runs.owned(user,first.id),oldInput=JSON.parse(old.input);
 runs.cancel(user,first.id);
 store.updateRecord(user,record.id,{expected_version:1,text:'Newer version'},'retry-edit');
 assert.throws(()=>runs.retry(peer,first.id),error=>error.status===404);
 const second=runs.retry(user,first.id);
 assert.equal(second.conversation_id,conversation.id);
 assert.equal(second.retry_of,first.id);
 assert.equal(second.trigger_message_id,original.id);
 assert.equal(JSON.parse(runs.owned(user,second.id).input).sources[0].version,1);
 runs.cancel(user,second.id);
 assert.equal(runs.retry(user,first.id).id,second.id);
 runs.complete(old,oldInput,'Late result that must not publish.',{});
 assert.equal(runs.get(user,second.id).status,'cancelled');
 assert.equal(store.listMessages(user,{conversation_id:conversation.id}).messages.length,1);
});

test('cancelled runs with a previously accepted delegation cannot create another attempt',t=>{
 const {store,user,runs}=fixture(t);
 const original=store.createMessage(user,{text:'Synthetic delegated work.'},'run-with-delegation');
 const run=runs.insert(user,{kind:'conversation',message_id:original.id});
 const input=JSON.parse(runs.owned(user,run.id).input);
 input.tool_state={requests:[{id:randomUUID(),status:'cancelled',delegation_id:randomUUID()}]};
 store.db.prepare("UPDATE runs SET status='cancelled',input=? WHERE id=?").run(JSON.stringify(input),run.id);
 assert.equal(runs.get(user,run.id).can_retry,false);
 assert.throws(()=>runs.retry(user,run.id),error=>error.code==='run_retry_unavailable');
});
