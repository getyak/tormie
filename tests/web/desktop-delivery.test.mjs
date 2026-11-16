import test from 'node:test';
import assert from 'node:assert/strict';
import {WorkspaceDrafts} from '../../apps/web/workspace-drafts.mjs';
import {WorkspaceDelivery} from '../../apps/web/workspace-delivery.mjs';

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
