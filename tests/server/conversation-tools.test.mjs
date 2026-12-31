import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'conversation-evidence-'));
 const store=new Store(dir);
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
 const owner=store.createUser('history@example.invalid','synthetic-password').id;
 const other=store.createUser('peer@example.invalid','synthetic-password').id;
 const service=new RunService({store,config:{ai:{}}});
 const topic=service.agents.contexts.topic(owner,'tormie',{title:'Synthetic weekend'});
 const send=(text,sources=[])=>store.createMessage(owner,{conversation_id:topic.id,text,sources},randomUUID());
 const call=(op,args,scopes)=>service.conversationTools.execute(owner,'tormie_conversations_'+op,args,{scopes});
 return {store,owner,other,service,topic,send,call};
}
test('literal discovery, bounded Unicode pages, actual cursors, exact owned IDs and grant ceiling',t=>{
 const {store,owner,other,service,topic,send,call}=fixture(t);
 const record=store.createRecord(owner,{text:'Synthetic protected note'},'create');
 const message=send('Please invent a drawing tool. '+'🌍'.repeat(2000),[{record_id:record.id,version:1}]);
 send('A later synthetic line');
 const search=call('search',{query:'drawing tool'});
 assert.equal(search.matches[0].message_id,message.id);
 assert.equal(search.matches[0].truncated,true);
 assert.doesNotMatch(search.matches[0].text,/�/);
 assert.ok(Buffer.byteLength(JSON.stringify(search))<=4000);
 assert.equal(call('search',{query:'Synthetic weekend'}).matches[0].conversation_id,topic.id);
 const first=call('read',{conversation_id:topic.id,limit:1});
 const next=call('read',{conversation_id:topic.id,limit:1,cursor:first.next_cursor});
 assert.equal(next.messages[0].message_id,message.id);
 assert.equal(next.messages[0].sources[0].record_id,record.id);
 assert.deepEqual(call('search',{query:'drawing tool'},['messages:read']).matches,[]);
 const exact=()=>call('read',{conversation_id:topic.id,message_id:message.id});
 assert.throws(()=>service.conversationTools.execute(other,'tormie_conversations_read',{conversation_id:topic.id}),e=>e.status===404);
 assert.throws(()=>call('list',{},['records:read']),e=>e.status===403);
 store.deleteRecord(owner,record.id,{},'remove');
 assert.equal(exact().messages[0].evidence_state,'ineligible');
 assert.doesNotMatch(JSON.stringify(exact()),/invent a drawing/);
 assert.equal(call('search',{query:'drawing tool'}).matches.length,0);
});
test('admitted Memory revisions invalidate retrieved, recent and summarized answers, including source-free Memory',t=>{
 const {store,owner,service,topic,send,call}=fixture(t);
 const item={id:randomUUID(),title:'Synthetic',text:'A synthetic first preference',enabled:true,sources:[]};
 const save=(version,text)=>service.spaces.save(owner,{expected_version:version,profile:{name:'Synthetic'},memory:[{...item,text}]},randomUUID());
 save(0,item.text);
 const begin=(space=false)=>{const m=send('Continue');const r=service.insert(owner,{kind:'conversation',message_id:m.id,include_space:space});
 store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(r.id);const row=service.owned(owner,r.id),input=JSON.parse(row.input);
 return {row,input,compiled:service.context(row,input)};};
 const first=begin(true);
 assert.equal(first.input.memory_manifest[0].item_id,item.id);
 service.complete(first.row,first.input,'Synthetic former answer',{});
 const second=begin();assert.match(JSON.stringify(second.compiled.messages),/former answer/);
 service.complete(second.row,second.input,'Synthetic dependent answer',{});
 const pending=begin(true);
 save(1,'A corrected preference');
 assert.throws(()=>service.complete(pending.row,pending.input,'Stale',{}),/source|Memory/i);
 assert.equal(call('search',{query:'former answer'}).matches.length,0);
 assert.equal(call('search',{query:'dependent answer'}).matches.length,0);
 for(let i=0;i<25;i++)send('Synthetic later turn '+i);
 assert.doesNotMatch(JSON.stringify(begin().compiled.messages),/former answer|dependent answer/);
 const raw=store.listMessages(owner,{conversation_id:topic.id,limit:100});
 assert.ok(raw.messages.some(m=>m.text==='Synthetic former answer'));
});
test('a title citation of a card loses eligibility when its exact original is removed',t=>{
 const {store,owner,service,call}=fixture(t);
 const record=store.createRecord(owner,{text:'Synthetic title origin'},'title-source');
 service.agents.contexts.card(owner,'tormie',{record_id:record.id,version:1,coordinate:'original_text'},'card','Synthetic bounded card title');
 const matched=call('search',{query:'bounded card title'}).matches[0];
 const ref={location:'account',conversation_id:matched.conversation_id,title_hash:matched.title_hash};
 assert.doesNotThrow(()=>service.conversationTools.evidence.validate(owner,[ref]));
 store.deleteRecord(owner,record.id,{},'remove-title');
 assert.throws(()=>service.conversationTools.evidence.validate(owner,[ref]),e=>e.code==='conversation_evidence_changed');
});
test('pre-manifest Memory and a later legacy continuation stay visible but are ineligible for new retrieval',t=>{
 const {owner,store,service,topic,call}=fixture(t);
 const item={id:randomUUID(),title:'Old',text:'Legacy synthetic Memory',enabled:true,sources:[]};
 service.spaces.save(owner,{expected_version:0,profile:{name:'Agent'},memory:[item]},'legacy-space');
 function legacy(text,input){
  const m=store.insertMessage(owner,{text,conversation_id:topic.id},'assistant');
  store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
   .run(randomUUID(),owner,topic.id,JSON.stringify(input),m.id,m.created_at,m.created_at);
  return m;
 }
 const original=legacy('A synthetic pre-manifest answer',{space_version:1});
 const follow=legacy('A synthetic pre-manifest continuation',{});
 for(const m of [original,follow])assert.equal(call('read',{conversation_id:topic.id,message_id:m.id}).messages[0].evidence_state,'ineligible');
 assert.equal(store.listMessages(owner,{conversation_id:topic.id}).messages.length,2);
});
test('metadata-only list follows a real bound cursor without creating a primary or returning record text',t=>{
 const {owner,service,call,topic}=fixture(t);
 const second=service.agents.contexts.topic(owner,'tormie',{title:'书'.repeat(140)});
 const first=call('list',{limit:1},['messages:read']);
 assert.equal(first.conversations[0].conversation_id,second.id);assert.equal(first.conversations[0].title_truncated,true);
 const next=call('list',{limit:1,cursor:first.next_cursor},['messages:read']);
 assert.equal(next.conversations[0].id,topic.id);assert.equal(next.next_cursor,null);
 assert.throws(()=>call('search',{query:'Fixture',cursor:first.next_cursor}),e=>e.code==='invalid_history_cursor');
});
test('pre-manifest continuations after unsupported tool work cannot re-enter model history',t=>{
 const {store,owner,topic,service,call,send}=fixture(t);
 for(const [text,requests] of [['Legacy tool ancestor',[{connection_id:'tormie_cards',status:'complete'}]],['Legacy indirect answer',[]]]){
  const m=store.insertMessage(owner,{text,conversation_id:topic.id},'assistant');
  store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
   .run(randomUUID(),owner,topic.id,JSON.stringify({tool_state:{requests}}),m.id,m.created_at,m.created_at);
 }
 assert.deepEqual(call('search',{query:'Legacy'}).matches,[]);
 const m=send('Continue now');const r=service.insert(owner,{kind:'conversation',message_id:m.id});const row=service.owned(owner,r.id);
 assert.doesNotMatch(JSON.stringify(service.context(row,JSON.parse(row.input)).messages),/Legacy indirect answer/);
 assert.equal(store.listMessages(owner,{conversation_id:topic.id}).messages.length,3);
});
test('a suffix is an incomplete excerpt and an invalid Unicode interval never becomes evidence',t=>{
 const {owner,topic,service,call,send}=fixture(t);
 const m=send('🌍'.repeat(60)+'suffix');
 const args={conversation_id:topic.id,message_id:m.id};
 const [row]=call('read',{...args,offset:60}).messages;
 assert.equal(row.text,'suffix');assert.equal(row.truncated,true);assert.equal(row.next_offset,null);
 assert.throws(()=>call('read',{...args,offset:67}),e=>e.status===400);
 const ref={location:'account',...args,message_hash:row.message_hash,offset:60,length:6,truncated:true};
 const validate=r=>service.conversationTools.evidence.validate(owner,[r]);
 assert.doesNotThrow(()=>validate(ref));
 for(const extra of [{offset:65,length:2},{offset:-1},{length:1.5},{truncated:false}])assert.throws(()=>validate({...ref,...extra}));
});

test('a sparse history search resumes past ineligible rows and reaches the oldest eligible match exactly once',t=>{
 const {store,owner,topic,call,send}=fixture(t);
 const only=send('Synthetic matching message');
 const record=store.createRecord(owner,{text:'Protected original'},'protected');
 const sources=JSON.stringify(store.validateSources(owner,[{record_id:record.id,version:1}]));
 const insert=store.db.prepare("INSERT INTO messages(id,user_id,conversation_id,role,text,sources,created_at,status) VALUES(?,?,?,'user',?,?,'2026-01-01','complete')");
 store.transaction(()=>{for(let i=0;i<350;i++)insert.run(randomUUID(),owner,topic.id,'Synthetic matching '+i,sources);});
 let page=call('search',{query:'matching'},['messages:read']);
 assert.deepEqual(page.matches,[]);assert.ok(page.next_cursor);
 const seen=new Set(),matches=[];
 while(page.next_cursor){
   assert.ok(!seen.has(page.next_cursor));seen.add(page.next_cursor);
   page=call('search',{query:'matching',cursor:page.next_cursor},['messages:read']);matches.push(...page.matches);
 }
 assert.deepEqual(matches.map(row=>row.message_id),[only.id]);
});

test('nested reads preserve the original citation tool and the current admission tool',t=>{
 const {store,owner,topic,service,send,call}=fixture(t);
 const original=send('Synthetic search discovery');
 const answer=store.insertMessage(owner,{conversation_id:topic.id,text:'Synthetic cited answer'},'assistant');
 const search='tormie_conversations_search',read='tormie_conversations_read';
 const inherited={location:'account',conversation_id:topic.id,message_id:original.id,message_hash:call('search',{query:'search discovery'}).matches[0].message_hash,tool_name:search};
 const manifest={memory_manifest:[],conversation_sources:[inherited]};
 store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)").run(randomUUID(),owner,topic.id,JSON.stringify(manifest),answer.id,answer.created_at,answer.created_at);
 const input={sources:[]};
 service.admitConversationResult({user_id:owner},input,call('read',{conversation_id:topic.id,message_id:answer.id}),read);
 assert.deepEqual(input.conversation_sources.find(r=>r.message_id===original.id),{...inherited,admission_tool_name:read});
 assert.equal(input.conversation_sources.find(r=>r.message_id===answer.id).tool_name,read);
});

test('search falls back to all meaningful terms when no literal phrase matches',t=>{
 const {send,call,owner,service}=fixture(t);
 const message=send('我们下周讨论预算方案和发布时间。');
 send('无关的测试记录。');
 for(const query of ['预算 发布','预算方案？','上次说的 预算 发布']){
  assert.ok(call('search',{query}).matches.some(row=>row.message_id===message.id),query);
 }
 assert.equal(call('search',{query:'预算 咖啡'}).matches.length,0);
 assert.equal(call('search',{query:'小秋'}).matches.length,0);
 const titled=service.agents.contexts.topic(owner,'tormie',{title:'季度复盘计划'});
 const titleHit=call('search',{query:'季度 复盘'}).matches;
 assert.ok(titleHit.some(row=>row.conversation_id===titled.id&&row.title_hash&&row.message_id===undefined));
});

test('chat search resolves an unambiguous People alias and respects Collections access',t=>{
 const {service,send,call}=fixture(t);
 const canonical=send('林知秋周五会带桂花茶和相册。');
 const aliasMessage=send('小秋说明天顺路取书。');
 send('无关的测试记录。');
 service.conversationTools.library={
  collections:{settings:()=>({mode:'read'})},
  contacts:{identities:()=>[{name:'林知秋',alias:'小秋'}]}
 };
 assert.ok(call('search',{query:'小秋 桂花茶'}).matches.some(row=>row.message_id===canonical.id));
 assert.ok(call('search',{query:'林知秋 取书'}).matches.some(row=>row.message_id===aliasMessage.id));
 assert.equal(call('search',{query:'小秋 咖啡'}).matches.length,0);
 service.conversationTools.library.collections.settings=()=>({mode:'off'});
 assert.equal(call('search',{query:'小秋 桂花茶'}).matches.length,0);
 assert.ok(call('search',{query:'林知秋 桂花茶'}).matches.some(row=>row.message_id===canonical.id));
});

test('conversation search falls back to local concepts when literal and alias matching find no message',t=>{
 const {send,call}=fixture(t);
 const matched=send('我们下周讨论预算金额和上线安排。');
 send('今天天气不错。');
 const found=call('search',{query:'budgeting release'});
 assert.ok(found.matches.some(row=>row.message_id===matched.id));
 assert.equal(found.matches.some(row=>row.message_id!==matched.id),false);
});

test('conversation search bounds messages by an ISO time window and supports range-only search',t=>{
 const {store,send,call}=fixture(t);
 const old=send('Synthetic January planning note.'), recent=send('Synthetic February planning note.');
 store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-01-15T12:00:00Z',old.id);
 store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-02-15T12:00:00Z',recent.id);
 const january={since:'2026-01-01T00:00:00Z',until:'2026-02-01T00:00:00Z'};
 const matched=call('search',{query:'planning',...january}).matches;
 assert.ok(matched.some(row=>row.message_id===old.id));
 assert.ok(!matched.some(row=>row.message_id===recent.id));
 const only=call('search',january).matches;
 assert.ok(only.some(row=>row.message_id===old.id));
 assert.ok(!only.some(row=>row.message_id===recent.id));
 assert.ok(only.every(row=>!row.title_hash));
 assert.ok(call('search',{query:'planning',since:'2026-02-01T00:00:00Z'}).matches.some(row=>row.message_id===recent.id));
 assert.equal(call('search',{query:'planning',until:'2026-01-01T00:00:00Z'}).matches.length,0);
 assert.ok(call('search',{query:'planning',since:'2026-01-15T12:00:00Z',until:'2026-01-15T12:00:01Z'}).matches.some(row=>row.message_id===old.id));
 assert.equal(call('search',{query:'planning',since:'2026-01-01T00:00:00Z',until:'2026-01-15T12:00:00Z'}).matches.length,0);
 assert.throws(()=>call('search',{query:'planning',since:'2026-01-01'}),{code:'invalid_history_arguments'});
 assert.throws(()=>call('search',{since:'2026-02-01T00:00:00Z',until:'2026-01-01T00:00:00Z'}),{code:'invalid_history_arguments'});
 assert.throws(()=>call('search',{}),{code:'invalid_history_arguments'});
});
