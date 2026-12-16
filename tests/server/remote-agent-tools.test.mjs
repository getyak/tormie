import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store,sha} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {AgentCollaboration} from '../../server/agent-collaboration.mjs';
import {RemoteAgentChat} from '../../server/remote-agent-chat.mjs';
import {CardToolRoutes} from '../../server/card-tool-routes.mjs';
import {RunService} from '../../server/runs.mjs';
import {CLIHarness} from '../../apps/macos-prototype/cli-harness.mjs';
import {PiRPC,isolatedArgs} from '../../apps/macos-prototype/pi-rpc.mjs';
import {RemoteChatTools} from '../../apps/macos-prototype/remote-chat-tools.mjs';

async function fixture(t,{granted}={}){
 const {RemoteAgentTools}=await import('../../server/remote-agent-tools.mjs').catch(()=>({}));assert.equal(typeof RemoteAgentTools,'function','Task-bound note tools transport is implemented');
 const directory=mkdtempSync(join(tmpdir(),'tormie-remote-tools-')),store=new Store(directory);
 const user=store.createUser('remote-tools@synthetic.invalid','synthetic-password').id,other=store.createUser('other@synthetic.invalid','synthetic-password').id;
 const session=sha(store.issueSession(user).token),otherSession=sha(store.issueSession(other).token),agents=new AgentModule(store),hosts=new AgentCollaboration({store,agents}),runs=new RunService({store,agents,config:{}}),chat=new RemoteAgentChat({store,agents,hosts,runs});hosts.remoteChat=chat;
 const host=randomUUID(),local=randomUUID();hosts.registerHost(user,session,{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false}]});const agent=chat.list(user)[0].id;
 const cards=new CardToolRoutes({store,agents}),tools=new RemoteAgentTools({store,remoteChat:chat,cardTools:cards,agentTools:hosts,runs});chat.tools=tools;
 const note=store.createRecord(user,{text:'Synthetic reading for 20 minutes.',captured_at:'2026-11-12T10:00:00.000Z'},'note'),alien=store.createRecord(other,{text:'Unrelated private synthetic archive.'},'alien');
 const grant=(tools=granted||['tormie_notes_search','tormie_notes_read','tormie_notes_on_date','tormie_notes_related'])=>cards.save(user,agent,{expected_generation:cards.snapshot(user,agent).generation,enabled:true,tools,scope:{kind:'library'}},randomUUID());grant();
 const sent=chat.send(user,session,{agent_id:agent,text:'Find my synthetic reading note',sources:[]}),task=chat.claim(user,session,host).task;
 const run=store.db.prepare('SELECT input FROM runs WHERE id=?').get(sent.run.id),input=JSON.parse(run.input);input.remote_tool_grant=tools.freeze(user,agent,[]);store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),sent.run.id);
 const discover=()=>tools.discover(user,session,host,task.id,{lease_id:task.lease_id});
 const call=(name,args={},call_id=randomUUID())=>tools.invoke(user,session,host,task.id,{lease_id:task.lease_id,call_id,name,arguments:args});
 t.after(()=>{chat.close();hosts.close();store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,user,other,session,otherSession,agent,host,local,hosts,chat,runs,cards,tools,note,alien,task,sent,grant,discover,call};
}
test('remote discovery exposes real granted reads and all Agent identities without action or local-file authority',async t=>{
 const f=await fixture(t),discovery=f.discover(),names=discovery.tools.map(item=>item.name);
 assert.ok(names.includes('tormie_notes_read'));assert.ok(names.includes('tormie_agents_list'));assert.equal(names.includes('tormie_collection_save'),false);assert.equal(names.includes('tormie_agent_delegate'),false);
 const directory=await f.call('tormie_agents_list');assert.ok(directory.result.agents.some(item=>item.kind==='codex'));assert.equal(JSON.stringify(discovery).includes('session_hash'),false);
 const found=await f.call('tormie_notes_search',{query:'Synthetic'});assert.deepEqual(found.result.items.map(item=>item.ref.record_id),[f.note.id]);assert.equal(JSON.stringify(found).includes(f.alien.id),false);
 const read=await f.call('tormie_notes_read',{record_id:f.note.id,version:1});assert.equal(read.result.text,f.note.text);assert.ok(f.tools.finalSources(f.user,f.task.id).some(ref=>ref.record_id===f.note.id));
 const date=await f.call('tormie_notes_on_date',{date:'2026-11-12',timezone:'UTC'});assert.equal(date.result.items[0].ref.record_id,f.note.id);
 const related=await f.call('tormie_notes_related',{seeds:[{record_id:f.note.id,version:1}]});assert.equal(related.result.semantic_available,false);
 await assert.rejects(f.call('tormie_collection_save',{}),e=>e.code==='remote_tool_denied');
});
test('task lease, host binding, original requester and account ownership are checked for every call',async t=>{
 const f=await fixture(t);
 assert.throws(()=>f.tools.discover(f.other,f.otherSession,f.host,f.task.id,{lease_id:f.task.lease_id}),e=>e.status===404);
 await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{lease_id:randomUUID(),call_id:'wrong',name:'tormie_agents_list',arguments:{}}),e=>e.code==='task_lease_mismatch');
 await assert.rejects(f.call('tormie_notes_read',{record_id:f.alien.id,version:1}),e=>e.status===404);
 f.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(f.session);assert.throws(f.discover,e=>e.status===401);
});
test('persisted call IDs replay only the same result, and removed evidence blocks the next model handoff',async t=>{
 const f=await fixture(t),id='synthetic-once',args={record_id:f.note.id,version:1};
 const first=await f.call('tormie_notes_read',args,id),again=await f.call('tormie_notes_read',args,id);assert.deepEqual(first,again);
 await assert.rejects(f.call('tormie_notes_search',{query:'Synthetic'},id),e=>e.code==='remote_tool_call_conflict');
 f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),f.note.id);
 assert.throws(f.discover,e=>e.status===404);await assert.rejects(f.call('tormie_notes_read',args,id),e=>e.status===404);
});
test('new policy generations and stopped runs cannot reuse an earlier frozen grant',async t=>{
 const f=await fixture(t);f.grant(['tormie_notes_read']);assert.throws(f.discover,e=>e.code==='tool_permission_changed');
 const g=await fixture(t);g.runs.cancel(g.user,g.sent.run.id);assert.throws(g.discover,e=>e.code==='remote_tool_task_closed');
});
test('real list and contained evaluation return exact source coverage without granting archive writes',async t=>{
 const f=await fixture(t,{granted:['tormie_notes_list','tormie_eval']});
 assert.deepEqual(f.tools.finalSources(f.user,f.task.id),[]);assert.equal(f.discover().grounding.policy,'optional');
 const list=await f.call('tormie_notes_list',{limit:1});assert.equal(list.result.items[0].ref.record_id,f.note.id);
 const calculated=await f.call('tormie_eval',{code:'return notes.reduce((sum, note) => sum + Number(note.text.match(/(\\d+) minutes/)[1]), 0);',refs:[{record_id:f.note.id,version:1}]});
 assert.equal(calculated.result.derived,true);assert.equal(calculated.result.result,20);assert.equal(calculated.result.sources[0].record_id,f.note.id);
 assert.equal(f.tools.finalSources(f.user,f.task.id)[0].record_id,f.note.id);assert.equal(f.store.getRecord(f.user,f.note.id).record.text,f.note.text);
});
test('a prior-only admitted conversation quote remains exact provenance with note tools disabled',async t=>{
 const f=await fixture(t),ref=f.store.validateSources(f.user,[{record_id:f.note.id,version:1,quote:'Synthetic reading'}])[0],payload=JSON.parse(f.store.db.prepare('SELECT payload FROM remote_chat_tasks WHERE id=?').get(f.task.id).payload);
 payload.history=[{role:'user',text:'Previously shared quote',sources:[ref]}];f.store.db.prepare('UPDATE remote_chat_tasks SET payload=? WHERE id=?').run(JSON.stringify(payload),f.task.id);
 f.cards.save(f.user,f.agent,{expected_generation:1,enabled:false,tools:[],scope:{kind:'selected',refs:[]}},'disable');
 const input=JSON.parse(f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(f.sent.run.id).input);input.remote_tool_grant=f.tools.freeze(f.user,f.agent,[ref]);f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);
 const sources=f.tools.finalSources(f.user,f.task.id);assert.equal(sources.length,1);assert.equal(sources[0].quote,'Synthetic reading');assert.equal(sources[0].record_id,f.note.id);assert.equal(f.tools.finalGrounding(f.user,f.task.id).state,'verified_sources');
 f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),f.note.id);assert.throws(()=>f.tools.finalSources(f.user,f.task.id),e=>e.status===404);
});
test('a granted empty search records an explicit empty evidence outcome',async t=>{
 const f=await fixture(t);const result=await f.call('tormie_notes_search',{query:'unmatched-synthetic-phrase'});assert.deepEqual(result.result.items,[]);
 const receipt=f.tools.finalGrounding(f.user,f.task.id);assert.equal(receipt.state,'empty');assert.equal(receipt.retrieved,true);assert.equal(receipt.checked_sources,0);assert.deepEqual(f.tools.finalSources(f.user,f.task.id),[]);
 assert.equal(f.discover().grounding.no_evidence,false);assert.equal(f.discover().grounding.needs_retrieval,false);
});
test('remote notes reads require returned text before the service confirms a sourced reply',async t=>{
 const unsupported=await fixture(t),remote=await fixture(t);
 const invented='This is a synthetic translation without personal claims.';
 const old={record_id:unsupported.note.id,version:1,metadata_only:true};
 const metadata=await unsupported.call('tormie_notes_read',old);
 assert.equal(Object.hasOwn(metadata.result,'text'),false);
 assert.equal(unsupported.tools.finalGrounding(unsupported.user,unsupported.task.id).state,'empty');
 assert.deepEqual(unsupported.tools.finalSources(unsupported.user,unsupported.task.id),[]);
 const update=unsupported.store.db.prepare('UPDATE runs SET input=? WHERE id=?');
 const frozen=unsupported.runs.owned(unsupported.user,unsupported.sent.run.id).input;
 update.run(JSON.stringify({...JSON.parse(frozen),excluded_sources:[{record_id:old.record_id,version:1,coordinate:'original_text'}]}),unsupported.sent.run.id);
 assert.throws(()=>unsupported.tools.finalSources(unsupported.user,unsupported.task.id),{code:'context_evidence_excluded'});
 update.run(frozen,unsupported.sent.run.id);
 unsupported.chat.complete(unsupported.user,unsupported.session,unsupported.host,unsupported.task.id,{lease_id:unsupported.task.lease_id,status:'complete',text:invented});
 const saved=unsupported.store.listMessages(unsupported.user,{conversation_id:unsupported.sent.message.conversation_id}).messages.find(message=>message.role==='assistant');
 assert.ok(saved);
 assert.equal(saved.text,invented);
 assert.deepEqual(saved.sources,[]);

 const exact=remote.store.createRecord(remote.user,{text:'A separately inspected synthetic passage.'},'exact-evidence');
 const request={requests:[{record_id:remote.note.id,version:1,metadata_only:true},{record_id:exact.id,version:1,length:10}]};
 const batch=await remote.call('tormie_notes_read',request);
 assert.ok(batch.result.next_requests.length>0);
 const sources=remote.tools.finalSources(remote.user,remote.task.id);
 assert.deepEqual(sources.map(source=>source.record_id),[exact.id]);
 assert.equal(sources[0].quote,'A separate');
 assert.equal(remote.tools.finalGrounding(remote.user,remote.task.id).state,'verified_sources');
});
test('pagination can inspect more sources than fit a reply while preserving explicit omission receipts',async t=>{
 const f=await fixture(t,{granted:['tormie_notes_list']});for(let index=0;index<20;index++)f.store.createRecord(f.user,{text:'Synthetic bounded page '+index},'bounded-'+index);
 let cursor,listed=0;for(let page=0;page<12;page++){const response=await f.call('tormie_notes_list',{limit:20,...(cursor?{cursor}:{})});listed+=response.result.items.length;cursor=response.result.next_cursor;if(!cursor)break;}
 assert.equal(listed,21);assert.equal(cursor,null);assert.equal(f.tools.finalGrounding(f.user,f.task.id).checked_sources,21);assert.equal(f.tools.finalGrounding(f.user,f.task.id).reply_omitted_sources,1);assert.equal(f.tools.finalSources(f.user,f.task.id).length,20);assert.equal(f.discover().grounding.reply_omitted_sources,1);
});

for(const kind of ['pi','codex'])test(kind+' subprocess adapter executes the same scoped list/read/date/related/eval rounds',{timeout:45000},async t=>{
 const f=await fixture(t,{granted:['tormie_notes_list','tormie_notes_read','tormie_notes_on_date','tormie_notes_related','tormie_eval']}),directory=mkdtempSync(join(tmpdir(),'tormie-scoped-'+kind+'-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const args=[['tormie_notes_list',{limit:1}],['tormie_notes_read',{record_id:f.note.id,version:1}],['tormie_notes_on_date',{date:'2026-11-12',timezone:'UTC'}],['tormie_notes_related',{seeds:[{record_id:f.note.id,version:1}]}],['tormie_eval',{code:'return Number(notes[0].text.match(/(\\d+) minutes/)[1]);',refs:[{record_id:f.note.id,version:1}]}]];
 const outputs=[...args.map(([name,arguments_],index)=>JSON.stringify({type:'tool_call',call_id:'round-'+index,name,arguments:arguments_})),JSON.stringify({type:'final',text:'Synthetic source-backed duration: 20 minutes.',no_evidence:false})];
 const executable=join(directory,kind),counter=join(directory,'counter'),log=join(directory,'prompts.jsonl');
 const common=`const fs=require('fs');const outputs=${JSON.stringify(outputs)};const next=message=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({args:process.argv.slice(2),message})+'\\n');let i=fs.existsSync(${JSON.stringify(counter)})?Number(fs.readFileSync(${JSON.stringify(counter)},'utf8')):0;fs.writeFileSync(${JSON.stringify(counter)},String(i+1));return outputs[i];};const emit=value=>console.log(JSON.stringify(value));`;
 const body=kind==='codex'?`let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{emit({type:'item.completed',item:{type:'agent_message',text:next(input)}});emit({type:'turn.completed'});});`:`let buffer='';process.stdin.on('data',chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf('\\n'))>=0){const command=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);emit({type:'response',id:command.id,success:true,data:{}});if(command.type==='prompt'){emit({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:next(command.message)}]}});emit({type:'agent_settled'});}}});process.stdin.on('end',()=>process.exit(0));`;
 writeFileSync(executable,'#!/usr/bin/env node\n'+common+body);chmodSync(executable,0o700);
 const rpc=kind==='codex'?new CLIHarness({kind,executable,workspace:directory}):new PiRPC(executable,['--mode','rpc',...isolatedArgs,'--no-session','--no-tools'],{cwd:directory});
 const adapter=new RemoteChatTools({rpc,broker:{discover:f.discover,call:input=>f.call(input.name,input.arguments,input.call_id)}});t.after(()=>adapter.terminate());
 const events=[],done=new Promise(resolve=>adapter.on(event=>{events.push(event);if(event.type==='agent_settled')resolve();}));await adapter.command('prompt',{message:'Calculate the synthetic reading time using exact notes.'});await done;
 const final=events.find(event=>event.type==='message_end');assert.equal(final.message.stopReason,'stop');assert.match(final.message.content[0].text,/20 minutes/);
 assert.deepEqual(events.filter(event=>event.type==='tool_execution_start').map(event=>event.toolName),args.map(item=>item[0]));
 const logs=readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(logs.length,6);assert.equal(JSON.stringify(logs).includes(f.session),false);
 if(kind==='pi'){assert.ok(logs[0].args.includes('--no-tools'));assert.ok(logs[0].args.includes('--no-extensions'));}else{assert.ok(logs[0].args.includes('shell_tool'));assert.ok(logs[0].args.includes('--ignore-user-config'));}
 assert.equal(f.tools.finalSources(f.user,f.task.id)[0].record_id,f.note.id);
});

function accountFlow(f,{confirmation=false}={}) {
 let revision=1,dispatches=0;
 const manifest={agent_id:f.agent,revision:1,connections:[{id:'synthetic-research',name:'Synthetic research',kind:'mcp',status:'connected',location:'account',generation:1,tools:[{name:'search',description:'Synthetic research',inputSchema:{type:'object'},schemaHash:'synthetic-schema',requiresConfirmation:confirmation}],autoApprovedTools:confirmation?[]:['search']}],skills:[{id:'synthetic-skill',version:1,hash:'synthetic-hash',name:'Synthetic skill',description:'Synthetic instructions',resources:[{path:'references/example.txt',hash:'synthetic-resource'}]}],unavailable:[]};
 f.tools.capabilities={resolve(user,agent){assert.equal(user,f.user);assert.equal(agent,f.agent);return structuredClone(manifest);},assertCurrent(user,agent,frozen){assert.equal(user,f.user);assert.equal(agent,f.agent);if(revision!==frozen.revision)throw Object.assign(Error('Selection changed'),{code:'capability_selection_changed'});},readSkill(user,agent,args){assert.equal(user,f.user);assert.equal(agent,f.agent);assert.equal(args.id,'synthetic-skill');assert.equal(args.version,1);assert.equal(args.hash,'synthetic-hash');return {text:args.path?'Synthetic reference resource':'Synthetic portable instructions'};}};
 f.tools.connections={toolPolicy(){return {enabled:true,generation:1,schema_hash:'synthetic-schema',grant_revision:1,auto_approved:!confirmation,requires_confirmation:confirmation};},async invokeTool(input){input.check_context();dispatches++;return {content:[{type:'text',text:'Synthetic research result'}]};},async prepareRemoteToolCall(){return {call:{id:'synthetic-prepared',status:'prepared',review:{from:'synthetic@invalid.test',to:['recipient@invalid.test'],subject:'Synthetic subject',body:'Synthetic complete body'},review_digest:'synthetic-review'}};},async decideRemoteToolCall(input){input.check_context();dispatches++;return {call:{id:'synthetic-prepared',status:'complete'},result:{content:[{type:'text',text:'Synthetic confirmed action'}]}};}};
 const input=JSON.parse(f.store.db.prepare('SELECT input FROM runs WHERE id=?').get(f.sent.run.id).input);input.remote_tool_grant=f.tools.freeze(f.user,f.agent,[]);input.tool_origin='https://synthetic.invalid';f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);
 const base={lease_id:f.task.lease_id,runtime_id:'synthetic-runtime'},discover=()=>f.tools.discover(f.user,f.session,f.host,f.task.id,base),call=(name,args={},call_id='synthetic-call')=>f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,call_id,name,arguments:args});
 return {manifest,discover,call,refresh(){const input=JSON.parse(f.runs.owned(f.user,f.sent.run.id).input);input.remote_tool_grant=f.tools.freeze(f.user,f.agent,[]);f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);},revoke(){revision++;},dispatches:()=>dispatches};
}
test('remote selected account tools and portable Skill resources share frozen and live authority',async t=>{
 const f=await fixture(t),a=accountFlow(f),catalog=a.discover();
 const external=catalog.tools.find(tool=>tool.connection_id==='synthetic-research');assert.ok(external,'Selected external tool is actually callable');
 const result=await a.call(external.name,{query:'synthetic public research'});assert.match(JSON.stringify(result),/Synthetic research result/);assert.equal(a.dispatches(),1);assert.equal(f.runs.get(f.user,f.sent.run.id).tool_requests[0]?.status,'complete');
 const resource=await a.call('tormie_skill_read',{id:'synthetic-skill',version:1,hash:'synthetic-hash',path:'references/example.txt'},'skill-read');assert.equal(resource.result.text,'Synthetic reference resource');
 a.revoke();assert.throws(a.discover,e=>e.code==='capability_selection_changed');await assert.rejects(a.call(external.name,{},'revoked'),e=>e.code==='capability_selection_changed');assert.equal(a.dispatches(),1);
});
test('remote exact-action review persists but dispatch needs the same live runtime lease',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');assert.ok(external);
 const pending=await a.call(external.name,{message:'Synthetic complete action'});assert.equal(pending.status,'awaiting_approval');assert.equal(a.dispatches(),0);
 const run=f.runs.get(f.user,f.sent.run.id);assert.equal(run.status,'awaiting_approval');assert.equal(run.tool_requests[0].review.body,'Synthetic complete body');
 f.tools.decide(f.user,f.sent.run.id,run.tool_requests[0].id,true,'synthetic-decision',f.session,{review_digest:'synthetic-review'});
 await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{lease_id:f.task.lease_id,runtime_id:'replacement-runtime',call_id:'synthetic-call',name:external.name,arguments:{message:'Synthetic complete action'}}),e=>e.code==='remote_runtime_mismatch');assert.equal(a.dispatches(),0);
 const completed=await a.call(external.name,{message:'Synthetic complete action'});assert.equal(completed.status,'complete');assert.equal(a.dispatches(),1);
 await a.call(external.name,{message:'Synthetic complete action'});assert.equal(a.dispatches(),1);
});
test('remote reviews survive service restart and a wait longer than the Mac lease',async t=>{
 for(const restart of [false,true]){
  const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');assert.ok(external);await a.call(external.name,{});
  const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];
  if(restart){const {RemoteAgentTools}=await import('../../server/remote-agent-tools.mjs');new RemoteAgentTools({store:f.store,remoteChat:f.chat,cardTools:f.cards,agentTools:f.hosts,runs:f.runs,capabilities:f.tools.capabilities,connections:f.tools.connections});}
  else f.chat.now=()=>Date.now()+610000;
  f.chat.reconcile();
  f.tools.decide(f.user,f.sent.run.id,request.id,true,'late-review',f.session);
  assert.equal(a.dispatches(),0);
  assert.equal((await a.call(external.name,{})).status,'complete');
  assert.equal(a.dispatches(),1);
 }
});

test('remote note totals retain checked metadata evidence without pretending to inspect note texts',async t=>{
 const f=await fixture(t,{granted:['tormie_notes_stats']}),result=await f.call('tormie_notes_stats');
 assert.equal(result.result.count,1);assert.equal(f.tools.finalGrounding(f.user,f.task.id).state,'verified_metadata');assert.equal(f.discover().grounding.no_evidence,false);assert.deepEqual(f.tools.finalSources(f.user,f.task.id),[]);
 f.chat.tools=f.tools;f.chat.complete(f.user,f.session,f.host,f.task.id,{lease_id:f.task.lease_id,status:'complete',text:'Your library contains one note.'});
 assert.equal(f.runs.get(f.user,f.sent.run.id).partial_text,'Your library contains one note.');
});

test('concurrent remote reviews reserve one suspended slot before async preparation',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');
 let release;const gate=new Promise(resolve=>{release=resolve;}),prepare=f.tools.connections.prepareRemoteToolCall;
 f.tools.connections.prepareRemoteToolCall=async input=>{await gate;return prepare(input);};
 const first=a.call(external.name,{},'concurrent-first');
 const second=a.call(external.name,{},'concurrent-second').then(()=> 'prepared',error=>error.code);
 const outcome=await Promise.race([second,new Promise(resolve=>setTimeout(()=>resolve('still_preparing'),20))]);release();await Promise.all([first,second]);assert.equal(outcome,'remote_approval_capacity');assert.equal(a.dispatches(),0);
});

test('waiting remote reviews free server execution admission while retaining the task lease',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');await a.call(external.name,{});
 assert.equal(f.chat.task(f.user,f.task.id).status,'suspended');assert.equal(f.chat.hasHostWork(f.user,f.host),false);assert.equal(f.chat.task(f.user,f.task.id).lease_id,f.task.lease_id);assert.ok(a.discover().tools.some(tool=>tool.name===external.name));
});

test('a confirmed remote action keeps its receipt when later context revocation withholds model output',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');await a.call(external.name,{});const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'synthetic-approve',f.session);
 const dispatch=f.tools.connections.decideRemoteToolCall;f.tools.connections.decideRemoteToolCall=async input=>{const result=await dispatch(input);a.revoke();return result;};await assert.rejects(a.call(external.name,{}),error=>error.code==='capability_selection_changed');
 assert.equal(f.store.db.prepare('SELECT status FROM remote_agent_tool_calls WHERE task_id=? AND call_id=?').get(f.task.id,'synthetic-call').status,'complete');const receipt=f.runs.get(f.user,f.sent.run.id).tool_requests[0];assert.equal(receipt.status,'complete');assert.equal(receipt.evidence_withheld,true);assert.equal(receipt.result,undefined);assert.equal(a.dispatches(),1);
});

test('revoking a host with a suspended review terminates the shared run and its pending action',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');await a.call(external.name,{});f.hosts.revokeHost(f.user,f.session,f.host);f.chat.reconcile();
 const run=f.runs.get(f.user,f.sent.run.id);assert.equal(run.status,'failed');assert.equal(run.tool_requests[0].status,'cancelled');assert.equal(a.dispatches(),0);
});

test('the private wire-confirmation callback preserves a remote receipt before result-release validation',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true}),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');await a.call(external.name,{});const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'synthetic-wire-approve',f.session);
 f.tools.connections.decideRemoteToolCall=async input=>{assert.equal(typeof input.on_confirmed,'function');input.on_confirmed({content:[{type:'text',text:'Synthetic wire receipt'}]});a.revoke();throw Object.assign(Error('Post-response authority changed'),{code:'synthetic_post_response_revoked'});};
 await assert.rejects(a.call(external.name,{}),error=>error.code==='synthetic_post_response_revoked');const receipt=f.runs.get(f.user,f.sent.run.id).tool_requests[0];assert.equal(receipt.status,'complete');assert.equal(receipt.evidence_withheld,true);assert.equal(receipt.result,undefined);assert.equal(f.store.db.prepare('SELECT status FROM remote_agent_tool_calls WHERE task_id=? AND call_id=?').get(f.task.id,'synthetic-call').status,'complete');
});

test('oversized confirmed external results remain withheld on every identical replay',async t=>{
 const f=await fixture(t),a=accountFlow(f),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');let calls=0;f.tools.connections.invokeTool=async()=>{calls++;return {content:[{type:'text',text:'x'.repeat(25000)}]};};for(let attempt=0;attempt<2;attempt++)await assert.rejects(a.call(external.name,{}),error=>error.code==='remote_tool_result_limit');assert.equal(calls,1);assert.equal(a.discover().grounding.external_results,0);
});
test('a confirmed upstream tool error replays as an error receipt without successful grounding',async t=>{
 const f=await fixture(t),a=accountFlow(f),external=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');let calls=0;f.tools.connections.invokeTool=async()=>{calls++;return {isError:true,content:[{type:'text',text:'Synthetic upstream failure'}]};};assert.equal((await a.call(external.name,{})).result.isError,true);assert.equal((await a.call(external.name,{})).result.isError,true);assert.equal(calls,1);assert.equal(a.discover().grounding.external_results,0);assert.equal(f.runs.get(f.user,f.sent.run.id).tool_requests[0].status,'failed');
});
test('unified conversation-only mode exposes and executes no unselected builtins',async t=>{
 const f=await fixture(t),a=accountFlow(f);f.tools.capabilities.resolve=()=>({agent_id:f.agent,revision:1,mode:'none',connections:[],skills:[],links:[]});const input=JSON.parse(f.runs.owned(f.user,f.sent.run.id).input);input.remote_tool_grant=f.tools.freeze(f.user,f.agent,[]);f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);assert.deepEqual(a.discover().tools,[]);await assert.rejects(a.call('tormie_agents_list'),error=>error.code==='remote_tool_denied');await assert.rejects(a.call('tormie_notes_read',{record_id:f.note.id,version:1}),error=>error.code==='remote_tool_denied');
});
test('selected account history is remotely callable with exact inspected evidence and live grants',async t=>{
 const f=await fixture(t),history=f.runs.conversationTools,conversation=f.runs.agents.conversation(f.user,'tormie');f.store.insertMessage(f.user,{conversation_id:conversation.id,text:'Synthetic prior conversation signal'},'user');history.save(f.user,f.agent,{expected_generation:0,enabled:true,tools:['tormie_conversations_search'],auto_approved_tools:['tormie_conversations_search']},'history');const input=JSON.parse(f.runs.owned(f.user,f.sent.run.id).input);input.conversation_tool_grant=history.snapshot(f.user,f.agent);f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);const catalog=f.discover();assert.ok(catalog.tools.some(tool=>tool.name==='tormie_conversations_search'));const result=await f.call('tormie_conversations_search',{query:'Synthetic prior'});assert.ok(JSON.stringify(result).includes('Synthetic prior conversation signal'));assert.ok(JSON.parse(f.runs.owned(f.user,f.sent.run.id).input).conversation_sources.length>0);
});
test('a remote collection save requires immutable review before the one actual save',async t=>{
 const f=await fixture(t);f.cards.save(f.user,f.agent,{expected_generation:1,enabled:true,tools:['tormie_notes_read','tormie_context_build','tormie_collection_save'],scope:{kind:'library'},allow_collection_save:true},'collection-grant');const input=JSON.parse(f.runs.owned(f.user,f.sent.run.id).input);input.remote_tool_grant=f.tools.freeze(f.user,f.agent,[]);f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),f.sent.run.id);const base={lease_id:f.task.lease_id,runtime_id:'synthetic-collection-runtime'},catalog=f.tools.discover(f.user,f.session,f.host,f.task.id,base);assert.ok(catalog.tools.some(tool=>tool.name==='tormie_collection_save'));
 const invoke=(name,args,call_id)=>f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,name,arguments:args,call_id});const built=await invoke('tormie_context_build',{refs:[{record_id:f.note.id,version:1}]},'build');const args={title:'Synthetic reviewed collection',draft:built.result,expected_revision:0,reviewed:true};const pending=await invoke('tormie_collection_save',args,'save');assert.equal(pending.status,'awaiting_approval');const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];assert.deepEqual(request.arguments,args);f.tools.decide(f.user,f.sent.run.id,request.id,true,'review-collection',f.session);const saved=await invoke('tormie_collection_save',args,'save');assert.ok(saved.result);assert.deepEqual(await invoke('tormie_collection_save',args,'save'),saved);
});

function hostFlow(f){const a=accountFlow(f,{confirmation:true}),connection=a.manifest.connections[0];Object.assign(connection,{location:'host',host_id:f.host,installation_id:f.host,localConnectionId:'synthetic-local-service',catalogHash:'synthetic-local-catalog',hostCatalogHash:'synthetic-host-catalog',hostCatalogRevision:1,metadataOnly:false,executionReady:true,allowHostLocal:true});a.manifest.skills=[];f.tools.capabilities.assertHostTool=(user,agent,manifest,id,name,{host_id})=>{assert.equal(user,f.user);assert.equal(agent,f.agent);assert.equal(id,connection.id);assert.equal(name,'search');assert.equal(host_id,f.host);f.tools.capabilities.assertCurrent(user,agent,manifest);return {connection,tool:connection.tools[0]};};f.tools.connections.prepareRemoteToolCall=async()=>{throw Error('Host-local work reached the account connection executor');};a.refresh();return a;}
test('host-local reviewed dispatch grants one nonce and confirms only the same bound outcome',async t=>{
 const f=await fixture(t),a=hostFlow(f),tool=a.discover().tools.find(item=>item.location==='host');assert.ok(tool);assert.equal(tool.localConnectionId,'synthetic-local-service');assert.equal(tool.hostCatalogHash,'synthetic-host-catalog');const args={query:'Synthetic host action'},pending=await a.call(tool.name,args);assert.equal(pending.status,'awaiting_approval');const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'host-review',f.session);const dispatch=await a.call(tool.name,args);assert.equal(dispatch.status,'host_dispatch');assert.equal(dispatch.localConnectionId,'synthetic-local-service');assert.deepEqual(dispatch.arguments,args);assert.ok(dispatch.dispatch_nonce);await assert.rejects(a.call(tool.name,args),error=>error.code==='remote_tool_call_uncertain');
 assert.equal((await f.tools.invoke(f.user,f.session,f.host,f.task.id,{lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:args,phase:'dispatch-check',dispatch_nonce:dispatch.dispatch_nonce})).valid,true);
 const base={lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:args,phase:'dispatch-result'},outcome={status:'complete',result:{content:[{type:'text',text:'Synthetic confirmed local result'}]}};
 await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,dispatch_nonce:randomUUID(),outcome}),error=>error.code==='remote_dispatch_mismatch');const done=await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,dispatch_nonce:dispatch.dispatch_nonce,outcome});assert.equal(done.result.content[0].text,'Synthetic confirmed local result');assert.deepEqual(await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,dispatch_nonce:dispatch.dispatch_nonce,outcome}),done);await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,dispatch_nonce:dispatch.dispatch_nonce,outcome:{status:'complete',result:{changed:true}}}),error=>error.code==='remote_tool_outcome_conflict');assert.equal(a.dispatches(),0);
});
test('a refused host-local action cannot acquire dispatch authority or mint a result',async t=>{
 const f=await fixture(t),a=hostFlow(f),tool=a.discover().tools.find(item=>item.location==='host');assert.ok(tool);await a.call(tool.name,{});const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,false,'host-decline',f.session);assert.equal((await a.call(tool.name,{})).result.denied,true);await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:{},phase:'dispatch-result',dispatch_nonce:randomUUID(),outcome:{status:'complete',result:{forged:true}}}),error=>error.code==='remote_dispatch_mismatch');assert.equal(a.dispatches(),0);
});

test('the final host dispatch check rejects cloud revocation before any local call is authorized',async t=>{const f=await fixture(t),a=hostFlow(f),tool=a.discover().tools.find(item=>item.location==='host');await a.call(tool.name,{});const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'host-check-review',f.session);const dispatch=await a.call(tool.name,{});a.revoke();await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:{},phase:'dispatch-check',dispatch_nonce:dispatch.dispatch_nonce}),error=>error.code==='capability_selection_changed');assert.equal(f.store.db.prepare('SELECT status FROM remote_agent_tool_calls WHERE task_id=? AND call_id=?').get(f.task.id,'synthetic-call').status,'not_dispatched');assert.equal(f.runs.get(f.user,f.sent.run.id).tool_requests[0].status,'failed');});

test('remote capability receipts persist exact Skill and tool provenance without trusting model identities',async t=>{const f=await fixture(t),a=accountFlow(f),tool=a.discover().tools.find(item=>item.connection_id==='synthetic-research');await a.call(tool.name,{});await a.call('tormie_skill_read',{id:'synthetic-skill',version:1,hash:'synthetic-hash'},'provenance-skill');const evidence=JSON.parse(f.runs.owned(f.user,f.sent.run.id).input).capability_evidence;assert.deepEqual(evidence.skills,[{id:'synthetic-skill',version:1,hash:'synthetic-hash'}]);assert.ok(evidence.tools.some(item=>item.connection_id==='synthetic-research'&&item.name==='search'&&item.schema_hash==='synthetic-schema'&&item.generation===1));});

test('closed host work accepts only an exact receipt-only acknowledgement without releasing output',async t=>{const f=await fixture(t),a=hostFlow(f),tool=a.discover().tools.find(item=>item.location==='host');await a.call(tool.name,{});const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'receipt-only-review',f.session);const dispatch=await a.call(tool.name,{}),base={lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:{},dispatch_nonce:dispatch.dispatch_nonce};await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-check'});f.runs.cancel(f.user,f.sent.run.id);f.chat.reconcile();const outcome={status:'complete',result:{content:[{type:'text',text:'Synthetic completed effect before cancellation'}]}};assert.deepEqual(await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-result',outcome,receipt_only:true}),{status:'receipt_recorded'});assert.deepEqual(await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-result',outcome,receipt_only:true}),{status:'receipt_recorded'});const run=f.runs.get(f.user,f.sent.run.id);assert.equal(run.status,'cancelled');assert.equal(run.tool_requests[0].status,'complete');assert.equal(run.tool_requests[0].evidence_withheld,true);assert.equal(run.tool_requests[0].result,undefined);await assert.rejects(f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-result',outcome}),error=>error.code==='remote_tool_task_closed');});
test('host input and result have independent 24KB ceilings rather than a shared 28KB ceiling',async t=>{const f=await fixture(t),a=hostFlow(f),tool=a.discover().tools.find(item=>item.location==='host'),args={query:'a'.repeat(16000)};await a.call(tool.name,args);const request=f.runs.get(f.user,f.sent.run.id).tool_requests[0];f.tools.decide(f.user,f.sent.run.id,request.id,true,'separate-bounds-review',f.session);const dispatch=await a.call(tool.name,args),base={lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id:'synthetic-call',name:tool.name,arguments:args,dispatch_nonce:dispatch.dispatch_nonce};await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-check'});const done=await f.tools.invoke(f.user,f.session,f.host,f.task.id,{...base,phase:'dispatch-result',outcome:{status:'complete',result:{content:[{type:'text',text:'b'.repeat(16000)}]}}});assert.equal(done.result.content[0].text.length,16000);});

test('a lightweight ACP lease check enforces the same task, runtime and grant without returning the catalog',async t=>{
 const f=await fixture(t),payload={lease_id:f.task.lease_id,runtime_id:randomUUID()};
 const check=(value=payload)=>f.tools.check(f.user,f.session,f.host,f.task.id,value);
 assert.equal(f.tools.discover(f.user,f.session,f.host,f.task.id,payload).lease_check,true);
 assert.deepEqual(check(),{valid:true});
 assert.throws(()=>check({...payload,runtime_id:randomUUID()}),e=>e.code==='remote_runtime_mismatch');
 assert.throws(()=>check({...payload,lease_id:randomUUID()}),e=>e.code==='task_lease_mismatch');
 f.grant(['tormie_notes_read']);
 assert.throws(()=>check(),e=>e.code==='tool_permission_changed');
});

test('Mac decisions bind the account, schema and exact arguments across call IDs and can be revoked',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true});
 const tool=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research');
 const call=(id,args)=>a.call(tool.name,args,id);
 const args={query:'Synthetic travel',limit:2};
 const first=await call('one',args);
 assert.equal(first.status,'awaiting_approval');
 f.tools.decide(f.user,f.sent.run.id,first.approval_id,true,'remember',f.session,undefined,'always');
 assert.equal((await call('one',args)).status,'complete');
 assert.equal((await call('another',{limit:2,query:args.query})).status,'complete');
 const changed=await call('changed',{...args,limit:3});
 assert.equal(changed.status,'awaiting_approval');
 f.tools.decide(f.user,f.sent.run.id,changed.approval_id,false,'decline',f.session);
 assert.equal((await call('repeat',{...args,limit:3})).result.denied,true);
 const [rule]=f.runs.permissions.list(f.user);
 assert.deepEqual(rule.arguments,args);
 assert.equal(f.runs.permissions.list(f.other).length,0);
 f.runs.permissions.revoke(f.user,rule.id);
 assert.equal((await call('after-revoke',args)).status,'awaiting_approval');
 assert.equal(a.dispatches(),2);
});

test('the original Mac can recover a reviewed write after a model exit without replaying its turn',async t=>{
 const f=await fixture(t),a=accountFlow(f,{confirmation:true});
 const name=a.discover().tools.find(tool=>tool.connection_id==='synthetic-research').name;
 const args={message:'Synthetic recovered write'};
 const check=(call_id)=>f.tools.invoke(f.user,f.session,f.host,f.task.id,{
  lease_id:f.task.lease_id,runtime_id:'synthetic-runtime',call_id,name,arguments:args,defer_dispatch:true});
 await assert.rejects(check('synthetic-call'),e=>e.code==='remote_review_mismatch');
 const pending=await a.call(name,args);
 const terminal={status:'failed',error:'Tool disconnected',lease_id:f.task.lease_id,artifacts:[]};
 const poll=()=>f.chat.complete(f.user,f.session,f.host,f.task.id,terminal,'synthetic-runtime');
 assert.throws(()=>f.chat.complete(f.user,f.session,f.host,f.task.id,terminal,'wrong-runtime'),e=>e.code==='remote_runtime_mismatch');
 assert.deepEqual(poll(),{id:f.task.id,status:'suspended'});
 assert.equal(a.dispatches(),0);
 f.tools.decide(f.user,f.sent.run.id,pending.approval_id,true,'approval',f.session);
 assert.equal((await check('synthetic-call')).status,'approved');
 await assert.rejects(check('unrelated'),e=>e.code==='remote_review_mismatch');
 const next=poll();
 assert.deepEqual(next.resume,{name,arguments:args,call_id:'synthetic-call'});
 assert.equal(a.dispatches(),0);
 await a.call(name,args);
 assert.equal(poll().status,'complete');
 assert.equal(poll().status,'complete');
 assert.equal(a.dispatches(),1);
});
