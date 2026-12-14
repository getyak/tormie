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
import {RunTools} from '../../server/run-tools.mjs';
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
  await tools.acceptCall([call],'',new AbortController().signal);
  assert.equal((await post(user,'list',{})).items[0].actor,'agent');
  await post(user,'access',{mode:'read'});
  assert.equal(tools.pageDefinitions().length,3);
  await assert.rejects(tools.acceptCall([{...call,id:'walk-2'}],'',new AbortController().signal),{status:403});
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
});
