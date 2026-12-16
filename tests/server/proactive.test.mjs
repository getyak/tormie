import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const time=offset=>new Date(Date.now()+offset*60000).toISOString().slice(11,16);
const mode=()=>({enabled:true,start:time(-10),end:time(10),timezone:'UTC',cards:false});
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'proactive-'));
  const config=configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic'});
  const calls=[],replies=[];
  const app=createApplication({config,startBackgroundWork:false,fetchImpl:async(_,o)=>{
    calls.push(JSON.parse(o.body));
    const content=JSON.stringify(await (replies.shift()??{decision:'quiet'}));
    return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
  }});
  t.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const {store,onboarding,tasks}=app;
  const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
  const set=proactive=>onboarding.save(user,{expected_version:onboarding.get(user).version,proactive},randomUUID());
  const note=(text,options={})=>store.createRecord(user,{text,task_capture:'new',...options},randomUUID(),{interactive:true});
  const rows=()=>store.db.prepare('SELECT * FROM runs WHERE user_id=? ORDER BY rowid').all(user);
  const messages=()=>store.db.prepare('SELECT * FROM messages WHERE user_id=?').all(user);
  const check=async at=>{
    tasks.tick(at);
    for(let i=0;i<300&&rows().some(r=>['pending','running'].includes(r.status));i++)await wait(10);
    for(const r of rows())assert.equal(r.status,'complete',r.error);
  };
  return {app,user,store,onboarding,set,note,rows,calls,replies,messages,check};
}
const send={decision:'send',text:'Synthetic grounded reflection.',sources:[1]};

const future=minutes=>new Date(Date.now()+minutes*60000).toISOString();
const plans=f=>f.store.db.prepare('SELECT wake_at FROM proactive_schedule ORDER BY wake_at').all().map(row=>row.wake_at);

test('onboarding defaults on without granting AI, persists an off choice even after restarting',async t=>{
  const f=fixture(t);
  assert.equal(f.onboarding.get(f.user).proactive.enabled,true);
  assert.throws(()=>f.set({...mode(),start:'88:99'}),{code:'invalid_proactive_mode'});
  f.set(mode());f.note('Before permission');
  grantSyntheticProcessing(f.app,f.user);
  f.note('Save only',{task_capture:undefined});
  f.note('Derived',{meta:{text_layer:'derived_transcript'}});
  f.note('Import',{meta:{source:'flomo'}});
  f.set({...mode(),enabled:false});
  f.note('I watched “Synthetic”.');
  const progress=f.onboarding.save(f.user,{expected_version:2,status:'skipped'},randomUUID());
  assert.equal(progress.proactive.enabled,false);
  assert.equal(f.onboarding.save(f.user,{expected_version:3,restart:true},randomUUID()).proactive.enabled,false);
  f.set(mode());await f.check();
  assert.equal(f.calls.length,0);
});
test('hours are a preference and the Agent sees the current version and prior contact',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  const hours={...mode(),start:time(30),end:time(60)};
  f.set(hours);
  const n=f.note('OLD_TEXT',{meta:{source:'ios'}});
  f.store.updateRecord(f.user,n.id,{text:'NEW_TEXT',expected_version:1},randomUUID(),{interactive:true});
  f.replies.push(send,{...send,text:'Another timely observation.'});
  await f.check();
  assert.equal(f.calls.length,1);
  assert.match(JSON.stringify(f.calls),/NEW_TEXT/);
  assert.doesNotMatch(JSON.stringify(f.calls),/OLD_TEXT/);
  assert.match(JSON.stringify(f.calls),/preferred_hours/);
  const first=f.store.proactive.notice(f.user);
  assert.ok(first);
  f.note('Second synthetic discovery');
  await f.check();
  assert.equal(f.messages().length,2);
  assert.ok(JSON.stringify(f.calls[1]).includes(first));
  f.set({...hours,enabled:false});
  assert.equal(f.store.proactive.notice(f.user),undefined);
  assert.equal(f.messages().length,2);
});

test('an Agent may save quietly and choose a later review of its own card',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),cards:true});
  const n=f.note('Synthetic new diary',{task_capture:'digest'});
  const when=future(35);
  f.replies.push({decision:'quiet',card:{text:'Synthetic reflection',sources:[1]},schedule:{card:[when]}},send);
  await f.check();
  assert.equal(f.messages().length,0);
  const id=JSON.parse(f.rows()[0].input).proactive.card_id;
  const card=f.store.getCurrentRecord(f.user,id);
  assert.equal(card.meta.source,'tormie');
  assert.equal(card.meta.proactive_sources[0].record_id,n.id);
  await f.check(future(34));
  assert.equal(f.calls.length,1);
  await f.check(when);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].record_id,id);
  assert.match(JSON.stringify(f.calls[1]),/Synthetic reflection/);
  assert.equal(JSON.parse(f.rows()[1].input).proactive.context[0].author,'Tormie');
  await f.check(future(1440));
  assert.equal(f.calls.length,2);
});

test('same-day wakes can reschedule after a send or a quiet result and cancel remaining plans',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const a=future(4),b=future(8),c=future(12);
  f.replies.push({...send,schedule:{1:[a,b]}},{decision:'quiet',schedule:{1:[b,c]}},
    {...send,schedule:{1:[]}});
  const n=f.note('Synthetic brief');
  await f.check();
  assert.deepEqual(plans(f),[a,b]);
  await f.check(a);
  assert.deepEqual(plans(f),[b,c]);
  assert.equal(f.messages().length,1);
  assert.equal(JSON.parse(f.rows()[1].input).sources[0].record_id,n.id);
  await f.check(b);
  assert.deepEqual(plans(f),[]);
  await f.check(c);
  await f.check(future(1440));
  assert.equal(f.rows().length,3);
  assert.equal(f.messages().length,2);
});

test('edits retain the plan for reconsideration and a pause suspends overdue checks',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  const when=future(20);
  f.replies.push({decision:'quiet',schedule:{1:[when]}},{decision:'quiet'},send);
  const n=f.note('Original plan');
  await f.check();
  f.store.updateRecord(f.user,n.id,{text:'Revised plan',expected_version:1},randomUUID(),{interactive:true});
  await f.check();
  assert.ok(JSON.stringify(f.calls[1]).includes(when));
  assert.deepEqual(plans(f),[when]);
  f.set({...mode(),enabled:false});
  await f.check(when);
  assert.equal(f.calls.length,2);
  f.set(mode());
  await f.check(future(40));
  assert.equal(f.calls.length,3);
  assert.match(JSON.stringify(f.calls[2]),/Revised plan/);
  assert.doesNotMatch(JSON.stringify(f.calls[2]),/Original plan/);
  assert.equal(JSON.parse(f.messages()[0].sources)[0].version,2);
});

test('a late decision cannot publish after opt-out and reactivation',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  f.note('Synthetic pending decision');
  f.app.tasks.tick();
  for(let i=0;i<300&&!f.calls.length;i++)await wait(10);
  assert.equal(f.calls.length,1);
  f.set({...mode(),enabled:false});f.set(mode());
  finish(send);
  for(let i=0;i<300&&f.rows()[0].status==='running';i++)await wait(10);
  assert.equal(f.rows()[0].status,'failed');
  assert.equal(f.messages().length,0);
});

test('only related admitted notes supply context, removing a source clears its deferred check',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),start:time(30),end:time(60)});
  f.note('Unrelated_SYNTHETIC',{task_capture:'digest'});await f.check();
  f.note('SUBTITLES matter to Mom',{task_capture:'digest'});await f.check();
  const source=f.note('Watch a film with Mom');
  f.replies.push({...send,schedule:{1:[future(30)]}});
  await f.check();
  const payload=JSON.stringify(f.calls.at(-1));
  assert.match(payload,/SUBTITLES/);
  assert.doesNotMatch(payload,/Unrelated_SYNTHETIC/);
  assert.equal(plans(f).length,1);
  f.store.deleteRecord(f.user,source.id,{expected_version:1},randomUUID());
  assert.equal(plans(f).length,0);
});

test('an in-flight response pauses cleanly and reconsiders on resume without replaying the old text',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set(mode());
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  f.note('Synthetic changing plans');
  f.app.tasks.tick();
  for(let i=0;i<300&&!f.calls.length;i++)await wait(10);
  assert.equal(f.calls.length,1);
  f.set({...mode(),enabled:false});
  finish(send);
  for(let i=0;i<300&&f.rows()[0].status==='running';i++)await wait(10);
  assert.equal(f.messages().length,0);
  f.app.tasks.tick();
  assert.equal(f.calls.length,1);
  f.set(mode());
  f.replies.push({decision:'quiet'});
  f.app.tasks.tick();
  for(let i=0;i<300&&f.rows()[1]?.status!=='complete';i++)await wait(10);
  assert.equal(f.rows()[1].status,'complete');
  assert.equal(f.messages().length,0);
});

test('revoking AI clears plans and malformed scheduling rolls back all actions',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user);
  f.set({...mode(),cards:true});
  f.replies.push({decision:'quiet',schedule:{1:[future(12)]}});
  f.note('Synthetic commitment');
  await f.check();
  assert.equal(plans(f).length,1);
  f.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false,disclosure_version:f.store.privacy.disclosure().version});
  assert.deepEqual(plans(f),[]);
  grantSyntheticProcessing(f.app,f.user);
  f.note('A second synthetic commitment');
  f.replies.push({...send,card:{text:'Should not persist',sources:[1]},schedule:{card:[future(5)],1:['not a date']}});
  f.app.tasks.tick();
  for(let i=0;i<300&&f.rows()[1]?.status!=='failed';i++)await wait(10);
  assert.equal(f.rows()[1].status,'failed');
  assert.deepEqual(plans(f),[]);
  assert.equal(f.messages().length,0);
  assert.equal(f.store.listRecords(f.user).total,2);
});

test('a quiet meeting proposal is independent of follow-up time, scoped and editable',async t=>{
  const f=fixture(t);
  grantSyntheticProcessing(f.app,f.user); f.set(mode());
  const start=future(60),end=future(90),later=future(135);
  const event={title:'Synthetic trial',start,end};
  f.replies.push({decision:'quiet',event,schedule:{1:[later]}});
  const n=f.note('Meeting in one hour');
  await f.check();
  const a=f.store.proactive.agenda;
  const [plan]=a.list(f.user).plans;
  assert.deepEqual(plan.event,event);
  assert.deepEqual(plan.checks,[later]);
  assert.equal(f.messages().length,0);
  const other=f.store.createUser('other@example.invalid',randomUUID()).id;
  assert.deepEqual(a.list(other).plans,[]);
  assert.throws(()=>a.item(other,n.id));
  const changes={record:n.id,stamp:plan.stamp,checks:[future(80)],event:{...event,title:'Trial'}};
  const key=randomUUID();
  const next=a.save(f.user,changes,key).plan;
  assert.deepEqual(a.save(f.user,changes,key).plan,next);
  assert.equal(next.event.title,'Trial');
  assert.throws(()=>a.save(f.user,changes,randomUUID()),{code:'agenda_changed'});
  assert.throws(()=>a.save(f.user,{...changes,stamp:next.stamp,event:{...event,end:start}},randomUUID()),{code:'invalid_agenda_time'});
  a.save(f.user,{record:n.id,stamp:next.stamp,checks:[],event:null},randomUUID());
  assert.deepEqual(a.list(f.user).plans,[]);
});

test('editing a source expires the old meeting, and late answers cannot overwrite manual changes',async t=>{
  const f=fixture(t);grantSyntheticProcessing(f.app,f.user);f.set(mode());
  const a=f.store.proactive.agenda;
  const event={title:'Research',start:future(50)};
  const n=f.note('Synthetic plan');
  f.replies.push({decision:'quiet',event});
  await f.check();
  assert.equal(a.list(f.user).plans[0].event.start,event.start);
  f.store.updateRecord(f.user,n.id,{expected_version:1,text:'The plan changed'},randomUUID(),{interactive:true});
  assert.equal(a.list(f.user).plans.length,0);
  let finish;
  f.replies.push(new Promise(resolve=>{finish=resolve;}));
  const pending=f.check();
  while(f.calls.length<2)await wait(10);
  const plan=a.item(f.user,n.id);
  const saved=a.save(f.user,{...plan,checks:[future(120)],event:{title:'Manual',start:future(60)}},randomUUID()).plan;
  finish({decision:'quiet',event,schedule:{1:[future(55)]}});
  await pending;
  assert.deepEqual(a.item(f.user,n.id),saved);
  f.store.deleteRecord(f.user,n.id,{expected_version:2},randomUUID());
  assert.deepEqual(a.list(f.user).plans,[]);
});
