import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverRead, retryDelay, replayableMCP, singleFlight } from '../../packages/capabilities/connection-recovery.mjs';
import { workspaceCall } from '../../server/google-workspace.mjs';

test('Retry-After handles seconds and HTTP dates without shortening a long wait',async()=>{
 const now=Date.parse('2025-03-01T10:00:00Z');
 assert.equal(retryDelay('5',0,now),5000);
 assert.equal(retryDelay('Sat, 01 Mar 2025 10:00:08 GMT',1,now),8000);
 for(const i of [0,1,2,3]){
  const result=retryDelay('invalid',i);
  assert.ok(result>=800*2**i && result<=1200*2**i);
 }
 let calls=0;
 const next=await recoverRead(async()=>{calls++;return new Response(null,{status:429,headers:{'retry-after':'120'}});},{deadline:Date.now()+1000});
 assert.equal(next.status,429);assert.equal(calls,1);
});

test('replay is denied for unknown tools, token exchanges, batches and notifications',()=>{
 const rpc=(method,name)=>({method:'POST',body:JSON.stringify({jsonrpc:'2.0',method,params:{name}})});
 assert.equal(replayableMCP(rpc('initialize')),true);
 assert.equal(replayableMCP(rpc('resources/read')),true);
 assert.equal(replayableMCP(rpc('tools/list')),true);
 assert.equal(replayableMCP(rpc('tools/call','foo')),false);
 assert.equal(replayableMCP(rpc('tools/call','foo'),'other'),false);
 assert.equal(replayableMCP(rpc('tools/call','foo'),'foo'),true);
 assert.equal(replayableMCP(rpc('notifications/initialized')),false);
 assert.equal(replayableMCP({method:'POST',body:new URLSearchParams()}),false);
 assert.equal(replayableMCP({method:'POST',body:'[]'}),false);
});

test('backoff can be cancelled immediately and live policy is rechecked before replay',async()=>{
 const controller=new AbortController();
 let count=0;
 const limited=async()=>{count++;return new Response(null,{status:429,headers:{'retry-after':'0'}});};
 await assert.rejects(recoverRead(limited,{signal:controller.signal,deadline:Date.now()+5000,onDelay:()=>controller.abort()}),{name:'AbortError'});
 assert.equal(count,1);
 await assert.rejects(recoverRead(limited,{deadline:Date.now()+5000,check:()=>{if(count===2)throw Error('revoked');}}),/revoked/);
 assert.equal(count,2);
});

const config={gmail:{client_id:'synthetic',client_secret:'synthetic'}};
function calendar(fetchImpl){
 const scope=['calendar.events.owned','userinfo.email'].map(v=>'https://www.googleapis.com/auth/'+v).join(' ');
 const tokens={scope,access_token:'old',refresh_token:'synthetic',expires_at:new Date(Date.now()+3600000).toISOString()};
 return {config,preset:'google-calendar',credentials:{tokens},name:'calendar_search',arguments:{},fetchImpl,check(){},persist(){}};
}

test('concurrent Google reads rejected with 401 share a refresh, then replay with the renewed token',async()=>{
 const once=singleFlight();
 let renewals=0,reads=0;
 const run=()=>workspaceCall({...calendar(async(url,init)=>{
  if(url.endsWith('/token')){
   renewals++;
   await new Promise(r=>setTimeout(r,20));
   return Response.json({access_token:'new',expires_in:3600});
  }
  reads++;
  return init.headers.Authorization==='Bearer new'?Response.json({items:[]}):new Response(null,{status:401});
 }),refreshOnce:(_,work)=>once('one-account',work)});
 await Promise.all([run(),run()]);
 assert.equal(renewals,1);assert.equal(reads,4);
});

test('revoked offline access asks for login without repeating a token exchange',async()=>{
 let calls=0,expired=false;
 const input=calendar(async()=>{calls++;return Response.json({error:'invalid_grant'},{status:400});});
 input.credentials.tokens.expires_at=new Date(0).toISOString();
 await assert.rejects(workspaceCall({...input,reauthorize:()=>{expired=true;}}),{code:'google_authorization_required'});
 assert.equal(calls,1);assert.equal(expired,true);
});

test('Google rate-limit 403 recovers while forbidden 403 does not retry',async()=>{
 for(const limited of [true,false]){
  let count=0;
  const run=workspaceCall(calendar(async()=>++count===1?
   Response.json({error:{errors:[{reason:limited?'rateLimitExceeded':'forbidden'}]}},{status:403,headers:{'retry-after':'0'}}):
   Response.json({items:[]})));
  if(limited)await run;else await assert.rejects(run,{code:'workspace_access_denied'});
  assert.equal(count,limited?2:1);
 }
});

test('a lost Calendar receipt is checked by exact id and time, never a second insert',async()=>{
 for(const match of [true,false]){
  let insert,confirmed=0;
  const methods=[];
  const input=calendar(async(url,init)=>{
   methods.push(init.method);
   if(init.method==='POST'){
    insert=JSON.parse(init.body);
    if(!match)return new Response(null,{status:502});
    throw Error('lost response');
   }
   assert.ok(url.includes('/events/'+insert.id+'?'));
   return Response.json({...insert,id:match?insert.id:'different'});
  });
  const call=workspaceCall({...input,name:'calendar_create_event',arguments:{title:'Synthetic',start:'2027-01-01T00:00:00Z',end:'2027-01-01T01:00:00Z'},on_confirmed:()=>confirmed++});
  if(match)await call;else await assert.rejects(call,{code:'calendar_call_uncertain'});
  assert.equal(confirmed,match?1:0);assert.deepEqual(methods,['POST','GET']);
 }
});

test('a long Google rate limit returns immediately without misreporting missing access',async()=>{
 let calls=0;
 await assert.rejects(workspaceCall(calendar(async()=>{
  calls++;
  return new Response(null,{status:429,headers:{'retry-after':'600'}});
 })),{code:'google_rate_limited',status:429});
 assert.equal(calls,1);
});

test('a failed shared refresh is released and another owner can renew independently',async()=>{
 const once=singleFlight();
 const failure=once('first',async()=>{throw Error('expired');});
 assert.equal(once('first',async()=>false),failure);
 assert.equal(await once('second',async()=>true),true);
 await assert.rejects(failure,/expired/);
 assert.equal(await once('first',async()=>true),true);
});

test('read recovery requires an exact trusted endpoint and never turns approval into replay permission',async()=>{
 const {replayableRead,withReadRecovery}=await import('../../server/tool-recovery.mjs');
 const {connectionPresets}=await import('../../server/connection-catalog.mjs');
 const {Fault}=await import('../../server/store.mjs');
 const p=connectionPresets().find(p=>p.flow==='public');
 const row={account_library:1,preset_id:p.id,url:p.url};
 const tool={name:'synthetic_lookup',annotations:{readOnlyHint:true,idempotentHint:false}};
 assert.ok(replayableRead(row,tool));
 for(const untrusted of [{...row,url:'https://untrusted.invalid/'},{...row,preset_id:null},{...row,account_library:0}])
  assert.equal(replayableRead(untrusted,tool),false);
 for(const annotations of [{},{readOnlyHint:false,idempotentHint:true},{readOnlyHint:true,destructiveHint:true}])
  assert.equal(replayableRead(row,{...tool,annotations}),false);
 for(const read of [true,false]){
  const fetchImpl=async()=>new Response('private',{status:503});
  const call=async send=>{await send('https://synthetic.invalid',{method:read?'GET':'POST'});throw new Fault(502,'adapter_error','private');};
  await assert.rejects(withReadRecovery(call,{read,fetchImpl}),e=>read?
    e.receipt?.outcome==='read_failed'&&e.receipt.http_status===503&&!JSON.stringify(e).includes('private'):e.code==='adapter_error');
 }
});
