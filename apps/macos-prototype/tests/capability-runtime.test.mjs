import test from 'node:test';
import assert from 'node:assert/strict';
import { CapabilityRuntime } from '../capability-runtime.mjs';

function fixture(options={}) {
 let current=true,calls=0;const tool={name:'lookup',description:'Synthetic lookup',inputSchema:{type:'object'},schemaHash:'schema-one'};
 const connection={id:'service',name:'Synthetic service',kind:'mcp',status:'connected',generation:1,tools:[tool]};
 const grant={id:'service',tools:['lookup'],autoApprovedTools:options.auto?['lookup']:[]};
 const agent={id:'a',enabled:true,capabilities:{connections:[grant,{id:'workspace-files',tools:['read'],autoApprovedTools:[]}]}};
 const store={data:{agents:[agent],records:[{id:'record'}],capabilityLibrary:{connections:[connection]},runs:[]},save(){}};
 const profile={tools:['read'],capabilitySnapshot:{connections:[{...structuredClone(grant),generation:1,tools:[structuredClone(tool)]}]}};
 const run={id:'run',threadId:'thread',agentId:'a',recordId:'record',status:'running',profile,toolRequests:[]};store.data.runs.push(run);
 const runtime=new CapabilityRuntime({current:()=>current,publish:()=>{},call:async(...args)=>{calls++;return options.call?options.call(...args):{content:[{type:'text',text:'Actual synthetic result'}]};},approvalTimeoutMs:options.timeout||200});
 const token=runtime.register('thread',{profile,store,epoch:1});runtime.begin(run,store,1);
 const input={runId:'run',callId:'call-one',connectionId:'service',name:'lookup',arguments:{query:'synthetic'}};
 return {runtime,token,input,run,store,agent,connection,get calls(){return calls;},stale(){current=false;}};
}

test('a service tool waits for the exact visible decision, then dispatches only once',async()=>{
 const f=fixture();const pending=f.runtime.invoke(f.token,f.input);assert.equal(f.calls,0);assert.equal(f.run.status,'awaiting_approval');
 const request=f.run.toolRequests[0];assert.equal(request.name,'lookup');assert.deepEqual(request.arguments,{query:'synthetic'});
 f.runtime.decide(f.store,'run',request.id,true);const result=await pending;assert.match(result.content[0].text,/Actual/);assert.equal(f.calls,1);
 assert.deepEqual(await f.runtime.invoke(f.token,f.input),result);assert.equal(f.calls,1);
 assert.throws(()=>f.runtime.decide(f.store,'run',request.id,true),/already|waiting/i);f.runtime.end(f.run);
});

test('decline never dispatches or invents a human message',async()=>{
 const f=fixture();const pending=f.runtime.invoke(f.token,f.input);f.runtime.decide(f.store,'run',f.run.toolRequests[0].id,false);
 assert.equal((await pending).isError,true);assert.equal(f.calls,0);assert.equal(f.run.toolRequests[0].status,'declined');f.runtime.end(f.run);
});

test('frozen and live grants intersect, including file tools and schema identity',async()=>{
 const f=fixture({auto:true});f.agent.capabilities.connections[0].tools=[];
 await assert.rejects(f.runtime.invoke(f.token,f.input),/permission|allowed|grant/i);assert.equal(f.calls,0);
 assert.deepEqual(f.runtime.authorizeFile(f.token,{runId:'run',name:'read'}),{allowed:true});
 assert.throws(()=>f.runtime.authorizeFile(f.token,{runId:'run',name:'write'}),/permission|allowed|grant/i);
 f.agent.capabilities.connections[0].tools=['lookup'];f.connection.tools[0].schemaHash='changed';
 await assert.rejects(f.runtime.invoke(f.token,f.input),/changed|schema/i);f.runtime.end(f.run);
});

test('an account transition or revocation during approval prevents dispatch',async()=>{
 const f=fixture();const pending=f.runtime.invoke(f.token,f.input);const request=f.run.toolRequests[0];f.connection.status='disconnected';
 f.runtime.decide(f.store,'run',request.id,true);await assert.rejects(pending,/connection|available|disconnected/i);assert.equal(f.calls,0);f.runtime.end(f.run);
 const g=fixture();const p=g.runtime.invoke(g.token,g.input);g.stale();g.runtime.close();await assert.rejects(p,/workspace|stopped|active/i);assert.equal(g.calls,0);
});

test('old run IDs and changed duplicate call arguments never borrow a later run lease',async()=>{
 const f=fixture({auto:true});await f.runtime.invoke(f.token,f.input);
 await assert.rejects(f.runtime.invoke(f.token,{...f.input,arguments:{query:'changed'}}),/identity|different|changed/i);
 f.runtime.end(f.run);f.runtime.begin({...f.run,id:'next',status:'running',toolRequests:[]},f.store,1);
 await assert.rejects(f.runtime.invoke(f.token,f.input),/active|run/i);assert.equal(f.calls,1);f.runtime.close();
});

test('uncertain dispatch is persisted and cannot automatically repeat under a new call ID',async()=>{
 const f=fixture({auto:true,call:()=>{throw Object.assign(new Error('Outcome is uncertain'),{code:'connection_call_uncertain'});}});
 await assert.rejects(f.runtime.invoke(f.token,f.input),/uncertain/i);assert.equal(f.run.toolRequests[0].status,'uncertain');
 await assert.rejects(f.runtime.invoke(f.token,{...f.input,callId:'retry'}),/uncertain|inspect/i);assert.equal(f.calls,1);f.runtime.close();
});

test('live revocation reconciles a waiting call without requiring a stale approval click',async()=>{
 const f=fixture();const pending=f.runtime.invoke(f.token,f.input);f.agent.capabilities.connections[0].tools=[];f.runtime.reconcile(f.store);
 await assert.rejects(pending,/permission|allowed/i);assert.equal(f.calls,0);assert.equal(f.run.toolRequests[0].status,'blocked');f.runtime.close();
});

test('revoking automatic approval during a slow catalog lookup closes the dispatch lease',async()=>{
 let release;let dispatches=0;const gate=new Promise(resolve=>{release=resolve;});
 const f=fixture({auto:true,call:async(_connection,options)=>{await gate;if(!options.isCurrent())throw Object.assign(new Error('Lease changed'),{code:'connection_stale'});dispatches++;return {content:[]};}});
 const pending=f.runtime.invoke(f.token,f.input);f.agent.capabilities.connections[0].autoApprovedTools=[];release();
 await assert.rejects(pending,/Lease|grant|changed/i);assert.equal(dispatches,0);assert.equal(f.run.toolRequests[0].status,'blocked');f.runtime.close();
});

test('a known pre-dispatch schema failure is blocked without claiming an uncertain external effect',async()=>{
 const f=fixture({auto:true,call:()=>{throw Object.assign(new Error('Tool schema changed'),{code:'connection_tool_changed'});}});
 await assert.rejects(f.runtime.invoke(f.token,f.input),/schema changed/i);assert.equal(f.run.toolRequests[0].status,'blocked');f.runtime.close();
});

test('direct chats validate their owned run without a fabricated record and retain current grants',async()=>{
 const f=fixture();f.run.direct=true;f.run.recordId=null;f.store.data.records=[];
 assert.deepEqual(await f.runtime.validateContext(f.token,{runId:f.run.id}),{valid:true});
 assert.deepEqual(f.runtime.authorizeFile(f.token,{runId:f.run.id,name:'read'}),{allowed:true});
 f.agent.enabled=false;await assert.rejects(f.runtime.validateContext(f.token,{runId:f.run.id}),/Agent|available/);f.runtime.end(f.run);
 const g=fixture();g.store.data.records=[];await assert.rejects(g.runtime.validateContext(g.token,{runId:g.run.id}),/original|available/);g.runtime.end(g.run);
});
