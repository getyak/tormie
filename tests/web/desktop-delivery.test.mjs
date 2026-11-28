import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceDrafts} from '../../apps/web/workspace-drafts.mjs';
import {WorkspaceDelivery} from '../../apps/web/workspace-delivery.mjs';

test('modern chat delivery continues past older failures and only retries a failed message on request',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1};
 const conversation=crypto.randomUUID(),values=new Map(),attempts=[];
 const getIdentity=()=>identity;
 const drafts=new WorkspaceDrafts({getIdentity,adapter:{read:async key=>structuredClone(values.get(key)||null),save:async(key,value)=>values.set(key,structuredClone(value))}});
 const delivery=WorkspaceDelivery({drafts,getIdentity,request:async(path,{body})=>{
  assert.equal(path,'/messages');
  attempts.push(body.text);
  if(body.text==='Older failure')throw Object.assign(Error('Invalid'),{status:400});
  if(body.text==='Retry this message'&&attempts.filter(text=>text===body.text).length===1)throw Object.assign(Error('Unavailable'),{status:503});
  return {message:{...body,user_id:identity.userId}};
 }});
 t.after(()=>delivery.dispose());
 await delivery.enqueueMessage({body:{text:'Older failure',conversation_id:conversation}});
 await delivery.flush();
 const retry=await delivery.enqueueMessage({body:{text:'Retry this message',conversation_id:conversation},manualRetry:true});
 await delivery.enqueueMessage({body:{text:'A later message',conversation_id:conversation},manualRetry:true});
 await delivery.flush();
 await delivery.flush();
 assert.deepEqual(attempts,['Older failure','Retry this message','A later message']);
 await delivery.retry(retry.id);
 await delivery.flush();
 assert.deepEqual(attempts,['Older failure','Retry this message','A later message','Retry this message']);
});

for(const scenario of ['handoff','shared-card'])test(`offline delivery retains the exact ${scenario} intent`,async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1},values=new Map();
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async key=>structuredClone(values.get(key)||null),save:async(key,value)=>values.set(key,structuredClone(value)),remove:async key=>values.delete(key)}});
 const conversation=crypto.randomUUID(),agent=crypto.randomUUID(),target=crypto.randomUUID();
 const anchor={record_id:crypto.randomUUID(),version:1,coordinate:'original_text'};
 const body={text:'Continue with this evidence.',agent_id:agent,
  ...(scenario==='handoff'?{conversation_id:conversation,reply_to_message_id:target,card_handoff:true}:
   {card_context:{...anchor,reuse_across_agents:true}})};
 let supported=false,dispatches=0;
 const delivery=WorkspaceDelivery({drafts,getIdentity:()=>identity,supportsTypedReplies:()=>true,request:async(path,{body:sent}={})=>{
  if(path==='/config')return {capabilities:{typed_replies:true,card_handoff:supported}};
  assert.equal(path,'/messages');dispatches++;
  assert.deepEqual(scenario==='handoff'?sent.card_handoff:sent.card_context,scenario==='handoff'?true:body.card_context);
  return {message:{...sent,conversation_id:conversation,user_id:identity.userId},
   conversation:{id:conversation,user_id:identity.userId,agent_id:'tormie',kind:scenario==='handoff'?'main':'card',anchor},
   run:{id:crypto.randomUUID(),conversation_id:conversation,agent_id:agent}};
 }});
 t.after(()=>delivery.dispose());
 const item=await delivery.enqueueMessage({body});
 if(scenario==='handoff'){
  await delivery.flush();
  assert.equal(dispatches,0);
  assert.equal((await delivery.list())[0].body.card_handoff,true);
  supported=true;
  await delivery.retry(item.id);
 }
 await delivery.flush();
 assert.equal(dispatches,1);
 assert.deepEqual(await delivery.list(),[]);
});

test('selected feedback keeps post-ASR version and independent receipts through restart',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1},values=new Map(),calls=[],agents=[crypto.randomUUID(),crypto.randomUUID()];
 const drafts=new WorkspaceDrafts({getIdentity:()=>identity,adapter:{read:async key=>structuredClone(values.get(key)||null),save:async(key,value)=>values.set(key,structuredClone(value)),remove:async key=>values.delete(key)}});
 let record,asset,job,complete=false,lose=true;
 const request=async(path,options={})=>{
  if(path==='/assets')return {asset:asset={id:crypto.randomUUID(),mime_type:'audio/wav',size_bytes:options.body.size,sha256:options.headers['X-Content-SHA256']}};
  if(path==='/records')return {record:record={...options.body,user_id:identity.userId,version:1}};
  if(path.endsWith('/transcription')){job||={id:crypto.randomUUID(),record_id:record.id,expected_version:1,asset_ids:[asset.id]};return {record:{...record,version:complete?2:1},job:{...job,status:complete?'complete':'processing'}};}
  assert.ok(path.endsWith('/feedback'));calls.push({body:options.body,key:options.idempotencyKey});if(options.body.agent_id===agents[1]&&lose){lose=false;throw Error('Synthetic lost acknowledgement');}return {run:{id:crypto.randomUUID()}};
 };
 let delivery=WorkspaceDelivery({drafts,request,getIdentity:()=>identity});t.after(()=>delivery.dispose());
 await delivery.enqueueRecord({body:{text:'Synthetic caption'},media:[{blob:new Blob(['original audio'],{type:'audio/wav'}),filename:'Synthetic.wav',transcriptionRequested:true}],askFeedback:true,feedbackAgents:agents});
 await delivery.flush();assert.equal((await delivery.list())[0].stage,'transcription_wait');complete=true;await delivery.flush();
 assert.deepEqual((await delivery.list())[0].feedbackDone,[agents[0]]);delivery.dispose();delivery=WorkspaceDelivery({drafts,request,getIdentity:()=>identity});await delivery.flush();
 assert.equal((await delivery.list()).length,0);assert.equal(calls.length,3);assert.deepEqual(calls.map(call=>call.body),[{agent_id:agents[0],expected_version:2,include_transcript:true},{agent_id:agents[1],expected_version:2,include_transcript:true},{agent_id:agents[1],expected_version:2,include_transcript:true}]);assert.deepEqual(calls[1],calls[2]);assert.notEqual(calls[0].key,calls[1].key);
});
