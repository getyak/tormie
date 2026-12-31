import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {compileContext} from '../../server/context.mjs';

const settings={notes:true,messages:true,chat:true,timezone:'Asia/Shanghai'};
const plan='For travel stories I prefer the route first.';
const note={text:plan,kind:'text',meta:{source:'web'}};
const claim=(quote=plan,value='Travel stories start with the route.')=>({value,quote,basis:'stated',section:'ongoing'});
async function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'memory-unit-'));
  const config=configuration({TORMIE_DATA_DIR:dir,DEEPSEEK_API_KEY:'synthetic'});
  let choose=()=>[claim()];
  const calls=[];
  const fetchImpl=async(_,options)=>{
    const data=JSON.parse(options.body);
    const source=Object.assign({},...data.messages.filter(m=>m.role==='user').map(m=>JSON.parse(m.content)));
    calls.push({source,tools:data.tools.map(t=>t.function.name)});
    const items=await choose(source);
    const tools=items.map(({tool='tormie_memory_remember',...args},i)=>({
      id:'call_'+i,type:'function',function:{name:tool,arguments:JSON.stringify(args)}
    }));
    return Response.json({choices:[{message:tools.length?{role:'assistant',content:null,tool_calls:tools}:{role:'assistant',content:'SKIP'},
      finish_reason:tools.length?'tool_calls':'stop'}]});
  };
  const app=createApplication({config,fetchImpl,startBackgroundWork:false});
  const {store}=app;
  const memory=store.personalMemory;
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const user=store.createUser('qa@example.invalid','synthetic-password').id;
  const session=store.issueSession(user);
  const req=async(path,{method,body,key=crypto.randomUUID(),token=session.token,owner=user,headers}={})=>{
    const response=await fetch(origin+'/api/v1'+path,{method:method||(body?'POST':'GET'),headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Tormie-User-ID':owner,'Idempotency-Key':key,...headers
    },body:body?JSON.stringify(body):undefined});
    return {status:response.status,...await response.json()};
  };
  const change=body=>req('/personal-memory',{body});
  const setup=async()=>{
    const privacy=await req('/privacy');
    const consent=await req('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure.version}});
    assert.equal(consent.status,200);
    const enabled=await change({action:'settings',settings});
    assert.equal(enabled.status,200,JSON.stringify(enabled));
  };
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(dir,{recursive:true,force:true});});
  return {memory,store,user,req,change,setup,calls,choose:fn=>{choose=fn;},origin};
}

test('enrollment, both signed-in capture paths, exact source evidence, retry and source withdrawal',async t=>{
  const {req,change,setup,calls,memory,user}=await fixture(t);
  assert.equal((await change({action:'settings',settings})).status,403);
  assert.equal((await req('/records',{body:note})).status,201);
  assert.equal(await memory.processNext(),false);
  await setup();
  const key=crypto.randomUUID();
  const result=await req('/records',{key,body:note});
  assert.equal(result.status,201);
  await req('/records',{key,body:note});
  assert.equal(calls.length,0);
  assert.equal(await memory.processNext(),true);
  assert.equal(await memory.processNext(),false);
  assert.deepEqual(calls[0].tools,['tormie_memory_remember','tormie_memory_retire','tormie_memory_skip']);
  const view=await req('/personal-memory');
  assert.equal(view.items.length,1,JSON.stringify(view));
  const entry=view.items[0];
  const detail=await req('/personal-memory/'+entry.id);
  assert.equal(detail.history[0].source.quote,plan);
  assert.equal(detail.history[0].source.id,result.record.id);
  assert.equal(memory.chat(user).length,1);
  const capture=await req('/library/captures',{body:note});
  assert.ok([200,201].includes(capture.status),JSON.stringify(capture));
  assert.equal(await memory.processNext(),true);
  assert.equal((await req('/personal-memory')).items.length,1);
  const update=await req('/records/'+result.record.id,{method:'PATCH',body:{text:'New sentence',version:1,expected_version:1}});
  assert.equal(update.status,200,JSON.stringify(update));
  assert.equal(memory.chat(user).length,0);
  assert.equal(await memory.processNext(),false);
});

test('only signed-in original notes and ordinary human turns can enroll',async t=>{
  const {setup,req,store,user,memory,calls,choose}=await fixture(t);
  await setup();
  const api=store.issueSession(user,{kind:'api',scopes:['records:write','records:read','messages:write','messages:read']});
  assert.equal((await req('/records',{body:note,token:api.token})).status,201);
  assert.equal((await req('/records',{body:note,headers:{'X-Tormie-Save-Only':'1'}})).status,201);
  store.importRecords(user,[{text:plan,kind:'text',meta:{source:'flomo',source_id:'demo-1'},captured_at:new Date().toISOString()}],'import-synthetic');
  await req('/records',{body:{text:'password: very-secret-demo'}});
  assert.equal(await memory.processNext(),false);
  choose(()=>[]);
  const turn=await req('/messages',{body:{text:'Only this postcard in English.',request_ai:false}});
  assert.equal(turn.status,201,JSON.stringify(turn));
  assert.equal(await memory.processNext(),true);
  assert.equal(calls[0].source.source,'messages');
  assert.equal((await req('/personal-memory')).items.length,0);
});


test('agent chooses scope-matched replacement, skips one-off instructions, retires completed work',async t=>{
  const {setup,req,memory,user,choose}=await fixture(t);
  await setup();
  const save=async(text,chooser)=>{
    choose(chooser);
    await req('/messages',{body:{text,request_ai:false}});
    assert.ok(await memory.processNext());
    return memory.rows(user);
  };
  const first=await save(plan,()=>[claim()]);
  assert.equal(first.length,1);
  const once='Only this postcard in English.';
  assert.deepEqual(await save(once,()=>[claim(once,'Prefer English.')]),first);
  const newText='From now on start travel stories with a scene.';
  const next=await save(newText,({previous})=>[{...claim(newText,'Open travel stories with a scene.'),replaces:previous[0].id}]);
  assert.equal(next.length,1);
  assert.equal(memory.detail(user,next[0].id).history[1].source.quote,plan);
  const today='I am studying until Friday.';
  const withGoal=await save(today,()=>[{...claim(today,'Study.'),section:'now',date_phrase:'Friday',until:new Date(Date.now()+86400000).toISOString()}]);
  assert.equal(withGoal.length,2);
  const done='I finished studying.';
  const final=await save(done,()=>[{tool:'tormie_memory_retire',id:withGoal[0].id,quote:done}]);
  assert.deepEqual(final,next);

  const booklet='这次我在做手册，明天完成。';
  const until=new Date(Date.now()+86400000).toISOString();
  const dated=await save(booklet,()=>[{...claim(booklet,'正在做手册。'),section:'now',date_phrase:'明天',until}]);
  assert.equal(dated.length,2);
  assert.equal(dated[0].until,until);
  assert.equal(dated[0].value,'正在做手册。');
  assert.equal(memory.detail(user,dated[0].id).history[0].source.quote,booklet);
});

test('signed-in decisions outrank generated content, grant revisions and forgetting are scoped',async t=>{
  const {setup,req,memory,user,store,change}=await fixture(t);
  await setup();
  await req('/records',{body:note});await memory.processNext();
  const [item]=memory.rows(user);
  const selection=[{id:item.id,revision:1}];
  const issue=(name,follow=false)=>change({action:'grant',name,selection:selection.map(r=>({...r,follow})),days:1});
  const fixed=await issue('Writer'),live=await issue('Editor',true);
  assert.ok(live.token&&fixed.token);
  const renewal=await req(`/tokens/${fixed.id}/renew`,{body:{}});
  assert.equal(renewal.status,403);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM personal_grants WHERE user_id=?').get(user).n,2);
  const view=await req('/profile',fixed);
  assert.deepEqual(view.items,[{value:item.value,section:'ongoing'}]);
  assert.deepEqual(Object.keys((await req('/auth/session',fixed)).user),['id']);
  assert.equal((await req('/profile?if_revision='+view.revision,fixed)).unchanged,true);
  assert.equal((await req('/profile?extra=yes',fixed)).status,400);
  assert.equal((await req('/records',fixed)).status,403);
  assert.equal((await req('/personal-memory',fixed)).status,403);
  assert.equal((await req('/profile',{token:store.issueSession(user,{kind:'api',scopes:['records:read']}).token})).status,403);
  assert.equal((await req('/tokens',{body:{scopes:['profile:read']}})).status,400);
  const second=store.createUser('second@example.invalid','synthetic-test-pass').id;
  const other={owner:second,token:store.issueSession(second).token};
  assert.equal((await req('/personal-memory/'+item.id,other)).status,404);
  assert.equal((await req('/profile',{...fixed,owner:second})).status,409);
  assert.equal((await req('/personal-memory',{...other,body:{action:'grant',name:'Other',days:1,selection}})).status,409);
  await change({action:'save',section:'ongoing',value:'Do not send this other item'});
  assert.equal((await req('/profile',live)).revision,view.revision);
  const edit={action:'save',...selection[0],value:'Use a map first.',section:'ongoing'};
  assert.equal((await change(edit)).status,200);
  assert.equal((await change(edit)).status,409);
  assert.deepEqual((await req('/profile',fixed)).items,[]);
  assert.deepEqual((await req('/profile',live)).items,[{value:edit.value,section:'ongoing'}]);
  assert.equal(memory.detail(user,item.id).history.length,2);
  await change({action:'forget',id:item.id,revision:2});
  assert.deepEqual((await req('/profile',live)).items,[]);
  assert.equal((await req('/personal-memory/'+item.id)).status,404);
  await change({action:'revoke',id:live.id});
  assert.equal((await req('/profile?if_revision='+view.revision,live)).status,401);
});

test('expiry, private review and opt-in are checked when building the next context',async t=>{
  const {setup,memory,user,change,req,store,choose}=await fixture(t);
  await setup();
  choose(()=>[{...claim(),basis:'tentative'}]);
  await req('/records',{body:note});await memory.processNext();
  const item=memory.rows(user)[0];
  assert.equal((await change({action:'grant',name:'Test',days:2,selection:[{id:item.id,revision:1}]})).status,409);
  assert.deepEqual(memory.chat(user),[]);
  const add=await change({action:'save',section:'now',until:new Date(Date.now()+60000).toISOString(),value:'Booklet deadline.'});
  const compile=mode=>JSON.stringify(compileContext({mode,messages:[{role:'user',text:'Write.',id:'a'}],personalMemory:memory.chat(user)}).messages);
  assert.match(compile('main'),/Booklet deadline/);
  assert.doesNotMatch(compile('message_only'),/Booklet deadline/);
  await change({action:'settings',settings:{...settings,chat:false}});
  assert.doesNotMatch(compile('main'),/Booklet deadline/);
  const row=add.items.find(i=>i.section==='now');
  const token=await change({action:'grant',name:'Test',days:2,selection:[{id:row.id,revision:1}]});
  store.db.prepare('UPDATE personal_items SET until=? WHERE id=?').run('2010-01-01T00:00:00.000Z',row.id);
  assert.deepEqual((await req('/profile',token)).items,[]);
  assert.ok(!memory.rows(user).some(r=>r.id===row.id));
});

test('mismatched spans fail closed, retry works, consent revoked mid-flight discards results',async t=>{
  const {setup,memory,user,choose,req,change}=await fixture(t);
  await setup();
  choose(()=>[claim('not present')]);
  await req('/records',{body:note});await memory.processNext();
  assert.equal(memory.inspect(user).jobs.failed,1);
  assert.deepEqual(memory.rows(user),[]);
  await change({action:'retry'});
  let release,started;
  const sent=new Promise(resolve=>{started=resolve;});
  choose(()=>new Promise(resolve=>{release=resolve;started();}));
  const pending=memory.processNext();await sent;
  await req('/privacy',{method:'PUT',body:{ai_processing:false,voice_transcription:false}});
  release([claim()]);await pending;
  assert.deepEqual(memory.rows(user),[]);
  assert.equal(memory.settings(user).notes,false);
  assert.equal(await memory.processNext(),false);
});

test('both MCP hosts expose one profile tool and observe revocation on a connected session',async t=>{
  const {createTormieMcp}=await import('../../packages/mcp/index.mjs');
  const {createScopedMcp}=await import('../../packages/public-cli/scoped-mcp.mjs');
  const {TormieClient}=await import('../../packages/cli/client.mjs');
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {InMemoryTransport}=await import('@modelcontextprotocol/sdk/inMemory.js');
  const {origin,user,change}=await fixture(t);
  const {items:[row]}=await change({action:'save',section:'ongoing',value:'Start with a map.'});
  for(const host of ['repository','public']){
    const grant=await change({action:'grant',name:host,days:2,selection:[{id:row.id,revision:1}]});
    const service=host==='repository'
      ?await createTormieMcp({client:new TormieClient({baseUrl:origin,token:grant.token,expectedUserId:user}),requestedScopes:['profile:read']})
      :await createScopedMcp({TORMIE_TOKEN:grant.token,TORMIE_EXPECTED_USER_ID:user,TORMIE_MCP_SCOPES:'profile:read'},
        (url,opts)=>fetch(origin+new URL(url).pathname+new URL(url).search,opts),'0.1');
    const client=new Client({name:'memory-test',version:'0.1'});
    const [a,b]=InMemoryTransport.createLinkedPair();
    await service.connect(a);await client.connect(b);
    try{
      assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),['tormie_profile_get','tormie_workspace_status']);
      const read=()=>client.callTool({name:'tormie_profile_get',arguments:{}});
      const result=await read();
      assert.match(JSON.stringify(result),/Start with a map/);
      assert.doesNotMatch(JSON.stringify(result),/source_id|example.invalid/);
      await change({action:'revoke',id:grant.id});
      assert.equal((await read()).isError,true);
    }finally{await client.close();await service.close();}
  }
});


test('deferred extraction recovers a stale lease and respects independent channels, deletion and retry',async t=>{
  const {setup,req,store,memory,change,user,choose,calls}=await fixture(t);
  await setup();
  await change({action:'settings',settings:{...settings,messages:false}});
  await req('/messages',{body:{text:plan,request_ai:false}});
  assert.equal(await memory.processNext(),false);
  const {record}=await req('/records',{body:note});
  const abandoned=memory.claim();
  assert.ok(abandoned);
  assert.equal(memory.claim(),undefined);
  store.db.prepare('UPDATE personal_jobs SET ready=0 WHERE id=?').run(abandoned.id);
  assert.equal(await memory.processNext(),true);
  assert.equal(memory.authorized(abandoned),false);
  assert.equal(calls.length,1);
  const [item]=memory.rows(user);
  const grant=await change({action:'grant',name:'Example',selection:[{id:item.id,revision:1}],days:1});
  const trash=await req('/records/'+record.id,{method:'DELETE',body:{expected_version:1}});
  assert.equal(trash.status,200);
  assert.deepEqual(memory.rows(user),[]);
  assert.deepEqual((await req('/profile',grant)).items,[]);
  const once='这一次请用英语回答。';
  choose(()=>[{...claim(once,'仅本次使用英语。'),section:'now',until:'2099-01-01T00:00:00Z'}]);
  await req('/records',{body:{text:once}});await memory.processNext();
  assert.deepEqual(memory.rows(user),[]);
  assert.equal(memory.inspect(user).last.status,'skipped');
  await req('/records',{body:{text:plan}});
  await change({action:'settings',settings:{...settings,notes:false}});
  assert.equal(await memory.processNext(),false);
});

test('disabled sources and owner corrections stay out of fresh extraction requests',async t=>{
  const {setup,req,change,memory,user,choose,calls}=await fixture(t);
  await setup();
  await req('/records',{body:note});
  await memory.processNext();
  const [row]=memory.rows(user);
  await change({action:'settings',settings:{...settings,notes:false}});
  choose(()=>[{tool:'tormie_memory_skip'}]);
  const sample=async()=>{
    await req('/messages',{body:{text:'A short unrelated thought.',request_ai:false}});
    assert.equal(await memory.processNext(),true);
    assert.deepEqual(calls.at(-1).source.previous,[]);
    assert.equal(memory.inspect(user).last.status,'skipped');
  };
  await sample();
  await change({action:'settings',settings});
  await change({action:'save',id:row.id,revision:1,section:row.section,value:'Start with a route.'});
  await sample();
  assert.equal(memory.chat(user)[0].value,'Start with a route.');
});

test('account deletion removes Memory work, history and all grants without affecting a peer',async t=>{
  const {setup,req,change,memory,user,store}=await fixture(t);
  await setup();
  const peer=store.createUser('peer@example.invalid','synthetic-test-pass').id;
  memory.add(peer,{section:'ongoing',basis:'owner',value:'Peer only.'});
  memory.suppress(user,'topic','demo.topic');
  await req('/records',{body:note});
  await memory.processNext();
  const [row]=memory.rows(user);
  const grant=await change({action:'grant',name:'Writer',days:3,selection:[{id:row.id,revision:row.revision}]});
  await req('/records',{body:{text:'Another queued thought.'}});
  assert.equal(memory.inspect(user).jobs.queued,1);
  const erase=await req('/auth/account',{method:'DELETE',body:{confirmation:'DELETE'}});
  assert.equal(erase.deleted,true,JSON.stringify(erase));
  for(const table of ['personal_jobs','personal_items','personal_grants','personal_settings','personal_suppressions']){
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM '+table+' WHERE user_id=?').get(user).n,0);
  }
  assert.equal(await memory.processNext(),false);
  assert.equal((await req('/profile',grant)).status,401);
  assert.equal(memory.rows(peer)[0].value,'Peer only.');
});

test('a new deadline supersedes the same goal wording, keeping evidence for both dates',async t=>{
  const {setup,req,memory,user,choose}=await fixture(t);
  await setup();
  const date=days=>new Date(Date.now()+days*86400000).toISOString();
  const first=date(5),extended=date(10);
  for(const until of [first,extended]){
    const phrase=until.slice(0,10);
    const text='I am editing the atlas until '+phrase+'.';
    choose(({previous})=>[{...claim(text,'Editing the atlas.'),section:'now',date_phrase:phrase,until,
      ...(previous.length?{replaces:previous[0].id}:{})}]);
    await req('/messages',{body:{text,request_ai:false}});
    await memory.processNext();
    const active=memory.rows(user);
    assert.equal(active.length,1);
    assert.equal(active[0].until,until);
  }
  const detail=memory.detail(user,memory.rows(user)[0].id);
  assert.deepEqual(detail.history.map(h=>h.source.quote.slice(-11,-1)),[extended.slice(0,10),first.slice(0,10)]);
});

test('overlapping memory jobs have independent cancellation, while writes for one owner stay ordered',async t=>{
  const {setup,store,user,memory}=await fixture(t);
  await setup();
  const other=store.createUser('parallel@example.invalid','synthetic-password').id;
  store.privacy.update(other,{ai_processing:true,voice_transcription:false,disclosure_version:store.privacy.disclosure().version});
  memory.configure(other,settings);
  const add=owner=>store.library.capture(owner,note,crypto.randomUUID());
  add(user);add(user);add(other);
  const pending=[];
  memory.agent=async(_source,_job,{signal})=>new Promise(resolve=>pending.push({signal,resolve}));
  const first=memory.processNext(),second=memory.processNext();
  assert.equal(pending.length,2);
  assert.equal(await memory.processNext(),false);
  memory.configure(user,{...settings,notes:false});
  const aborted=pending.map(p=>p.signal.aborted);
  pending[1].resolve([]);
  await second;
  pending[0].resolve([]);
  await first;
  assert.deepEqual(aborted,[true,false]);
  const jobs=store.db.prepare('SELECT status FROM personal_jobs ORDER BY rowid').all();
  assert.deepEqual(jobs.map(j=>j.status),['cancelled','cancelled','skipped']);
});

test('restoring the original after a withdrawal cannot silently reinstate chat memory or start extraction',async t=>{
  const {store,user,req,memory,setup,calls}=await fixture(t);
  await setup();
  const {record}=await req('/records',{body:note});
  assert.equal(await memory.processNext(),true);
  assert.equal(memory.chat(user).length,1);
  const trash=store.deleteRecord(user,record.id,{expected_version:1},crypto.randomUUID());
  assert.deepEqual(memory.chat(user),[]);
  const key=crypto.randomUUID();
  for(let i=0;i<2;i++)store.restoreRecord(user,record.id,{expected_deleted_at:trash.deleted_at},key);
  assert.equal(store.getCurrentRecord(user,record.id).text,note.text);
  assert.equal(await memory.processNext(),false);
  assert.equal(calls.length,1);
  assert.deepEqual(memory.chat(user),[]);
  assert.equal(store.db.prepare('SELECT status FROM personal_jobs WHERE source_id=?').get(record.id).status,'withdrawn');
});

test('an undated focus cannot replace an explicit deadline, even with a matching ID',async t=>{
  const {setup,req,memory,user,choose}=await fixture(t);
  await setup();
  const until=new Date(Date.now()+7*86400000).toISOString(), date_phrase=until.slice(0,10);
  const text='I am editing the atlas until '+date_phrase+'.';
  choose(()=>[{...claim(text,'Editing the atlas.'),section:'now',until,date_phrase}]);
  await req('/messages',{body:{text,request_ai:false}});
  await memory.processNext();
  const [original]=memory.rows(user);
  const update='I may work on maps again.';
  choose(()=>[{...claim(update,'Working on maps.'),section:'now',replaces:original.id}]);
  await req('/messages',{body:{text:update,request_ai:false}});
  await memory.processNext();
  assert.deepEqual(memory.rows(user).map(row=>[row.id,row.until]),[[original.id,until]]);
});
test('scoped topics hold conflicting statements for owner review and keep chat and sharing in step',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  const first='For travel stories I prefer the route first.';
  choose(()=>[{value:'Travel stories start with the route.',quote:first,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:first,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const [original]=memory.rows(user);
  assert.equal(original.scope,'travel stories');
  assert.equal(original.topic,'travelogue.opening');
  assert.deepEqual(memory.chat(user)[0],{value:original.value,section:'ongoing',until:null,basis:'stated',scope:'travel stories'});
  const exact=await change({action:'grant',name:'Writer',days:2,selection:[{id:original.id,revision:1}]});
  const follow=await change({action:'grant',name:'Editor',days:2,selection:[{id:original.id,revision:1,follow:true}]});
  assert.deepEqual((await req('/profile',exact)).items,[{section:'ongoing',value:original.value,scope:'travel stories'}]);

  const next='For travel stories, open with a scene instead.';
  choose(()=>[{value:'Travel stories open with a scene.',quote:next,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:next,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  let view=await req('/personal-memory');
  assert.equal(view.items.length,1);
  assert.equal(view.conflicts.length,1);
  const pending=view.conflicts[0];
  assert.equal(pending.current.value,original.value);
  assert.equal(pending.value,'Travel stories open with a scene.');
  assert.equal(pending.source.quote,next);
  assert.equal(pending.scope,'travel stories');
  assert.equal(memory.chat(user)[0].value,original.value);
  assert.equal((await req('/profile',exact)).items[0].value,original.value);
  assert.equal((await req('/profile',follow)).items[0].value,original.value);

  const replaced=await change({action:'resolve',id:pending.id,revision:pending.revision,resolution:'replace'});
  assert.equal(replaced.status,200,JSON.stringify(replaced));
  assert.equal(replaced.conflicts.length,0);
  assert.equal(replaced.items.length,1);
  const [updated]=replaced.items;
  assert.equal(updated.id,original.id);
  assert.equal(updated.revision,2);
  assert.equal(updated.value,'Travel stories open with a scene.');
  assert.equal(updated.basis,'owner');
  assert.equal(updated.scope,'travel stories');
  assert.equal(updated.topic,'travelogue.opening');
  assert.deepEqual((await req('/profile',exact)).items,[]);
  assert.equal((await req('/profile',follow)).items[0].value,updated.value);
  const detail=await req('/personal-memory/'+updated.id);
  assert.equal(detail.history.length,2);
  assert.equal(detail.history[0].source.quote,next);
  assert.equal(detail.history[0].scope,'travel stories');
  assert.equal(detail.history[1].source.quote,first);

  const third='For travel stories, finish with a map.';
  choose(()=>[{value:'Travel stories close with a map.',quote:third,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:third,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  view=await req('/personal-memory');
  assert.equal(view.conflicts.length,1);
  assert.equal(view.conflicts[0].current.value,updated.value);
  const kept=await change({action:'resolve',id:view.conflicts[0].id,revision:view.conflicts[0].revision,resolution:'keep'});
  assert.equal(kept.status,200,JSON.stringify(kept));
  assert.equal(kept.items.length,2);
  assert.equal(kept.conflicts.length,0);
  assert.ok(kept.items.every(item=>item.topic===null));

  const work='For work travel I prefer the route first too.';
  choose(()=>[{value:'Work travel starts with the route.',quote:work,basis:'stated',section:'ongoing',scope:'work travel',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:work,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  view=await req('/personal-memory');
  assert.equal(view.items.length,3);
  assert.equal(view.conflicts.length,0);
  assert.ok(view.items.some(item=>item.scope==='work travel'));

  const media='For family trips I want short videos.';
  choose(()=>[{value:'Family trips keep short videos.',quote:media,basis:'stated',section:'ongoing',scope:'family trips',topic:'travelogue.media'}]);
  await req('/records',{body:{text:media,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const tagged=memory.rows(user).find(item=>item.topic==='travelogue.media');
  assert.ok(tagged);
  const changed='For family trips use long videos instead.';
  choose(()=>[{value:'Family trips use long videos.',quote:changed,basis:'stated',section:'ongoing',scope:'family trips',topic:'travelogue.media'}]);
  await req('/records',{body:{text:changed,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const pendingDiscard=(await req('/personal-memory')).conflicts;
  assert.equal(pendingDiscard.length,1);
  const discarded=await change({action:'resolve',id:pendingDiscard[0].id,revision:pendingDiscard[0].revision,resolution:'discard'});
  assert.equal(discarded.conflicts.length,0);
  assert.equal(memory.rows(user).find(item=>item.id===tagged.id).value,tagged.value);
});

test('extraction rejects a scope that is not copied from the quoted words',async t=>{
  const {setup,req,memory,user,choose}=await fixture(t);
  await setup();
  const text='For travel stories I prefer the route first.';
  choose(()=>[{...claim(text,'Travel stories start with the route.'),scope:'work'}]);
  await req('/records',{body:{text,kind:'text',meta:{source:'web'}}});
  assert.equal(await memory.processNext(),true);
  assert.equal(memory.inspect(user).jobs.failed,1);
  assert.equal(memory.rows(user).length,0);
  await memory.retry(user);
  choose(()=>[{...claim(text,'Travel stories start with the route.'),scope:'travel stories',topic:'travelogue.opening'}]);
  assert.equal(await memory.processNext(),true);
  assert.equal(memory.rows(user).length,1);
  assert.equal(memory.rows(user)[0].scope,'travel stories');
});

test('forgetting blocks the same evidence and an optional topic from later captures',async t=>{
  const {setup,req,change,memory,user,choose,store}=await fixture(t);
  await setup();
  const firstText='For travel stories I prefer the route first.';
  choose(()=>[{value:'Travel stories start with the route.',quote:firstText,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:firstText,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const [first]=memory.rows(user);
  await change({action:'forget',id:first.id,revision:1});
  assert.deepEqual(memory.rows(user),[]);

  // The same quote cannot return with different wording.
  choose(()=>[{value:'Travel stories could start with a map.',quote:firstText,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:firstText,kind:'text',meta:{source:'web'}}});
  assert.ok(await memory.processNext());
  assert.deepEqual(memory.rows(user),[]);
  assert.equal(memory.inspect(user).last.status,'skipped');

  // Without topic suppression, a fresh statement on the same topic is learned.
  const secondText='For travel stories, maybe start with the route.';
  choose(()=>[{value:'Travel stories can start with the route.',quote:secondText,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:secondText,kind:'text',meta:{source:'web'}}});
  assert.ok(await memory.processNext());
  const [second]=memory.rows(user);
  assert.ok(second);
  await change({action:'forget',id:second.id,revision:1,prevent_again:true});
  assert.deepEqual(memory.rows(user),[]);

  const thirdText='For travel stories, open with a scene from now on.';
  choose(()=>[{value:'Travel stories open with a scene.',quote:thirdText,basis:'stated',section:'ongoing',scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:thirdText,kind:'text',meta:{source:'web'}}});
  assert.ok(await memory.processNext());
  assert.deepEqual(memory.rows(user),[]);

  const language='From now on, reply to me in English.';
  choose(()=>[{value:'Reply in English.',quote:language,basis:'stated',section:'ongoing',topic:'reply.language'}]);
  await req('/records',{body:{text:language,kind:'text',meta:{source:'web'}}});
  assert.ok(await memory.processNext());
  assert.deepEqual(memory.rows(user).map(item=>item.value),['Reply in English.']);
  const kept=store.db.prepare('SELECT kind,value FROM personal_suppressions WHERE user_id=?').all(user);
  assert.ok(kept.length>=2);
  assert.ok(kept.every(row=>row.value.length===64||row.kind==='topic'));
  assert.ok(!kept.some(row=>row.value.includes('travel stories')||row.value.includes(firstText)));
});

test('merging duplicate memories keeps every source, splits cleanly and forgets merged items together',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  const firstText='I like travel stories that start with the route.';
  choose(()=>[{value:'Travel stories start with the route.',quote:firstText,basis:'stated',section:'ongoing'}]);
  await req('/records',{body:{text:firstText,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const secondText='Start travel stories with the route.';
  choose(()=>[{value:'Start travel stories with the route.',quote:secondText,basis:'stated',section:'ongoing'}]);
  await req('/records',{body:{text:secondText,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const rows=memory.rows(user);
  assert.equal(rows.length,2);
  const target=rows.find(row=>row.value==='Travel stories start with the route.');
  const source=rows.find(row=>row.value==='Start travel stories with the route.');
  const page=await req('/personal-memory/'+target.id);
  assert.equal(page.similar.length,1);
  assert.equal(page.similar[0].id,source.id);
  const merged=await change({action:'merge',id:source.id,revision:1,into:target.id,into_revision:1});
  assert.equal(merged.status,200,JSON.stringify(merged));
  assert.equal(merged.items.length,1);
  const detail=await req('/personal-memory/'+target.id);
  assert.equal(detail.merged.length,1);
  assert.equal(detail.merged[0].id,source.id);
  assert.equal(detail.merged[0].source.quote,secondText);
  assert.equal((await req('/personal-memory/'+source.id)).status,404);
  const split=await change({action:'split',id:source.id,revision:detail.merged[0].revision});
  assert.equal(split.status,200,JSON.stringify(split));
  assert.equal(split.items.length,2);
  assert.equal((await req('/personal-memory/'+target.id)).merged.length,0);

  const scoped=await change({action:'save',section:'ongoing',value:'Scoped route preference.',scope:'travel stories'});
  const scopedRow=scoped.items.find(item=>item.scope==='travel stories');
  const incompatible=await change({action:'merge',id:source.id,revision:1,into:scopedRow.id,into_revision:scopedRow.revision});
  assert.equal(incompatible.status,409);
  assert.equal(incompatible.error.code,'memory_incompatible');

  const again=await change({action:'merge',id:source.id,revision:1,into:target.id,into_revision:1});
  assert.equal(again.status,200,JSON.stringify(again));
  await change({action:'forget',id:target.id,revision:1});
  assert.ok(!memory.rows(user).some(item=>item.id===target.id||item.id===source.id));
  assert.equal((await req('/personal-memory/'+target.id)).status,404);
  assert.equal((await req('/personal-memory/'+source.id)).status,404);
  assert.ok(memory.rows(user).some(item=>item.id===scopedRow.id));
});
test('history review previews eligible old notes and backfills them oldest first only on request',async t=>{
  const {setup,req,change,memory,user,store,choose,calls}=await fixture(t);
  await setup();
  const add=(text,date,extra={})=>store.createRecord(user,{text,kind:'text',meta:{source:'web'},captured_at:date,...extra},crypto.randomUUID());
  const old=add('For travel stories I prefer the route first.','2026-01-01T01:00:00Z');
  const later=add('From now on, reply to me in English.','2026-01-05T01:00:00Z');
  add('Save-only travel stories note.','2026-01-02T01:00:00Z',{meta:{source:'web',capture_mode:'save_only'}});
  add('Imported travel stories note.','2026-01-03T01:00:00Z',{meta:{source:'flomo',source_id:'demo-1'}});
  add('Audio travel stories note.','2026-01-04T01:00:00Z',{kind:'audio'});
  add('password: never learn this travel story','2026-01-06T01:00:00Z');
  const gone=add('Travel stories in the trash.','2026-01-07T01:00:00Z');
  store.deleteRecord(user,gone.id,{expected_version:1},crypto.randomUUID());
  choose(()=>[]);
  store.createRecord(user,{text:'An already processed note.','kind':'text',meta:{source:'web'},captured_at:'2026-01-08T01:00:00Z'},'history-processed',{interactive:true});
  assert.equal(await memory.processNext(),true);
  const callsBefore=calls.length;

  const preview=await change({action:'history_preview'});
  assert.equal(preview.status,200,JSON.stringify(preview));
  assert.equal(preview.eligible,2);
  assert.equal(preview.batch,2);
  assert.equal(preview.batch_limit,20);
  assert.equal(preview.range.from,old.captured_at);
  assert.equal(preview.range.to,later.captured_at);
  assert.deepEqual(preview.sample.map(item=>item.preview),['For travel stories I prefer the route first.','From now on, reply to me in English.']);
  assert.equal(calls.length,callsBefore);
  assert.deepEqual(memory.inspect(user).history,{queued:0,processing:0});

  choose(({text})=>{
    if(text.includes('travel stories'))return [{...claim(text,'Travel stories start with the route.'),scope:'travel stories',topic:'travelogue.opening'}];
    if(text.includes('English'))return [{value:'Reply in English.',quote:text,basis:'stated',section:'ongoing',topic:'reply.language'}];
    return [];
  });
  const started=await change({action:'backfill',limit:1});
  assert.equal(started.status,200,JSON.stringify(started));
  assert.equal(started.history.queued,1);
  assert.equal(calls.length,callsBefore);
  assert.equal(await memory.processNext(),true);
  assert.equal(calls.length,callsBefore+1);
  assert.equal(calls.at(-1).source.text,'For travel stories I prefer the route first.');
  assert.equal(calls.at(-1).source.time,old.captured_at);
  assert.equal(memory.rows(user)[0].value,'Travel stories start with the route.');
  assert.deepEqual({...store.db.prepare('SELECT origin,status FROM personal_jobs WHERE source_id=?').get(old.id)},{origin:'history',status:'complete'});

  const middle=await change({action:'history_preview'});
  assert.equal(middle.eligible,1);
  assert.equal(middle.range.from,later.captured_at);
  const rest=await change({action:'backfill',limit:5});
  assert.equal(rest.history.queued,1);
  assert.equal(await memory.processNext(),true);
  assert.equal(calls.at(-1).source.text,'From now on, reply to me in English.');
  assert.ok(calls.at(-1).source.previous.some(item=>item.value==='Travel stories start with the route.'
    &&item.scope==='travel stories'&&item.topic==='travelogue.opening'));
  assert.ok(memory.rows(user).some(item=>item.value==='Reply in English.'));
  const none=await change({action:'history_preview'});
  assert.equal(none.eligible,0);
  assert.equal(none.batch,0);
  assert.equal(none.range,null);
  assert.deepEqual(none.sample,[]);

  const waiting=add('For travel stories, finish with a map.','2026-01-09T01:00:00Z');
  assert.ok(waiting);
  assert.equal((await change({action:'settings',settings:{...settings,notes:false}})).status,200);
  const disabled=await change({action:'history_preview'});
  assert.equal(disabled.status,409);
  assert.equal(disabled.error.code,'history_not_enrolled');
  assert.equal((await change({action:'backfill'})).status,409);
  assert.equal((await change({action:'settings',settings})).status,200);
  assert.equal((await change({action:'history_preview'})).eligible,1);
});

test('owner can stop a history batch without disabling new-note learning',async t=>{
  const {setup,change,memory,user,store}=await fixture(t);
  await setup();
  const note=store.createRecord(user,{text:'For travel stories I prefer the route first.',kind:'text',
    meta:{source:'web'},captured_at:'2026-02-01T01:00:00Z'},'history-cancel');
  assert.ok(note);
  assert.equal((await change({action:'history_preview'})).eligible,1);
  let started;
  const entered=new Promise(resolve=>{started=resolve;});
  memory.agent=async(_source,_job,{signal})=>new Promise((resolve,reject)=>{
    started();
    signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
  });
  const queued=await change({action:'backfill'});
  assert.equal(queued.history.queued,1);
  const running=memory.processNext();
  await entered;
  const stopped=await change({action:'cancel_history'});
  assert.equal(stopped.status,200,JSON.stringify(stopped));
  assert.deepEqual(stopped.history,{queued:0,processing:0});
  await running;
  assert.deepEqual(memory.rows(user),[]);
  assert.equal(await memory.processNext(),false);
  assert.equal((await change({action:'history_preview'})).eligible,1);
  assert.equal(memory.settings(user).notes,true);
});
test('stopped topics can be restored without unblocking forgotten evidence',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  const first='For travel stories I prefer the route first.';
  choose(()=>[{...claim(first,'Travel stories start with the route.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:first,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const [row]=memory.rows(user);
  const forgot=await change({action:'forget',id:row.id,revision:1,prevent_again:true});
  assert.equal(forgot.status,200,JSON.stringify(forgot));
  assert.deepEqual(forgot.stopped.map(item=>item.topic),['travelogue.opening']);
  assert.equal(forgot.stopped[0].created.length>0,true);
  assert.equal((await change({action:'allow_topic',topic:'Bad Topic'})).status,400);

  choose(()=>[{...claim(first,'Travel stories start with the map.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:first,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  assert.deepEqual(memory.rows(user),[]);

  const restored=await change({action:'allow_topic',topic:'travelogue.opening'});
  assert.equal(restored.status,200,JSON.stringify(restored));
  assert.deepEqual(restored.stopped,[]);
  const missing=await change({action:'allow_topic',topic:'travelogue.opening'});
  assert.equal(missing.status,404);
  assert.equal(missing.error.code,'topic_not_stopped');

  choose(()=>[{...claim(first,'Travel stories start with the route again.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:first,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  assert.deepEqual(memory.rows(user),[]);

  const fresh='For travel stories, sketch a small map before the story.';
  choose(()=>[{...claim(fresh,'Travel stories open with a sketch map.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:fresh,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  assert.equal(memory.rows(user).length,1);
  assert.equal(memory.rows(user)[0].value,'Travel stories open with a sketch map.');
});
test('share preview matches the recipient profile and never issues a grant',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  choose(()=>[{...claim(),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:note});
  await memory.processNext();
  const [ongoing]=memory.rows(user);
  const saved=await change({action:'save',section:'now',value:'Finish the atlas.',until:new Date(Date.now()+86400000).toISOString()});
  const deadline=saved.items.find(item=>item.section==='now');
  memory.add(user,{section:'ongoing',basis:'tentative',value:'Maybe learn ceramics.'});
  const selection=[{id:ongoing.id,revision:ongoing.revision},{id:deadline.id,revision:deadline.revision}];
  const before=memory.inspect(user).grants.length;
  const preview=await change({action:'preview_grant',selection});
  assert.equal(preview.status,200,JSON.stringify(preview));
  assert.equal(preview.schema,'profile.v1');
  assert.equal(preview.items.length,2);
  assert.deepEqual(preview.items.find(item=>item.section==='ongoing'),{section:'ongoing',value:ongoing.value,scope:'travel stories'});
  assert.equal(preview.items.find(item=>item.section==='now').valid_until,deadline.until);
  assert.equal(memory.inspect(user).grants.length,before);
  assert.equal(await memory.processNext(),false);

  const grant=await change({action:'grant',name:'Writer',days:1,selection});
  assert.ok(grant.token);
  const profile=await req('/profile',grant);
  assert.equal(profile.revision,preview.revision);
  assert.deepEqual(profile.items,preview.items);
  const follow=await change({action:'preview_grant',selection:[{id:ongoing.id,revision:ongoing.revision,follow:true}]});
  assert.deepEqual(follow.items,[{section:'ongoing',value:ongoing.value,scope:'travel stories'}]);

  const stale=await change({action:'preview_grant',selection:[{id:ongoing.id,revision:99}]});
  assert.equal(stale.status,409);
  assert.equal(stale.error.code,'memory_changed');
  const tentative=memory.rows(user).find(item=>item.basis==='tentative');
  const privateOnly=await change({action:'preview_grant',selection:[{id:tentative.id,revision:tentative.revision}]});
  assert.equal(privateOnly.status,409);
});
test('grant reads record last access time and released revision for owner inspection',async t=>{
  const {setup,req,change,memory,user}=await fixture(t);
  await setup();
  await change({action:'save',section:'ongoing',value:'Start with a route.'});
  const [row]=memory.rows(user);
  const grant=await change({action:'grant',name:'Reader',days:2,selection:[{id:row.id,revision:1}]});
  let view=await req('/personal-memory');
  assert.equal(view.grants.length,1);
  assert.equal(view.grants[0].last_read_at,null);
  assert.equal(view.grants[0].last_revision,null);

  const profile=await req('/profile',grant);
  assert.equal(profile.status,200);
  view=await req('/personal-memory');
  assert.ok(view.grants[0].last_read_at);
  assert.match(view.grants[0].last_read_at,/^\d{4}-/);
  assert.equal(view.grants[0].last_revision,profile.revision);
  const firstRead=view.grants[0].last_read_at;

  await new Promise(resolve=>setTimeout(resolve,5));
  const unchanged=await req('/profile?if_revision='+profile.revision,grant);
  assert.equal(unchanged.unchanged,true);
  view=await req('/personal-memory');
  assert.equal(view.grants[0].last_revision,profile.revision);
  assert.ok(view.grants[0].last_read_at>=firstRead);

  const invalid=await req('/profile',{token:'invalid-token-synthetic'});
  assert.equal(invalid.status,401);
  view=await req('/personal-memory');
  assert.ok(view.grants[0].last_read_at>=firstRead);

  await change({action:'revoke',id:grant.id});
  view=await req('/personal-memory');
  assert.equal(view.grants.length,0);
});
test('retired memories stay visible, can be restored, and can be forgotten individually',async t=>{
  const {setup,req,change,memory,user,choose,store}=await fixture(t);
  await setup();
  const quote='From now on, reply to me in English.';
  choose(()=>[{value:'Reply in English.',quote,basis:'stated',section:'ongoing',topic:'reply.language'}]);
  await req('/records',{body:{text:quote,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const [first]=memory.rows(user);
  assert.ok(first);
  const done='I will reply in Chinese from now on.';
  choose(({previous})=>{
    assert.ok(previous.some(item=>item.id===first.id));
    return [{tool:'tormie_memory_retire',id:first.id,quote:done}];
  });
  await req('/records',{body:{text:done,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  let view=await req('/personal-memory');
  assert.equal(view.items.length,0);
  assert.equal(view.retired.length,1);
  assert.equal(view.retired[0].id,first.id);
  assert.equal(view.retired[0].value,'Reply in English.');
  assert.ok(view.retired[0].retired_at);

  const restored=await change({action:'reopen',id:view.retired[0].id,revision:view.retired[0].revision});
  assert.equal(restored.status,200,JSON.stringify(restored));
  assert.equal(restored.retired.length,0);
  assert.equal(restored.items.length,1);
  assert.equal(restored.items[0].value,'Reply in English.');
  assert.equal(restored.items[0].basis,'owner');
  assert.equal(restored.items[0].revision,view.retired[0].revision+1);
  assert.equal(restored.items[0].retired_at,undefined);
  const detail=await req('/personal-memory/'+restored.items[0].id);
  assert.equal(detail.history[0].source.quote,quote);

  const secondQuote='For travel stories I prefer the route first.';
  choose(()=>[{...claim(secondQuote,'Travel stories start with the route.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:secondQuote,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const second=memory.rows(user).find(item=>item.value==='Travel stories start with the route.');
  const secondDone='I no longer need route-first travel stories.';
  choose(()=>[{tool:'tormie_memory_retire',id:second.id,quote:secondDone}]);
  await req('/records',{body:{text:secondDone,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  view=await req('/personal-memory');
  const retired=view.retired.find(item=>item.id===second.id);
  assert.ok(retired);
  assert.equal(retired.scope,'travel stories');
  const forgotten=await change({action:'forget',id:retired.id,revision:retired.revision,prevent_again:true});
  assert.equal(forgotten.status,200,JSON.stringify(forgotten));
  assert.ok(!forgotten.retired.some(item=>item.id===second.id));
  const stored=store.db.prepare('SELECT value,status,retired_at FROM personal_items WHERE user_id=? AND id=?').get(user,second.id);
  assert.equal(stored.value,null);
  assert.equal(stored.status,'forgotten');
  assert.equal(stored.retired_at,null);

  choose(()=>[{...claim(secondQuote,'Travel stories start with the route.'),scope:'travel stories',topic:'travelogue.opening'}]);
  await req('/records',{body:{text:secondQuote,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  assert.ok(!memory.rows(user).some(item=>item.value==='Travel stories start with the route.'));
});

test('confirming a preserved wording promotes it without duplicating history',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  choose(()=>[{...claim(),basis:'tentative'}]);
  await req('/records',{body:note});
  await memory.processNext();
  const [pending]=memory.rows(user);
  assert.equal(pending.basis,'tentative');
  const confirmed=await change({action:'save',id:pending.id,revision:pending.revision,
    section:pending.section,value:pending.value,scope:pending.scope||''});
  assert.equal(confirmed.status,200,JSON.stringify(confirmed));
  const [item]=confirmed.items;
  assert.equal(item.basis,'owner');
  assert.equal(item.revision,pending.revision+1);
  assert.equal(memory.detail(user,pending.id).history.length,1);
  assert.equal(memory.detail(user,pending.id).history[0].source.quote,note.text);
  assert.ok(memory.chat(user).some(row=>row.value===pending.value));
  const again=await change({action:'save',id:item.id,revision:item.revision,
    section:item.section,value:item.value,scope:item.scope||''});
  assert.equal(again.status,200,JSON.stringify(again));
  assert.equal(again.items[0].revision,item.revision);
});

test('duplicate suggestions and merges stay within the same review state',async t=>{
  const {setup,change,memory,user}=await fixture(t);
  await setup();
  const owner=memory.add(user,{section:'ongoing',basis:'owner',value:'Start travel stories with the route.'});
  const stated=memory.add(user,{section:'ongoing',basis:'stated',value:'Travel stories start with the route.'});
  const draft=memory.add(user,{section:'ongoing',basis:'tentative',value:'Start travel stories with the route.'});
  const page=await memory.detail(user,stated);
  assert.deepEqual(page.similar.map(row=>row.id),[owner]);
  assert.deepEqual(memory.similar(user,memory.rows(user).find(row=>row.id===draft)),[]);
  const refused=await change({action:'merge',id:draft,revision:1,into:owner,into_revision:1});
  assert.equal(refused.status,409);
  assert.equal(refused.error.code,'memory_incompatible');
  assert.equal(memory.rows(user).filter(row=>['owner','stated'].includes(row.basis)).length,2);
  assert.ok(memory.rows(user).some(row=>row.id===draft));
  const merged=await change({action:'merge',id:stated,revision:1,into:owner,into_revision:1});
  assert.equal(merged.status,200,JSON.stringify(merged));
  assert.ok(memory.rows(user).some(row=>row.id===draft));
});

test('retired current items keep their deadline and refuse reopening after expiry',async t=>{
  const {setup,req,change,memory,user,choose}=await fixture(t);
  await setup();
  const until=new Date(Date.now()+60000).toISOString();
  const quote='Finish the atlas by tomorrow.';
  choose(()=>[{value:'Finish the atlas.',quote,basis:'stated',section:'now',until,date_phrase:'tomorrow'}]);
  await req('/records',{body:{text:quote,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  const [first]=memory.rows(user);
  assert.ok(first);
  const done='I finished the atlas.';
  choose(()=>[{tool:'tormie_memory_retire',id:first.id,quote:done}]);
  await req('/records',{body:{text:done,kind:'text',meta:{source:'web'}}});
  await memory.processNext();
  let view=await req('/personal-memory');
  assert.equal(view.retired.length,1);
  assert.equal(view.retired[0].until,until);
  const pastDue=new Date(Date.now()-60000).toISOString();
  memory.db.prepare('UPDATE personal_items SET until=? WHERE user_id=? AND id=?').run(pastDue,user,first.id);
  view=await req('/personal-memory');
  assert.equal(view.retired[0].until,pastDue);
  const refused=await change({action:'reopen',id:view.retired[0].id,revision:view.retired[0].revision});
  assert.equal(refused.status,400);
  assert.equal(refused.error.code,'invalid_expiry');
  assert.equal(memory.rows(user).length,0);
  assert.equal(memory.inspect(user).retired.length,1);
});






