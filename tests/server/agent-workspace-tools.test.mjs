import test from 'node:test';
import assert from 'node:assert/strict';
import { RunWorkspaceTools } from '../../server/run-workspace-tools.mjs';

test('workspace tool reading is tied to the frozen revision and selects one bounded file',()=>{
  let calls=0;
  const service={workspace:{snapshot(user,agent,revision,options){
    calls++;
    assert.equal(user,'synthetic-owner');assert.equal(agent,'tormie');assert.equal(revision,2);
    assert.deepEqual(options.paths,['blogs/draft.md']);
    return {files:[{path:'blogs/draft.md',revision:1,hash:'checksum',content:'Private fake text.'}]};
  }}};
  const input={agent_id:'tormie',workspace_selection:{revision:2},workspace_tools_authorized:true};
  const tools=new RunWorkspaceTools(service,{id:'run-1',user_id:'synthetic-owner'},input);
  const args={action:'read',path:'blogs/draft.md',offset:8,limit:4};
  const result=tools.invoke(args);
  assert.equal(result.text,'fake');
  assert.equal(calls,1);
  assert.throws(()=>tools.invoke({action:'read',path:'../hidden'}),error=>error.status===400);
  input.terminal_read_tools=true;
  assert.throws(()=>tools.invoke(args),error=>error.status===403);
});

test('internal proposal writes a pending suggestion with one stable receipt key',()=>{
  const receipts=[];
  const service={workspace:{propose(user,agent,actor,args,key){
    receipts.push({user,agent,actor,args,key});return {id:'synthetic-proposal',status:'pending'};
  }},store:{receiptHash:()=> 'synthetic-payload-hash'}};
  const input={agent_id:'tormie',workspace_tools_authorized:true,workspace_selection:{revision:2}};
  const tools=new RunWorkspaceTools(service,{id:'run-1',user_id:'synthetic-owner'},input);
  const args={action:'propose',changes:[{op:'create',path:'blogs/draft.md',content:'Synthetic draft'}]};
  assert.equal(tools.invoke(args).proposal.status,'pending');
  tools.invoke(args);
  assert.equal(receipts[0].key,receipts[1].key);
  assert.equal(receipts[0].args.base_revision,2);
  assert.equal(receipts[0].actor.id,'run:run-1');
});

test('scheduled Agent can only submit dated or blog output proposals to the reviewed workspace',()=>{
  const receipts=[];
  const service={workspace:{propose(user,agent,actor,args){
    receipts.push({agent,actor,args});return {id:'scheduled-synthetic-proposal',status:'pending'};
  }},store:{receiptHash:()=> 'synthetic-scheduled-hash'}};
  const input={agent_id:'tormie',workspace_tools_authorized:true,workspace_selection:{revision:2},workspace_proposal_only:true,
    workspace_proposal_revision:8,workspace_proposal_agent:'synthetic-mac-workspace'};
  const tools=new RunWorkspaceTools(service,{id:'scheduled-run',user_id:'synthetic-owner'},input);
  assert.throws(()=>tools.invoke({action:'list'}),error=>error.status===403);
  assert.throws(()=>tools.invoke({action:'propose',changes:[{op:'replace',path:'HEARTBEAT.md',content:'new command'}]}),error=>error.status===400);
  assert.throws(()=>tools.invoke({action:'propose',changes:[{op:'delete',path:'blogs/old.md'}]}),error=>error.status===400);
  assert.equal(tools.invoke({action:'propose',changes:[{op:'create',path:'blogs/scheduled.md',content:'Draft.'}]}).proposal.status,'pending');
  assert.deepEqual(receipts.map(entry=>[entry.agent,entry.args.base_revision,entry.actor.paths]),[['synthetic-mac-workspace',8,['memory/*','blogs/*']]]);
});

test('a mistaken memory path gets safe repair instructions without a read or draft',()=>{
  const input={agent_id:'tormie',workspace_tools_authorized:true,workspace_selection:{revision:2}};
  const tools=new RunWorkspaceTools({workspace:{}},{id:'run-1',user_id:'owner'},input);
  const repair=tools.attempt({action:'read',path:'memory.md'});
  assert.equal(repair.error.code,'invalid_workspace_path');
  assert.match(repair.error.hint,/MEMORY\.md/);
  assert.equal(repair.result,undefined);
  assert.throws(()=>tools.attempt({action:'read',path:'BOOTSTRAP.md'}),{code:'workspace_path_denied'});
  input.workspace_tools_authorized=false;
  assert.throws(()=>tools.attempt({action:'list'}),{code:'workspace_tools_unavailable'});
});
