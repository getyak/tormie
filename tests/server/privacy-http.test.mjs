import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {request as httpRequest} from 'node:http';
import {once} from 'node:events';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {chatModels} from '../../server/chat-models.mjs';

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-privacy-'));
 let calls=0;
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,DEEPSEEK_API_KEY:'synthetic-key',TORMIE_TRANSCRIPTION_PROVIDER:'doubao'}),fetchImpl:async()=>{calls++;throw new Error('Synthetic provider must not receive data');}});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const user=app.store.createUser('privacy@example.invalid','synthetic-password');const session=app.store.issueSession(user.id);const peer=app.store.createUser('peer@example.invalid','synthetic-password');
 const request=async(path,{method='GET',body,token=session.token,owner=user.id,headers={}}={})=>{const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':owner,'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),...headers},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()};};
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 return {app,server,request,origin,user,peer,directory,session,calls:()=>calls};
}
test('privacy defaults off, names providers and requires the shown disclosure before enabling',async t=>{
 const {request,user,calls,app}=await fixture(t);
 const initial=await request('/privacy');assert.equal(initial.status,200);assert.equal(initial.data.user_id,user.id);assert.equal(initial.data.ai_processing,false);assert.equal(initial.data.voice_transcription,false);assert.match(initial.data.disclosure.ai.provider,/DeepSeek/);assert.match(initial.data.disclosure.voice.provider,/Doubao/);
 assert.equal((await request('/messages',{method:'POST',body:{text:'Synthetic private text',request_ai:true}})).status,403);assert.equal(calls(),0);
 assert.equal((await request('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:'old'}})).status,409);
 const grant=await request('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:initial.data.disclosure.version}});assert.equal(grant.status,200);assert.equal(grant.data.ai_processing,true);assert.equal(calls(),0);
 assert.equal((await request('/voice/transcribe',{method:'POST',body:{asset_id:crypto.randomUUID()}})).status,403);
 const scoped=app.store.issueSession(user.id,{kind:'api',scopes:['*']});assert.equal((await request('/privacy',{token:scoped.token})).status,403);
 await request('/privacy',{method:'PUT',body:{ai_processing:false,voice_transcription:false,disclosure_version:initial.data.disclosure.version}});assert.equal((await request('/messages',{method:'POST',body:{text:'Still synthetic',request_ai:true}})).status,403);assert.equal(calls(),0);
});
test('account deletion refuses active work, then erases owned data and all credentials without touching a peer',async t=>{
 const {request,origin,user,peer,app,directory,session}=await fixture(t);const db=app.store.db;
 const original=app.store.createRecord(user.id,{text:'Synthetic original'},'original');const other=app.store.createRecord(peer.id,{text:'Synthetic peer'},'other');
 const peerSession=app.store.issueSession(peer.id);
 const upload=async(token,owner,content)=>{const response=await fetch(origin+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':owner,'Content-Type':'text/plain','X-Filename':'synthetic.txt'},body:content});assert.equal(response.status,201);const {asset}=await response.json();return app.store.asset(owner,asset.id);};
 const file=await upload(session.token,user.id,'Synthetic owned original bytes'),peerFile=await upload(peerSession.token,peer.id,'Synthetic peer original bytes');
 assert.equal(existsSync(file.path),true);
 const api=app.store.issueSession(user.id,{kind:'api'});const browser=app.store.issueSession(user.id);
 const conversation=app.store.primaryConversation(user.id);const run=crypto.randomUUID();const now=new Date().toISOString();db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,created_at,updated_at) VALUES(?,?,?,'conversation','{}','awaiting_approval',?,?)").run(run,user.id,conversation.id,now,now);
 assert.equal((await request('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}})).status,409);assert.equal(app.store.publicUser(user.id).id,user.id);
 db.prepare('DELETE FROM runs WHERE id=?').run(run);
 assert.equal((await request('/auth/account',{method:'DELETE',body:{confirmation:'delete'}})).status,400);
 const result=await request('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}});assert.equal(result.status,200);assert.equal(result.data.deleted,true);
 for(const token of [session.token,api.token,browser.token])assert.throws(()=>app.store.authenticate(token));
 assert.equal(db.prepare('SELECT 1 FROM records WHERE id=?').get(original.id),undefined);assert.equal(app.store.getRecord(peer.id,other.id).record.text,'Synthetic peer');
 assert.equal(db.prepare('SELECT id FROM account_deletions WHERE id=?').get(user.id).id,user.id);
 assert.equal(existsSync(join(directory,'assets',user.id)),false);assert.equal(existsSync(file.path),false);assert.equal(existsSync(peerFile.path),true);
});
test('a committed deletion returns a cleanup receipt and expires sign-in even when original removal fails', async t => {
 const { app, directory, origin, user, peer, session } = await fixture(t);
 const originals = join(directory, 'assets', user.id);
 fs.mkdirSync(originals, { recursive: true });
 fs.writeFileSync(join(originals, 'synthetic-only'), 'Synthetic original');
 const remove = fs.rmSync;
 fs.rmSync = (path, options) => {
  if (path === originals) throw Object.assign(new Error('Synthetic filesystem error'), { code: 'EACCES' });
  return remove(path, options);
 };
 syncBuiltinESMExports();
 try {
  const result = await fetch(origin+'/api/v1/auth/account', {
   method: 'DELETE', headers: { Authorization: 'Bearer '+session.token, 'X-Tormie-User-ID': user.id, 'Content-Type': 'application/json' },
   body: JSON.stringify({ confirmation: 'DELETE' }),
  });
  assert.equal(result.status, 200);
  assert.match(result.headers.get('set-cookie'), /^[^=]+=(?:;.*)?; Max-Age=0$/);
  assert.deepEqual(await result.json(), { deleted: true, backup_retention_days: 30, originals_cleanup_pending: true });
  assert.throws(() => app.store.authenticate(session.token), { code: 'session_expired' });
  assert.equal(app.store.publicUser(peer.id).id, peer.id);
  assert.equal(existsSync(originals), true);
 } finally {
  fs.rmSync = remove;
  syncBuiltinESMExports();
 }
 app.store.privacy.cleanupDeletedOriginals();
 assert.equal(existsSync(originals), false);
});
test('offline migration rehearsal starts no background Agent or provider workers',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-offline-rehearsal-'));let starts=0;
 const runs={start(){starts++;},close(){}};
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),runs,startBackgroundWork:false});
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 assert.equal(starts,0);
});
test('revoking AI processing cancels owned queued/running work and prevents another provider dispatch',async t=>{
 const {app,request,user,calls}=await fixture(t);const initial=(await request('/privacy')).data;
 await request('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:initial.disclosure.version}});
 const conversation=app.store.primaryConversation(user.id),id=crypto.randomUUID(),now=new Date().toISOString();
 app.store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,lease,created_at,updated_at) VALUES(?,?,?,'conversation','{}','running','synthetic-lease',?,?)").run(id,user.id,conversation.id,now,now);
 const controller=new AbortController();app.runs.active.set(id,{controller,lease:'synthetic-lease',promise:Promise.resolve()});
 await request('/privacy',{method:'PUT',body:{ai_processing:false,voice_transcription:false,disclosure_version:initial.disclosure.version}});
 assert.equal(controller.signal.aborted,true);assert.equal(app.runs.get(user.id,id).status,'cancelled');assert.equal(calls(),0);app.runs.active.delete(id);
});

test('legacy Apple identity fails closed before deleting originals or sessions',async t=>{
 const {app,user,request}=await fixture(t);app.store.resolveIdentity({provider:'apple',subject:'synthetic-legacy-apple',email:user.email,email_verified:true},user.id);
 const record=app.store.createRecord(user.id,{text:'Synthetic Apple original'},'apple-original');
 const result=await request('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}});assert.equal(result.status,409);assert.equal(result.data.error.code,'apple_reauthentication_required');assert.equal(app.store.getRecord(user.id,record.id).record.text,'Synthetic Apple original');assert.equal((await request('/privacy')).status,200);
});

test('an aborted upload keeps its account busy until owned filesystem work has finished',async t=>{
 const {app,server,origin,request,user,session,directory}=await fixture(t);
 const originalMkdir=fs.promises.mkdir;let release,arrive,closed;
 const gate=new Promise(r=>{release=r}),reached=new Promise(r=>{arrive=r}),responseClosed=new Promise(r=>{closed=r});
 fs.promises.mkdir=async(path,options)=>{if(path===join(directory,'assets',user.id)){arrive();await gate;}return originalMkdir(path,options);};syncBuiltinESMExports();
 server.once('request',(req,res)=>res.once('close',closed));
 const upload=httpRequest(origin+'/api/v1/assets',{method:'POST',headers:{Authorization:'Bearer '+session.token,'X-Tormie-User-ID':user.id,'Content-Type':'text/plain','X-Filename':'synthetic-aborted.txt'}});upload.on('error',()=>{});upload.end('Synthetic held original');
 try{
  await reached;upload.destroy();await responseClosed;
  const busy=await request('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}});assert.equal(busy.status,409);assert.equal(busy.data.error.code,'account_busy');
 }finally{fs.promises.mkdir=originalMkdir;syncBuiltinESMExports();release();}
 for(let turn=0;turn<100&&(app.store.privacy.requests.get(user.id)||0)>0;turn++)await new Promise(r=>setTimeout(r,5));
 const removed=await request('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}});assert.equal(removed.status,200);assert.equal(app.store.db.prepare('SELECT count(*) n FROM assets WHERE user_id=?').get(user.id).n,0);assert.equal(existsSync(join(directory,'assets',user.id)),false);
});

test('trusted Cloudflare clients keep independent authentication rate buckets on one loopback service',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-rate-clients-'));const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_TRUST_CLOUDFLARE_PROXY:'1'}),startBackgroundWork:false});const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const login=async(ip)=>fetch('http://127.0.0.1:'+server.address().port+'/api/v1/auth/email/login',{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':ip},body:JSON.stringify({email:'synthetic-missing@example.invalid',password:'synthetic-password'})});
 for(let i=0;i<20;i++){const response=await login('198.51.100.7');assert.equal(response.status,401);await response.arrayBuffer();}
 const limited=await login('198.51.100.7');assert.equal(limited.status,429);await limited.arrayBuffer();
 const peer=await login('198.51.100.8');assert.equal(peer.status,401);await peer.arrayBuffer();
});

test('a one-setting privacy change cannot undo a newer choice from another device',async t=>{
 const {request,calls}=await fixture(t);
 const disclosure_version=(await request('/privacy')).data.disclosure.version;
 const put=body=>request('/privacy',{method:'PUT',body:{disclosure_version,...body}});
 const both={ai_processing:true,voice_transcription:true};
 assert.equal((await put(both)).status,200);
 const voice={...both,voice_only:true,voice_transcription:false};
 const ai={...both,ai_only:true,ai_processing:false};
 assert.equal((await put(ai)).status,200);
 assert.equal((await put(voice)).status,409);
 let current=(await request('/privacy')).data;
 assert.equal(current.ai_processing,false);
 assert.equal(current.voice_transcription,true);
 assert.equal((await put({...voice,ai_processing:false})).status,200);
 assert.equal((await put({...ai,ai_processing:true})).status,409);
 assert.equal((await put({...voice,ai_processing:false,voice_transcription:true,
   previous_ai_processing:false,previous_voice_transcription:true})).status,409);
 assert.equal((await put({...voice,ai_processing:false,voice_transcription:true,ai_only:true})).status,400);
 current=(await request('/privacy')).data;
 assert.equal(current.ai_processing,false);
 assert.equal(current.voice_transcription,false);
 assert.equal(calls(),0);
});

test('a record cannot substitute another owned asset under the original receipt',async t=>{
 const {app,user,peer,request,calls}=await fixture(t);
 const upload=(owner,name)=>app.store.createAsset(owner.id,{
   filename:name+'.wav',mimeType:'audio/wav',bytes:Buffer.from('Synthetic '+name)
 });
 const first=upload(user,'one'),other=upload(user,'two'),foreign=upload(peer,'one');
 const id=crypto.randomUUID(),key=crypto.randomUUID();
 const create=asset=>request('/records',{method:'POST',headers:{'Idempotency-Key':key},
   body:{id,text:'',kind:'audio',assets:[asset]}});
 const receipt={id:first.id,sha256:first.sha256,size_bytes:first.size_bytes};
 for(const [change,status,code] of [
   [{id:other.id},409,'asset_mismatch'],[{size_bytes:first.size_bytes+1},409,'asset_mismatch'],
   [{id:foreign.id},404,'asset_not_found'],[{id:crypto.randomUUID()},404,'asset_not_found']
 ]){
   const result=await create({...receipt,...change});
   assert.equal(result.status,status);
   assert.equal(result.data.error.code,code);
   assert.equal(app.store.db.prepare('SELECT 1 FROM records WHERE id=?').get(id),undefined);
 }
 const ok=await create(receipt);
 assert.equal(ok.status,201);
 assert.equal(ok.data.record.assets[0].sha256,first.sha256);
 assert.equal((await create(receipt)).data.record.id,id);
 assert.equal(calls(),0);
});

test('chat consent survives model upgrades but does not change voice or authorize new recipients',async t=>{
 const {app,user,peer,request}=await fixture(t);
 const privacy=app.store.privacy;
 const first=privacy.read(user.id);
 const grant={ai_processing:true,ai_only:true,voice_transcription:false,disclosure_version:first.disclosure.version};
 assert.equal((await request('/privacy',{method:'PUT',body:grant})).status,200);
 app.config.ai.model='synthetic-upgrade';
 const upgraded=privacy.read(user.id);
 assert.notEqual(upgraded.disclosure.version,first.disclosure.version);
 assert.equal(upgraded.ai_processing,true);
 assert.equal(privacy.read(peer.id).ai_processing,false);
 assert.throws(()=>privacy.requireRun(user.id,{privacy_disclosure_version:first.disclosure.version}),{code:'privacy_request_expired'});
 privacy.update(user.id,{ai_processing:false,voice_transcription:true,disclosure_version:upgraded.disclosure.version});
 assert.equal((await request('/privacy',{method:'PUT',body:{...grant,disclosure_version:upgraded.disclosure.version}})).status,409);
 assert.equal(privacy.read(user.id).voice_transcription,true);
 assert.equal(privacy.read(user.id).ai_processing,false);
 privacy.update(user.id,{...grant,voice_transcription:true,disclosure_version:upgraded.disclosure.version});
 app.config.ai.base_url='https://different-provider.invalid';
 assert.equal(privacy.read(user.id).ai_processing,false);
});

test('thinking depth saves independently of model switches and cannot overwrite concurrent settings',async t=>{
 const {app,request,user,peer}=await fixture(t);
 app.config.chat={preferred:'sol',models:[
  {id:'sol',label:'OpenAI',model:'sol',thinking:{default:'low',levels:{low:'low',medium:'medium',high:'high'}}},
  {id:'deepseek',label:'DeepSeek',model:'flash',thinking:{default:'medium',levels:{low:'low',medium:'high',high:'max'}}}
 ]};
 const before=(await request('/privacy')).data;
 assert.equal(before.chat_thinking,'low');
 assert.deepEqual(before.chat_thinking_options,['low','medium','high']);
 const body={thinking_only:true,chat_thinking:'high',previous_chat_thinking:'low',
  disclosure_version:before.disclosure.version,ai_processing:false,voice_transcription:false};
 const put=patch=>request('/privacy',{method:'PUT',body:{...body,...patch}});
 assert.equal((await put({previous_chat_thinking:'medium'})).status,409);
 assert.equal((await put({voice_transcription:true})).status,409);
 assert.equal((await put({disclosure_version:'old'})).status,409);
 assert.equal((await put({chat_thinking:'extreme'})).status,409);
 assert.equal((await put({chat_model:'deepseek'})).status,409);
 assert.equal(app.store.privacy.chatThinking(user.id),'low');
 const result=await put({});
 assert.equal(result.status,200);
 assert.equal(result.data.chat_thinking,'high');
 assert.equal(result.data.chat_model,'sol');
 assert.equal(result.data.disclosure.version,before.disclosure.version);
 assert.equal(app.store.privacy.chatThinking(user.id),'high');
 assert.equal(app.store.privacy.chatThinking(peer.id),'low');
 assert.equal((await request('/privacy')).data.chat_thinking,'high');
 assert.equal((await put({})).status,409);
 const switched=await request('/privacy',{method:'PUT',body:{model_only:true,chat_model:'deepseek',previous_chat_model:'sol',
  disclosure_version:before.disclosure.version,ai_processing:false,voice_transcription:false}});
 assert.equal(switched.status,200);
 assert.equal(switched.data.chat_model,'deepseek');
 assert.equal(switched.data.chat_thinking,'high');
});

test('Sol offers five efforts and restores a saved depth after switching through DeepSeek',async t=>{
 const {app,request,user,peer}=await fixture(t);
 app.config.chat=chatModels({TORMIE_CHAT_SOL:'1',TORMIE_OPENAI_API_KEY:'synthetic'},{dsh:{},model:'deepseek-flash'});
 const before=(await request('/privacy')).data;
 const sol=before.chat_model;
 assert.deepEqual(before.chat_thinking_options,['low','medium','high','xhigh','max']);
 assert.equal(before.chat_thinking_efforts.max,'max');
 const put=patch=>request('/privacy',{method:'PUT',body:{disclosure_version:before.disclosure.version,
  ai_processing:false,voice_transcription:false,...patch}});
 const set=(previous_chat_model,previous_chat_thinking,chat_thinking)=>
  put({thinking_only:true,previous_chat_model,previous_chat_thinking,chat_thinking});
 const change=(previous_chat_model,chat_model)=>put({model_only:true,previous_chat_model,chat_model});
 for(const invalid of ['none','ultra',['high']])assert.equal((await set(sol,'low',invalid)).status,409);
 assert.equal((await set(sol,'low','xhigh')).data.chat_thinking,'xhigh');
 assert.equal((await set(sol,'xhigh','max')).data.chat_thinking,'max');
 assert.equal(app.store.privacy.chatThinking(peer.id),'low');
 const switched=await change(sol,'deepseek');
 assert.equal(switched.data.chat_thinking,'medium');
 assert.deepEqual(switched.data.chat_thinking_options,['low','medium','high']);
 assert.deepEqual(switched.data.chat_thinking_efforts,{low:'low',medium:'high',high:'max'});
 assert.equal((await set(sol,'medium','low')).status,409);
 assert.equal((await set('deepseek','medium','xhigh')).status,409);
 assert.equal((await set('deepseek','medium','max')).status,409);
 assert.equal(app.store.privacy.chatThinking(user.id),'medium');
 assert.equal((await change('deepseek',sol)).data.chat_thinking,'max');
 assert.equal((await request('/privacy')).data.disclosure.version,before.disclosure.version);
});

test('model-only switches cannot overwrite consent or a concurrent model choice',async t=>{
 const {app,request,user}=await fixture(t);
 app.config.chat={preferred:'sol',models:[{id:'sol',label:'OpenAI',model:'sol'},{id:'deepseek',label:'DeepSeek',model:'flash'}]};
 const before=(await request('/privacy')).data;
 const body={model_only:true,chat_model:'deepseek',previous_chat_model:'sol',
  disclosure_version:before.disclosure.version,ai_processing:false,voice_transcription:false};
 const put=patch=>request('/privacy',{method:'PUT',body:{...body,...patch}});
 assert.equal((await put({voice_transcription:true})).status,409);
 assert.equal((await put({ai_processing:true})).status,409);
 assert.equal((await put({disclosure_version:'old'})).status,409);
 assert.equal(app.store.privacy.chatModel(user.id),'sol');
 const result=await put({});
 assert.equal(result.status,200);
 assert.deepEqual(result.data,{...before,chat_model:'deepseek'});
 assert.equal((await put({})).status,409);
});
