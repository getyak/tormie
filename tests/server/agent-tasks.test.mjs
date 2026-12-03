import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {AgentTaskService,nextOccurrence} from '../../server/agent-tasks.mjs';

test('daily recurrence preserves local time through daylight saving and skips the repeated slot',()=>{
 const task={timezone:'America/New_York',hour:1,minute:30,weekdays:[1,2,3,4,5,6,7]};
 const first=nextOccurrence(task,'2026-11-01T04:00:00Z');
 assert.equal(first.at,'2026-11-01T05:30:00.000Z');
 const second=nextOccurrence(task,first.at,first.slot);
 assert.equal(second.at,'2026-11-02T06:30:00.000Z');
 const singapore=nextOccurrence({...task,timezone:'Asia/Singapore',hour:9,minute:0},'2026-10-31T00:00:00Z');
 assert.equal(singapore.at,'2026-10-31T01:00:00.000Z');
 const spring=nextOccurrence({timezone:'America/New_York',hour:2,minute:30,weekdays:[7]},'2026-03-01T08:00:00Z');
 assert.equal(spring.at,'2026-03-15T06:30:00.000Z');
});

function scanEveryMinute(task, after, lastSlot = null) {
 const format = new Intl.DateTimeFormat('en-US', {
  timeZone: task.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
 });
 const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
 const start = Math.floor(Date.parse(after) / 60000) * 60000 + 60000;
 for (let at = start; at < start + 22 * 86400000; at += 60000) {
  const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  const slot = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  if (Number(parts.hour) === task.hour && Number(parts.minute) === task.minute
    && task.weekdays.includes(weekdays.indexOf(parts.weekday) + 1) && slot !== lastSlot) {
   return { at: new Date(at).toISOString(), slot };
  }
 }
 return null;
}

test('recurrence matches the full UTC-minute scan across skipped and repeated local time', () => {
 const everyDay = [1, 2, 3, 4, 5, 6, 7];
 const cases = [
  ['UTC', 0, 0, everyDay, '2026-12-02T23:59:59.999Z', null],
  ['Asia/Kathmandu', 20, 30, [5], '2026-12-03T12:00:59.999Z', null],
  ['America/New_York', 1, 30, everyDay, '2026-11-01T05:40:00Z', null],
  ['America/New_York', 1, 30, everyDay, '2026-11-01T05:40:00Z', '2026-11-01T01:30'],
  ['America/New_York', 2, 30, [7], '2026-03-01T08:00:00Z', null],
  ['Australia/Lord_Howe', 1, 45, everyDay, '2026-04-04T14:50:00Z', null],
  ['Australia/Lord_Howe', 1, 45, everyDay, '2026-04-04T14:50:00Z', '2026-04-05T01:45'],
  ['Australia/Lord_Howe', 2, 15, everyDay, '2026-10-03T14:00:00Z', null],
  ['Pacific/Apia', 12, 0, [5], '2011-12-29T22:00:00Z', null],
  ['Europe/Paris', 0, 0, everyDay, '1900-01-01T23:45:51.123Z', null],
 ];
 for (const [timezone, hour, minute, weekdays, after, lastSlot] of cases) {
  const task = { timezone, hour, minute, weekdays };
  assert.deepEqual(nextOccurrence(task, after, lastSlot), scanEveryMinute(task, after, lastSlot),
   `${timezone}, ${after}, last slot ${lastSlot}`);
 }
 const noSlot = { timezone: 'UTC', hour: 0, minute: 0, weekdays: [] };
 const after = '2026-12-03T00:00:00Z';
 assert.equal(scanEveryMinute(noSlot, after), null);
 assert.throws(() => nextOccurrence(noSlot, after), error => error.code === 'invalid_schedule');
});

test('tasks start paused; only explicit enabling permits one due run; downtime never creates backlog',t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-tasks-'));const store=new Store(root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}}});
 let wakes=0;runs.wake=()=>{wakes++;};
 const tasks=new AgentTaskService({store,runs});
 const input={id:randomUUID(),title:'A quiet check-in',prompt:'Offer a writing prompt.',timezone:'Asia/Singapore',hour:9,minute:0,weekdays:[1,2,3,4,5,6,7]};
 const initial=tasks.save(user,input,'create','2026-10-31T00:00:00Z');
 assert.equal(initial.enabled,false);tasks.tick('2026-10-31T01:00:00Z');assert.equal(wakes,0);
 const enabled=tasks.save(user,{...initial,enabled:true,expected_version:1},'enable','2026-10-31T00:00:00Z');
 tasks.tick('2026-10-31T01:00:00Z');tasks.tick('2026-10-31T01:00:20Z');
 assert.equal(tasks.history(user,enabled.id).length,1);assert.equal(wakes,1);
 assert.equal(store.db.prepare("SELECT count(*) n FROM messages WHERE role='user'").get().n,0);
 const row=store.db.prepare('SELECT * FROM runs').get();assert.equal(row.kind,'scheduled');
 assert.equal(JSON.parse(row.input).task_id,enabled.id);
 tasks.tick('2026-11-15T06:00:00Z');assert.equal(tasks.history(user,enabled.id).length,1);
 const paused=tasks.save(user,{...tasks.get(user,enabled.id),enabled:false,expected_version:2},'pause','2026-11-15T06:00:00Z');
 assert.equal(paused.next_run_at,null);
 assert.throws(()=>tasks.get(randomUUID(),enabled.id),e=>e.status===404);
});

test('manual task replay is stable and a second request cannot overlap an active occurrence',t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-task-manual-'));const store=new Store(root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}}});runs.wake=()=>{};
 const tasks=new AgentTaskService({store,runs});
 const task=tasks.save(user,{title:'Synthetic manual task',prompt:'A synthetic prompt.',timezone:'UTC',hour:9,minute:0,weekdays:[1]},'create');
 const first=tasks.runNow(user,task.id,'one');
 assert.equal(tasks.runNow(user,task.id,'one').id,first.id);
 assert.throws(()=>tasks.runNow(user,task.id,'two'),error=>error.code==='task_active');
 assert.equal(tasks.history(user,task.id).length,1);
 store.db.prepare("UPDATE runs SET status='complete' WHERE id=?").run(first.id);
 assert.notEqual(tasks.runNow(user,task.id,'three').id,first.id);
});

for(const legacy of [false,true])test(legacy?'pausing an old queued automatic occurrence prevents provider dispatch':
 'scheduled source selection is exact and pausing stops a queued occurrence before provider dispatch',async t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-task-sources-'));
 const store=new Store(root);
 const user=store.createUser('schedule-sources@example.invalid','synthetic-password').id;
 let calls=0;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}},
  fetchImpl:async()=>{calls++;throw new Error('Paused task must not dispatch.');}});
 const wake=runs.wake.bind(runs);
 runs.wake=()=>{};
 const tasks=new AgentTaskService({store,runs});
 t.after(async()=>{tasks.close();await runs.close();store.close();rmSync(root,{recursive:true,force:true});});
 const record=store.createRecord(user,{text:'Original synthetic source.'},'scheduled-source');
 const task=tasks.save(user,{title:'Read one note',prompt:'Summarize the selected note.',timezone:'UTC',
  hour:9,minute:0,weekdays:[1,2,3,4,5,6,7],sources:[{record_id:record.id,version:1}]},'create','2026-11-13T08:00:00Z');
 const enabled=tasks.save(user,{...task,enabled:true,expected_version:task.version},'enable','2026-11-13T08:00:00Z');
 store.updateRecord(user,record.id,{expected_version:1,text:'Later version must stay out.'},'scheduled-edit');
 tasks.tick('2026-11-13T09:00:00Z');
 const occurrence=tasks.history(user,task.id)[0];
 assert.ok(occurrence);
 const frozen=JSON.parse(runs.owned(user,occurrence.run.id).input);
 assert.equal(frozen.sources[0].quote,'Original synthetic source.');
 assert.equal(frozen.sources[0].version,1);
 if(legacy) {
  delete frozen.task_version;
  delete frozen.task_automatic;
  store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(frozen),occurrence.run.id);
 }
 tasks.save(user,{...enabled,enabled:false,expected_version:enabled.version},'pause','2026-11-13T09:00:01Z');
 runs.wake=wake;
 runs.start();
 let latest;
 for(let attempt=0;attempt<80;attempt++){
  latest=runs.get(user,occurrence.run.id);
  if(['failed','cancelled','complete'].includes(latest.status))break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.equal(latest.error?.code,'scheduled_task_changed');
 assert.equal(calls,0);
});

test('a deleted source produces a skipped receipt and can still be paused',t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-task-revoked-'));
 const store=new Store(root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 const user=store.createUser('schedule-revoked@example.invalid','synthetic-password').id;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}}});
 const tasks=new AgentTaskService({store,runs});
 const note=store.createRecord(user,{text:'Synthetic deleted source.'},'removed-scheduled-source');
 const at='2026-11-13T08:00:00Z';
 const initial=tasks.save(user,{title:'Read one note',prompt:'Summarize one note.',timezone:'UTC',hour:9,minute:0,
  weekdays:[5],sources:[{record_id:note.id,version:1}]},'create',at);
 const enabled=tasks.save(user,{...initial,enabled:true,expected_version:1},'enable',at);
 store.deleteRecord(user,note.id,{expected_version:1},'delete');
 tasks.tick('2026-11-13T09:00:00Z');
 assert.equal(tasks.history(user,initial.id)[0].run.error.code,'scheduled_source_unavailable');
 const paused=tasks.save(user,{...enabled,enabled:false,expected_version:2},'pause',at);
 assert.equal(paused.enabled,false);
 assert.equal(paused.next_run_at,null);
 assert.deepEqual(paused.sources,enabled.sources);
 const {sources,...withoutSources}=paused;
 assert.throws(()=>tasks.save(user,{...withoutSources,enabled:true,expected_version:3},'reenable',at),{code:'not_found'});
});

test('a selected-note watch stays quiet until an exact newer revision exists',t=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-task-watch-'));
 const store=new Store(root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 const user=store.createUser('schedule-watch@example.invalid','synthetic-password').id;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}}});
 runs.wake=()=>{};
 const tasks=new AgentTaskService({store,runs});
 const note=store.createRecord(user,{text:'Synthetic baseline.'},'scheduled-watch-source');
 const at='2026-11-13T08:00:00Z';
 const initial=tasks.save(user,{title:'Read changed notes',prompt:'Check only the selected note.',timezone:'UTC',hour:9,minute:0,
  weekdays:[5],source_mode:'watch',sources:[{record_id:note.id,version:1}]},'create',at);
 const enabled=tasks.save(user,{...initial,enabled:true,expected_version:1},'enable',at);
 tasks.tick('2026-11-13T09:00:00Z');
 assert.equal(tasks.history(user,enabled.id).length,0);
 store.createRecord(user,{text:'Synthetic unrelated change.'},'unrelated-scheduled-note');
 tasks.tick('2026-11-20T09:00:00Z');
 assert.equal(tasks.history(user,enabled.id).length,0);
 store.updateRecord(user,note.id,{expected_version:1,text:'Synthetic watched change.'},'change');
 tasks.tick('2026-11-27T09:00:00Z');
 const [{run}]=tasks.history(user,enabled.id);
 const frozen=JSON.parse(runs.owned(user,run.id).input);
 assert.deepEqual(frozen.sources.map(({record_id,version,quote})=>({record_id,version,quote})),
  [{record_id:note.id,version:2,quote:'Synthetic watched change.'}]);
 store.db.prepare("UPDATE runs SET status='complete' WHERE id=?").run(run.id);
 const paused=tasks.save(user,{...enabled,enabled:false,expected_version:2},'pause-watch','2026-11-27T10:00:00Z');
 tasks.save(user,{...paused,enabled:true,expected_version:3},'resume-watch','2026-11-27T10:01:00Z');
 tasks.tick('2026-12-04T09:00:00Z');
 assert.equal(tasks.history(user,enabled.id).length,1);
 store.updateRecord(user,note.id,{expected_version:2,text:'Another watched change.'},'change-again');
 tasks.tick('2026-12-11T09:00:00Z');
 assert.equal(tasks.history(user,enabled.id).length,2);
});
