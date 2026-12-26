import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {configuration} from '../../server/config.mjs';
import {createApplication} from '../../server/http.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const draft='Synthetic: why did I stop painting?';
const offer={decision:'offer',anchor:'painting',content:'What changed on Saturday?'};
const tool=(name,args)=>({tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'writing-')),calls=[],queue=[];
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic'}),startBackgroundWork:false,fetchImpl:async(url,options)=>{
  const req=JSON.parse(options.body);calls.push(req);
  const next=queue.shift()??{decision:'quiet'};
  const value=typeof next==='function'?await next(req):next;
  return Response.json({choices:[{finish_reason:value.tool_calls?'tool_calls':'stop',message:value.tool_calls?value:{content:JSON.stringify(value)}}]});
 }});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();server.close();await app.close();rmSync(dir,{recursive:true,force:true});});
 const {store,onboarding}=app;
 const user=store.createUser('synthetic@example.invalid','synthetic-pass').id;
 const token=store.issueSession(user).token;
 const mode=enabled=>onboarding.save(user,{expected_version:onboarding.get(user).version,proactive:{enabled,start:'',end:'',timezone:'UTC',cards:false}},randomUUID());
 const send=async(method,body,bearer=token,suffix="")=>{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/writing-companion'+suffix,{method,headers:{Authorization:'Bearer '+bearer,'X-Tormie-User-ID':user,'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:res.status,...await res.json()};
 };
 const enable=async()=>{grantSyntheticProcessing(app,user);mode(true);return send('PUT',{enabled:true,epoch:(await send('GET')).epoch});};
 const decide=epoch=>send('POST',{epoch,event:'paragraph',draft,revision:1,idle_ms:2000});
 return {send,enable,decide,app,store,user,mode,calls,queue};
}

test('writing is session opt-in with independent AI and proactive grants, no draft stored as chat',async t=>{
 const f=await fixture(t);
 const off=await f.send('GET');assert.equal(off.enabled,false);assert.equal(off.ready,false);
 assert.equal((await f.decide(off.epoch)).status,409);
 assert.equal((await f.send('PUT',{epoch:off.epoch,enabled:true})).status,409);
 const {epoch}=await f.enable();
 assert.equal((await f.send('GET',undefined,f.store.issueSession(f.user).token)).enabled,false);
 assert.equal((await f.send('GET',undefined,f.store.issueSession(f.user,{kind:'api',scopes:['agent:run']}).token)).status,403);
 assert.equal(f.calls.length,0);
 f.queue.push({decision:'wait',topic:'paint',condition:'look for exceptions',wake:{events:['rewrite'],idle_ms:8888}},offer);
 assert.equal((await f.decide(epoch)).wake.idle_ms,8888);
 assert.equal((await f.decide(epoch)).decision,'offer');
 assert.equal((await f.decide(epoch)).decision,'quiet');
 for(const table of ['messages','runs','records'])assert.equal(f.store.db.prepare('SELECT count(*) n FROM '+table).get().n,0);
 f.mode(false);assert.equal((await f.decide(epoch)).status,409);
 f.mode(true);assert.equal((await f.decide(epoch)).status,409);
});
test('Agent independently searches, reads, and cites exact original text with granted tools only',async t=>{
 const f=await fixture(t),{epoch}=await f.enable();
 const text='Painted again on Saturday.';
 const record=f.store.createRecord(f.user,{text},randomUUID(),{interactive:true});
 f.queue.push(tool('tormie_notes_search',{query:'Saturday'}),tool('tormie_notes_read',{record_id:record.id,version:1}),{...offer,sources:[{source:2,quote:text}]});
 const answer=await f.decide(epoch);
 assert.equal(answer.status,200,JSON.stringify(answer));
 assert.deepEqual(answer.tools,['tormie_notes_search','tormie_notes_read']);
 assert.equal(answer.sources[0].record_id,record.id);assert.equal(answer.sources[0].quote,text);
 assert.ok(!f.calls[0].tools.some(t=>t.function.name.includes('save')));
 f.queue.push(tool('tormie_notes_read',{record_id:record.id,version:1}),{...offer,sources:[{source:1,quote:'fabricated'}]});
 assert.equal((await f.decide(epoch)).status,502);
 f.queue.push(tool('tormie_collection_save',{}));
 assert.equal((await f.decide(epoch)).status,502);
});
test('late offers are invalidated after switch off, source edit or revocation',async t=>{
 for(const change of ['disable','edit','revoke']){
  const f=await fixture(t),{epoch}=await f.enable();
  const record=f.store.createRecord(f.user,{text:'Saturday'},randomUUID(),{interactive:true});
  const {promise,resolve}=Promise.withResolvers(),gate=Promise.withResolvers();
  f.queue.push(tool('tormie_notes_search',{query:'Saturday'}),async()=>{resolve();await gate.promise;return {...offer,sources:[{source:1,quote:'Saturday'}]};});
  const pending=f.decide(epoch);await Promise.race([promise,pending.then(a=>{throw Error(JSON.stringify(a));})]);
  if(change==='disable')await f.send('PUT',{enabled:false,epoch});
  if(change==='edit')f.store.deleteRecord(f.user,record.id,{expected_version:1},randomUUID());
  if(change==='revoke')f.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false});
  gate.resolve();assert.notEqual((await pending).status,200);
 }
});

test('accompanied saves keep explicit note-created tasks and suppress the second proactive reply',async t=>{
 const f=await fixture(t);await f.enable();
 const task=f.app.tasks.save(f.user,{title:'Synthetic',prompt:'Check the new note.',timezone:'UTC',hour:9,minute:0,weekdays:[1,2,3,4,5,6,7],trigger:'note.created'},randomUUID());
 f.app.tasks.save(f.user,{...task,enabled:true,expected_version:task.version},randomUUID());
 const note=f.store.createRecord(f.user,{text:draft,task_capture:'accompanied',meta:{source:'macos'}},randomUUID(),{interactive:true});
 assert.equal(f.store.db.prepare('SELECT pending FROM proactive_notes WHERE record_id=?').get(note.id).pending,2);
 assert.ok(f.store.db.prepare('SELECT 1 FROM agent_task_inbox WHERE record_id=?').get(note.id));
});
test('Agent can consult eligible prior chat and enabled curated Memory with separate provenance',async t=>{
 const f=await fixture(t),{epoch}=await f.enable();
 const chat=f.app.agents.contexts.topic(f.user,'tormie',{title:'Synthetic discussion'});
 f.store.createMessage(f.user,{text:'I painted on Monday',conversation_id:chat.id,sources:[]},randomUUID());
 const space=f.app.agents.spaces.get(f.user);
 const memory={id:randomUUID(),title:'Synthetic preference',text:'Enjoys a quiet studio',enabled:true,sources:[]};
 f.app.agents.spaces.save(f.user,{...space,expected_version:space.version,memory:[memory,{...memory,id:randomUUID(),enabled:false,text:'Not admitted'}]},randomUUID());
 f.queue.push(tool('tormie_conversations_search',{query:'Monday'}),tool('search_memory',{}),
  {...offer,sources:[{source:1,quote:'painted on Monday'},{source:2,quote:'quiet studio'}]});
 const answer=await f.decide(epoch);
 assert.equal(answer.status,200,JSON.stringify(answer));
 assert.equal(answer.sources[0].conversation_id,chat.id);
 assert.equal(answer.sources[1].memory_id,memory.id);
 assert.doesNotMatch(JSON.stringify(f.calls),/Not admitted/);
});

test('draft-only review uses owner writing preferences, has no tools without grants and keeps other modes separate',async t=>{
 const f=await fixture(t),{epoch}=await f.enable();
 const {reviewGuide,chatGuide}=await import('../../server/proactive-guide.mjs');
 const prompt='General preference\n## Writing Companion\nLook for a missing example.\n## Proactive Mode\nSaved only';
 assert.doesNotMatch(chatGuide(prompt),/missing example/);
 assert.doesNotMatch(reviewGuide(prompt),/missing example/);
 const space=f.app.agents.spaces.get(f.user);
 f.app.agents.spaces.save(f.user,{...space,expected_version:space.version,prompt},randomUUID());
 f.app.store.db.prepare('INSERT OR REPLACE INTO agent_card_tool_policies VALUES(?,?,?,?,?)')
 .run(f.user,'tormie',1,JSON.stringify({enabled:false,tools:[],scope:{kind:'selected',refs:[]}}),new Date().toISOString());
 assert.equal((await f.decide(epoch)).status,409);
 const latest=(await f.send('GET')).epoch;
 assert.equal((await f.decide(latest)).decision,'quiet');
 assert.equal(f.calls[0].tools,undefined);
 assert.match(f.calls[0].messages[1].content,/missing example/);
 assert.doesNotMatch(f.calls[0].messages[1].content,/Saved only/);
});

test('Mac draft suggestions stay in one owner-scoped discussion through capture and retry',async t=>{
 const f=await fixture(t),{epoch}=await f.enable(),draft_id=randomUUID();
 const open=()=>f.send('POST',{draft_id},undefined,'/session');
 f.queue.push(offer);
 const result=await f.send('POST',{epoch,event:'paragraph',draft,revision:1,idle_ms:1500,draft_id,attachment_count:1});
 assert.ok(result.message_id,JSON.stringify(result));
 const opened=await open();
 assert.equal(opened.status,200,JSON.stringify(opened));
 assert.equal(opened.conversation.id,result.conversation_id);
 assert.equal(opened.conversation.kind,'topic');
 assert.equal((await open()).conversation.id,result.conversation_id);
 const other=f.store.createUser('other@example.invalid','synthetic-pass').id;
 assert.notEqual(f.app.agents.contexts.writing(other,draft_id).id,result.conversation_id);
 const receipt=randomUUID();
 const save=()=>f.store.createRecord(f.user,{id:draft_id,text:draft,meta:{source:'macos'}},receipt,{interactive:true});
 assert.equal(save().id,draft_id);
 assert.equal(save().id,draft_id);
 assert.equal((await open()).status,409);
 const card=f.store.cardContexts.lookupCard(f.user,'tormie',{record_id:draft_id,version:1,coordinate:'original_text',reuse_across_agents:true}).conversation;
 assert.equal(card.id,result.conversation_id);
 const rows=f.store.db.prepare('SELECT * FROM messages WHERE user_id=?').all(f.user);
 assert.equal(rows.length,1);
 assert.equal(rows[0].id,result.message_id);
 assert.equal(rows[0].conversation_id,card.id);
 assert.equal(rows[0].text,offer.content);
 const run=f.store.transaction(()=>f.app.runs.insert(f.user,{kind:'feedback',record_id:draft_id}));
 assert.equal(run.conversation_id,card.id);
});
