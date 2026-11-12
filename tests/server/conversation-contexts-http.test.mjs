import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'tormie-context-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir})});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();rmSync(dir,{recursive:true,force:true});});
 const owner=app.store.createUser('owner@example.invalid','synthetic-password').id;
 const peer=app.store.createUser('peer@example.invalid','synthetic-password').id;
 const token=app.store.issueSession(owner).token;
 async function request(path,method='GET',body,auth=token,key=randomUUID()){
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json','Idempotency-Key':key},body:body && JSON.stringify(body)});
  return {status:r.status,...await r.json()};
 }
 return {app,owner,peer,token,request};
}

test('card sends atomically reuse the exact version, workspace reads are passive, receipts and archive are owned',async t=>{
 const {app,owner,peer,token,request}=await fixture(t);
 assert.equal((await request('/config')).capabilities.conversation_contexts,true);
 const count=()=>app.store.db.prepare('SELECT count(*) n FROM conversations').get().n;
 const initial=count();assert.deepEqual((await request('/conversations?view=workspace')).conversations,[]);assert.equal(count(),initial);
 const primary=app.store.primaryConversation(owner);
 const first=app.store.createRecord(owner,{text:'Synthetic first'},'first');
 const second=app.store.createRecord(owner,{text:'Synthetic second'},'second');
 const payload={card_context:{record_id:first.id,version:1},text:'First question',request_ai:false};
 const send=(body,key)=>request('/messages','POST',body,token,key);
 assert.equal((await send({...payload,text:''},'empty')).status,400);
 assert.equal(count(),initial+1);
 const [a,b]=await Promise.all([send(payload,'a'),send({...payload,text:'Follow-up'},'b')]);
 assert.equal(a.status,201);assert.equal(a.conversation.kind,'card');assert.equal(b.conversation.id,a.conversation.id);assert.notEqual(a.message.id,b.message.id);
 assert.equal(a.message.sources[0].quote,first.text);assert.notEqual(a.conversation.id,primary.id);
 assert.equal((await send(payload,'a')).message.id,a.message.id);
 assert.equal((await send({...payload,text:'Changed'},'a')).status,409);
 assert.equal((await send({...payload,conversation_id:primary.id})).status,400);
 assert.notEqual((await send({...payload,card_context:{record_id:second.id,version:1}})).conversation.id,a.conversation.id);
 app.store.updateRecord(owner,first.id,{expected_version:1,text:'Revised synthetic first'},'edit');
 assert.notEqual((await send({...payload,card_context:{record_id:first.id,version:2}})).conversation.id,a.conversation.id);
 const page=await request('/conversations?view=workspace&limit=1');assert.equal(page.primary_conversation_id,primary.id);assert.equal(page.conversations.length,1);assert.ok(page.next_cursor);
 assert.notEqual((await request('/conversations?view=workspace&limit=1&cursor='+page.next_cursor)).conversations[0].id,page.conversations[0].id);
 const path='/conversations/'+a.conversation.id;
 assert.equal((await request(path,'PATCH',{archived:true},app.store.issueSession(peer).token)).status,404);
 assert.equal((await request(path,'PATCH',{archived:true})).status,200);
 assert.equal((await request('/conversations?view=workspace&archived=true')).conversations[0].id,a.conversation.id);
 assert.equal((await request('/conversations/'+primary.id,'PATCH',{archived:true})).status,409);
 assert.equal((await request('/messages?conversation_id='+a.conversation.id)).conversation.anchor.version,1);
 const work='/record-work?record_ids='+first.id;
 assert.ok(Array.isArray((await request(work)).work));
 assert.equal((await request('/record-work?record_ids='+Array(51).fill(first.id).join(','))).status,400);
 const narrow=app.store.issueSession(owner,{kind:'api',scopes:['messages:write','messages:read']}).token;
 assert.equal((await request(work,'GET',null,narrow)).status,403);
 assert.equal((await request('/messages','POST',payload,narrow)).status,403);
 assert.equal((await request('/messages','POST',{conversation_id:a.conversation.id,text:'Again',request_ai:false},narrow)).status,403);
 const topic=await request('/conversations','POST',{kind:'topic',title:'Both notes',sources:[{record_id:first.id,version:1},{record_id:second.id,version:1}]});
 assert.equal(topic.conversation.kind,'topic');
 assert.equal((await send({conversation_id:topic.conversation.id,text:'Discuss together',request_ai:false})).message.sources.length,2);
});

test('paginated replies require grants for inherited history and record-backed Memory',async t=>{
 const {app,owner,request}=await fixture(t);
 const {store}=app;
 const source=store.createRecord(owner,{text:'Synthetic private source'},'source');
 const refs=store.validateSources(owner,[{record_id:source.id,version:1}]);
 const narrow=store.issueSession(owner,{kind:'api',scopes:['messages:read']}).token;
 for(const field of ['context_sources','space_references','memory_sources']){
  const m=store.insertMessage(owner,{text:'SYNTHETIC_DERIVED_'+field},'assistant');
  const millis=Date.now()+10000;
  const stamp=new Date(millis).toISOString();
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(stamp,m.id);
  store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)")
   .run(randomUUID(),owner,m.conversation_id,JSON.stringify({[field]:refs}),m.id,stamp,stamp);
  const marker=store.insertMessage(owner,{text:'Later human turn'});
  store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(new Date(millis+1).toISOString(),marker.id);
  const list='/messages?limit=1&conversation_id='+m.conversation_id;
  const newest=await request(list,'GET',null,narrow);assert.equal(newest.messages[0].id,marker.id);
  const page=list+'&cursor='+newest.next_cursor;
  const full=await request(page);
  assert.equal(full.messages[0].id,m.id);assert.equal(full.messages[0].sources.length,0);
  const denied=await request(page,'GET',null,narrow);
  assert.equal(denied.status,403);assert.doesNotMatch(JSON.stringify(denied),/SYNTHETIC_DERIVED/);
 }
});

test('archive and rename require reads for metadata before fresh actions and receipt replays',async t=>{
 const {app,owner,token,request}=await fixture(t);
 const original=app.store.createRecord(owner,{text:'Synthetic'},'original');
 const source={record_id:original.id,version:1};
 const card=(await request('/messages','POST',{text:'Card title',card_context:source,request_ai:false})).conversation;
 const topic=(await request('/conversations','POST',{title:'Private topic',sources:[source]})).conversation;
 const plain=(await request('/conversations','POST',{title:'Private title'})).conversation;
 const credential=scopes=>app.store.issueSession(owner,{kind:'api',scopes}).token;
 const writeOnly=credential(['messages:write']);
 const noRecords=credential(['messages:read','messages:write']);
 for(const conversation of [card,topic,plain]){
  const path='/conversations/'+conversation.id;
  const body={archived:true,title:'Renamed'},key=randomUUID();
  const denied=[writeOnly,...(conversation===plain?[]:[noRecords])];
  for(const auth of denied)assert.equal((await request(path,'PATCH',body,auth,key)).status,403);
  assert.equal(app.agents.contexts.get(owner,conversation.id).archived_at,null);
  assert.equal((await request(path,'PATCH',body,token,key)).status,200);
  for(const auth of denied)assert.equal((await request(path,'PATCH',body,auth,key)).status,403);
 }
});

test('visible card recovers hidden active and failed feedback for its exact version and agent',async t=>{
 const {app,owner,request}=await fixture(t);
 const original=app.store.createRecord(owner,{text:'Synthetic one'},'record');
 const card=async version=>(await request('/messages','POST',{text:'Discuss',card_context:{record_id:original.id,version},request_ai:false})).conversation;
 const first=await card(1);
 const feedback=(agent_id='tormie')=>app.runs.insert(owner,{kind:'feedback',agent_id,record_id:original.id});
 const failed=feedback(),running=feedback();
 app.store.db.prepare("UPDATE runs SET status='running' WHERE id=?").run(running.id);
 feedback(app.agents.create(owner,{name:'Other'},'other').id);
 app.store.updateRecord(owner,original.id,{expected_version:1,text:'Synthetic two'},'revision');
 const second=await card(2),later=feedback();
 for(const [conversation,ids] of [[first,[running.id,failed.id]],[second,[later.id]]]){
  const page=await request('/messages?conversation_id='+conversation.id);
  assert.deepEqual(page.work.map(w=>w.run_id),ids);
  assert.ok(page.work.every(w=>w.conversation_id!==conversation.id));
 }
});

test('work rows preserve recovery state and redact preview text according to its originating evidence',async t=>{
 const {app,owner,request}=await fixture(t);
 const {store,runs}=app;
 const credential=(...extra)=>store.issueSession(owner,{kind:'api',scopes:['messages:read','records:read',...extra]}).token;
 const history=credential(),space=credential('space:read'),runReader=credential('agent:run'),all=credential('space:read','agent:run');
 const memory=store.createRecord(owner,{text:'Synthetic Memory source'},'memory');
 const refs=store.validateSources(owner,[{record_id:memory.id,version:1}]);
 function sample(status,evidence,{errorOnly=false}={}){
  const record=store.createRecord(owner,{text:'Synthetic card'},randomUUID());
  const run=runs.insert(owner,{kind:'feedback',record_id:record.id});
  const row=runs.owned(owner,run.id);
  const input={...JSON.parse(row.input),...evidence};
  const preview='Synthetic preview '+run.id;
  const message=status==='complete'?store.insertMessage(owner,{conversation_id:row.conversation_id,text:preview},'assistant'):null;
  store.db.prepare('UPDATE runs SET status=?,input=?,partial_text=?,message_id=?,error=? WHERE id=?')
   .run(status,JSON.stringify(input),message||errorOnly?'':preview,message?.id??null,errorOnly?JSON.stringify({message:preview}):null,run.id);
  return {record,run,status,preview,message};
 }
 // Historical input can retain either evidence field, independently of a snapshot version.
 const completed=sample('complete',{memory_sources:refs});
 const running=sample('running',{space_references:refs});
 const failed=sample('failed',{memory_sources:refs});
 const error=sample('failed',{space_version:1},{errorOnly:true});
 const snapshot=sample('running',{space_version:0});
 const ordinary=sample('complete',{});
 const partial=sample('running',{});
 const tool=sample('running',{tools_authorized:true});
 const cases=[completed,running,failed,error,snapshot,ordinary,partial,tool];
 async function check(path,key,item,auth,allowed){
  const page=await request(path,'GET',null,auth);
  assert.equal(page.status,200);
  const work=page[key].find(w=>w.run_id===item.run.id);
  assert.ok(work);assert.equal(work.status,item.status);assert.equal(work.conversation_id,item.run.conversation_id);
  assert.equal(work.message_id,item.message?.id??null);
  assert.equal(work.text,allowed?item.preview:'');
  assert.equal(work.text_redacted,allowed?undefined:true);
  assert.equal(work.truncated,false);
 }
 const direct='/messages?conversation_id='+completed.run.conversation_id;
 assert.equal((await request(direct,'GET',null,history)).status,403);
 assert.equal((await request(direct,'GET',null,space)).messages[0].text,completed.preview);
 const records='/record-work?record_ids='+cases.map(item=>item.record.id).join(',');
 const workspace='/conversations?view=workspace';
 for(const item of cases){
  const transient=['running','failed'].includes(item.status);
  const paths=[[records,'work']];
  if(transient)paths.push([workspace,'note_work']);
  for(const [path,key] of paths){
   await check(path,key,item,runReader,item===ordinary||item===partial);
   await check(path,key,item,space,!transient);
   await check(path,key,item,all,item!==tool);
   await check(path,key,item,undefined,true);
  }
  const card=(await request('/messages','POST',{text:'Discuss',card_context:{record_id:item.record.id,version:1},request_ai:false})).conversation;
  const recover='/messages?conversation_id='+card.id;
  await check(recover,'work',item,history,item===ordinary);
  await check(recover,'work',item,space,!transient);
  await check(recover,'work',item,all,item!==tool);
 }
});

test('explicit activity views retain exact failed or active feedback after a discussion exists',async t=>{
 const {app,request,owner,peer}=await fixture(t);
 const source=app.store.createRecord(owner,{text:'Synthetic attention note'},'attention-note');
 const opened=await request('/messages','POST',{text:'Discussed',card_context:{record_id:source.id,version:1},request_ai:false});
 assert.equal(opened.status,201);
 const feedback=app.runs.insert(owner,{kind:'feedback',record_id:source.id});
 const path='/conversations?view=workspace';
 for(const [status,filter] of [['failed','attention'],['running','active']]){
   app.store.db.prepare('UPDATE runs SET status=? WHERE id=?').run(status,feedback.id);
   assert.equal((await request(path)).note_work.some(row=>row.run_id===feedback.id),false);
   const result=await request(path+'&activity='+filter);
   const item=result.note_work.find(row=>row.run_id===feedback.id);
   assert.deepEqual([item.record_id,item.version,item.status,item.conversation_id],[source.id,1,status,feedback.conversation_id]);
   assert.ok(!result.conversations.some(row=>row.id===feedback.conversation_id));
   const other=await request(path+'&activity='+filter,'GET',null,app.store.issueSession(peer).token);
   assert.deepEqual(other.note_work,[]);
 }
});

test('workspace title search treats SQLite wildcard characters literally',async t=>{
 const {request}=await fixture(t);
 const literal=await request('/conversations','POST',{title:'Synthetic 5%_Discount'});
 const other=await request('/conversations','POST',{title:'Synthetic 500 discount'});
 for(const row of [literal,other])assert.equal((await request('/messages','POST',{text:'Human turn',conversation_id:row.conversation.id,request_ai:false})).status,201);
 const found=await request('/conversations?view=workspace&q='+encodeURIComponent('5%_d'));
 assert.equal(found.status,200);
 assert.deepEqual(found.conversations.map(row=>row.id),[literal.conversation.id]);
});

test('record work keeps active requests before newer terminal rows at the 200-row ceiling',async t=>{
 const {app,request,owner}=await fixture(t);
 const record=app.store.createRecord(owner,{text:'Synthetic initial version'},'record');
 const active=[];
 for(let i=0;i<200;i++){
   const run=app.runs.insert(owner,{kind:'feedback',record_id:record.id});
   app.store.db.prepare("UPDATE runs SET status='pending' WHERE id=?").run(run.id);
   active.push(run.id);
 }
 const terminal=app.runs.insert(owner,{kind:'feedback',record_id:record.id});
 app.store.db.prepare("UPDATE runs SET status='failed',updated_at='2099-01-01' WHERE id=?").run(terminal.id);
 const read=async()=>{const page=await request('/record-work?record_ids='+record.id);assert.equal(page.status,200);return page.work.map(row=>row.run_id);};
 assert.deepEqual(new Set(await read()),new Set(active));
 app.store.db.prepare("UPDATE runs SET status='failed',created_at='2000-01-01' WHERE id=?").run(active[0]);
 const second=await read();
 assert.equal(second.length,200);assert.equal(second.at(-1),terminal.id);
 assert.deepEqual(new Set(second.slice(0,-1)),new Set(active.slice(1)));
});
