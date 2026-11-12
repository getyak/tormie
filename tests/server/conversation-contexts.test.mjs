import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';

test('old feedback remains readable by ID across reopen, with scoped model eligibility and bounded previews',t=>{
 const dir=mkdtempSync(join(tmpdir(),'tormie-old-'));
 let store=new Store(dir);t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const owner=store.createUser('legacy@example.invalid','synthetic-password').id;
 const primary=store.primaryConversation(owner);
 const record=store.createRecord(owner,{text:'Synthetic old source'},'old');
 const refs=store.validateSources(owner,[{record_id:record.id,version:1}]);
 const text='SYNTHETIC_LEGACY_REPLY '.repeat(125);
 const old=store.insertMessage(owner,{conversation_id:primary.id,text,sources:refs},'assistant');
 const runID=crypto.randomUUID();
 store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'feedback',?,'complete',?,?,?)")
 .run(runID,owner,primary.id,JSON.stringify({record_id:record.id,sources:refs,context_sequence:0}),old.id,old.created_at,old.created_at);
 store.close();store=new Store(dir);
 const service=new RunService({store,config:{ai:{}}});const contexts=service.agents.contexts;
 assert.equal(contexts.workspace(owner,{}).conversations.length,0);
 const [item]=contexts.work(owner,{recordIDs:[record.id]});assert.equal(item.run_id,runID);assert.equal(item.message_id,old.id);assert.equal(item.version,1);assert.equal(item.truncated,true);assert.ok(item.text.length<text.length);
 assert.equal(store.listMessages(owner,{}).messages[0].text,text);
 function history(reply_to_message_id){
  const m=store.createMessage(owner,{text:'continue'},crypto.randomUUID());
  const r=service.insert(owner,{kind:'conversation',message_id:m.id,reply_to_message_id});
  const row=service.owned(owner,r.id);return JSON.stringify(service.context(row,JSON.parse(row.input)).messages);
 }
 assert.doesNotMatch(history(),/SYNTHETIC_LEGACY_REPLY/);
 for(let i=0;i<65;i++) store.createMessage(owner,{text:'Later synthetic turn '+i},'later-'+i);
 service.config.ai.input_budget=7000;
 const compiled=history(old.id);
 assert.match(compiled,/Referenced feedback.*SYNTHETIC_LEGACY_REPLY/);
 const required=JSON.parse(compiled).find(message=>message.content.startsWith('Referenced feedback'));
 const selected=JSON.parse(required.content.split('\n')[1]);
 assert.equal(selected.message_id,old.id);assert.equal(selected.text,text);
 assert.equal(selected.sources[0].quote,record.text);assert.equal(selected.sources[0].source_hash,refs[0].source_hash);
 assert.equal(selected.sources[0].version,1);
 assert.doesNotMatch(history(),/SYNTHETIC_LEGACY_REPLY/);
 service.config.ai.input_budget=2000;
 assert.throws(()=>history(old.id),e=>e.code==='context_too_large');
 service.config.ai.input_budget=36000;
 const newFeedback=service.insert(owner,{kind:'feedback',record_id:record.id});assert.notEqual(newFeedback.conversation_id,primary.id);
 assert.equal(contexts.workspace(owner,{}).note_work[0].run_id,newFeedback.id);
 const active=service.insert(owner,{kind:'feedback',record_id:record.id});
 store.db.prepare("UPDATE runs SET status='pending' WHERE id=?").run(active.id);
 const work=contexts.work(owner,{recordIDs:[record.id]});
 assert.deepEqual(work.map(x=>x.run_id),[active.id,newFeedback.id]);
 const peer=store.createUser('other@example.invalid','synthetic-password').id;
 assert.deepEqual(contexts.work(peer,{recordIDs:[record.id]}),[]);
 assert.equal(store.primaryConversation(owner).id,primary.id);
});
