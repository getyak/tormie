import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {AgentHost} from '../agent-host.mjs';

function fixture(t){
 const id=randomUUID(),task={id:randomUUID(),local_agent_id:id,agent_revision:1,prompt:'Synthetic delegated task',sources:[],lease_id:randomUUID()},calls=[];
 const store={data:{agents:[{id,kind:'pi',name:'Synthetic Pi',enabled:true,revision:1}],runs:[]},save(){}};
 let claimed=false,admitted=0,rejectResult=false;const account={status:'signed_in',epoch:1,store,current:(epoch,s)=>epoch===account.epoch&&s===account.store,async signedInRequest(path,options={}){calls.push({path,body:options.body});if(path.endsWith('/settings/claim'))return {command:null};if(path.endsWith('/claim')){if(claimed)return {task:null};claimed=true;return {task};}if(path.endsWith('/result')&&rejectResult)throw Error('Synthetic lost acknowledgement');return {host:{id:store.data.agentHostID},cancel_task_ids:[]};}};
 const host=new AgentHost({account,getStore:()=>store,getHost:()=>({connected:true}),admit:(received)=>{assert.equal(received.id,task.id);admitted++;const run={id:randomUUID(),agentId:id,status:'running',text:'',artifacts:[]};store.data.runs.push(run);return run;},cancel:async run=>{run.status='cancelled';}});
 t.after(()=>host.close());return {host,store,account,task,calls,admitted:()=>admitted,failResults:()=>{rejectResult=true;},allowResults:()=>{rejectResult=false;}};
}
test('outbound host registers real Pi metadata and admits a claimed task once',async t=>{
 const f=fixture(t);await f.host.tick();await f.host.tick();assert.equal(f.admitted(),1);
 const registration=f.calls.find(x=>x.path==='agent-hosts');assert.ok(registration);assert.equal(registration.body.agents.length,1);assert.equal(registration.body.agents[0].name,'Synthetic Pi');
 assert.ok(!JSON.stringify(registration).includes('workspace'));assert.ok(!JSON.stringify(f.calls).includes('token'));
});
test('confirmed completion is persisted and safely retried after a lost response',async t=>{
 const f=fixture(t);await f.host.tick();Object.assign(f.store.data.runs[0],{status:'completed',text:'Synthetic confirmed result.'});f.failResults();await f.host.tick();
 const first=f.calls.find(x=>x.path.endsWith('/result'));assert.equal(first.body.status,'complete');f.allowResults();await f.host.tick();
 const results=f.calls.filter(x=>x.path.endsWith('/result'));assert.equal(results.length,2);assert.deepEqual(results[0].body,results[1].body);assert.equal(f.admitted(),1);
});
test('account changes prevent stale task completion and further claims',async t=>{
 const f=fixture(t);await f.host.tick();f.account.status='signed_out';f.store.data.runs[0].status='completed';await f.host.tick();assert.equal(f.calls.filter(x=>x.path.endsWith('/result')).length,0);
});
test('interrupted local work reports uncertainty without executing again',async t=>{
 const f=fixture(t);await f.host.tick();f.store.data.runs[0].status='interrupted';await f.host.tick();assert.equal(f.calls.find(x=>x.path.endsWith('/result')).body.status,'uncertain');assert.equal(f.admitted(),1);
});
test('a crash after task receipt persistence reports uncertainty and releases the host',async t=>{
 const f=fixture(t);await f.host.tick();const receipt=f.store.data.agentTaskReceipts[f.task.id];receipt.runId=null;f.store.data.runs=[];await f.host.tick();
 assert.equal(f.calls.find(x=>x.path.endsWith('/result')).body.status,'uncertain');assert.equal(receipt.acknowledged,true);assert.equal(f.admitted(),1);
});
test('a new sign-in rotates the host binding and acknowledges stopped old tasks without re-execution',async t=>{
 const f=fixture(t);await f.host.tick();const old=f.store.data.agentHostID,request=f.account.signedInRequest;
 f.account.epoch++;f.account.signedInRequest=async(path,options)=>{if(path==='agent-hosts'&&options.body.host_id===old)throw Object.assign(Error('Old session binding'),{status:403,code:'host_session_mismatch'});return request(path,options);};
 await f.host.tick();assert.notEqual(f.store.data.agentHostID,old);assert.equal(f.store.data.agentTaskReceipts[f.task.id].acknowledged,false);assert.equal(f.store.data.runs[0].status,'cancelled');assert.equal(f.admitted(),1);
 await f.host.tick();assert.equal(f.store.data.agentTaskReceipts[f.task.id].acknowledged,true);const stop=f.calls.find(x=>x.path==='agent-hosts/'+f.store.data.agentHostID+'/tasks/'+f.task.id+'/result');assert.equal(stop.body.status,'cancelled');assert.equal(f.admitted(),1);
});
