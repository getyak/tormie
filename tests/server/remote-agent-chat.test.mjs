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

function fixture(t) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-remote-chat-')),store=new Store(directory);
 const user=store.createUser('remote@synthetic.invalid','synthetic-password').id,peer=store.createUser('peer@synthetic.invalid','synthetic-password').id;
 const session=sha(store.issueSession(user).token),peerSession=sha(store.issueSession(peer).token);
 const agents=new AgentModule(store);let clock=Date.now();
 const hosts=new AgentCollaboration({store,agents,now:()=>clock});
 const runs=new RunService({store,agents,config:{}});
 const chat=new RemoteAgentChat({store,agents,hosts,runs,now:()=>clock});
 hosts.remoteChat=chat;
 const host=randomUUID(),local=randomUUID();
 const register=(revision=1)=>hosts.registerHost(user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Codex',kind:'codex',revision,enabled:true,ready:true,busy:false}]});
 register();const agent=chat.list(user)[0].id;
 const send=(key='one')=>store.receipt(user,'test-send',key,{text:'Synthetic question'},()=>chat.send(user,session,{agent_id:agent,text:'Synthetic question',sources:[]}));
 t.after(()=>{chat.close();hosts.close();store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,peer,session,peerSession,agents,hosts,runs,chat,host,local,agent,register,send,advance:ms=>clock+=ms};
}
test('same-account stable contact, conversation and confirmed reply are shared once',t=>{
 const f=fixture(t);assert.equal(f.agents.resolve(f.user,f.agent).name,'Codex');
 assert.deepEqual(f.chat.list(f.peer),[]);assert.throws(()=>f.agents.resolve(f.peer,f.agent),e=>e.status===404);
 const sent=f.send();assert.equal(f.send().run.id,sent.run.id);
 const task=f.chat.claim(f.user,f.session,f.host).task;assert.equal(task.local_agent_id,f.local);assert.equal(task.transport,'chat');
 assert.equal(f.chat.claim(f.user,f.session,f.host).task,null);
 const result={lease_id:task.lease_id,status:'complete',text:'Synthetic reply'};
 f.chat.complete(f.user,f.session,f.host,task.id,result);f.chat.complete(f.user,f.session,f.host,task.id,result);
 const run=f.runs.get(f.user,sent.run.id);assert.equal(run.status,'complete');assert.equal(run.agent_id,f.agent);
 assert.equal(f.store.listMessages(f.user,{conversation_id:sent.message.conversation_id}).messages.length,2);
 const replyChanges=f.store.sync(f.user).changes.filter(change=>change.entity==='message'&&change.id===run.message_id);
 assert.equal(replyChanges.length,1);
 assert.equal(replyChanges[0].data.agent_id,f.agent);
 assert.throws(()=>f.chat.complete(f.peer,f.peerSession,f.host,task.id,result),e=>e.status===404);
 f.register(2);assert.equal(f.chat.list(f.user)[0].id,f.agent);
 assert.equal(f.agents.conversation(f.user,f.agent).id,sent.message.conversation_id);
});
test('enrolled Mac receives exact frozen workspace only under its active execution lease',t=>{
 const f=fixture(t); let revision=1;
 const workspace={current:()=>({revision,settings:{allow_offline:false}}),context:(user,agent,options)=>({
  instructions:'SYNTHETIC_PRIVATE_WORKSPACE_'+options.revision,data:'',manifest:{agent_id:agent,revision:options.revision,files:[],source_refs:[]}})};
 f.chat.workspace=f.runs.workspace=workspace;
 const sent=f.send();revision=2;
 const task=f.chat.claim(f.user,f.session,f.host).task;
 assert.equal(task.workspace_required,true);
 assert.doesNotMatch(JSON.stringify(task),/SYNTHETIC_PRIVATE_WORKSPACE/);
 const request={local_agent_id:f.local,agent_revision:1,chat_id:task.id,lease_id:task.lease_id};
 assert.throws(()=>f.chat.workspaceForHost(f.user,f.session,f.host,{...request,lease_id:randomUUID()}), e=>e.status===403);
 assert.throws(()=>f.chat.workspaceForHost(f.peer,f.peerSession,f.host,request), e=>e.status===404);
 const result=f.chat.workspaceForHost(f.user,f.session,f.host,request);
 assert.equal(result.workspace.instructions,'SYNTHETIC_PRIVATE_WORKSPACE_1');
 assert.doesNotMatch(f.runs.owned(f.user,sent.run.id).input,/SYNTHETIC_PRIVATE_WORKSPACE/);
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'Synthetic reply'});
 assert.equal(f.runs.get(f.user,sent.run.id).workspace_manifest.revision,1);
});
test('an enrolled Mac cannot publish a legacy result without loading its required workspace',t=>{
 const f=fixture(t);
 f.chat.workspace=f.runs.workspace={current:()=>({revision:1})};
 const sent=f.send(),task=f.chat.claim(f.user,f.session,f.host).task;
 assert.equal(task.workspace_required,true);
 const result={lease_id:task.lease_id,status:'complete',text:'SYNTHETIC_UNVERIFIED_REPLY'};
 assert.equal(f.chat.complete(f.user,f.session,f.host,task.id,result).status,'failed');
 assert.equal(f.chat.complete(f.user,f.session,f.host,task.id,result).status,'failed');
 assert.equal(f.runs.get(f.user,sent.run.id).error.code,'workspace_context_required');
 assert.equal(f.store.listMessages(f.user,{conversation_id:sent.message.conversation_id}).messages.length,1);
});
test('Mac workspace uses its verified lease, retains read proofs, and only proposes edits',t=>{
 const f=fixture(t),path='blogs/synthetic.md',file={path,revision:1,hash:'a'.repeat(64),content:'SYNTHETIC_WORKSPACE_BLOG'};
 const proposals=[];
 const workspace={current:()=>({revision:1,files:[file],settings:{allow_offline:false}}),context:(user,agent)=>({
  instructions:'',data:'',manifest:{agent_id:agent,revision:1,files:[],source_refs:[]}}),snapshot:()=>({revision:1,files:[file]}),
  propose:(user,agent,actor,proposal,key)=>{proposals.push({user,agent,actor,proposal,key});return {id:randomUUID(),status:'pending'};}};
 f.chat.workspace=f.runs.workspace=workspace;
 const sent=f.send(),task=f.chat.claim(f.user,f.session,f.host).task;
 const base={local_agent_id:f.local,agent_revision:1,chat_id:task.id,lease_id:task.lease_id,local_run_id:randomUUID(),revision:1};
 const read={...base,name:'tormie_agent_workspace_file_read',arguments:{path}};
 assert.throws(()=>f.chat.workspaceToolForHost(f.user,f.session,f.host,{...read,lease_id:randomUUID()}),error=>error.status===403);
 const result=f.chat.workspaceToolForHost(f.user,f.session,f.host,read);
 assert.equal(result.result.text,'SYNTHETIC_WORKSPACE_BLOG');
 assert.doesNotMatch(f.runs.owned(f.user,sent.run.id).input,/SYNTHETIC_WORKSPACE_BLOG/);
 const proposal=f.chat.workspaceToolForHost(f.user,f.session,f.host,{...base,name:'tormie_agent_workspace_change_propose',
  arguments:{changes:[{op:'replace',path,base_hash:file.hash,content:'Proposed'}],rationale:'Asked'}});
 assert.equal(proposal.result.proposal.status,'pending');
 assert.equal(proposals[0].actor.id,'mac:'+f.agent);
 const reviewed={actor:proposals[0].actor.id,changes:proposals[0].proposal.changes};
 assert.doesNotThrow(()=>f.chat.authorizeWorkspaceProposal(f.user,f.agent,reviewed));
 assert.equal(file.content,'SYNTHETIC_WORKSPACE_BLOG');
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'Synthetic reply'});
 assert.throws(()=>f.chat.workspaceToolForHost(f.user,f.session,f.host,read),error=>error.status===403);
 f.hosts.revokeHost(f.user,f.session,f.host);
 assert.throws(()=>f.chat.authorizeWorkspaceProposal(f.user,f.agent,reviewed),error=>error.code==='workspace_proposal_origin_unavailable');
});
test('a renamed, revoked or reconnected Mac contact keeps its runtime portrait kind',t=>{
 const f=fixture(t);
 assert.equal(f.chat.list(f.user)[0].kind,'codex');
 f.hosts.heartbeatHost(f.user,f.session,f.host,{agents:[{id:f.local,name:'Reading companion',kind:'codex',revision:2,enabled:true,busy:false}]});
 assert.equal(f.chat.list(f.user)[0].name,'Reading companion');
 f.hosts.revokeHost(f.user,f.session,f.host);
 assert.deepEqual(f.chat.list(f.user).map(({id,kind,status})=>({id,kind,status})),[{id:f.agent,kind:'codex',status:'offline'}]);
 assert.equal(f.agents.resolve(f.user,f.agent).kind,'codex');
});
test('offline admission saves no message and stale queued revision does not execute',t=>{
 const f=fixture(t);f.advance(45001);assert.equal(f.chat.list(f.user)[0].status,'offline');
 assert.throws(()=>f.send(),e=>e.code==='host_offline');assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
 f.register();const sent=f.send();f.register(2);assert.equal(f.chat.claim(f.user,f.session,f.host).task,null);
 assert.equal(f.runs.get(f.user,sent.run.id).status,'failed');
});
test('stop and late results never fabricate a successful reply',t=>{
 const f=fixture(t),sent=f.send(),task=f.chat.claim(f.user,f.session,f.host).task;
 f.runs.cancel(f.user,sent.run.id);f.chat.reconcile();
 assert.deepEqual(f.chat.cancelIDs(f.user,f.host),[task.id]);
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'Late reply'});
 assert.equal(f.runs.get(f.user,sent.run.id).status,'cancelled');
 assert.equal(f.store.listMessages(f.user,{conversation_id:sent.message.conversation_id}).messages.length,1);
 assert.deepEqual(f.chat.cancelIDs(f.user,f.host),[]);
 const stored=f.store.db.prepare('SELECT result_hash FROM remote_chat_tasks WHERE id=?').get(task.id).result_hash;
 assert.match(stored,/^[a-f0-9]{64}$/);assert.equal(stored.includes('Late reply'),false);
});
test('claimed work survives service reconstruction without replay and expires uncertain',t=>{
 const f=fixture(t),sent=f.send();const task=f.chat.claim(f.user,f.session,f.host).task;
 const next=new RemoteAgentChat({store:f.store,agents:f.agents,hosts:f.hosts,runs:f.runs,now:()=>Date.now()});
 assert.equal(next.claim(f.user,f.session,f.host).task,null);next.close();
 f.advance(300001);f.chat.reconcile();assert.equal(f.runs.get(f.user,sent.run.id).status,'failed');
 assert.equal(f.runs.get(f.user,sent.run.id).error.code,'remote_outcome_uncertain');
 assert.throws(()=>f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:randomUUID(),status:'complete',text:'Wrong lease'}),e=>e.status===409);
});
test('new transport session for one installation preserves shared Agent identity',t=>{
 const f=fixture(t),installation=f.host;
 f.hosts.registerHost(f.user,f.session,{host_id:f.host,installation_id:installation,name:'Synthetic Mac',agents:[{id:f.local,name:'Pi',revision:1,enabled:true,busy:false}]});
 const id=f.chat.list(f.user)[0].id,conversation=f.agents.conversation(f.user,id).id;
 const nextHost=randomUUID(),nextSession=sha(f.store.issueSession(f.user).token);
 f.hosts.registerHost(f.user,nextSession,{host_id:nextHost,installation_id:installation,name:'Synthetic Mac',agents:[{id:f.local,name:'Pi renamed',revision:2,enabled:true,busy:false}]});
 assert.equal(f.chat.list(f.user).length,1);assert.equal(f.chat.list(f.user)[0].id,id);
 assert.equal(f.agents.conversation(f.user,id).id,conversation);
 assert.equal(f.chat.binding(f.user,id).host_id,nextHost);
});
test('explicit source excerpts exclude hidden text and media metadata; implicit full records are refused',t=>{
 const f=fixture(t);const record=f.store.createRecord(f.user,{text:'Selected excerpt. SECRET UNSHARED TAIL.'},'source');
 const send=sources=>f.store.receipt(f.user,'quoted-send',randomUUID(),sources,()=>f.chat.send(f.user,f.session,{agent_id:f.agent,text:'Explain',sources}));
 assert.throws(()=>send([{record_id:record.id,version:1}]),e=>e.code==='remote_quote_required');
 assert.throws(()=>send([{record_id:record.id,version:1,quote:record.text,purpose:'attachment'}]),e=>e.code==='remote_quote_required');
 send([{record_id:record.id,version:1,quote:'Selected excerpt.'}]);
 const task=f.chat.claim(f.user,f.session,f.host).task;
 assert.equal(task.sources[0].quote,'Selected excerpt.');assert.equal(JSON.stringify(task).includes('SECRET'),false);
 assert.deepEqual(Object.keys(task.sources[0]).sort(),['coordinate','quote','record_id','source_hash','version']);
});
test('remote tasks never enter the cloud worker and requester revocation drains the claimed slot',t=>{
 const f=fixture(t),sent=f.send(),task=f.chat.claim(f.user,f.session,f.host).task;
 f.runs.start();assert.equal(f.runs.get(f.user,sent.run.id).status,'waiting_for_agent');
 assert.throws(()=>f.runs.insert(f.user,{kind:'conversation',agent_id:f.agent,message_id:sent.message.id,conversation_id:sent.message.conversation_id}),e=>e.code==='remote_conversation_required');
 f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session);f.chat.reconcile();
 assert.equal(f.runs.get(f.user,sent.run.id).error.code,'remote_outcome_uncertain');
 assert.deepEqual(f.chat.cancelIDs(f.user,f.host),[task.id]);
});
test('queued remote chat refuses a later delegation instead of deadlocking both claimers',async t=>{
 const f=fixture(t);f.send();const id=randomUUID(),stamp=new Date().toISOString(),conversation=f.agents.conversation(f.user);
 f.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,'conversation',?,'running',?,?)").run(id,f.user,conversation.id,JSON.stringify({agent_id:'tormie',tools_authorized:true,tool_session_hash:f.session,sources:[]}),stamp,stamp);
 await assert.rejects(f.hosts.invokeTool({user:f.user,agent:'tormie',name:'tormie_agent_delegate',arguments:{target_id:'host:'+f.host+':'+f.local,prompt:'Later delegated task',sources:[]},runId:id,session_hash:f.session,key:'later',approved:true}),e=>e.code==='host_busy');
 assert.equal(f.hosts.claimTask(f.user,f.session,f.host).task,null);assert.ok(f.chat.claim(f.user,f.session,f.host).task);
});
test('same-installation rebind must drain the old execution before admitting another message',t=>{
 const f=fixture(t);f.send();const task=f.chat.claim(f.user,f.session,f.host).task;
 const nextHost=randomUUID(),nextSession=sha(f.store.issueSession(f.user).token);
 f.hosts.registerHost(f.user,nextSession,{host_id:nextHost,installation_id:f.host,name:'Synthetic Mac',agents:[{id:f.local,name:'Codex',revision:1,enabled:true,busy:false}]});
 f.chat.list(f.user);f.chat.reconcile();
 assert.equal(f.chat.hasHostWork(f.user,nextHost),true);
 assert.throws(()=>f.chat.send(f.user,nextSession,{agent_id:f.agent,text:'Must wait',sources:[]}),e=>e.code==='host_busy');
 assert.deepEqual(f.chat.cancelIDs(f.user,nextHost),[task.id]);
 f.chat.complete(f.user,nextSession,nextHost,task.id,{lease_id:task.lease_id,status:'cancelled'});
 assert.equal(f.chat.hasHostWork(f.user,nextHost),false);
 const sent=f.store.receipt(f.user,'after-stop','one',{},()=>f.chat.send(f.user,nextSession,{agent_id:f.agent,text:'Safe next message',sources:[]}));
 assert.equal(sent.run.status,'waiting_for_agent');assert.ok(f.chat.claim(f.user,nextSession,nextHost).task);
});
test('a later fresh Mac turn retains only previously shared exact source excerpts',t=>{
 const f=fixture(t),record=f.store.createRecord(f.user,{text:'Shared first-turn excerpt. UNSHARED ORIGINAL TAIL.'},'continued-source');
 const send=(key,text,sources)=>f.store.receipt(f.user,'continued',key,{text,sources},()=>f.chat.send(f.user,f.session,{agent_id:f.agent,text,sources}));
 send('first','Read this quote',[{record_id:record.id,version:1,quote:'Shared first-turn excerpt.'}]);
 const first=f.chat.claim(f.user,f.session,f.host).task;
 f.chat.complete(f.user,f.session,f.host,first.id,{lease_id:first.lease_id,status:'complete',text:'Synthetic first reply'});
 send('second','Explain the same original again',[]);
 const second=f.chat.claim(f.user,f.session,f.host).task;
 assert.deepEqual(second.sources,[]);assert.ok(second.history.some(message=>message.sources?.some(ref=>ref.quote==='Shared first-turn excerpt.')));
 assert.equal(JSON.stringify(second).includes('UNSHARED'),false);
 assert.ok(second.history.flatMap(message=>message.sources||[]).every(ref=>!('assets' in ref)&&!('viewing_asset' in ref)));
});

test('a stopped Mac request can be retried exactly once before claim and cannot restart after claim',t=>{
 const f=fixture(t),sent=f.send();
 assert.equal(f.runs.cancel(f.user,sent.run.id).can_retry,true);
 f.chat.reconcile();
 const successor=f.runs.retry(f.user,sent.run.id);
 assert.equal(successor.retry_of,sent.run.id);
 assert.equal(successor.trigger_message_id,sent.message.id);
 assert.equal(successor.conversation_id,sent.message.conversation_id);
 assert.equal(f.runs.retry(f.user,sent.run.id).id,successor.id);
 const task=f.chat.claim(f.user,f.session,f.host).task;
 assert.equal(task.prompt,'Synthetic question');
 assert.equal(f.runs.cancel(f.user,successor.id).can_retry,false);
 assert.throws(()=>f.runs.retry(f.user,successor.id),error=>error.code==='run_retry_unavailable');
 f.chat.complete(f.user,f.session,f.host,task.id,{lease_id:task.lease_id,status:'complete',text:'Late synthetic answer'});
 assert.equal(f.store.listMessages(f.user,{conversation_id:sent.message.conversation_id}).messages.length,1);
});

test('only a live matching Mac lease renews a long chat',t=>{
 const f=fixture(t),sent=f.send(),task=f.chat.claim(f.user,f.session,f.host).task;
 f.advance(280000);
 f.chat.renew(f.user,f.host,[task]);
 f.advance(280000);f.hosts.heartbeatHost(f.user,f.session,f.host);f.chat.reconcile();
 assert.notEqual(f.runs.get(f.user,sent.run.id).status,'failed');
 f.chat.renew(f.user,f.host,[{...task,lease_id:randomUUID()}]);
 f.advance(21000);f.chat.reconcile();
 assert.equal(f.runs.get(f.user,sent.run.id).error.code,'remote_outcome_uncertain');
});

test('oversized eligible Mac history keeps exact lookup IDs, corrections and the last turn',t=>{
 const f=fixture(t);
 const conversation_id=f.agents.conversation(f.user,f.agent).id;
 const all=[];
 for(let i=0;i<20;i++){
  const text='Synthetic '+i+' '+'中'.repeat(i===19?11000:1000)+(i===19?' 更正：周三 🧪':' END');
  all.push(f.store.createMessage(f.user,{conversation_id,text},randomUUID()));
 }
 const sent=f.send();
 const task=f.chat.claim(f.user,f.session,f.host).task;
 assert.equal(task.history.length,20);
 assert.ok(Buffer.byteLength(JSON.stringify(task.history))<=32000);
 assert.equal(task.history.at(-1).message_id,all.at(-1).id);
 assert.match(task.history.at(-1).text,/更正：周三 🧪$/u);
 assert.match(task.history[0].text,/Synthetic 0 .*excerpt/s);
 assert.equal(sent.run.metrics.history_compacted,true);
 assert.equal(sent.run.metrics.retained_turns,20);
 assert.equal(f.store.listMessages(f.user,{conversation_id,limit:30}).messages.find(m=>m.id===all.at(-1).id).text,all.at(-1).text);
});
