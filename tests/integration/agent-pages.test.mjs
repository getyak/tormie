import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {RunTools,readNoteCounts} from '../../server/run-tools.mjs';
import {sha} from '../../server/store.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {createTormieMcp} from '../../packages/mcp/index.mjs';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';

const scopes=['records:read','library:read','pages:read','pages:write'];
const example={format:'html',content:'<h1>One synthetic walk</h1>',title:'Walks'};
async function fixture(t,fetchImpl){
  const dir=mkdtempSync(join(tmpdir(),'tormie-pages-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:fetchImpl?'deepseek':'none',
    ...(fetchImpl?{DEEPSEEK_API_KEY:'synthetic-key',DEEPSEEK_BASE_URL:'https://model.example.invalid'}:{}),
    TORMIE_PAGE_SCRIPT_HASHES:sha(example.content)}),fetchImpl,startBackgroundWork:false});
  const listener=createServer(app.handle);
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>listener.close(resolve));
    await app.close();rmSync(dir,{recursive:true,force:true});
  });
  const baseUrl='http://127.0.0.1:'+listener.address().port;
  const owner=app.store.createUser('owner@example.invalid','synthetic-password');
  const peer=app.store.createUser('peer@example.invalid','synthetic-password');
  const connect=(account,grant)=>new TormieClient({baseUrl,expectedUserId:account.id,token:app.store.issueSession(account.id,grant?{kind:'api',scopes:grant}:{}).token});
  return {app,owner,peer,connect};
}
const post=(client,name,body,key=randomUUID())=>client.request('/library/pages/'+name,{method:'POST',body,key});

test('Private pages enforce grants, exact edits, revision checks, recovery and script review',async t=>{
  const {connect,owner,peer}=await fixture(t);
  const api=connect(owner,scopes), user=connect(owner);
  await assert.rejects(post(connect(owner,scopes.slice(0,3)),'create',example),{status:403});
  await assert.rejects(post(api,'access',{mode:'edit'}),{status:403});
  const saved=await post(api,'create',example,'first');
  const {id}=saved;
  assert.equal(saved.revision,1);
  assert.deepEqual(await post(api,'create',example,'first'),saved);
  await assert.rejects(post(api,'create',{...example,title:'Other'},'first'),{status:409});
  await assert.rejects(post(connect(peer),'read',{id}),{status:404});
  assert.equal((await post(user,'read?full=1',{id})).reviewed,true);
  const metadata=await post(api,'read',{id,length:0});
  assert.equal(metadata.content,undefined);
  assert.equal(metadata.user_id,undefined);
  assert.equal(metadata.revision,1);
  const state={id,expected_revision:1,expected_state_revision:0,state_json:'{"count":3}'};
  await post(user,'state',state);
  await assert.rejects(post(user,'state',{...state,state_json:'{"count":4}'}),{status:409});
  assert.equal((await post(user,'read',{id,length:0})).state_json,state.state_json);
  const edit={id,expected_revision:1,find:'One',replacement:'Two'};
  await post(api,'update',edit);
  await assert.rejects(post(api,'update',edit),{status:409});
  assert.equal((await post(user,'read?full=1',{id})).reviewed,false);
  assert.equal((await post(api,'read',{id,offset:4,length:3})).content,'Two');
  await post(api,'delete',{id,expected_revision:2});
  assert.equal((await post(api,'list',{})).items.length,0);
  assert.equal((await post(api,'list',{trash:true})).items[0].id,id);
  await post(api,'restore',{id,expected_revision:3});
  await post(api,'rollback',{id,expected_revision:4,revision:1});
  assert.equal((await post(api,'history',{id})).items.length,5);
  assert.equal((await post(api,'read',{id})).content,example.content);
  await assert.rejects(post(api,'update',{id,expected_revision:5,format:'blocks',content:'[{"type":"script"}]'}),{status:400});
  assert.equal((await post(api,'read',{id})).revision,5);
});

test('MCP advertises and executes all Page tools with scoped identity',async t=>{
  const {owner,connect}=await fixture(t);
  const server=await createTormieMcp({client:connect(owner,scopes),requestedScopes:scopes});
  const client=new Client({name:'synthetic-pages',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(b);await client.connect(a);
  t.after(async()=>{await client.close();await server.close();});
  const tools=(await client.listTools()).tools.filter(x=>x.name.startsWith('tormie_page_'));
  assert.equal(tools.length,9);
  const call=async(action,args={})=>{
    const result=await client.callTool({name:'tormie_page_'+action,arguments:args});
    assert.ok(!result.isError,JSON.stringify(result.content));
    return result.structuredContent.data;
  };
  const {id}=await call('create',{...example,idempotency_key:'insert'});
  assert.equal((await call('list')).items[0].id,id);
  await call('update',{id,expected_revision:1,title:'Changed',idempotency_key:'rename'});
  assert.equal((await call('read',{id})).title,'Changed');
  const state={id,expected_revision:2,expected_state_revision:0,state_json:'{"count":4}',idempotency_key:'state'};
  assert.equal((await call('state',state)).state_revision,1);
  assert.equal((await call('state',state)).state_revision,1);
  await call('rollback',{id,expected_revision:2,revision:1,idempotency_key:'undo'});
  await call('delete',{id,expected_revision:3,idempotency_key:'trash'});
  await call('restore',{id,expected_revision:4,idempotency_key:'restore'});
  assert.equal((await call('history',{id})).items.length,5);
  assert.equal((await call('read',{id})).state_json,state.state_json);
});

test('Tormie Agent page actions require live and frozen access, including the DSH path',async t=>{
  const {app,owner,connect}=await fixture(t);
  const user=connect(owner);
  grantSyntheticProcessing(app,owner);
  const runtime=()=>{
    const m=app.store.createMessage(owner.id,{text:'Save a synthetic walk page.'},randomUUID());
    const run=app.runs.insert(owner.id,{kind:'conversation',message_id:m.id,tools_authorized:true,agent_id:'tormie',tool_session_hash:sha(user.token)});
    const row=app.runs.owned(owner.id,run.id);
    return new RunTools(app.runs,row,JSON.parse(row.input));
  };
  const before=runtime();
  await post(user,'access',{mode:'edit'});
  assert.equal(before.pageDefinitions().length,0);
  const tools=runtime();
  assert.ok(tools.prepareDshTools().some(t=>t.name==='tormie_page_create'));
  const row=tools.row;
  tools.checkBudget({messages:[]});
  app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(row.id);
  row.lease='synthetic';row.status='running';
  const call={id:'walk-1',type:'function',function:{name:'tormie_page_create',arguments:JSON.stringify(example)}};
  const malformed={title:'Walks',format:'blocks',content:'[{"type":"heading","text":"Walks","level":1}]'};
  await tools.acceptCall([{...call,id:'bad-block',function:{...call.function,arguments:JSON.stringify(malformed)}}],'',new AbortController().signal);
  const feedback=JSON.parse(tools.state.turns.at(-1).content);
  assert.equal(feedback.saved,false);
  assert.match(feedback.message,/block 1/);
  assert.equal(tools.state.page_actions?.length??0,0);
  assert.equal((await post(user,'list',{})).items.length,0);
  await tools.acceptCall([call],'',new AbortController().signal);
  assert.equal(tools.state.page_actions.length,1);
  assert.equal((await post(user,'list',{})).items[0].actor,'agent');
  await post(user,'access',{mode:'read'});
  assert.equal(tools.pageDefinitions().length,0,'a permission change invalidates the in-flight grant');
  assert.equal(runtime().pageDefinitions().length,3,'a new turn picks up read-only permissions');
  await assert.rejects(tools.acceptCall([{...call,id:'walk-2'}],'',new AbortController().signal),{status:403});
});

test('Space reports count distinct exact reads across batches using local capture months',()=>{
  const read=(id,date)=>({connection_id:'tormie_cards',tool:'tormie_notes_read',status:'complete',
    result:{items:[{ref:{record_id:id},metadata:{local_captured_at:date}}]}});
  const july=read('one','2026-07-01T01:00:00');
  const counts=readNoteCounts([july,july,read('two','2026-08-01T00:00:00'),
    {...read('hit','2026-09-01'),tool:'tormie_notes_search'},
    {...read('hidden','2026-10-01'),evidence_withheld:true},
    {...read('other','2026-11-01'),connection_id:'other'},
    {...read('unavailable','2026-12-01'),status:'failed'}]);
  assert.equal(counts.distinct_notes,2);
  assert.deepEqual(counts.by_local_capture_month,{'2026-07':1,'2026-08':1});
});

test('Space tool results have room for Notes without expanding ordinary history or overriding explicit budgets',async t=>{
  const {app,owner,connect}=await fixture(t);
  const user=connect(owner);
  grantSyntheticProcessing(app,owner);
  await post(user,'access',{mode:'edit'});
  const ai=overrides=>configuration({TORMIE_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'synthetic-key',...overrides}).ai;
  const message=app.store.createMessage(owner.id,{text:'Chart my last six months.'},randomUUID());
  const job=app.runs.insert(owner.id,{kind:'conversation',message_id:message.id,tools_authorized:true,agent_id:'tormie',tool_session_hash:sha(user.token)});
  const row=app.runs.owned(owner.id,job.id);
  const tools=new RunTools(app.runs,row,JSON.parse(row.input));
  app.config.ai.page_tool_input_budget=ai().page_tool_input_budget;
  const large='x'.repeat(40000);
  assert.throws(()=>tools.checkBudget({messages:[{role:'user',content:large}]}),{code:'context_too_large'});
  tools.state.turns.push({role:'assistant',tool_calls:[{id:'notes',type:'function',function:{name:'tormie_notes_search',arguments:'{}'}}]},
    {role:'tool',tool_call_id:'notes',content:large});
  assert.equal(tools.checkBudget({messages:[]}).messages.at(-1).content,large);
  app.config.ai.page_tool_input_budget=ai({TORMIE_CONTEXT_INPUT_BYTES:'36000'}).page_tool_input_budget;
  assert.throws(()=>tools.checkBudget({messages:[]}),{code:'context_too_large'});
});

test('Signed-in chat with a synthetic provider can create and revise a page in one turn',async t=>{
  let step=0,id;
  const calls=[];
  const {app,owner,connect}=await fixture(t,async(url,options)=>{
    assert.equal(new URL(url).hostname,'model.example.invalid');
    const body=JSON.parse(options.body);
    calls.push(body.tools?.map(t=>t.function.name));
    const last=body.messages.findLast(m=>m.role==='tool');
    const result=last && JSON.parse(last.content).result;
    const invoke=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    if(result)id=result.id;
    const message=step===0 ? invoke('tormie_page_create',example) : step===1 ?
      invoke('tormie_page_update',{id,expected_revision:result.revision,title:'Synthetic city walk'}) :
      {content:'Saved the private walk page.'};
    step++;
    return new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
  });
  const user=connect(owner);
  grantSyntheticProcessing(app,owner);
  await post(user,'access',{mode:'edit'});
  const message=app.store.createMessage(owner.id,{text:'Create a synthetic walk page, then rename it Synthetic city walk.'},randomUUID());
  const job=app.runs.insert(owner.id,{kind:'conversation',agent_id:'tormie',message_id:message.id,tools_authorized:true,tool_session_hash:sha(user.token)});
  app.runs.start();
  let result;
  do{
    await new Promise(resolve=>setTimeout(resolve,25));
    result=app.runs.get(owner.id,job.id);
  }while(['queued','running'].includes(result.status));
  assert.equal(result.status,'complete',JSON.stringify(result.error));
  assert.ok(calls[0].includes('tormie_page_create'));
  const page=await post(user,'read',{id});
  assert.equal(page.title,'Synthetic city walk');
  assert.equal(page.revision,2);
  const path='/messages?conversation_id='+result.conversation_id;
  const receipt=(await user.request(path)).messages.find(m=>m.id===result.message_id);
  assert.deepEqual(receipt.spaces.map(s=>[s.id,s.revision,s.title]),[[id,2,page.title]]);
  assert.equal(receipt.spaces[0].content,undefined);
  const tokenHistory=await connect(owner,['messages:read','records:read','space:read']).request(path);
  assert.equal(tokenHistory.messages.find(m=>m.id===result.message_id).spaces,undefined);
  const other=await post(user,'create',{...example,title:'Unrelated'});
  await assert.rejects(user.request('/messages',{method:'POST',headers:{'X-Tormie-Chat-Tools':'1'},body:{
    text:'Edit the other page',conversation_id:result.conversation_id,reply_to_message_id:receipt.id,reply_space_id:other.id
  }}),{code:'space_unavailable'});
});

test('Pins precede recent Spaces across pages without changing the owner view history',async t=>{
  const {connect,owner,peer}=await fixture(t);
  const user=connect(owner),api=connect(owner,scopes);
  const a=await post(user,'create',example);
  const b=await post(user,'create',{...example,title:'Other'});
  const open='read?full=1&view=1';
  await post(user,open,{id:a.id});
  await post(user,'read?full=1',{id:b.id});
  await post(api,open,{id:b.id});
  await assert.rejects(post(connect(peer),open,{id:a.id}),{status:404});
  await post(user,'update',{id:b.id,expected_revision:1,pinned:true});
  const {items}=await post(user,'list',{});
  assert.equal(items[0].id,b.id);
  assert.equal(items[0].viewed_at,null);
  assert.equal(items[1].id,a.id);
  assert.equal(items[1].revision,1);
  assert.ok(items[1].viewed_at);
  const first=await post(user,'list',{limit:1});
  assert.equal(first.items[0].id,b.id);
  assert.equal((await post(user,'list',{limit:1,offset:first.next_offset})).items[0].id,a.id);
  assert.equal((await post(user,'list?pins=1',{})).items[0].id,b.id);
  await post(user,'update',{id:b.id,expected_revision:2,pinned:false});
  assert.equal((await post(user,'list',{})).items[0].id,a.id);
  await post(user,open,{id:b.id});
  await post(user,'update',{id:a.id,expected_revision:1,title:'New name'});
  const rows=(await post(user,'list',{})).items;
  assert.equal(rows[0].id,b.id);
  assert.equal(rows[1].viewed_at,items[1].viewed_at);
});

test('Agent proposes a paused monthly Space refresh and the approved digest revises only that Space',async t=>{
  let id,step=0;
  const calls=[];
  const {app,connect,owner}=await fixture(t,async(_,options)=>{
    const body=JSON.parse(options.body);
    calls.push(body);
    const message=step===0?{content:null,tool_calls:[{id:randomUUID(),type:'function',function:{
      name:'tormie_page_monthly',arguments:JSON.stringify({id,month_day:31,hour:9,minute:0,timezone:'UTC',prompt:'Update the walking report.'})}}]}:
      step===1?{content:'Review the paused update in Tasks.'}:{content:JSON.stringify({
        decision:'send',text:'Added the river walk.',sources:[1],content:'<h1>Two synthetic walks</h1>'})};
    step++;
    return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
  });
  const user=connect(owner);
  grantSyntheticProcessing(app,owner);
  await post(user,'access',{mode:'edit'});
  id=(await post(user,'create',example)).id;
  const m=app.store.createMessage(owner.id,{text:'Refresh the walking report monthly.'},randomUUID());
  const job=app.runs.insert(owner.id,{kind:'conversation',agent_id:'tormie',message_id:m.id,tools_authorized:true,tool_session_hash:sha(user.token)});
  const settle=async runID=>{
    for(;;){
      const run=app.runs.get(owner.id,runID);
      if(!['pending','running','queued'].includes(run.status))return run;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
  };
  app.runs.start();
  const proposed=await settle(job.id);
  assert.equal(proposed.status,'complete',JSON.stringify(proposed.error));
  assert.equal(app.library.pages.attachments(owner.id,proposed.message_id)[0].id,id);
  const [task]=app.tasks.list(owner.id);
  assert.equal(task.enabled,false);
  const activate={...task,enabled:true,expected_version:task.version};
  assert.throws(()=>app.tasks.save(owner.id,activate,'unreviewed'),{code:'invalid_task_trigger'});
  const active=app.tasks.save(owner.id,{...activate,review_space_update:true},'reviewed');
  const {nextOccurrence}=await import('../../server/agent-tasks.mjs');
  assert.equal(nextOccurrence(active,'2027-02-01T00:00:00Z').at,'2027-02-28T09:00:00.000Z');
  app.store.createRecord(owner.id,{text:'Synthetic river walk',meta:{source:'web'},task_capture:'new'},randomUUID(),{interactive:true});
  app.tasks.tick(active.next_run_at);
  app.tasks.tick(active.next_run_at);
  const history=app.tasks.history(owner.id,task.id);
  assert.equal(history.length,1);
  const updated=await settle(history[0].run.id);
  assert.equal(updated.status,'complete',JSON.stringify(updated.error));
  assert.ok(JSON.stringify(calls.at(-1)).includes(example.content));
  assert.equal(app.library.pages.attachments(owner.id,updated.message_id)[0].id,id);
  const current=await post(user,'read',{id});
  assert.equal(current.content,'<h1>Two synthetic walks</h1>');
  assert.equal(current.revision,2);
  await post(user,'access',{mode:'read'});
  assert.equal(app.tasks.get(owner.id,task.id).enabled,false);
});

test('custom Agents have independent Space access and only see the permitted actions',async t=>{
 const {app,owner,peer,connect}=await fixture(t);
 const user=connect(owner);
 grantSyntheticProcessing(app,owner);
 const agent=app.agents.create(owner.id,{name:'Synthetic writer'},'synthetic-writer');
 await assert.rejects(post(connect(peer),'access',{agent_id:agent.id,mode:'write'}),{status:404});
 await post(user,'access',{agent_id:agent.id,mode:'write'});
 const conversation=app.agents.conversation(owner.id,agent.id);
 const message=app.store.createMessage(owner.id,{conversation_id:conversation.id,text:'Save document AB.'},randomUUID());
 const run=app.runs.insert(owner.id,{kind:'conversation',conversation_id:conversation.id,message_id:message.id,
  tools_authorized:true,agent_id:agent.id,tool_session_hash:sha(user.token)});
 const row=app.runs.owned(owner.id,run.id),tools=new RunTools(app.runs,row,JSON.parse(row.input));
 assert.equal(app.library.pages.access(owner.id),'off');
 const names=tools.prepareDshTools().map(t=>t.name);
 assert.ok(names.includes('tormie_page_create')&&names.includes('tormie_page_update'));
 assert.ok(!names.includes('tormie_page_delete')&&!names.includes('tormie_page_monthly'));
 tools.checkBudget({messages:[]});
 app.store.db.prepare("UPDATE runs SET status='running',lease='synthetic' WHERE id=?").run(row.id);
 row.status='running';row.lease='synthetic';
 const call={id:'one',type:'function',function:{name:'tormie_page_create',arguments:JSON.stringify(example)}};
 await tools.acceptCall([call],'',new AbortController().signal);
 assert.equal((await post(user,'list',{})).items[0].actor,'agent:'+agent.id);
});
