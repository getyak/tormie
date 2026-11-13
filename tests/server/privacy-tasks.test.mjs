import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {configuration} from '../../server/config.mjs';
import {AccountPrivacy} from '../../server/privacy.mjs';
import {RunService} from '../../server/runs.mjs';
import {AgentTaskService} from '../../server/agent-tasks.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-scheduled-privacy-')),store=new Store(directory);
 const config=configuration({TORMIE_DATA_DIR:directory,DEEPSEEK_API_KEY:'synthetic-key'});
 store.privacy=new AccountPrivacy({store,config});
 let wakes=0,calls=0;
 const runs=new RunService({store,config,fetchImpl:async()=>{calls++;throw Error('Synthetic task must not dispatch during admission.');}});
 runs.wake=()=>{wakes++;};
 const tasks=new AgentTaskService({store,runs});
 t.after(async()=>{tasks.close();await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 function scheduled(user,minute){
  const task=tasks.save(user.id,{title:'Synthetic schedule',prompt:'A synthetic scheduled prompt.',timezone:'UTC',hour:9,minute,weekdays:[1,2,3,4,5,6,7]},'create','2026-11-13T08:00:00Z');
  return tasks.save(user.id,{...task,enabled:true,expected_version:1},'enable','2026-11-13T08:00:00Z');
 }
 return {store,runs,tasks,scheduled,wakes:()=>wakes,calls:()=>calls};
}

test('a due task without AI permission records a terminal skipped occurrence and never blocks a permitted peer',t=>{
 const app=fixture(t),denied=app.store.createUser('denied-schedule@example.invalid','synthetic-password'),peer=app.store.createUser('permitted-schedule@example.invalid','synthetic-password');
 grantSyntheticProcessing(app,peer);
 const deniedTask=app.scheduled(denied,0),peerTask=app.scheduled(peer,1);
 assert.doesNotThrow(()=>app.tasks.tick('2026-11-13T09:01:00Z'));
 const [skipped]=app.tasks.history(denied.id,deniedTask.id),[admitted]=app.tasks.history(peer.id,peerTask.id);
 assert.equal(skipped.run.status,'failed');assert.equal(skipped.run.error.code,'ai_consent_required');assert.equal(skipped.run.error.retryable,false);assert.match(skipped.run.error.message,/skipped/i);
 assert.equal(admitted.run.status,'pending');assert.equal(app.wakes(),1);assert.equal(app.calls(),0);
 assert.equal(app.tasks.get(denied.id,deniedTask.id).next_run_at,'2026-11-14T09:00:00.000Z');
 assert.equal(app.tasks.get(peer.id,peerTask.id).next_run_at,'2026-11-14T09:01:00.000Z');
 assert.throws(()=>app.tasks.get(peer.id,deniedTask.id),error=>error.status===404);
 grantSyntheticProcessing(app,denied);
 app.tasks.tick('2026-11-13T09:01:30Z');
 assert.equal(app.tasks.history(denied.id,deniedTask.id).length,1);
 assert.equal(app.runs.get(denied.id,skipped.run.id).status,'failed');
 assert.equal(app.store.db.prepare("SELECT count(*) n FROM runs WHERE user_id=? AND status IN ('pending','running')").get(denied.id).n,0);
 app.tasks.tick('2026-11-14T09:00:00Z');
 const next=app.tasks.history(denied.id,deniedTask.id);
 assert.equal(next.length,2);assert.equal(next[0].run.status,'pending');assert.notEqual(next[0].run.id,skipped.run.id);assert.equal(next[1].run.status,'failed');assert.equal(app.calls(),0);
});

test('scheduled dispatch still surfaces unrelated failures instead of treating them as a consent skip',t=>{
 const app=fixture(t),user=app.store.createUser('task-error@example.invalid','synthetic-password');grantSyntheticProcessing(app,user);
 const task=app.scheduled(user,0),row=app.store.db.prepare('SELECT body FROM agent_tasks WHERE id=?').get(task.id);
 app.store.db.prepare('UPDATE agent_tasks SET body=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.body),agent_id:'00000000-0000-4000-8000-000000000099'}),task.id);
 assert.throws(()=>app.tasks.tick('2026-11-13T09:00:00Z'),error=>error.code==='not_found');
 assert.equal(app.tasks.history(user.id,task.id).length,0);assert.equal(app.tasks.get(user.id,task.id).next_run_at,'2026-11-13T09:00:00.000Z');assert.equal(app.calls(),0);
});
