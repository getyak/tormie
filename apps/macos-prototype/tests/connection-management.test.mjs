import test from 'node:test';
import assert from 'node:assert/strict';
import {CapabilityRuntime} from '../capability-runtime.mjs';
import {CONNECTION_MANAGEMENT_ID,connectionManagementConnection,invokeConnectionManagement} from '../connection-management.mjs';
import {selectedPiTools} from '../pi-environment.mjs';

test('local Agent setup is metadata-only, remains account-bound and conversation-only has no setup tool',async()=>{
 const agent={id:'local',enabled:true,revision:1,connectionManagement:true,accountAgentID:'canonical-mac',capabilities:{connections:[]},accountManifest:{mode:'custom',agent_id:'canonical-mac'}};
 const profile=structuredClone(agent),run={id:'run',threadId:'thread',agentId:agent.id,direct:true,status:'running',profile};
 const store={data:{agents:[agent],records:[],runs:[run],capabilityLibrary:{connections:[]}}};
 const calls=[];const account={configuration:{capabilities:{connection_management:true}}};
 const capabilities={validate:async()=>{},request:async(_store,_epoch,path,options)=>{calls.push({path,options});return {request:{id:'synthetic-request',agent_id:agent.accountAgentID,status:'awaiting_review',review_url:'https://tormie.example.invalid/review'}};}};
 const runtime=new CapabilityRuntime({current:()=>true,publish:()=>{},call:async(_connection,input,_store,context)=>invokeConnectionManagement({account,capabilities,store,epoch:1,run,input:{...input,requestId:context.requestId}})});
 const token=runtime.register('thread',{profile,store,epoch:1});runtime.begin(run,store,1);
 assert.ok(selectedPiTools(profile).includes('tormie_service'));assert.equal(connectionManagementConnection({...profile,accountManifest:{mode:'none'}}),null);
 const input={connectionId:CONNECTION_MANAGEMENT_ID,name:'tormie_connection_propose',arguments:{preset_id:'notion'},runId:'run',callId:'setup'};
 const result=await runtime.invoke(token,input);assert.match(result.content[0].text,/awaiting_review/);assert.equal(run.status,'running');assert.equal(runtime.pending.size,0);
 assert.equal(calls[0].path,'connection-requests');assert.equal(calls[0].options.body.agent_id,'canonical-mac');assert.equal(calls.some(call=>/decision|grant/.test(call.path)),false);
 await runtime.invoke(token,input);assert.equal(calls.length,1);
 await assert.rejects(runtime.invoke(token,{...input,callId:'forged',arguments:{preset_id:'notion',approved:true}}),/advertised/);
 agent.accountManifest.mode='none';await assert.rejects(runtime.invoke(token,{...input,callId:'none'}),/unavailable/);runtime.close();
});
