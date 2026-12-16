import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Store } from '../../server/store.mjs';
import { RunService } from '../../server/runs.mjs';
import { AgentTaskService } from '../../server/agent-tasks.mjs';

const start = '2026-01-01T00:00:00.000Z';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tormie-initiative-'));
  const store = new Store(dir);
  const user = store.createUser('synthetic@example.invalid','synthetic-password').id;
  const ai = { enabled:true, base_url:'https://synthetic.invalid/v1', key:'synthetic', model:'synthetic', input_budget:36000, timeout_ms:5000 };
  const requests = [], replies = [];
  const runs = new RunService({store, config:{ai}, fetchImpl:async (_, options) => {
    requests.push(JSON.parse(options.body));
    const content = replies.shift() ?? '{"decision":"quiet"}';
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }});
  const tasks = new AgentTaskService({store,runs});
  const save = (trigger, at=start) => {
    const draft = tasks.save(user,{title:'Synthetic task',prompt:'Identify a useful next step.',timezone:'UTC',
      hour:9,minute:0,weekdays:trigger==='digest.weekly'?[1]:[1,2,3,4,5,6,7],trigger},randomUUID(),at);
    assert.equal(draft.enabled,false);
    assert.equal(draft.trigger,trigger);
    return tasks.save(user,{...draft,enabled:true,expected_version:draft.version},randomUUID(),at);
  };
  const capture = (text, key=randomUUID(), options={}) => store.createRecord(user,
    {text,task_capture:'new',...options},key,{interactive:true});
  t.after(async()=>{tasks.close();await runs.close();store.close();rmSync(dir,{recursive:true,force:true});});
  return {store,user,runs,tasks,requests,replies,save,capture};
}
async function settle(f,task,n=1) {
  for(let i=0;i<500;i++){
    const rows=f.tasks.history(f.user,task.id);
    if(rows.length===n && rows.every(row=>!['pending','running'].includes(row.run.status)))return rows;
    await wait(10);
  }
  assert.fail('The synthetic run did not settle');
}

test('only reviewed new text reaches a trigger, and quiet decisions never enter Chat', async t=>{
  const f=fixture(t),{store,user,tasks,requests,save,capture}=f;
  capture('Before activation');
  const task=save('note.created');
  assert.equal(task.next_run_at,null);
  store.createRecord(user,{text:'No capture intent'},'plain',{interactive:true});
  store.createRecord(user,{text:'SYNTHETIC_TOKEN_OMIT',task_capture:'new'},'token');
  store.importRecords(user,[{text:'Imported',meta:{source:'flomo',source_id:'a'}}],'batch');
  capture('SYNTHETIC_TRANSCRIPT_OMIT','asr',{meta:{text_layer:'derived_transcript'}});
  capture('Mention already requested feedback','explicit',{task_capture:'digest'});
  const first=capture('Synthetic record one','receipt');
  assert.equal(capture('Synthetic record one','receipt').id,first.id);
  assert.equal(requests.length,0);
  tasks.start();
  const [{run}]=await settle(f,task);
  assert.equal(requests.length,1);
  assert.match(JSON.stringify(requests[0]),/Synthetic record one/);
  assert.doesNotMatch(JSON.stringify(requests[0]),/Before activation|No capture intent|SYNTHETIC_TOKEN_OMIT|Imported|SYNTHETIC_TRANSCRIPT_OMIT|Mention already/);
  assert.equal(run.status,'complete');
  assert.equal(run.delivery,'quiet');
  assert.equal(run.message_id,null);
  assert.equal(run.partial_text,'');
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
});

test('scheduled tasks isolate a bad definition and still wake healthy peers',t=>{
  const f=fixture(t),{store,tasks,save,user,runs}=f;
  let wakes=0;runs.wake=()=>wakes++;
  const broken=save(undefined);
  const healthy=save(undefined);
  store.db.prepare("UPDATE agent_tasks SET body=json_set(body,'$.agent_id',?) WHERE id=?").run(randomUUID(),broken.id);
  assert.throws(()=>tasks.tick('2026-01-01T09:00:00.000Z'),{code:'not_found'});
  assert.equal(tasks.history(user,healthy.id).length,1);
  assert.equal(wakes,1);
});

test('independent daily and weekly windows include only new eligible inputs and publish a sourced finding once', async t=>{
  const f=fixture(t),{store,user,tasks,requests,replies,save,capture}=f;
  const today="2026-01-06"+'T00:00:00.000Z';
  const daily=save('digest.daily',today), weekly=save('digest.weekly',today);
  const first=capture('Synthetic deadline moved to Thursday.');
  const second=capture('Synthetic plan B.');
  const deleted=capture('Synthetic removed note.');
  store.deleteRecord(user,deleted.id,{expected_version:1},'remove');
  const setTime=(id,at)=>store.db.prepare('UPDATE agent_task_inbox SET queued_at=? WHERE record_id=?').run(at,id);
  setTime(first.id,today);
  setTime(second.id,daily.next_run_at);
  replies.push(JSON.stringify({decision:'send',text:'Review the change to Thursday.',sources:[1,1]}));
  tasks.tick(daily.next_run_at);
  tasks.tick(daily.next_run_at);
  let [{run}]=await settle(f,daily);
  assert.equal(run.status,'complete',run.error?.message);
  assert.equal(run.delivery,'sent');
  const message=store.db.prepare('SELECT * FROM messages WHERE id=?').get(run.message_id);
  assert.equal(message.role,'assistant');
  assert.equal(message.text,'Synthetic task\n\nReview the change to Thursday.');
  assert.deepEqual(JSON.parse(message.sources).map(s=>s.record_id),[first.id]);
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get().n,1);
  assert.equal(requests.length,1);
  assert.doesNotMatch(JSON.stringify(requests[0]),/Synthetic plan B|Synthetic removed note/);
  const secondDue=tasks.get(user,daily.id).next_run_at;
  tasks.tick(secondDue);
  await settle(f,daily,2);
  assert.match(JSON.stringify(requests[1]),/Synthetic plan B/);
  assert.doesNotMatch(JSON.stringify(requests[1]),/Synthetic deadline/);
  tasks.tick(tasks.get(user,daily.id).next_run_at);
  assert.equal(tasks.history(user,daily.id).length,2);
  const week=tasks.get(user,weekly.id);
  tasks.tick(week.next_run_at);
  const [summary]=await settle(f,weekly,1);
  assert.equal(summary.run.delivery,'quiet');
  assert.equal(requests.length,3);
  const prompt=JSON.stringify(requests.at(-1));
  assert.match(prompt,/Synthetic deadline/);
  assert.match(prompt,/Synthetic plan B/);
  assert.doesNotMatch(prompt,/Synthetic removed note/);
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get().n,1);
});

test('pending events survive scheduler recovery, busy periods and a malformed result without duplicate work',async t=>{
  const f=fixture(t),{store,user,runs,tasks,save,capture,replies,requests}=f;
  const task=save('note.created');
  capture('One');
  capture('Two');
  capture('Three');
  replies.push('{"decision":"send","text":"Bad citation","sources":[2]}');
  tasks.close();
  const restart=new AgentTaskService({store,runs});
  t.after(()=>restart.close());
  restart.tick();restart.tick();
  assert.equal(restart.history(user,task.id).length,1);
  restart.start();
  const rows=await settle({...f,tasks:restart},task,3);
  assert.equal(new Set(rows.map(r=>r.slot)).size,3);
  assert.deepEqual(rows.map(r=>r.run.status),['complete','complete','failed']);
  assert.equal(rows.at(-1).run.error.code,'invalid_task_result');
  assert.equal(requests.length,3);
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
});

test('pausing clears waiting captures and an old editor cannot widen or restart the reviewed trigger', t=>{
  const f=fixture(t),{store,user,tasks,save,capture}=f;
  const task=save('note.created');
  capture('Queue then pause');
  const paused=tasks.save(user,{...task,expected_version:task.version,enabled:false},'pause');
  assert.equal(store.db.prepare('SELECT count(*) n FROM agent_task_inbox').get().n,0);
  const {trigger,...legacy}=paused;
  for(const change of [legacy,{...paused,trigger:'digest.daily'}]){
    assert.throws(()=>tasks.save(user,{...change,enabled:true,expected_version:paused.version},randomUUID()),{code:'invalid_task_trigger'});
  }
  assert.throws(()=>tasks.runNow(user,task.id,'manual'),{code:'task_trigger_required'});
  capture('During pause');
  tasks.save(user,{...paused,expected_version:paused.version,enabled:true},'resume');
  tasks.tick();
  assert.equal(tasks.history(user,task.id).length,0);
});

test('shared Library capture and ordinary note submission preserve authority, receipts and consent', async t=>{
  const {createApplication}=await import('../../server/http.mjs');
  const {configuration}=await import('../../server/config.mjs');
  const {grantSyntheticProcessing}=await import('../helpers/privacy.mjs');
  const {createServer}=await import('node:http');
  const dir=mkdtempSync(join(tmpdir(),'tormie-initiative-http-'));
  const config=configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic'});
  const calls=[];
  const app=createApplication({config,startBackgroundWork:false,fetchImpl:async(_,o)=>{
    calls.push(JSON.parse(o.body));return Response.json({choices:[{message:{content:'{"decision":"quiet"}'},finish_reason:'stop'}]});
  }});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(dir,{recursive:true,force:true});});
  const user=app.store.createUser('test-initiative@example.invalid','synthetic-password').id;
  const other=app.store.createUser('test-other@example.invalid','synthetic-password').id;
  const token=app.store.issueSession(user).token;
  const post=async(path,body,key=randomUUID(),bearer=token)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer,'Idempotency-Key':key,'X-Tormie-User':user},body:JSON.stringify(body)});
    const data=await res.json();assert.equal(res.ok,true,data.error?.code);return data;
  };
  const {task}=await post('agents/tormie/tasks',{title:'Find a concrete next step',prompt:'Quiet if none.',trigger:'note.created'});
  const enable={...task,enabled:true,expected_version:task.version};
  assert.throws(()=>app.tasks.save(user,enable,'enable'),{code:'ai_consent_required'});
  grantSyntheticProcessing(app,user);
  app.tasks.save(user,enable,'enable');
  const input={text:'Synthetic Library source',task_capture:'new',meta:{source:'macos'}};
  await post('library/captures',input,'library');
  await post('library/captures',input,'library');
  await post('records',{text:'Synthetic browser source',task_capture:'new'});
  app.library.capture(user,input,'token',{ownerView:false,canOrganize:true});
  app.library.capture(other,input,'other');
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM agent_task_inbox').get().n,2);
  app.tasks.start();
  const history=await settle({...app,user},task,2);
  assert.ok(history.every(row=>row.run.delivery==='quiet'),JSON.stringify(history.map(h=>h.run.error)));
  assert.equal(calls.length,2);
  app.tasks.close();
  await post('records',{text:'Synthetic later capture',task_capture:'new'});
  const privacy=app.store.privacy;
  privacy.update(user,{ai_processing:false,voice_transcription:false,disclosure_version:privacy.disclosure().version});
  assert.equal(app.tasks.get(user,task.id).enabled,false);
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM agent_task_inbox').get().n,0);
  grantSyntheticProcessing(app,user);
  app.tasks.tick();assert.equal(calls.length,2);
});

test('a busy week crosses the source page boundary without splitting Chat or losing a late citation', async t=>{
  const f=fixture(t),{store,user,tasks,save,capture,replies,requests}=f;
  const at=new Date().toISOString();
  const task=save('digest.weekly',at);
  const notes=Array.from({length:31},(_,i)=>capture('Synthetic row '+(i+1)+'.'));
  replies.push(JSON.stringify({decision:'send',text:'Two related observations.',sources:[1,31]}));
  tasks.tick(task.next_run_at);
  const [{run}]=await settle(f,task);
  assert.equal(run.delivery,'sent',run.error?.message);
  assert.equal(requests.length,1);
  assert.match(JSON.stringify(requests[0]),/Synthetic row 31/);
  const messages=store.db.prepare('SELECT sources FROM messages WHERE user_id=?').all(user);
  assert.equal(messages.length,1);
  assert.deepEqual(JSON.parse(messages[0].sources).map(r=>r.record_id),[notes[0].id,notes[30].id]);
});

test('changing the weekly clock preserves eligible captures but editing the goal starts a fresh review',t=>{
  const {store,user,tasks,save,capture}=fixture(t);
  const before=save('digest.weekly',new Date().toISOString());
  capture('Eligible before clock edit');
  const clock=tasks.save(user,{...before,hour:11,expected_version:before.version},'clock');
  assert.equal(store.db.prepare('SELECT task_version FROM agent_task_inbox').get().task_version,clock.version);
  tasks.save(user,{...clock,prompt:'Different question',expected_version:clock.version},'change-goal');
  assert.equal(store.db.prepare('SELECT count(*) n FROM agent_task_inbox').get().n,0);
});

test('a paused automatic review discards a late model answer and never sends the private decision stream',async t=>{
  const f=fixture(t),{store,user,runs,tasks,save,capture}=f;
  const task=save('note.created');
  let release;
  const waiting=new Promise(resolve=>release=resolve);
  let started;
  const sent=new Promise(resolve=>started=resolve);
  runs.fetch=async()=>{
    started();
    await waiting;
    return Response.json({choices:[{message:{content:'{"decision":"send","text":"Late result","sources":[1]}'},finish_reason:'stop'}]});
  };
  capture('First event');
  tasks.tick();
  await sent;
  const [{run}]=tasks.history(user,task.id);
  assert.equal(run.partial_text,'');
  tasks.save(user,{...task,expected_version:task.version,enabled:false},'stop');
  release();
  const [latest]=await settle(f,task);
  assert.equal(latest.run.error.code,'scheduled_task_changed');
  assert.equal(latest.run.partial_text,'');
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get().n,0);
});
