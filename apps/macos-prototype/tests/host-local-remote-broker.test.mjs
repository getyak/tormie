import test from 'node:test';
import assert from 'node:assert/strict';
import {HostLocalRemoteBroker} from '../host-local-remote-broker.mjs';
function fixture(){
 const schemaHash='a'.repeat(64),tool={name:'lookup',schemaHash,inputSchema:{type:'object',properties:{value:{type:'string'}}},description:'Synthetic local lookup'};
 const connection={id:'local',kind:'mcp',location:'local',status:'connected',generation:2,tools:[tool]};
 const agent={id:'agent',revision:3,enabled:true,capabilities:{connections:[{id:'local',tools:['lookup'],schemaHashes:{lookup:schemaHash}}]}};
 const run={id:'run',agentId:'agent',status:'running',profile:{revision:3}};
 const store={data:{agentInstallationID:'installation',agents:[agent],capabilityLibrary:{connections:[connection]}},save(){}};
 const descriptor={name:'host_alias',original_name:'lookup',connection_id:'opaque',localConnectionId:'local',schemaHash,location:'host',installation_id:'installation'};
 const calls=[];let effects=0,reply='dispatch',failAck=false;
 const remote={async discover(){return {tools:[descriptor],grounding:{}};},async call(input){calls.push(input);if(input.phase){if(failAck)throw Error('Lost acknowledgment');return {status:'complete',result:input.outcome.result};}if(reply==='waiting')return {status:'awaiting_approval'};return {status:'host_dispatch',dispatch_nonce:'nonce',connection_id:'opaque',localConnectionId:'local',name:'lookup',schemaHash,arguments:input.arguments};}};
 const broker=new HostLocalRemoteBroker({broker:remote,store,agent,run,publish:()=>store.save(),client:{async call(row,input){effects++;assert.equal(row,connection);assert.equal(input.isCurrent(),true);return {content:[{type:'text',text:'Synthetic local result'}]};}}});
 return {broker,remote,store,agent,run,tool,calls,effects:()=>effects,setReply:v=>reply=v,setFailAck:v=>failAck=v,input:{name:'host_alias',call_id:'call',arguments:{value:'synthetic'}}};
}
test('remote host catalog gains only selected locally granted schemas; exact review controls real dispatch',async()=>{
 const f=fixture(),catalog=await f.broker.discover();assert.deepEqual(catalog.tools[0].inputSchema,f.tool.inputSchema);
 f.setReply('waiting');assert.equal((await f.broker.call(f.input)).status,'awaiting_approval');assert.equal(f.effects(),0);
 f.setReply('dispatch');assert.equal((await f.broker.call(f.input)).status,'complete');assert.equal(f.effects(),1);assert.equal(f.run.hostLocalCalls[0].status,'confirmed');
 await f.broker.call(f.input);assert.equal(f.effects(),1);
});
test('a lost result acknowledgment retries its same outcome, never the local effect',async()=>{
 const f=fixture();await f.broker.discover();f.setFailAck(true);await assert.rejects(f.broker.call(f.input));assert.equal(f.effects(),1);
 f.setFailAck(false);assert.equal((await f.broker.call(f.input)).status,'complete');assert.equal(f.effects(),1);assert.equal(f.calls.at(-1).phase,'dispatch-result');
});
test('local grant or schema loss prevents dispatch and suppresses prior confirmed evidence',async()=>{
 for(const change of [f=>f.agent.capabilities.connections[0].tools=[],f=>f.tool.schemaHash='b'.repeat(64),f=>f.agent.enabled=false]){
  const f=fixture();await f.broker.discover();change(f);await assert.rejects(f.broker.call(f.input));assert.equal(f.effects(),0);
 }
 const f=fixture();await f.broker.discover();await f.broker.call(f.input);f.agent.enabled=false;await assert.rejects(f.broker.call(f.input));assert.equal(f.effects(),1);
});
test('a persisted unconfirmed dispatch cannot replay after a host runtime restart',async()=>{
 const f=fixture();f.run.hostLocalCalls=[{callId:'call',status:'dispatching',fingerprint:'unknown'}];await f.broker.discover();await assert.rejects(f.broker.call(f.input));assert.equal(f.effects(),0);
});
test('an unpublished endpoint or credential-generation change invalidates the local invocation',async()=>{
 for(const change of [row=>row.url='http://127.0.0.1:9999/other',row=>row.authType='bearer',row=>row.generation++]){
  const f=fixture();await f.broker.discover();change(f.store.data.capabilityLibrary.connections[0]);await assert.rejects(f.broker.call(f.input));assert.equal(f.effects(),0);
 }
});
