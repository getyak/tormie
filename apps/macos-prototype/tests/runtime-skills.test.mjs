import test from 'node:test';
import assert from 'node:assert/strict';
import {CapabilityRuntime} from '../capability-runtime.mjs';

test('a Skill result is withheld when an Agent is revoked during its bounded read',async()=>{
 const agent={id:'agent',enabled:true},run={id:'run',threadId:'thread',agentId:'agent',direct:true,status:'running'},store={data:{agents:[agent]}};
 let release;const runtime=new CapabilityRuntime({current:()=>true,publish:()=>{},skillAccess:async()=>new Promise(resolve=>{release=()=>resolve({text:'Synthetic confidential reference'});})});
 const token=runtime.register('thread',{store,epoch:1});runtime.begin(run,store,1);
 const read=runtime.skill(token,{runId:'run',operation:'skill-read',skillId:'selected',version:1});
 await Promise.resolve();await Promise.resolve();agent.enabled=false;release();await assert.rejects(read,/Agent|available/i);runtime.close();
});
test('Skill broker identity comes only from the active run and metadata is MCP-readable',async()=>{
 const run={id:'run',threadId:'thread',agentId:'agent',direct:true,status:'running'},store={data:{agents:[{id:'agent',enabled:true}]}};let seen;
 const runtime=new CapabilityRuntime({current:()=>true,publish:()=>{},skillAccess:async(_store,context)=>{seen=context.run;return {skills:[{id:'selected',version:2}]};}});
 const token=runtime.register('thread',{store,epoch:1});runtime.begin(run,store,1);const result=await runtime.skill(token,{runId:'run',operation:'skills-list'});assert.equal(seen,run);assert.equal(JSON.parse(result.content[0].text).skills[0].version,2);
 await assert.rejects(runtime.skill(token,{runId:'other',operation:'skills-list'}),/run|workspace/i);runtime.close();
});
