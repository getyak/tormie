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

test('scheduled source selection is exact and pausing stops a queued occurrence before provider dispatch',async t=>{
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
