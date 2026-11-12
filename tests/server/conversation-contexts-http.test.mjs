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
