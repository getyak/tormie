import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {AgentTaskService} from '../../server/agent-tasks.mjs';
import {scheduleBroker} from '../../server/dsh-schedule.mjs';

const rrule='DTSTART;TZID=America/New_York:20990301T090000\nRRULE:FREQ=DAILY';
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'tormie-rule-'));
 const store=new Store(root);
 t.after(()=>{store.close();rmSync(root,{recursive:true,force:true});});
 const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
 const peer=store.createUser('peer@example.invalid','synthetic-password').id;
 const runs=new RunService({store,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic'}}});
 runs.wake=()=>{};
 const tasks=new AgentTaskService({store,runs});
 const call=scheduleBroker(tasks,user,randomUUID());
 const input={title:'Synthetic check',prompt:'Write a prompt',target:{kind:'session'},timing:{kind:'rrule',rrule}};
 return {tasks,user,peer,call,input};
}

test('schedule draft retries, revisions, destination and account boundaries',t=>{
 const {user,peer,tasks,call,input}=setup(t);
 const {value:draft}=call({op:'create',input},'session');
 assert.equal(draft.status,'paused');
 assert.equal(call({op:'create',input},'session').value.id,draft.id);
 const {id}=draft;
 assert.equal(tasks.summary(user).paused,1);
 assert.equal(call({op:'list',input:{}},'session').value.total,1);
 const other=scheduleBroker(tasks,peer,randomUUID());
 assert.equal(other({op:'list',input:{}}).value.total,0);
 assert.equal(other({op:'view',input:{id}}).value.code,'schedule_not_found');
 const edit=(patch,expectedUpdatedAt)=>call({op:'edit',input:{id,action:'update',patch,expectedUpdatedAt}},'session');
 assert.equal(edit({active:true}).error.code,'invalid_rule');
 assert.equal(edit({title:'Changed'},draft.updatedAt).value.title,'Changed');
 assert.equal(edit({title:'Stale'},draft.updatedAt).value.code,'schedule_conflict');
 assert.equal(call({op:'create',input:{...input,target:{kind:'new'}}}).error.code,'invalid_rule');
 assert.equal(call({op:'create',input:{...input,timing:{rrule:'invalid'}}}).error.code,'invalid_rule');
 const task=tasks.get(user,id);
 assert.throws(()=>tasks.save(user,{...task,rrule:undefined,expected_version:2},'legacy'));
 tasks.save(user,{...task,enabled:true,expected_version:2},'enable');
 assert.equal(edit({prompt:'Never applied'}).error.code,'invalid_rule');
 assert.equal(tasks.get(user,id).prompt,input.prompt);
 assert.equal(tasks.summary(user).paused,0);
});

test('RRULE clocks honor DST, pause, resume, missed slots and removal',t=>{
 const {tasks,user,call,input}=setup(t);
 const {id}=call({op:'create',input},'session').value;
 const toggle=(enabled,at)=>{const task=tasks.get(user,id);return tasks.save(user,{...task,expected_version:task.version,enabled},randomUUID(),at);};
 assert.equal(toggle(true,'2099-03-01T00:00:00Z').next_run_at,'2099-03-01T14:00:00.000Z');
 tasks.tick('2099-04-01T12:00:00.000Z');
 assert.equal(tasks.history(user,id)[0].run.error.code,'scheduled_skip');
 assert.equal(tasks.get(user,id).next_run_at,'2099-04-01T13:00:00.000Z');
 assert.equal(toggle(false,'2099-04-01T12:20:00Z').next_run_at,null);
 tasks.tick('2099-04-01T13:00:00.000Z');
 assert.equal(tasks.history(user,id).length,1);
 assert.equal(toggle(true,'2099-04-01T13:30:00Z').next_run_at,'2099-04-02T13:00:00.000Z');
 tasks.remove(user,id,'remove');
 tasks.tick('2099-04-02T13:00:00.000Z');
 assert.equal(tasks.history(user,id).length,1);
 assert.equal(call({op:'list',input:{}}).value.total,0);
});

test('an account hold skips a due check and never catches up a missed interval',t=>{
 const {tasks,user,call,input}=setup(t);
 const timing={kind:'rrule',rrule:'DTSTART:20990301T090000Z\nRRULE:FREQ=MINUTELY;INTERVAL=5'};
 const {id}=call({op:'create',input:{...input,timing}},'session').value;
 const draft=tasks.get(user,id);
 tasks.save(user,{...draft,enabled:true,expected_version:draft.version},randomUUID());
 t.mock.method(tasks.store.proactive,'paused',()=>true);
 tasks.tick('2099-03-01T09:00:00.000Z');
 tasks.tick('2099-03-01T09:00:00.000Z');
 const first=tasks.history(user,id);
 assert.equal(first.length,1);
 assert.match(first[0].run.error.message,/Proactive Mode is off/);
 assert.equal(tasks.get(user,id).next_run_at,'2099-03-01T09:05:00.000Z');
 tasks.store.proactive.paused.mock.restore();
 tasks.tick('2099-03-01T14:01:00.000Z');
 assert.equal(tasks.history(user,id).length,2);
 assert.equal(tasks.get(user,id).next_run_at,'2099-03-01T14:05:00.000Z');
});
