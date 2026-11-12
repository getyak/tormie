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
 const cards=new CardToolRoutes({store,agents}),tools=new RemoteAgentTools({store,remoteChat:chat,cardTools:cards,agentTools:hosts,runs});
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
 assert.throws(()=>f.tools.finalSources(f.user,f.task.id),e=>e.code==='remote_grounding_required');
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
 assert.equal(f.discover().grounding.no_evidence,true);assert.equal(f.discover().grounding.needs_retrieval,false);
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
