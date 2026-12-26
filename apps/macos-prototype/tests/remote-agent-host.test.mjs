import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AgentHost} from '../agent-host.mjs';
import {LocalStore} from '../local-store.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function fixture(t,{kind='codex'}={}) {
 const id=randomUUID(),task={id:randomUUID(),transport:'chat',local_agent_id:id,agent_revision:1,lease_id:randomUUID(),prompt:'Synthetic phone question',sources:[],history:[]};
 const store={data:{agents:[{id,kind,name:'Synthetic '+kind,enabled:true,revision:1}],runs:[]},save(){}};
 const calls=[];let claims=0,admissions=0,rejectResult=false,heartbeatCancels=[];
 const account={status:'signed_in',epoch:1,store,current:(epoch,s)=>epoch===account.epoch&&s===account.store,async signedInRequest(path,options={}){
  calls.push({path,body:structuredClone(options.body)});
  if(path.endsWith('/chats/claim'))return {task:claims++===0?task:null};
  if(path.endsWith('/claim'))return {task:null};
  if(path.endsWith('/result')&&rejectResult)throw Error('Synthetic lost acknowledgement');
  return {host:{id:store.data.agentHostID},cancel_task_ids:heartbeatCancels};
 }};
 const options={account,getStore:()=>store,getHost:()=>({connected:false}),getHarnesses:()=>[{kind:'pi',connected:false},{kind:'codex',connected:true},{kind:'claude',connected:false}],admit(){throw Error('Chat used delegated admission');},admitChat(received,agent){assert.equal(received.id,task.id);assert.equal(agent.id,id);admissions++;const run={id:randomUUID(),agentId:id,profile:{kind},remoteChat:{id:task.id},status:'running',text:'',artifacts:[]};store.data.runs.push(run);return run;},cancel:async run=>{run.status='cancelled';}};
 const host=new AgentHost(options);t.after(()=>host.close());
 return {host,options,store,account,calls,task,admissions:()=>admissions,failResults:()=>{rejectResult=true;},allowResults:()=>{rejectResult=false;},cancelRemote:()=>{heartbeatCancels=[task.id];}};
}

test('contacts advertise each configured harness readiness without leaking local setup',t=>{
 const f=fixture(t);f.store.data.agents.push({id:randomUUID(),kind:'pi',name:'Pi',enabled:true,revision:3},{id:randomUUID(),kind:'claude',name:'Claude',enabled:true,revision:4},{id:randomUUID(),kind:'tormie',name:'Cloud',enabled:true,revision:1});
 const agents=f.host.metadata(f.store);assert.equal(agents.length,3);
 assert.equal(agents.find(x=>x.kind==='codex').ready,true);assert.equal(agents.find(x=>x.kind==='pi').ready,false);assert.equal(agents.find(x=>x.kind==='claude').ready,false);
 assert.equal(agents[0].workspace,undefined);assert.equal(agents[0].instructions,undefined);
});

test('a connected Codex claims remote chat while Pi is offline and retries only its chat result',async t=>{
 const f=fixture(t);await f.host.tick();assert.equal(f.admissions(),1);
 const registration=f.calls.find(x=>x.path==='agent-hosts');assert.match(registration.body.installation_id,/^[a-f\d-]{36}$/);
 assert.equal(f.store.data.agentTaskReceipts[f.task.id].transport,'chat');
 Object.assign(f.store.data.runs[0],{status:'completed',text:'Synthetic confirmed phone reply.'});f.failResults();await f.host.tick();
 const resultPath='agent-hosts/'+f.store.data.agentHostID+'/chats/'+f.task.id+'/result';
 assert.equal(f.calls.find(x=>x.path===resultPath).body.status,'complete');f.allowResults();await f.host.tick();
 const results=f.calls.filter(x=>x.path===resultPath);assert.equal(results.length,2);assert.deepEqual(results[0].body,results[1].body);assert.equal(f.admissions(),1);
 assert.equal(f.calls.some(x=>x.path.includes('/tasks/')||x.path.startsWith('agent-delegations/')),false);
});

test('remote admission interrupted before run persistence reports uncertainty after a helper restart',async t=>{
 const f=fixture(t);await f.host.tick();const receipt=f.store.data.agentTaskReceipts[f.task.id];assert.ok(receipt);
 receipt.runId=null;f.store.data.runs=[];f.host.close();const restarted=new AgentHost(f.options);t.after(()=>restarted.close());await restarted.tick();
 const result=f.calls.find(x=>x.path.endsWith('/chats/'+f.task.id+'/result'));assert.equal(result.body.status,'uncertain');assert.equal(receipt.acknowledged,true);assert.equal(f.admissions(),1);
});

test('remote claim acknowledgement cannot admit or write into a replaced account',async t=>{
 const f=fixture(t),request=f.account.signedInRequest;
 f.account.signedInRequest=async(path,options)=>{const reply=await request(path,options);if(path.endsWith('/chats/claim')){f.account.epoch++;f.account.store={data:{agents:[],runs:[]}};}return reply;};
 await f.host.tick();assert.equal(f.calls.some(x=>x.path.endsWith('/chats/claim')),true);assert.equal(f.admissions(),0);assert.equal(f.store.data.agentTaskReceipts[f.task.id],undefined);
});

test('an existing host identity becomes its installation identity during migration',async t=>{
 const f=fixture(t),previousHost=randomUUID();f.store.data.agentHostID=previousHost;await f.host.tick();assert.equal(f.store.data.agentInstallationID,previousHost);assert.equal(f.calls.find(x=>x.path==='agent-hosts').body.installation_id,previousHost);
});

test('active local work and unacknowledged results prevent another remote claim',async t=>{
 const f=fixture(t),local={id:randomUUID(),agentId:f.store.data.agents[0].id,profile:{kind:'codex'},status:'running'};f.store.data.runs.push(local);
 await f.host.tick();assert.equal(f.calls.some(x=>x.path.endsWith('/chats/claim')),false);
 local.status='completed';await f.host.tick();assert.equal(f.admissions(),1);Object.assign(f.store.data.runs[1],{status:'completed',text:'Synthetic result.'});f.failResults();await f.host.tick();
 assert.equal(f.calls.filter(x=>x.path.endsWith('/chats/claim')).length,1);assert.equal(f.store.data.agentTaskReceipts[f.task.id].acknowledged,false);
});

test('a persisted running remote receipt recovers as uncertain without replaying execution',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-chat-receipt-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const f=fixture(t);let persistent=new LocalStore(directory);
 persistent.data.agents=structuredClone(f.store.data.agents);f.account.store=persistent;
 const options={...f.options,getStore:()=>persistent,admitChat(task,agent){const run={id:randomUUID(),agentId:agent.id,profile:{kind:'codex'},status:'running',remoteChat:{id:task.id},text:''};persistent.data.runs.push(run);return run;}};
 const first=new AgentHost(options);await first.tick();first.close();const installation=persistent.data.agentInstallationID;assert.ok(persistent.data.agentTaskReceipts[f.task.id]?.runId);
 persistent=new LocalStore(directory);f.account.store=persistent;assert.equal(persistent.data.runs[0].status,'interrupted');
 let replayed=false;const recovered=new AgentHost({...options,admitChat(){replayed=true;throw Error('Execution replayed');}});t.after(()=>recovered.close());await recovered.tick();
 assert.equal(replayed,false);assert.equal(persistent.data.agentInstallationID,installation);assert.equal(persistent.data.agentTaskReceipts[f.task.id].result.status,'uncertain');assert.equal(persistent.data.agentTaskReceipts[f.task.id].acknowledged,true);
 assert.equal(f.calls.find(x=>x.path.endsWith('/chats/'+f.task.id+'/result')).body.status,'uncertain');
});

test('heartbeat cancellation applies to remote chat before reporting its terminal receipt',async t=>{
 const f=fixture(t);await f.host.tick();assert.equal(f.admissions(),1);f.cancelRemote();await f.host.tick();
 assert.equal(f.store.data.runs[0].status,'cancelled');assert.equal(f.calls.find(x=>x.path.endsWith('/chats/'+f.task.id+'/result')).body.status,'cancelled');
});

test('host rotation retains stable installation identity and stops old remote work',async t=>{
 const f=fixture(t);await f.host.tick();const oldHost=f.store.data.agentHostID,installation=f.store.data.agentInstallationID,request=f.account.signedInRequest;assert.ok(installation);
 f.account.epoch++;f.account.signedInRequest=async(path,options)=>{if(path==='agent-hosts'&&options.body.host_id===oldHost)throw Object.assign(Error('Synthetic old session'),{status:403,code:'host_session_mismatch'});return request(path,options);};
 await f.host.tick();assert.notEqual(f.store.data.agentHostID,oldHost);assert.equal(f.store.data.agentInstallationID,installation);assert.equal(f.store.data.runs[0].status,'cancelled');assert.equal(f.store.data.agentTaskReceipts[f.task.id].acknowledged,false);
 await f.host.tick();assert.equal(f.calls.filter(x=>x.path==='agent-hosts').at(-1).body.installation_id,installation);assert.equal(f.admissions(),1);assert.equal(f.store.data.agentTaskReceipts[f.task.id].acknowledged,true);
 const stop=f.calls.find(x=>x.path==='agent-hosts/'+f.store.data.agentHostID+'/chats/'+f.task.id+'/result');assert.equal(stop.body.status,'cancelled');
});

test('an expired remote claim never admits new local execution',async t=>{
 const f=fixture(t);f.task.deadline_at=Date.now()-1;await f.host.tick();assert.equal(f.admissions(),0);assert.equal(f.store.data.agentTaskReceipts[f.task.id].result.status,'uncertain');
});
test('terminal host outcomes are flushed before the outer task can be acknowledged',async t=>{
 const f=fixture(t);await f.host.tick();const run=f.store.data.runs[0];run.status='completed';run.text='Synthetic reply';let recovered=false,attempts=0;
 f.host.flushOutcomes=async()=>{attempts++;if(!recovered)throw Error('Synthetic receipt not delivered');};
 await f.host.tick();assert.equal(f.calls.some(call=>call.path.endsWith('/chats/'+f.task.id+'/result')),false);
 recovered=true;await f.host.tick();assert.equal(attempts,2);assert.equal(f.calls.filter(call=>call.path.endsWith('/chats/'+f.task.id+'/result')).length,1);
});

test('a restarted Mac only resumes the reviewed call from its original persisted runtime',async t=>{
 const f=fixture(t);
 await f.host.tick();f.host.close();
 const run=f.store.data.runs[0],task=f.task,review={call_id:'original',name:'synthetic',arguments:{title:'AB'}};
 run.status='interrupted';
 Object.assign(run.remoteChat,{runtime_id:randomUUID(),host_id:f.store.data.agentHostID,review_recovery:true});
 const original=f.account.signedInRequest;
 let polls=0,recovered=0;
 f.account.signedInRequest=async(path,options)=>{
  if(!path.endsWith('/result'))return original(path,options);
  assert.equal(options.body.review_runtime,run.remoteChat.runtime_id);
  polls++;
  return {task:{id:task.id,status:polls>=3?'complete':'suspended',...(polls===2?{resume:review}:{})}};
 };
 const host=new AgentHost({...f.options,resumeReview:async(store,epoch,prior,input)=>{
  assert.equal(prior.id,run.id);assert.deepEqual(input,review);recovered++;
 }});
 t.after(()=>host.close());
 let checking=true;
 host.getHost=()=>({checking});
 host.getHarnesses=()=>checking?[]:f.options.getHarnesses();
 await host.tick();
 assert.equal(host.registered,null);
 assert.equal(polls,0);
 checking=false;
 await host.tick();
 assert.equal(f.store.data.agentTaskReceipts[task.id].acknowledged,false);
 await host.tick();await host.tick();await host.tick();
 assert.equal(f.store.data.agentTaskReceipts[task.id].acknowledged,true);
 assert.equal(recovered,1);assert.equal(f.admissions(),1);
});
