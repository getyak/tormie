import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentHost} from '../agent-host.mjs';
import {MacLifecycleAPI} from '../mac-lifecycle-api.mjs';
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'tormie-life-api-')),directory=join(root,'accounts','fixture');mkdirSync(directory,{recursive:true});
 const user={id:'fixture-owner',email:'fixture@example.test'},data={format:1,owner:{id:user.id,origin:'https://example.test'},records:[],threads:[],runs:[],agentHostID:'fixture-host'};
 const store={directory,data,save(){writeFileSync(join(directory,'workspace.json'),JSON.stringify(data),{mode:0o600});}};store.save();
 let revokes=0,logout=0,clear=0,finalized=false;
 const account={status:'signed_in',syncStatus:'synced',epoch:1,workspaceKey:'account:fixture',session:{user,token:'synthetic-only'},origin:'https://example.test',settings:{},current:e=>e===account.epoch,close(){},saveSettings(){},vault:{async clear(){clear++;}},async signedInRequest(path){assert.equal(path,'agent-hosts/fixture-host');revokes++;return {ok:true};},async request(_origin,path){assert.equal(path,'auth/logout');logout++;return {ok:true};}};
 const api=new MacLifecycleAPI({root,account,getStore:()=>store,finalize(){finalized=true;}}),context={store,epoch:1,native:true};
 return {root,directory,store,account,api,context,counts:()=>({revokes,logout,clear,finalized})};
}
test('native export and reset require workspace binding; browser cannot choose filesystem destinations',async()=>{
 const f=fixture();try{await assert.rejects(f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'archive')},{...f.context,native:false}),/Mac app/);assert.equal(existsSync(join(f.root,'archive')),false);f.account.epoch=2;await assert.rejects(f.api.handle('GET','/api/lifecycle/inventory',{},f.context),/Sign in/);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('confirmed cleanup waits for actual revocation/logout acknowledgements and preserves another account',async()=>{
 const f=fixture();try{const sibling=join(f.root,'accounts','other');mkdirSync(sibling);writeFileSync(join(sibling,'private.bin'),'synthetic sibling');const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);assert.equal(r.verified,true);const result=await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context);assert.equal(result.cleared,true);assert.equal(existsSync(f.directory),false);assert.equal(readFileSync(join(sibling,'private.bin'),'utf8'),'synthetic sibling');assert.deepEqual(f.counts(),{revokes:1,logout:1,clear:1,finalized:true});}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('offline and failed logout retain local originals and do not claim reset',async()=>{
 const f=fixture();try{const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);f.account.syncStatus='offline';await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/online/);assert.equal(f.counts().revokes,0);f.account.syncStatus='synced';f.account.request=async()=>({ok:false});await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/not acknowledged/);assert(existsSync(join(f.directory,'workspace.json')));assert.equal(f.counts().finalized,false);assert.equal(f.account.status,'signed_in');}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('a later draft is automatically included in a fresh verified archive before cleanup',async()=>{
 const f=fixture();try{const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);f.store.data.clientDrafts={thought:{value:{text:'synthetic late draft'}}};f.store.save();const result=await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context);assert(result.archiveVerified);const {readdirSync}=await import('node:fs');const fresh=readdirSync(f.root).find(n=>n.includes('-latest-'));assert(fresh);assert(readFileSync(join(f.root,fresh,'files/workspace.json'),'utf8').includes('synthetic late draft'));}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('native prepare keeps an unsent capture without creating a note or tool run',async()=>{
 const f=fixture();try{const value=await f.api.handle('POST','/api/lifecycle/prepare',{draft:{text:'Synthetic unsent thought',envelope:{recipient_agent_ids:[]}}},f.context);assert(value.kept);assert.equal(f.store.data.reinstallDraft.text,'Synthetic unsent thought');assert.equal(f.store.data.records.length,0);assert.equal(f.store.data.runs.length,0);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('example mode cannot export the shared data root or another account cache',async()=>{
 const f=fixture();try{f.account.status='local_archive';await assert.rejects(f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'example-archive')},f.context),/Sign in/);assert.equal(existsSync(join(f.root,'example-archive')),false);}finally{rmSync(f.root,{recursive:true,force:true});}
});

test('unsupported store is rejected before any authority or Keychain side effect',async()=>{
 const f=fixture();try{f.store.data.format=99;f.store.save();const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk')},f.context);await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/format/);assert.deepEqual(f.counts(),{revokes:0,logout:0,clear:0,finalized:false});}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('workspace MCP vault cleanup failure keeps authenticated retry and all connection metadata',async()=>{
 const f=fixture();try{let attempt=0;f.api.clearConnectionSecrets=async()=>{if(++attempt===1)throw new Error('synthetic locked vault');};const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk')},f.context);await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/locked/);assert.equal(f.account.status,'signed_in');assert(existsSync(f.directory));assert.equal(f.counts().logout,0);assert((await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context)).cleared);}finally{rmSync(f.root,{recursive:true,force:true});}
});

test('logout failure resumes a completed device revocation on retry',async()=>{const f=fixture();try{let attempt=0;f.account.request=async()=>({ok:++attempt>1});const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk')},f.context);await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/acknowledged/);assert((await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context)).cleared);}finally{rmSync(f.root,{recursive:true,force:true});}});
test('the previous service acknowledges an already-revoked same-session host without accepting mismatches',async()=>{
 for(const code of ['host_revoked','host_session_mismatch']){const f=fixture();try{f.account.signedInRequest=async()=>{throw Object.assign(new Error('synthetic service rejection'),{status:403,code});};const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk')},f.context);if(code==='host_revoked')assert((await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context)).cleared);else{await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/rejection/);assert(existsSync(f.directory));assert.equal(f.counts().logout,0);}}finally{rmSync(f.root,{recursive:true,force:true});}}
});

test('only the current native owner can reserve an idle desk for an update',async()=>{
 const f=fixture();
 try{
  f.api.agentHost=new AgentHost({account:f.account,getStore:()=>f.store});
  const reserve=(context=f.context)=>f.api.handle('POST','/api/lifecycle/update-hold',{},context);
  await assert.rejects(reserve({...f.context,native:false}),/Mac app/);
  await assert.rejects(reserve({...f.context,epoch:f.context.epoch+1}),/workspace changed/);
  f.store.data.runs.push({status:'running'});
  await assert.rejects(reserve(),/Finish active work/);
  assert.equal(f.api.updateHeld,false);
  f.store.data.runs.length=0;
  const {hold}=await reserve();assert.equal(typeof hold,'string');
  await assert.rejects(reserve(),{code:'update_hold_unavailable'});
  assert.deepEqual(await f.api.handle('POST','/api/lifecycle/update-release',{hold:'wrong-token'},f.context),{released:false});
  assert.deepEqual(await f.api.handle('POST','/api/lifecycle/update-release',{hold},f.context),{released:true});
  assert.equal(f.api.updateHeld,false);
 }finally{rmSync(f.root,{recursive:true,force:true});}
});

test('an update waits for a background Agent poll and reserves the idle desk',async t=>{
 const f=fixture();t.after(()=>rmSync(f.root,{recursive:true,force:true}));
 f.store.data.agents=[];f.account.store=f.store;
 const registration=Promise.withResolvers();
 f.account.signedInRequest=async path=>path==='agent-hosts'?registration.promise:{command:null};
 const host=new AgentHost({account:f.account,getStore:()=>f.store,getHost:()=>({connected:false})});
 t.after(()=>host.close());f.api.agentHost=host;
 const poll=host.tick();
 const reserve=()=>f.api.handle('POST','/api/lifecycle/update-hold',{},f.context);
 const reservation=reserve().catch(error=>error);
 assert.equal(host.restartPaused,true);
 await assert.rejects(reserve(),{code:'update_hold_unavailable'});
 registration.resolve({});await poll;
 const result=await reservation;
 assert.equal(typeof result.hold,'string');
 assert.equal(f.api.updateHeld,true);
 assert.deepEqual(await f.api.handle('POST','/api/lifecycle/update-release',{hold:result.hold},f.context),{released:true});
 assert.equal(host.restartPaused,false);
});

test('a stalled poll releases the restart pause at the deadline',async t=>{
 const f=fixture();t.after(()=>rmSync(f.root,{recursive:true,force:true}));
 t.mock.timers.enable({apis:['setTimeout']});
 f.store.data.agents=[];f.account.store=f.store;
 const registration=Promise.withResolvers();
 f.account.signedInRequest=async path=>path==='agent-hosts'?registration.promise:{command:null};
 const host=new AgentHost({account:f.account,getStore:()=>f.store,getHost:()=>({connected:false})});
 t.after(()=>host.close());f.api.agentHost=host;
 const poll=host.tick();
 const reservation=assert.rejects(f.api.handle('POST','/api/lifecycle/update-hold',{},f.context),{code:'update_agent_poll_timeout'});
 t.mock.timers.tick(3000);await reservation;
 assert.equal(f.api.updateHeld,false);
 assert.equal(host.restartPaused,false);
 registration.resolve({});await poll;
});

test('a workspace generation change while waiting prevents a stale reservation',async t=>{
 const f=fixture();t.after(()=>rmSync(f.root,{recursive:true,force:true}));
 f.store.data.agents=[];f.account.store=f.store;
 const registration=Promise.withResolvers();
 f.account.signedInRequest=async()=>registration.promise;
 const host=new AgentHost({account:f.account,getStore:()=>f.store,getHost:()=>({connected:false})});
 t.after(()=>host.close());f.api.agentHost=host;
 const poll=host.tick();
 const reservation=assert.rejects(f.api.handle('POST','/api/lifecycle/update-hold',{},f.context),{code:'workspace_changed'});
 f.account.epoch++;
 registration.resolve({});await poll;await reservation;
 assert.equal(f.api.updateHeld,false);
 assert.equal(host.restartPaused,false);
});

test('an Agent poll that admits work prevents the restart reservation',async t=>{
 const f=fixture();t.after(()=>rmSync(f.root,{recursive:true,force:true}));
 f.store.data.agents=[{id:'fixture-agent',kind:'pi',enabled:true,revision:1}];f.account.store=f.store;
 const claim=Promise.withResolvers(),claimStarted=Promise.withResolvers();
 f.account.signedInRequest=async path=>{
  if(path.endsWith('/settings/claim'))return {command:null};
  if(path.endsWith('/claim')){claimStarted.resolve();return claim.promise;}
  return {};
 };
 const host=new AgentHost({account:f.account,getStore:()=>f.store,getHost:()=>({connected:true}),admit(){
  const run={id:'fixture-run',status:'running'};f.store.data.runs.push(run);return run;
 }});
 t.after(()=>host.close());f.api.agentHost=host;
 const poll=host.tick();await claimStarted.promise;
 const reservation=assert.rejects(f.api.handle('POST','/api/lifecycle/update-hold',{},f.context),{code:'update_work_pending'});
 claim.resolve({task:{id:'fixture-task',lease_id:'fixture-lease',local_agent_id:'fixture-agent',agent_revision:1}});
 await poll;await reservation;
 assert.equal(f.store.data.runs.length,1);
 assert.equal(f.api.updateHeld,false);
 assert.equal(host.restartPaused,false);
});
test('native local backup excludes account directories, login metadata and reset authority',async()=>{
 const f=fixture(),dest=f.root+'.tormiearchive';
 try{
  const data={format:1,records:[],runs:[],threads:[],localID:'synthetic'};
  Object.assign(f.store,{directory:f.root,data,save(){writeFileSync(join(f.root,'workspace.json'),JSON.stringify(data));}});
  Object.assign(f.account,{status:'local_archive',session:null,workspaceKey:'demo'});
  writeFileSync(join(f.root,'account-state.json'),'private');
  const result=await f.api.handle('POST','/api/lifecycle/export',{destination:dest},f.context);
  assert.equal(result.verified,true);
  assert.equal(result.files,1);
  assert.ok(existsSync(join(dest,'files','workspace.json')));
  assert.equal(existsSync(join(dest,'files','accounts')),false);
  assert.equal(f.api.receipts.has(result.receipt),false);
 }finally{rmSync(f.root,{recursive:true,force:true});rmSync(dest,{recursive:true,force:true});}
});
