// Opt-in provider check. Run explicitly with node, never in the test suite.
// Uses isolated ACP sessions, real vendor CLIs and synthetic tool data only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {AgentSession} from '../acp-session.mjs';
import {ACPHost} from '../acp-host.mjs';
import {RemoteChatTools} from '../remote-chat-tools.mjs';
import {createRemotePiRuntime,bindRemotePiCleanup} from '../remote-pi-runtime.mjs';
import {discoverPi,isolatedArgs} from '../pi-rpc.mjs';
import {cardRunPrompt} from '../pi-environment.mjs';
import {cardToolDefinitions} from '../../../server/card-tools.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Store,sha} from '../../../server/store.mjs';
import {AgentModule} from '../../../server/agents.mjs';
import {AgentCollaboration} from '../../../server/agent-collaboration.mjs';
import {RemoteAgentChat} from '../../../server/remote-agent-chat.mjs';
import {RemoteAgentTools} from '../../../server/remote-agent-tools.mjs';
import {CardToolRoutes} from '../../../server/card-tool-routes.mjs';
import {RunService} from '../../../server/runs.mjs';
import {compileHarness} from '../../../packages/capabilities/agent-harness.mjs';

async function check(kind){
 assert.ok(['pi','codex'].includes(kind));
 const started=Date.now(),host=new ACPHost(tmpdir()),calls=[],reads=new Set();
 const root=mkdtempSync(join(tmpdir(),'tormie-live-synthetic-')),store=new Store(root);
 const user=store.createUser('live@synthetic.invalid',randomUUID()).id,sessionHash=sha(store.issueSession(user).token);
 const agents=new AgentModule(store),hosts=new AgentCollaboration({store,agents});
 const runs=new RunService({store,agents,config:{}}),chat=new RemoteAgentChat({store,agents,hosts,runs});
 hosts.remoteChat=chat;
 const mac=randomUUID(),local=randomUUID();
 hosts.registerHost(user,sessionHash,{host_id:mac,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic '+kind,kind,revision:1,enabled:true,ready:true,busy:false}]});
 const agent=chat.list(user)[0].id;
 const cards=new CardToolRoutes({store,agents});
 const tools=chat.tools=new RemoteAgentTools({store,remoteChat:chat,cardTools:cards,agentTools:hosts,runs});
 const notes=['海棠项目确定周五试用。','海棠项目需要修正导出格式。','杉木项目周二交付样书。','杉木项目印数为 730 本。'].map(text=>store.createRecord(user,{text},randomUUID()));
 cards.save(user,agent,{expected_generation:cards.snapshot(user,agent).generation,enabled:true,tools:cardToolDefinitions.map(t=>t.name).filter(n=>n!=='tormie_collection_save'),scope:{kind:'library'}},randomUUID());
 const recent=process.env.TORMIE_QA_RECENT==='1';
 if(recent)store.createRecord(user,{text:'历史项目：去年已归档。',captured_at:new Date(Date.now()-365*86400000).toISOString()},randomUUID());
 const sent=chat.send(user,sessionHash,{agent_id:agent,text:recent?'我大概最近做做了多少个笔记啊，是否可以帮我整理一下':'这是合成验收数据。请用笔记统计工具查询工作区的笔记总数，每页列出两条，逐页查完，再用读取工具读完所有原文。按项目简短整理，中文回答，每条结论附原文引用。不修改任何内容。',sources:[]});
 const task=chat.claim(user,sessionHash,mac).task,run={id:sent.run.id,agentId:local,remoteChat:task};
 const identity=[user,sessionHash,mac,task.id],lease={lease_id:task.lease_id,runtime_id:randomUUID()};
 const heartbeat=setInterval(()=>{
  hosts.heartbeatHost(user,sessionHash,mac);
  chat.renew(user,mac,[task]);
 },15000);
 const broker={
  validateLease:async()=>tools.check(...identity,lease),
  discover:async()=>tools.discover(...identity,lease),
  async call(input){
   const result=await tools.invoke(...identity,{...lease,...input}).catch(error=>{
    console.log(kind,input.name,error.status,error.code);
    throw error;
   });
   calls.push(input.name);
   console.log(kind,Math.round((Date.now()-started)/1000),input.name);
   if(input.name==='tormie_notes_read'){
    for(const item of result.result.items??[result.result])if(item.text)reads.add(item.ref.record_id);
   }
   return result;
  }
 };
 const scoped=new RemoteChatTools({broker,onFailure:code=>{run.failureCode??=code;}});
 let isolated;
 try{
  const scopedTools=await scoped.prepare(kind);
  const executable=execFileSync('/usr/bin/which',[kind],{encoding:'utf8'}).trim();
  const instructions=compileHarness({name:kind,hasGuide:true}).text+'\nUse only Tormie tools to answer the user. Never use native file or shell tools.';
  const profile={kind,executable,instructions,scopedTools};
  if(kind==='pi'){
   const pi=await discoverPi(tmpdir(),executable);
   if(process.env.TORMIE_QA_PI_MODEL){
    const selected=pi.models.find(m=>m.id===process.env.TORMIE_QA_PI_MODEL);
    assert.ok(selected,'Select an installed Pi model.');
    pi.model=selected.id;pi.provider=selected.provider;
   }
   console.log(kind,pi.version,pi.model);
   isolated=createRemotePiRuntime({...pi});
   Object.assign(profile,{args:['--mode','rpc','--no-session',...isolatedArgs,'--no-tools','--system-prompt',instructions],provider:pi.provider,model:pi.model,cwd:isolated.cwd});
  }
  const session=scoped.rpc=new AgentSession({host,owner:{id:user,origin:'https://synthetic.invalid'},profile,run,validate:broker.validateLease,env:isolated?.env});
  if(isolated)bindRemotePiCleanup(session,isolated);
  await session.connect();
  const done=new Promise(resolve=>scoped.on(event=>{if(event.type==='message_end')resolve(event.message);}));
  await scoped.command('prompt',{message:cardRunPrompt(run,{messages:[]})});
  const result=await done;
  const text=result.content[0].text;
  console.log(kind,{duration:(Date.now()-started)/1000,code:run.failureCode,delivered:scoped.native.delivered,reads:reads.size,prompts:session.client.counter-2},text);
  assert.equal(result.stopReason,'stop');
  assert.equal(session.client.counter,3);
  for(const note of notes)assert.ok(reads.has(note.id),'Each current original must be inspected.');
  assert.ok(calls.includes('tormie_notes_stats'));
  if(!recent)assert.ok(calls.filter(n=>n==='tormie_notes_list').length>=2);
  else assert.doesNotMatch(text,/历史项目/);
  for(const word of ['海棠','杉木','730','周五','周二','导出'])assert.ok(text.includes(word),word);
  assert.match(text,/(?:4|四)[*\s]*(?:条|篇|个|份)/);
  for(const group of [notes.slice(0,2),notes.slice(2)])assert.ok(group.some(({id})=>text.includes('#tormie-source/'+id+'/1/original_text')));
  const admitted=new Set(tools.finalSources(user,task.id).map(r=>r.record_id));
  for(const note of notes)assert.ok(admitted.has(note.id));
  assert.equal(chat.complete(...identity,{lease_id:task.lease_id,status:'complete',text,artifacts:[]}).status,'complete');
  const saved=store.message(store.db.prepare('SELECT m.* FROM messages m JOIN runs r ON r.message_id=m.id WHERE r.user_id=? AND r.id=?').get(user,sent.run.id));
  const inspected=new Set(saved.citation_sources.map(ref=>ref.record_id));
  for(const note of notes)assert.ok(inspected.has(note.id));
  for(const [,id] of text.matchAll(/#tormie-source\/([a-f0-9-]+)\//g)){
   assert.ok(inspected.has(id)&&notes.some(note=>note.id===id),'Only source links to current, verified notes are allowed.');
  }
  console.log(kind,'verified saved citation sources');
  assert.equal(saved.text,text);
 }finally{clearInterval(heartbeat);await scoped.terminate();host.close();isolated?.cleanup();chat.close();hosts.close();store.close();rmSync(root,{recursive:true,force:true});}
}
const results=await Promise.allSettled((process.argv.length>2?process.argv.slice(2):['pi','codex']).map(check));
for(const item of results)if(item.status==='rejected'){console.error(item.reason.message);process.exitCode=1;}
