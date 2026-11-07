import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {OnboardingStore} from '../../server/onboarding.mjs';
import {RunService} from '../../server/runs.mjs';

test('migration runs once and a new account remains first-use across service restart and import',t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-onboarding-restart-'));
 let store=new Store(directory);let progress=new OnboardingStore(store);
 const user=store.createUser('new-restart@example.invalid','synthetic-password');
 store.createRecord(user.id,{text:'Synthetic imported record',meta:{source:'flomo',source_id:'synthetic-import'}},'import');
 store.close();store=new Store(directory);progress=new OnboardingStore(store);
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 assert.equal(progress.get(user.id).status,'active');
 const skipped=progress.save(user.id,{expected_version:0,status:'skipped'},'skip');
 assert.equal(skipped.version,1);
 assert.throws(()=>progress.save(user.id,{expected_version:1,step:'welcome'},'rewind'),e=>e.code==='onboarding_finished');
 assert.throws(()=>progress.save(user.id,{expected_version:1,restart:true,status:'completed'},'invalid-restart'),e=>e.status===400);
 assert.equal(progress.get(user.id).status,'skipped');
});

test('interactive conversation snapshots its onboarding stage without exposing progress to token or feedback runs',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-onboarding-context-'));
 const store=new Store(directory),onboarding=new OnboardingStore(store);
 const user=store.createUser('guide-context@example.invalid','synthetic-password');
 const service=new RunService({store,onboarding,config:{ai:{input_budget:12000}}});
 t.after(async()=>{await service.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'How can I connect another service?'},'message');
 const guided=service.insert(user.id,{kind:'conversation',message_id:message.id,include_onboarding:true});
 const row=service.owned(user.id,guided.id),input=JSON.parse(row.input);
 assert.deepEqual(input.onboarding_context,{version:0,step:'welcome',has_first_record:false});
 onboarding.save(user.id,{expected_version:0,status:'skipped'},'skip');
 const compiled=service.context(row,input);
 assert.match(compiled.messages[0].content,/Getting started: welcome/);
 assert.match(compiled.messages[0].content,/Connections/);
 assert.equal(compiled.messages.at(-1).content,message.text);
 const unscoped=service.insert(user.id,{kind:'conversation',message_id:message.id});
 assert.equal(JSON.parse(service.owned(user.id,unscoped.id).input).onboarding_context,undefined);
 const finished=service.insert(user.id,{kind:'conversation',message_id:message.id,include_onboarding:true});
 assert.equal(JSON.parse(service.owned(user.id,finished.id).input).onboarding_context,undefined);
});
