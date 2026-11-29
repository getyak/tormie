import test from 'node:test';
import assert from 'node:assert/strict';
import {createMacWorkspaceTools} from '../workspace-tools.mjs';
import {workspaceHistory} from '../workspace-invocation.mjs';

test('Mac adapters preserve the frozen revision and verify every successful workspace read before replay',async()=>{
 const store={data:{agentHostID:'host'}},requests=[],agent={id:'local',revision:3};
 const run={id:'turn',status:'running',agentRevision:3,remoteChat:{id:'remote',lease_id:'lease'}};
 let currentProof='a'.repeat(64);
 const account={status:'signed_in',epoch:1,current:(epoch,value)=>epoch===1&&value===store,
  signedInRequest:async(path,{body})=>{requests.push({path,body});return body.expected_proof?{proof:currentProof}:{proof:currentProof,result:{text:'SYNTHETIC_READ_RESULT'}};}};
 const tools=createMacWorkspaceTools({account,store,agent,run,workspace:{manifest:{revision:6},tools_available:true}});
 const bridge=tools.bridge({discover:async()=>({tools:[],grounding:{}}),call:async()=>assert.fail('Workspace tool routed to unrelated broker')});
 const available=await bridge.discover(),name='tormie_agent_workspace_file_read';
 assert.ok(available.tools.some(item=>item.name===name));
 await bridge.call({name,arguments:{path:'blogs/demo.md'}});
 assert.deepEqual(requests[0].body,{local_agent_id:'local',local_run_id:'turn',agent_revision:3,revision:6,
  chat_id:'remote',lease_id:'lease',name,arguments:{path:'blogs/demo.md'}});
 await bridge.discover();
 assert.equal(requests[1].body.expected_proof,currentProof);
 assert.doesNotMatch(JSON.stringify(run),/SYNTHETIC_READ_RESULT|blogs\/demo.md/);
 assert.deepEqual(workspaceHistory([{role:'assistant',runId:'turn'}],[run],'same'),[]);
 currentProof='b'.repeat(64);
 await assert.rejects(bridge.discover(),/unavailable/);
});

test('a workspace tool call cannot dispatch after account replacement and cannot commit a proposal',async()=>{
 const store={data:{agentHostID:'host'}},agent={id:'local',revision:1},run={id:'turn',status:'running'};
 let dispatch=0,active=true;
 const account={status:'signed_in',epoch:1,current:()=>active,signedInRequest:async()=>{dispatch++;return {result:{proposal:{status:'pending'}}};}};
 const workspace={manifest:{revision:2},tools_available:true};
 const tools=createMacWorkspaceTools({account,store,agent,run,workspace});
 const input={operation:'call',name:'tormie_agent_workspace_change_propose',arguments:{changes:[{op:'create',path:'blogs/test.md',content:'synthetic proposal'}]}};
 assert.equal((await tools.invoke(input)).structuredContent.proposal.status,'pending');
 assert.doesNotMatch(JSON.stringify(run),/synthetic proposal/);
 active=false;
 await assert.rejects(tools.invoke(input),/unavailable/);
 assert.equal(dispatch,1);
 assert.equal(createMacWorkspaceTools({account,store,agent,run,workspace:{...workspace,tools_available:false}}),null);
});
