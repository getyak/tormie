import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {Store} from '../../server/store.mjs';

test('failed privacy initialization releases the instance lock and leaves a borrowed store open', async t => {
 const directory=mkdtempSync(join(tmpdir(),'tormie-startup-recovery-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
 const store=new Store(directory);
 const exec=store.db.exec.bind(store.db);
 store.db.exec=sql=>{
  if(sql.includes('CREATE TABLE IF NOT EXISTS account_privacy')) throw new Error('Synthetic privacy initialization failure');
  return exec(sql);
 };
 assert.throws(()=>createApplication({config,store,startBackgroundWork:false}),/Synthetic privacy initialization failure/);
 assert.equal(store.db.isOpen,true);
 store.close();
 assert.equal(existsSync(join(directory,'.service-lock')),false);
 const restarted=createApplication({config,startBackgroundWork:false});
 await restarted.close();
});

test('a full database leaves chat delivery retryable with the same message identity', async t => {
 const directory = mkdtempSync(join(tmpdir(), 'tormie-chat-full-'));
 const app = createApplication({ config: configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}), startBackgroundWork: false });
 const server = createServer(app.handle);
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(async () => {
  await new Promise(resolve => server.close(resolve));
  await app.close();
  rmSync(directory, {recursive:true,force:true});
 });
 const user = app.store.createUser('synthetic-chat-storage@example.invalid', 'synthetic-password').id;
 const conversation = app.store.primaryConversation(user).id;
 const token = app.store.issueSession(user).token;
 const message = { id: crypto.randomUUID(), conversation_id: conversation, text: 'Synthetic storage test '.repeat(4000), request_ai: false };
 const send = async () => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/messages`, {
   method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': message.id },
   body: JSON.stringify(message),
  });
  return { status: response.status, body: await response.json() };
 };
 const db = app.store.db;
 const {page_count: pages} = db.prepare('PRAGMA page_count').get();
 db.exec('PRAGMA max_page_count=' + pages);
 const rejected = await send();
 assert.equal(rejected.status, 503);
 assert.equal(rejected.body.error.code, 'storage_unavailable');
 assert.equal(rejected.body.error.retryable, true);
 assert.equal(app.store.listMessages(user, {conversation_id: conversation}).messages.length, 0);
 db.exec('PRAGMA max_page_count=' + (pages + 200));
 assert.equal((await send()).status, 201);
 assert.equal((await send()).body.message.id, message.id);
 assert.equal(app.store.listMessages(user, {conversation_id: conversation}).messages.length, 1);
});

test('agent space API is versioned, private, and explicit about token access',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-space-http-'));
 let providerCalls=0;
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),fetchImpl:async()=>{providerCalls++;throw Error('No automatic provider call');}});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const request=async(path,method='GET',body,token,key='space-test')=>{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{method,headers:{...(body?{'Content-Type':'application/json','Idempotency-Key':key}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};
 };
 const login=await request('/auth/email/register','POST',{email:'synthetic@example.invalid',password:'synthetic-password',client:'native'});
 grantSyntheticProcessing(app,login.body.user);
 const token=login.body.access_token;
 assert.equal((await request('/agent-space')).status,401);
 const loaded=await request('/agent-space','GET',null,token);
 assert.equal(loaded.status,200);assert.match(loaded.cache,/no-store/);
 const payload={...loaded.body.space,soul:'A quiet, candid companion.',expected_version:0};
 const saved=await request('/agent-space','PUT',payload,token);
 assert.equal(saved.status,200);assert.equal(saved.body.space.version,1);
 assert.equal((await request('/agent-space','PUT',payload,token)).body.space.version,1);
 assert.equal((await request('/agent-space','PUT',payload,token,'conflict')).status,409);
 const read=await request('/tokens','POST',{name:'Old token',scopes:['messages:read','messages:write','agent:run']},token,'old-token');
 assert.equal((await request('/agent-space','GET',null,read.body.token)).status,403);
 const explicit=await request('/tokens','POST',{name:'Space reader',scopes:['space:read']},token,'space-token');
 assert.equal(explicit.status,201);
 assert.equal((await request('/agent-space','GET',null,explicit.body.token)).status,200);
 assert.equal((await request('/agent-space','PUT',payload,explicit.body.token)).status,403);
 assert.equal(providerCalls,0);
 const created=await request('/agents','POST',{name:'Synthetic writing agent'},token,'agent');
 assert.equal(created.status,201);
 const agentID=created.body.agent.id;
 assert.equal((await request(`/agents/${agentID}/space`,'GET',null,token)).body.space.profile.name,'Synthetic writing agent');
 const original=app.store.createRecord(login.body.user.id,{text:'Synthetic linked original.'},'source');
 const memory={id:crypto.randomUUID(),title:'Linked',text:'A curated note.',enabled:true,sources:[{record_id:original.id,version:1,quote:'Synthetic'}]};
 const current=(await request('/agent-space','GET',null,token)).body.space;
 assert.equal((await request('/agent-space','PUT',{...current,memory:[memory],expected_version:current.version},token,'memory')).status,200);
 assert.equal((await request('/agent-space','GET',null,explicit.body.token)).status,403);
 const task=app.tasks.save(login.body.user.id,{title:'Synthetic task',prompt:'A synthetic prompt',hour:9,minute:0,timezone:'UTC',weekdays:[1]},'history-task');
 const run=app.tasks.runNow(login.body.user.id,task.id,'manual');
 app.store.db.prepare("UPDATE runs SET status='complete',partial_text=? WHERE id=?").run('PRIVATE_SYNTHETIC_OUTPUT',run.id);
 const list=await request('/agent-space/tasks','GET',null,explicit.body.token);
 assert.equal(list.status,200);
 assert.doesNotMatch(JSON.stringify(list.body),/PRIVATE_SYNTHETIC_OUTPUT/);
 assert.equal((await request(`/agent-space/tasks/${task.id}/runs`,'GET',null,explicit.body.token)).status,403);
});

test('run-result scopes apply to unsaved agent spaces, tasks and exact original sources',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-space-run-scopes-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-scopes@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 const token=scopes=>app.store.issueSession(user,{kind:'api',scopes}).token;
 const request=async(path,bearer,method='GET')=>{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{method,headers:{Authorization:'Bearer '+bearer}});
  return {status:response.status,body:await response.json()};
 };
 const task=app.tasks.save(user,{title:'Synthetic paused task',prompt:'A synthetic task prompt.',hour:9,minute:0,timezone:'UTC',weekdays:[1]},'task');
 const taskRun=app.tasks.runNow(user,task.id,'manual');
 app.store.db.prepare("UPDATE runs SET status='complete',partial_text=? WHERE id=?").run('SYNTHETIC_TASK_OUTPUT',taskRun.id);
 assert.equal(taskRun.space_version,0);
 const narrow=token(['space:read','agent:run']);
 const list=await request('/agent-space/tasks',narrow);
 assert.equal(list.status,200);assert.equal(list.body.tasks[0].last_run.output_redacted,true);
 for(const method of ['GET','DELETE']){
  const result=await request('/runs/'+taskRun.id,narrow,method);
  assert.equal(result.status,403);assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_TASK_OUTPUT/);
 }
 assert.equal((await request('/runs/'+taskRun.id,token(['space:read','agent:run','messages:read']))).status,403);
 assert.equal((await request('/runs/'+taskRun.id,token(['agent:run','messages:read','records:read']))).status,403);
 const taskRead=await request('/runs/'+taskRun.id,token(['space:read','agent:run','messages:read','records:read']));
 assert.equal(taskRead.status,200);assert.equal(taskRead.body.run.partial_text,'SYNTHETIC_TASK_OUTPUT');
 const original=app.store.createRecord(user,{text:'Synthetic exact original.'},'original');
 const message=app.store.createMessage(user,{text:'Synthetic question.',sources:[{record_id:original.id,version:1}]},'message');
 const sourceRun=app.runs.insert(user,{kind:'conversation',message_id:message.id});
 app.store.db.prepare("UPDATE runs SET status='complete',partial_text=? WHERE id=?").run('SYNTHETIC_SOURCE_OUTPUT',sourceRun.id);
 const sourceNarrow=await request('/runs/'+sourceRun.id,token(['agent:run','messages:read']));
 assert.equal(sourceNarrow.status,403);assert.doesNotMatch(JSON.stringify(sourceNarrow.body),/SYNTHETIC_SOURCE_OUTPUT/);
 assert.equal((await request('/runs/'+sourceRun.id,token(['agent:run','messages:read','records:read']))).status,200);
});

test('assistant and sync Memory provenance require explicit space and original-source reads',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-memory-provenance-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-provenance@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 const request=async(path,scopes)=>{
  const bearer=app.store.issueSession(user,{kind:'api',scopes}).token;
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{headers:{Authorization:'Bearer '+bearer}});
  return {status:response.status,body:await response.json()};
 };
 const original=app.store.createRecord(user,{text:'SYNTHETIC_FROZEN_MEMORY_SOURCE'},'source');
 const before=app.agents.readSpace(user);
 app.agents.writeSpace(user,{...before,expected_version:0,memory:[{id:crypto.randomUUID(),title:'Synthetic',text:'A synthetic curated note.',enabled:true,sources:[{record_id:original.id,version:1,quote:original.text}]}]},'space');
 const message=app.store.createMessage(user,{text:'A synthetic question.'},'question');
 const run=app.runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true,space_sources_authorized:true});
 app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(run.id);
 const row=app.runs.owned(user,run.id),input=JSON.parse(row.input);
 app.runs.context(row,input);app.runs.complete(row,input,'Synthetic answer.',{});
 for(const scopes of [['messages:read'],['messages:read','space:read'],['messages:read','records:read']]){
  const result=await request('/messages',scopes);
  assert.equal(result.status,403);
  assert.doesNotMatch(JSON.stringify(result.body),/SYNTHETIC_FROZEN_MEMORY_SOURCE|Synthetic answer/);
 }
 const full=await request('/messages',['messages:read','records:read','space:read']);
 const assistant=full.body.messages.find(value=>value.role==='assistant');
 assert.equal(assistant.memory_sources[0].quote,'SYNTHETIC_FROZEN_MEMORY_SOURCE');assert.deepEqual(assistant.sources,[]);
 const narrowSync=await request('/sync?cursor=0',['messages:read','records:read']);
 for(const change of narrowSync.body.changes.filter(value=>['message','run'].includes(value.entity))){
  assert.doesNotMatch(JSON.stringify(change.data),/SYNTHETIC_FROZEN_MEMORY_SOURCE/);
 }
 const fullSync=await request('/sync?cursor=0',['messages:read','records:read','space:read']);
 assert.equal(fullSync.body.cursor,narrowSync.body.cursor);
 assert.ok(fullSync.body.changes.some(change=>change.entity==='message'&&change.data.memory_sources?.[0]?.quote==='SYNTHETIC_FROZEN_MEMORY_SOURCE'));
 const history=app.tasks.save(user,{title:'Synthetic provenance task',prompt:'Synthetic task.',hour:9,minute:0,timezone:'UTC',weekdays:[1]},'task');
 const taskRun=app.tasks.runNow(user,history.id,'manual');
 app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-task' WHERE id=?").run(taskRun.id);
 const taskRow=app.runs.owned(user,taskRun.id),taskInput=JSON.parse(taskRow.input);
 app.runs.context(taskRow,taskInput);app.runs.complete(taskRow,taskInput,'Synthetic task result.',{});
 const taskResult=await request(`/agent-space/tasks/${history.id}/runs`,['messages:read','records:read','space:read']);
 assert.equal(taskResult.status,200);assert.equal(taskResult.body.history[0].run.memory_sources[0].version,1);
 assert.equal(taskResult.body.history[0].run.space_version,1);
});

test('message pages name their requested conversation even when empty while sync keeps custom-agent task events',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-message-conversation-http-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-conversations@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,user);
 const bearer=app.store.issueSession(user).token;
 const request=async path=>{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{headers:{Authorization:'Bearer '+bearer}});
  assert.equal(response.status,200);return response.json();
 };
 const empty=await request('/messages');
 assert.deepEqual(empty.messages,[]);
 assert.equal(empty.conversation_id,app.store.primaryConversation(user).id);
 const custom=app.agents.create(user,{name:'Synthetic custom task agent'},'agent');
 const task=app.tasks.save(user,{agent_id:custom.id,title:'Synthetic custom task',prompt:'Synthetic task.',hour:9,minute:0,timezone:'UTC',weekdays:[1]},'task');
 const run=app.tasks.runNow(user,task.id,'manual');
 app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(run.id);
 const row=app.runs.owned(user,run.id),input=JSON.parse(row.input);
 app.runs.context(row,input);
 const syncBeforeProgress=await request('/sync?cursor=0');
 for(const text of ['Synthetic','Synthetic partial','Synthetic partial task reply']) {
  app.runs.progress(row,input,text,{});
  assert.equal((await request('/runs/'+run.id)).run.partial_text,text);
 }
 const whileRunning=await request('/sync?cursor='+syncBeforeProgress.cursor);
 assert.deepEqual(whileRunning.changes,[]);
 app.runs.complete(row,input,'SYNTHETIC_CUSTOM_AGENT_RESULT',{});
 const primary=await request('/messages');
 assert.equal(primary.conversation_id,empty.conversation_id);assert.deepEqual(primary.messages,[]);
 assert.notEqual(run.conversation_id,primary.conversation_id);
 const other=await request('/messages?conversation_id='+run.conversation_id);
 assert.equal(other.conversation_id,run.conversation_id);assert.equal(other.messages.length,1);
 assert.match(other.messages[0].text,/SYNTHETIC_CUSTOM_AGENT_RESULT/);
 const sync=await request('/sync?cursor=0');
 const replyChanges=sync.changes.filter(change=>change.entity==='message'&&change.id===other.messages[0].id);
 assert.equal(replyChanges.length,1);
 assert.equal(replyChanges[0].data.conversation_id,run.conversation_id);
 assert.equal(replyChanges[0].data.context_revision,other.messages[0].context_revision);
 assert.match(replyChanges[0].data.text,/SYNTHETIC_CUSTOM_AGENT_RESULT/);
 assert.ok(sync.changes.some(change=>change.entity==='run'&&change.id===run.id&&change.data.status==='complete'));
});
