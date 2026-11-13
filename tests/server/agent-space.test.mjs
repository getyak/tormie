import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../../server/store.mjs';
import { AgentSpaceStore, spaceContext } from '../../server/agent-space.mjs';
import { RunService } from '../../server/runs.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-space-'));
  const store = new Store(directory);
  const user = store.createUser('synthetic@example.invalid', 'synthetic-password').id;
  const peer = store.createUser('peer@example.invalid', 'synthetic-password').id;
  const spaces = new AgentSpaceStore(store);
  t.after(() => { store.close(); rmSync(directory, {recursive:true, force:true}); });
  return {store, user, peer, spaces};
}

test('space revisions, conflicts and lost acknowledgements are owner scoped', t => {
  const {spaces,user,peer} = fixture(t);
  const original = spaces.get(user);
  assert.equal(original.version,0);
  const input = {...original, profile:{...original.profile, name:'Tormie'}, soul:'Be candid and quiet.', expected_version:0};
  const saved = spaces.save(user,input,'first');
  assert.equal(saved.version,1);
  assert.deepEqual(spaces.save(user,input,'first'),saved);
  assert.equal(spaces.get(peer).soul,'');
  assert.throws(()=>spaces.save(user,input,'different'),e=>e.code==='version_conflict');
  spaces.save(user,{...saved, soul:'Make room for uncertainty.',expected_version:1},'second');
  assert.equal(spaces.version(user,1).soul,'Be candid and quiet.');
  assert.throws(()=>spaces.version(peer,1),e=>e.status===404);
});

test('memory has inspectable exact sources and deleted sources cannot enter future context', t => {
  const {store,spaces,user,peer} = fixture(t);
  const source=store.createRecord(user,{text:'Synthetic original words.'},'original');
  const memory={id:randomUUID(),title:'An observation',text:'A user-curated preference.',enabled:true,sources:[{record_id:source.id,version:1,quote:'Synthetic original'}]};
  const first=spaces.save(user,{...spaces.get(user),memory:[memory],expected_version:0},'memory');
  assert.equal(first.memory[0].sources[0].quote,'Synthetic original');
  assert.match(spaceContext(spaces.forRun(user,1),4000),/user-curated preference/);
  assert.throws(()=>spaces.save(peer,{...spaces.get(peer),memory:[memory],expected_version:0},'foreign'),e=>e.status===404);
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),source.id);
  assert.doesNotMatch(spaceContext(spaces.forRun(user,1),4000),/user-curated preference/);
});

test('instruction skills and links stay bounded data with no credential URLs', t => {
  const {spaces,user}=fixture(t);const base=spaces.get(user);
  const bad={id:randomUUID(),label:'Unsafe',url:'https://user:secret@example.invalid'};
  assert.throws(()=>spaces.save(user,{...base,links:[bad],expected_version:0},'url'),e=>e.code==='invalid_link');
  assert.throws(()=>spaces.save(user,{...base,links:[{...bad,url:'https://example.invalid/#access_token=synthetic'}],expected_version:0},'fragment'),e=>e.code==='invalid_link');
  assert.throws(()=>spaces.save(user,{...base,soul:'x'.repeat(20000),expected_version:0},'big'),e=>e.code==='space_limit');
  const saved=spaces.save(user,{...base,skills:[{id:randomUUID(),name:'Short answers',instructions:'Keep replies concise.',enabled:true}],expected_version:0},'skill');
  const compiled=spaceContext(saved,600);
  assert.ok(Buffer.byteLength(compiled)<=600);
  assert.match(compiled,/concise/);
  assert.match(compiled,/no tools|never.*permissions/i);
});

test('only authorized runs use space context, frozen to the selected revision',t=>{
 const {store,spaces,user}=fixture(t);
 spaces.save(user,{...spaces.get(user),soul:'SPACE_SENTINEL_OLD',expected_version:0},'soul');
 const runs=new RunService({store,config:{ai:{}},spaces});
 const message=store.createMessage(user,{text:'A synthetic question.'},'question');
 const first=runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true});
 spaces.save(user,{...spaces.get(user),soul:'SPACE_SENTINEL_NEW',expected_version:1},'changed');
 const row=runs.owned(user,first.id);const context=runs.context(row,JSON.parse(row.input));
 assert.match(JSON.stringify(context.messages),/SPACE_SENTINEL_OLD/);
 assert.doesNotMatch(JSON.stringify(context.messages),/SPACE_SENTINEL_NEW/);
 const unscoped=runs.insert(user,{kind:'conversation',message_id:message.id});
 const other=runs.owned(user,unscoped.id);
 assert.doesNotMatch(JSON.stringify(runs.context(other,JSON.parse(other.input)).messages),/SPACE_SENTINEL/);
});

for(const olderTurns of [0,35])test(`deleted Memory provenance invalidates derived replies and summaries (${olderTurns} intervening turns)`,t=>{
 const {store,spaces,user}=fixture(t);
 const record=store.createRecord(user,{text:'A synthetic source used only through curated Memory.'},'original');
 const memory={id:randomUUID(),title:'Private synthetic',text:'SOURCED_MEMORY_SENTINEL',enabled:true,sources:[{record_id:record.id,version:1,quote:'synthetic source'}]};
 spaces.save(user,{...spaces.get(user),memory:[memory],expected_version:0},'space');
 const runs=new RunService({store,spaces,config:{ai:{}}});
 const first=store.createMessage(user,{text:'A synthetic question.'},'first');
 const started=runs.insert(user,{kind:'conversation',message_id:first.id,include_space:true,space_sources_authorized:true});
 store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(started.id);
 const row=runs.owned(user,started.id),input=JSON.parse(row.input);
 runs.context(row,input);runs.complete(row,input,'DERIVED_MEMORY_REPLY_SENTINEL',{});
 for(let i=0;i<olderTurns;i++)store.createMessage(user,{text:'Unrelated synthetic turn '+i},'later:'+i);
 const compile=key=>{
  const message=store.createMessage(user,{text:'A synthetic follow-up.'},key);
  const next=runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true,space_sources_authorized:true});
  const current=runs.owned(user,next.id);return runs.context(current,JSON.parse(current.input));
 };
 compile('summary-before-delete');
 store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),record.id);
 const after=JSON.stringify(compile('after-delete').messages);
 assert.doesNotMatch(after,/DERIVED_MEMORY_REPLY_SENTINEL|SOURCED_MEMORY_SENTINEL/);
});

test('assistant Memory provenance stays separate from selected originals and retains exact frozen references',t=>{
 const {store,spaces,user}=fixture(t);
 const original=store.createRecord(user,{text:'Synthetic original v1.'},'original');
 spaces.save(user,{...spaces.get(user),memory:[{id:randomUUID(),title:'Synthetic curated note',text:'SYNTHETIC_CURATED_BASIS',enabled:true,sources:[{record_id:original.id,version:1,quote:'original v1.'}]}],expected_version:0},'memory');
 const runs=new RunService({store,spaces,config:{ai:{}}});
 const message=store.createMessage(user,{text:'Synthetic question with no selected source.'},'question');
 const started=runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true,space_sources_authorized:true});
 store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(started.id);
 const row=runs.owned(user,started.id),input=JSON.parse(row.input);
 runs.context(row,input);
 store.updateRecord(user,original.id,{text:'Synthetic changed original v2.',expected_version:1},'edit-original');
 runs.complete(row,input,'Synthetic answer based on curated Memory.',{});
 const completed=runs.get(user,started.id);
 assert.equal(completed.memory_sources?.length,1);
 assert.equal(completed.memory_sources[0].version,1);assert.equal(completed.memory_sources[0].quote,'original v1.');
 const assistant=store.listMessages(user).messages.find(value=>value.role==='assistant');
 assert.deepEqual(assistant.sources,[]);
 assert.deepEqual(assistant.memory_sources,completed.memory_sources);
 assert.equal(assistant.agent_id,'tormie');assert.equal(assistant.space_version,1);
 const changes=store.sync(user,'0',100).changes.filter(value=>value.entity==='message'&&value.id===assistant.id);
 assert.deepEqual(changes.at(-1).data.memory_sources,completed.memory_sources);
});

test('Memory omitted by the context budget is not attributed to an answer',t=>{
 const {store,spaces,user}=fixture(t);
 const original=store.createRecord(user,{text:'Synthetic omitted source.'},'original');
 spaces.save(user,{...spaces.get(user),memory:[{id:randomUUID(),title:'Too long',text:'OMITTED_MEMORY_SENTINEL '.repeat(200),enabled:true,sources:[{record_id:original.id,version:1}]}],expected_version:0},'space');
 const runs=new RunService({store,spaces,config:{ai:{input_budget:2000}}});
 const message=store.createMessage(user,{text:'Short question.'},'question');
 const run=runs.insert(user,{kind:'conversation',message_id:message.id,include_space:true,space_sources_authorized:true});
 const row=runs.owned(user,run.id),input=JSON.parse(row.input);
 const context=runs.context(row,input);
 assert.doesNotMatch(JSON.stringify(context.messages),/OMITTED_MEMORY_SENTINEL/);
 assert.deepEqual(input.memory_sources,[]);assert.deepEqual(input.space_references,[]);
});
