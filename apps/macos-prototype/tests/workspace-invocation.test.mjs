import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInvocationWorkspace, workspaceHistory, workspaceContextKey } from '../workspace-invocation.mjs';

function fixture() {
  const store={data:{agentHostID:'synthetic-host'}};
  const agent={id:'synthetic-agent',revision:1};
  let revision=1;
  const requests=[];
  const account={status:'signed_in',epoch:3,configuration:{capabilities:{agent_markdown_workspace:true}},
    current:(epoch,owner)=>epoch===3&&owner===store,
    async signedInRequest(path,options,epoch) {
      requests.push({path,options,epoch});
      const selected=options.body.revision??revision;
      return {enrolled:true,allow_offline:false,workspace:{instructions:'INSTRUCTIONS_'+selected,data:'PRIVATE_DATA_'+selected,
        manifest:{revision:selected,files:[{path:'SOUL.md',hash:String(selected).padStart(64,'0'),revision:selected,status:'included'}]}}};
    }};
  return {store,agent,account,requests,next:()=>revision++};
}

test('new turns refresh context and revalidation asks for the frozen revision',async()=>{
  const f=fixture();
  const first=await loadInvocationWorkspace(f.account,f.store,f.agent,{});
  f.next();
  const next=await loadInvocationWorkspace(f.account,f.store,f.agent,{});
  const checked=await loadInvocationWorkspace(f.account,f.store,f.agent,{},{revision:first.manifest.revision});
  assert.equal(first.instructions,'INSTRUCTIONS_1');
  assert.equal(next.instructions,'INSTRUCTIONS_2');
  assert.equal(workspaceContextKey(checked),workspaceContextKey(first));
  assert.equal(f.requests.length,3);
  assert.equal(f.requests[2].options.body.revision,1);
  assert.doesNotMatch(JSON.stringify(f.store.data),/PRIVATE_DATA/);
});

test('replay preserves human history and withholds assistant content tied to a different workspace',()=>{
  const messages=[{role:'user',runId:'first',text:'question'},
    {role:'assistant',runId:'first',text:'retired details'},{role:'assistant',runId:'second',text:'allowed details'}];
  const runs=[{id:'first',workspaceContextKey:'retired'},{id:'second',workspaceContextKey:'current'}];
  assert.deepEqual(workspaceHistory(messages,runs,'current').map(message=>message.text),['question','allowed details']);
});

test('confirmed local-only Agents keep local chat when the account transport becomes unavailable',async()=>{
  const f=fixture();
  f.account.signedInRequest=async()=>({enrolled:false});
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('offline'),{code:'ECONNREFUSED'});};
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('revoked'),{code:'host_revoked',status:403,responseReceived:true});};
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  await assert.rejects(loadInvocationWorkspace(f.account,f.store,f.agent,{agentRevision:1,remoteChat:{id:'remote',lease_id:'lease'}}),/revoked/);
});

test('an upgraded local Agent with no enrollment cache can still chat without workspace data',async()=>{
  const f=fixture();
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('offline'),{code:'ECONNREFUSED'});};
  assert.equal(f.store.data.workspaceBindings,undefined);
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('revoked'),{code:'host_revoked',status:403,responseReceived:true});};
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  await assert.rejects(loadInvocationWorkspace(f.account,f.store,f.agent,{agentRevision:1,remoteChat:{id:'remote',lease_id:'lease',workspaceRequired:true}}),/revoked/);
  assert.equal(f.store.data.workspaceBindings,undefined);
});

test('enrolled Agents require authorization again and never reuse data from a previous read',async()=>{
  const f=fixture();
  await loadInvocationWorkspace(f.account,f.store,f.agent,{});
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('offline'),{code:'ECONNREFUSED'});};
  await assert.rejects(loadInvocationWorkspace(f.account,f.store,f.agent,{}),/offline/);
  f.store.data.workspaceBindings[f.agent.id].allow_offline=true;
  assert.equal(await loadInvocationWorkspace(f.account,f.store,f.agent,{}),null);
  f.account.signedInRequest=async()=>{throw Object.assign(new Error('revoked'),{code:'host_revoked',status:403,responseReceived:true});};
  await assert.rejects(loadInvocationWorkspace(f.account,f.store,f.agent,{}),/revoked/);
});
