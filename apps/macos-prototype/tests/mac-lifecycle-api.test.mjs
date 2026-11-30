import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {request} from 'node:http';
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
 const f=fixture();try{f.account.status='demo';await assert.rejects(f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'example-archive')},f.context),/Sign in/);assert.equal(existsSync(join(f.root,'example-archive')),false);}finally{rmSync(f.root,{recursive:true,force:true});}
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
  let held=false;
  f.api.holdUpdate=()=>{if(held)return null;held=true;return 'synthetic-hold';};
  f.api.releaseUpdate=token=>{if(token!=='synthetic-hold'||!held)return false;held=false;return true;};
  const reserve=(context=f.context)=>f.api.handle('POST','/api/lifecycle/update-hold',{},context);
  await assert.rejects(reserve({...f.context,native:false}),/Mac app/);
  await assert.rejects(reserve({...f.context,epoch:f.context.epoch+1}),/workspace changed/);
  f.store.data.runs.push({status:'running'});
  await assert.rejects(reserve(),{code:'agent'});
  assert.equal(held,false);
  f.store.data.runs.length=0;
  f.store.data.agentTaskReceipts={fixture:{acknowledged:false}};
  await assert.rejects(reserve(),{code:'receipts'});
  f.store.data.agentTaskReceipts.fixture.acknowledged=true;
  assert.deepEqual(await reserve(),{hold:'synthetic-hold'});
  await assert.rejects(reserve(),{code:'saving'});
  assert.deepEqual(await f.api.handle('POST','/api/lifecycle/update-release',{hold:'wrong-token'},f.context),{released:false});
  assert.deepEqual(await f.api.handle('POST','/api/lifecycle/update-release',{hold:'synthetic-hold'},f.context),{released:true});
  assert.equal(held,false);
 }finally{rmSync(f.root,{recursive:true,force:true});}
});


test('a restart hold cannot overtake a workspace write admitted by the helper', {timeout:15000}, async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-update-inflight-'));
  const secret='synthetic-lifecycle-test-authority';
  const child=spawn(process.execPath,[new URL('../server.mjs',import.meta.url).pathname],{
    env:{...process.env,PORT:'0',TORMIE_PROTO_DATA:directory,TORMIE_START_DEMO:'1',
      TORMIE_NATIVE_SECRET:secret,TORMIE_SERVICE_URL:'http://127.0.0.1:1',TORMIE_PI_BIN:'/usr/bin/false'},
    stdio:['ignore','pipe','ignore'],
  });
  const stopped=once(child,'exit');
  t.after(async()=>{
    if(child.exitCode===null){child.kill('SIGTERM');await stopped;}
    rmSync(directory,{recursive:true,force:true});
  });
  const origin=await new Promise((resolve,reject)=>{
    let stdout='';
    child.stdout.on('data',chunk=>{
      stdout+=chunk;
      for(const line of stdout.split('\n')){
        try{const ready=JSON.parse(line);if(ready.ready)resolve(ready.url);}catch{/* Partial line. */}
      }
    });
    child.once('error',reject);
    child.once('exit',code=>reject(new Error('Synthetic helper stopped with '+code)));
  });
  const home=await fetch(origin);
  const cookie=home.headers.get('set-cookie').split(';',1)[0];
  await home.text();
  const {account}=await fetch(origin+'/api/account/status',{headers:{Cookie:cookie}}).then(res=>res.json());
  const headers={Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Tormie-Prototype':'1',
    'X-Tormie-Workspace':account.workspaceKey,'X-Tormie-Epoch':String(account.generation),'X-Tormie-Native':secret};
  const native=async(path,body)=>{
    const response=await fetch(origin+'/api/lifecycle/'+path,{method:'POST',headers,body:JSON.stringify(body)});
    return {status:response.status,...await response.json()};
  };
  const update=JSON.stringify({replyLanguage:'en'});
  const write=request(origin+'/api/preferences',{method:'PATCH',headers:{...headers,Expect:'100-continue','Content-Length':Buffer.byteLength(update)}});
  t.after(()=>write.destroy());
  const response=once(write,'response');
  const admitted=once(write,'continue');
  write.flushHeaders();
  await admitted;
  assert.match((await native('update-hold',{})).code,/^saving$/);
  write.end(update);
  const [result]=await response;
  result.resume();
  await once(result,'end');
  assert.equal(result.statusCode,200);
  const held=await native('update-hold',{});
  assert.equal(held.status,200);
  assert.equal(typeof held.hold,'string');
  assert.deepEqual(await native('update-release',{hold:held.hold}),{status:200,released:true});
});
