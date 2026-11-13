import {grantSyntheticProcessing} from '../../../tests/helpers/privacy.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {createHash} from 'node:crypto';
import {createApplication} from '../../../server/http.mjs';import {configuration} from '../../../server/config.mjs';import {AccountSync} from '../account-sync.mjs';import {handleAccountAPI} from '../account-api.mjs';
test('native adapter round-trips real service originals, metadata, versions, exact sources and reactions without model dispatch',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-adapter-service-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service')})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;const user=app.store.createUser('synthetic@example.test','synthetic-pass');grantSyntheticProcessing(app,user);
 let saved;const account=new AccountSync({directory:join(directory,'client'),origin,vault:{async read(){return saved;},async save(value){saved=structuredClone(value);},async clear(){saved=null;}},activate:async()=>{},changed:()=>{}});
 t.after(async()=>{account.close();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 await account.login({email:'synthetic@example.test',password:'synthetic-pass'});while(account.syncing)await new Promise(resolve=>setTimeout(resolve,5));
 let receipt=0;const request=(path,method='GET',body,headers={})=>handleAccountAPI({account,store:account.store,epoch:account.epoch,path,method,body,headers:{'idempotency-key':'synthetic-'+(++receipt),...headers}});
 const bytes=Buffer.from([0,255,10,1]),hash=createHash('sha256').update(bytes).digest('hex');
 const {asset}=await request('/assets','POST',bytes,{'content-type':'image/png','x-filename':'synthetic.png','x-content-sha256':hash});assert.equal(asset.sha256,hash);
 const meta={source:'synthetic-adapter',capture_context:{format:'markdown',timezone:'Asia/Singapore'},text_layer:'original_text'};
 const text='  Exact original\n\n保留\u2028  ';const created=await request('/records','POST',{text,kind:'image',assets:[asset.id],meta});const id=created.record.id;
 await request('/records/'+id,'PATCH',{text:'An explicit later version',expected_version:1,tags:[]});
 const history=await request('/records/'+id);assert.equal(history.record.version,2);assert.equal(history.versions.find(v=>v.version===1).text,text);assert.deepEqual(history.versions.find(v=>v.version===1).meta,created.record.meta);
 const downloaded=await request('/assets/'+asset.id);assert.deepEqual(downloaded.bytes,bytes);
 const sent=await request('/messages','POST',{text:'Synthetic explicit reference',request_ai:false,sources:[{record_id:id,version:1}]});assert.equal(sent.message.sources[0].quote,text);assert.equal(sent.run.status,'not_requested');
 const reaction=await request('/messages/'+sent.message.id+'/reaction','PUT',{emoji:'👍'});assert.equal(reaction.action.actor,'user');
 assert.ok((await request('/messages')).messages.some(message=>message.id===sent.message.id));
 for(const path of ['/agents','/agents/tormie/space','/agents/tormie/tasks','/onboarding','/auth/session','/config'])assert.ok(await request(path));
 await account.synchronize();const local=account.store.data.records.find(record=>record.id===id);assert.deepEqual(local.meta,history.record.meta);assert.equal(local.version,2);assert.equal(local.assets[0].sha256,hash);
 const audio=Buffer.from([0x1a,0x45,0xdf,0xa3,0,255]);let retained;
 await assert.rejects(request('/voice/transcribe','POST',audio,{'content-type':'audio/webm;codecs=opus','x-filename':'synthetic.webm'}),error=>{retained=error.asset;assert.equal(retained.mime_type,'audio/webm');assert.equal(retained.user_id,account.session.user.id);assert.equal(retained.path,undefined);return true;});
 assert.deepEqual((await request('/assets/'+retained.id)).bytes,audio);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM runs').get().n,0);assert.ok(Date.parse(saved.expiresAt)>Date.now()+399*86400000);
});

test('Mac shared admission preserves primary and owned synthetic originals across hidden feedback and two card discussions',async t=>{
 const {SharedTormie}=await import('../shared-tormie.mjs');
 const {randomUUID}=await import('node:crypto');
 const directory=mkdtempSync(join(tmpdir(),'tormie-mac-owned-cards-'));
 let calls=0;
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'service'),TORMIE_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic',DEEPSEEK_BASE_URL:'https://synthetic.invalid',DEEPSEEK_MODEL:'fixture'}),fetchImpl:async url=>{
  assert.equal(new URL(url).origin,'https://synthetic.invalid');calls++;
  const event={choices:[{delta:{content:'Synthetic reading result.'},finish_reason:'stop'}]};
  return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,user=app.store.createUser('mac-card@example.invalid','synthetic-password');
 grantSyntheticProcessing(app,user);
 const primary=app.store.primaryConversation(user.id),before=app.store.insertMessage(user.id,{conversation_id:primary.id,text:'Synthetic daily history'});
 const account=new AccountSync({directory:join(directory,'client'),origin,vault:{async read(){return null;},async save(){},async clear(){}},activate:async()=>{},changed:()=>{}});
 t.after(async()=>{account.close();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const notes=['Original A','Original B'].map(text=>app.store.createRecord(user.id,{text,meta:{source:'macos-acceptance'}},randomUUID()));
 await account.login({email:'mac-card@example.invalid',password:'synthetic-password'});while(account.syncing)await new Promise(r=>setTimeout(r,5));
 const {store,epoch}=account,bridge=new SharedTormie({account,publish(){store.save();},pollMs:5});
 await bridge.refresh(store,epoch);assert.equal(calls,0);
 const threads=notes.map(note=>{
  const local=store.require('records',note.id);assert.equal(local.synthetic,true);assert.equal(local.cloud,true);
  const thread={id:randomUUID(),agentId:'tormie',recordId:local.id,recordVersion:1,sourceLayer:'original_text',originalText:local.text,messages:[]};store.data.threads.push(thread);return thread;
 });
 async function send(thread,intent){
  const run={id:randomUUID(),intent,threadId:thread.id,recordId:thread.recordId,agentId:'tormie',status:'queued',requestText:'A human question',activity:[],artifacts:[]};
  store.data.runs.push(run);if(intent==='human')thread.messages.push({id:randomUUID(),role:'user',runId:run.id,text:run.requestText});
  thread.messages.push({role:'assistant',runId:run.id,text:''});await bridge.execute(run,store,epoch);assert.equal(run.status,'completed');return run;
 }
 const feedback=await send(threads[0],'feedback');assert.ok(feedback.remoteConversationId);assert.equal(threads[0].remoteConversationId,undefined);
 assert.deepEqual((await account.signedInRequest('conversations?view=workspace')).conversations.map(c=>c.id),[primary.id]);
 const first=await send(threads[0],'human'),second=await send(threads[1],'human');
 assert.equal(new Set([primary.id,feedback.remoteConversationId,first.remoteConversationId,second.remoteConversationId]).size,4);
 assert.equal((await send(threads[0],'human')).remoteConversationId,first.remoteConversationId);
 const daily=(await account.signedInRequest('messages?conversation_id='+primary.id)).messages;assert.deepEqual(daily.map(m=>m.id),[before.id]);
 const accountNotes=(await account.signedInRequest('records?limit=20')).records;
 assert.deepEqual(accountNotes.map(r=>[r.id,r.text]).sort(),notes.map(r=>[r.id,r.text]).sort());assert.equal(calls,4);
});
