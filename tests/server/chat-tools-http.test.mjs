import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

test('HTTP derives chat tool authority from the interactive session and keeps it out of API token reads',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'tormie-chat-tools-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();await rm(directory,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${server.address().port}`;
 const req=async(path,body,token,key='request')=>{const r=await fetch(origin+'/api/v1'+path,{method:body?'POST':'GET',headers:{'X-Tormie-Chat-Tools':'1',...(body?{'Content-Type':'application/json','Idempotency-Key':key}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};};
 const login=await req('/auth/email/register',{email:'synthetic-chat-tools@example.invalid',password:'synthetic-password',client:'native'});
 grantSyntheticProcessing(app,login.body.user);
 const token=login.body.access_token;
 const sent=await req('/messages',{text:'A synthetic tool request.',tools_authorized:false,tool_session_hash:'client-forgery',tool_origin:'https://forged.invalid'},token,'message');
 const input=JSON.parse(app.runs.owned(login.body.user.id,sent.body.run.id).input);
 assert.equal(input.tools_authorized,true);
 assert.notEqual(input.tool_session_hash,'client-forgery');assert.equal(input.tool_origin,origin);
 const legacy=await fetch(origin+'/api/v1/messages',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'legacy-client',Authorization:'Bearer '+token},body:JSON.stringify({text:'Synthetic old client without an approval UI.',tools_authorized:true})});
 assert.equal(legacy.status,201);
 assert.notEqual(JSON.parse(app.runs.owned(login.body.user.id,(await legacy.json()).run.id).input).tools_authorized,true);
 const api=await req('/tokens',{name:'Synthetic API',scopes:['records:read','messages:read','messages:write','agent:run']},token,'token');
 const scoped=api.body.token;
 assert.equal((await req('/runs/'+sent.body.run.id,null,scoped)).status,403);
 const forged=await req('/messages',{text:'A token cannot grant itself tools.',tools_authorized:true,tool_session_hash:input.tool_session_hash},scoped,'api-message');
 assert.notEqual(JSON.parse(app.runs.owned(login.body.user.id,forged.body.run.id).input).tools_authorized,true);
 assert.ok(Array.isArray((await req('/messages',null,token)).body.runs));
 assert.equal((await req('/messages',null,scoped)).body.runs,undefined);
 assert.equal((await req('/runs/'+sent.body.run.id+'/tools/00000000-0000-4000-8000-000000000000/decision',{approved:true},scoped,'denied')).status,403);
 app.store.event(login.body.user.id,'run',sent.body.run.id,{...app.runs.get(login.body.user.id,sent.body.run.id),tool_requests:[{id:'synthetic',arguments:{query:'PRIVATE_TOOL_ARGUMENT'},result:{text:'PRIVATE_TOOL_RESULT'}}]});
 const sync=await req('/sync?cursor=0',null,scoped);
 assert.equal(sync.status,200);assert.doesNotMatch(JSON.stringify(sync.body),/PRIVATE_TOOL_ARGUMENT|PRIVATE_TOOL_RESULT/);
 assert.ok(sync.body.changes.some(change=>change.entity==='run'&&change.data.tool_activity_redacted===true));
 const ownedSync=await req('/sync?cursor=0',null,token);
 assert.match(JSON.stringify(ownedSync.body),/PRIVATE_TOOL_ARGUMENT/);
 let cursor='0',pages=0;
 while(pages++<40) {const page=await req('/sync?cursor='+cursor+'&limit=1',null,scoped);assert.doesNotMatch(JSON.stringify(page.body),/PRIVATE_TOOL_ARGUMENT|PRIVATE_TOOL_RESULT/);assert.ok(Number(page.body.cursor)>Number(cursor));cursor=page.body.cursor;if(!page.body.has_more)break;}
 assert.equal(cursor,sync.body.cursor);
});

test('message recovery retains every active tool run alongside a bounded recent terminal window',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'tormie-chat-tools-recovery-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});});
 const user=app.store.createUser('tool-recovery@example.invalid','synthetic-password');
 grantSyntheticProcessing(app,user);
 const session=app.store.issueSession(user.id),hash=app.store.authenticate(session.token).hash;
 const conversation=app.store.primaryConversation(user.id);
 let sequence=0;
 function savedRun(owner,conversation,status,agent_id='tormie'){
  const message=app.store.createMessage(owner,{text:'Synthetic retained tool run '+sequence++,conversation_id:conversation},'message-'+sequence);
  const run=app.runs.insert(owner,{kind:'conversation',agent_id,conversation_id:conversation,message_id:message.id,tools_authorized:true,tool_session_hash:hash});
  app.store.db.prepare('UPDATE runs SET status=?,created_at=?,error=? WHERE id=?').run(status,'2026-11-07T00:00:00.000Z',status==='failed'?JSON.stringify({code:'ai_queue_full',message:'Synthetic queue full.',retryable:true}):null,run.id);
  return run;
 }
 const active=['awaiting_approval','waiting_for_agent','pending','running'].map(status=>savedRun(user.id,conversation.id,status));
 const terminal=Array.from({length:24},()=>savedRun(user.id,conversation.id,'failed'));
 const custom=app.agents.create(user.id,{name:'Synthetic other conversation'},'custom-agent');
 const foreignConversation=savedRun(user.id,app.agents.conversation(user.id,custom.id).id,'awaiting_approval',custom.id);
 const other=app.store.createUser('tool-recovery-other@example.invalid','synthetic-password');
 grantSyntheticProcessing(app,other);
 const foreignOwner=savedRun(other.id,app.store.primaryConversation(other.id).id,'awaiting_approval');
 const read=async()=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/messages`,{headers:{Authorization:'Bearer '+session.token}});assert.equal(response.status,200);return response.json();};
 const recovered=(await read()).runs;
 assert.equal(recovered.length,20+active.length);
 for(const run of active)assert.ok(recovered.some(item=>item.id===run.id),run.status+' must remain reachable after later failures');
 assert.deepEqual(recovered.filter(run=>run.status==='failed').map(run=>run.id),terminal.slice(-20).reverse().map(run=>run.id));
 assert.equal(new Set(recovered.map(run=>run.id)).size,recovered.length);
 assert.ok(!recovered.some(run=>[foreignConversation.id,foreignOwner.id].includes(run.id)));
 assert.deepEqual((await read()).runs.map(run=>run.id),recovered.map(run=>run.id));
});
