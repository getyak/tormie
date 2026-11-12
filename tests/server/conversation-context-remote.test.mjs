import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store,sha} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {AgentCollaboration} from '../../server/agent-collaboration.mjs';
import {RunService} from '../../server/runs.mjs';
import {RemoteAgentChat} from '../../server/remote-agent-chat.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-context-remote-')),store=new Store(directory);
 const user=store.createUser('context-remote@synthetic.invalid','synthetic-password').id;
 const agents=new AgentModule(store),runs=new RunService({store,agents,config:{ai:{}}});
 const hosts=new AgentCollaboration({store,agents,runs}),chat=new RemoteAgentChat({store,agents,hosts,runs});hosts.remoteChat=chat;
 const session=sha(store.issueSession(user).token),host=randomUUID(),local=randomUUID();
 hosts.registerHost(user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Pi',kind:'pi',revision:1,enabled:true,ready:true,busy:false}]});
 const agent=chat.list(user)[0],conversation=agents.sharedConversation(user);
 t.after(async()=>{chat.close();hosts.close();await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,agents,runs,hosts,chat,session,host,agent,conversation};
}
function send(f,extra={}){return f.chat.send(f.user,f.session,{agent_id:f.agent.id,conversation_id:f.conversation.id,text:'Synthetic follow-up',sources:[],...extra});}
function context(f){return f.agents.contexts.get(f.user,f.conversation.id);}

for(const inspected of [false,true])test(`remote admission and claim preserve a separate inspected citation manifest: inspected=${inspected}`,t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Synthetic citation history.'},'citation-source');
 const sources=f.store.validateSources(f.user,[{record_id:note.id,version:1,quote:note.text}]);
 const first=f.store.insertMessage(f.user,{conversation_id:f.conversation.id,text:'Look at this history.'},'user');
 const reply=f.store.insertMessage(f.user,{conversation_id:f.conversation.id,text:'A retained synthetic answer.',sources},'assistant');
 const sequence=Number(f.store.db.prepare('SELECT rowid AS seq FROM messages WHERE id=?').get(first.id).seq),stamp=new Date().toISOString();
 const input={agent_id:'tormie',message_sequence:sequence,sources:[],context_sources:[],memory_manifest:[],card_record_sources:sources,note_grounding:true,tool_state:{requests:[{connection_id:'tormie_cards',status:'complete',tool:inspected?'tormie_notes_read':'tormie_notes_search',result:inspected?{ref:sources[0],text:note.text}:{items:[{ref:sources[0],preview:note.text}]}}]}};
 f.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(randomUUID(),f.user,f.conversation.id,JSON.stringify(input),reply.id,stamp,stamp);
 const sent=send(f,{context_revision:1}),before=JSON.parse(f.runs.owned(f.user,sent.run.id).input),expected=inspected?[note.id]:[];
 assert.deepEqual(before.citation_context_sources.map(ref=>ref.record_id),expected);
 const task=f.chat.claim(f.user,f.session,f.host).task;assert.ok(task);
 assert.deepEqual(task.history.find(message=>message.role==='assistant').citation_sources.map(ref=>ref.record_id),expected);
 assert.deepEqual(JSON.parse(f.runs.owned(f.user,sent.run.id).input).citation_context_sources.map(ref=>ref.record_id),expected);
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'A new remote answer.'});
 const published=f.store.listMessages(f.user,{conversation_id:f.conversation.id}).messages.at(-1);
 assert.deepEqual(published.citation_sources,[],'history receipts cannot exceed the published message source manifest');
});

test('remote admission checks the reviewed context revision before saving a human message',t=>{
 const f=fixture(t);f.agents.contexts.replace(f.user,context(f),{expected_revision:1,sources:[]});
 assert.throws(()=>send(f,{context_revision:1}),e=>e.code==='context_revision_conflict');
 assert.equal(f.store.listMessages(f.user,{conversation_id:f.conversation.id}).messages.length,0);
});

test('remote card sends attach their mandatory exact source and freeze context before claim',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Synthetic card anchor'},'anchor');
 const card=f.agents.contexts.card(f.user,f.agent.id,{record_id:note.id,version:1});
 const sent=send(f,{conversation_id:card.id,context_revision:1});
 assert.equal(sent.message.sources[0]?.record_id,note.id);
 const input=JSON.parse(f.runs.owned(f.user,sent.run.id).input);assert.equal(input.context_revision,1);
 f.agents.contexts.replace(f.user,f.agents.contexts.get(f.user,card.id),{expected_revision:1,sources:[]});
 assert.equal(f.chat.claim(f.user,f.session,f.host).task,null);
 assert.equal(f.runs.get(f.user,sent.run.id).status,'failed');
});

test('remote history cannot reintroduce words from an excluded exact source',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'PRIVATE_EXCLUDED_NOTE'},'note');
 f.agents.contexts.replace(f.user,context(f),{expected_revision:1,sources:[{record_id:note.id,version:1}]});
 f.store.createMessage(f.user,{conversation_id:f.conversation.id,text:'EXCLUDED_HISTORY_WORDS',sources:[{record_id:note.id,version:1}]},'historical-message');
 f.agents.contexts.replace(f.user,context(f),{expected_revision:2,sources:[]});
 send(f,{context_revision:3});const task=f.chat.claim(f.user,f.session,f.host).task;
 assert.ok(task);assert.doesNotMatch(JSON.stringify(task.history),/EXCLUDED_HISTORY_WORDS|PRIVATE_EXCLUDED_NOTE/);
 assert.equal(f.store.listMessages(f.user,{conversation_id:f.conversation.id}).messages[0].text,'EXCLUDED_HISTORY_WORDS');
});

test('a context edit during remote execution withholds its later reply',t=>{
 const f=fixture(t),sent=send(f,{context_revision:1}),task=f.chat.claim(f.user,f.session,f.host).task;
 f.agents.contexts.replace(f.user,context(f),{expected_revision:1,sources:[]});
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'STALE_REMOTE_REPLY'});
 assert.equal(f.runs.get(f.user,sent.run.id).status,'failed');
 assert.equal(f.store.listMessages(f.user,{conversation_id:f.conversation.id}).messages.some(row=>row.text==='STALE_REMOTE_REPLY'),false);
});

test('a remote typed reply preserves the exact target separately from the human original',t=>{
 const f=fixture(t),quoted=f.store.createMessage(f.user,{conversation_id:f.conversation.id,text:'Synthetic quoted words'},'quoted');
 const sent=send(f,{reply_to_message_id:quoted.id});
 assert.equal(sent.message.text,'Synthetic follow-up');assert.equal(sent.message.reply_to_message_id,quoted.id);
 const input=JSON.parse(f.runs.owned(f.user,sent.run.id).input);assert.equal(input.reply_to_message_id,quoted.id);
});

test('remote continuation retains inherited Memory provenance and withholds a reply after correction',t=>{
 const f=fixture(t),note=f.store.createRecord(f.user,{text:'Synthetic supporting note'},'supporting-note');
 const memory={id:randomUUID(),title:'Synthetic preference',text:'REMOVABLE_MEMORY_WORDS',enabled:true,sources:[]};
 const space=f.agents.spaces.get(f.user);f.agents.spaces.save(f.user,{...space,expected_version:space.version,memory:[memory]},'memory');
 const human=f.store.createMessage(f.user,{conversation_id:f.conversation.id,text:'A prior sourced question',sources:[{record_id:note.id,version:1}]},'prior-question');
 const run=f.runs.insert(f.user,{kind:'conversation',conversation_id:f.conversation.id,message_id:human.id,include_space:true});
 f.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run(randomUUID(),run.id);
 const row=f.runs.owned(f.user,run.id),input=JSON.parse(row.input);f.runs.context(row,input);f.runs.complete(row,input,'A prior answer using the admitted Memory.',{});
 const sent=send(f),task=f.chat.claim(f.user,f.session,f.host).task;
 const frozen=JSON.parse(f.runs.owned(f.user,sent.run.id).input);assert.ok(frozen.memory_manifest.some(ref=>ref.item_id===memory.id));
 const current=f.agents.spaces.get(f.user);f.agents.spaces.save(f.user,{...current,expected_version:current.version,memory:[]},'correct-memory');
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'STALE_MEMORY_REPLY'});
 assert.equal(f.runs.get(f.user,sent.run.id).status,'failed');
 assert.equal(f.store.listMessages(f.user,{conversation_id:f.conversation.id}).messages.some(message=>message.text==='STALE_MEMORY_REPLY'),false);
});
