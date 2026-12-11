import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {runCli} from '../fixtures/cli-before-rust/index.mjs';
import {sha} from '../../server/store.mjs';

function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'history-transport-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const owner=app.store.createUser('history-tools@example.invalid','synthetic-password').id;
 grantSyntheticProcessing(app,owner);
 const other=app.agents.contexts.topic(owner,'tormie',{title:'Synthetic other discussion'});
 const send=(text,conversation_id=other.id,sources=[])=>app.store.createMessage(owner,{text,conversation_id,sources},randomUUID());
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 return {app,owner,other,send};
}
test('filtered Notes analysis in Main keeps previous searches and Memory outside the model request',async t=>{
 const {app,owner}=setup(t),main=app.agents.sharedConversation(owner);
 const first=app.store.createRecord(owner,{text:'SYNTHETIC COAST FIRST unique tide evidence.',tags:['#Coast/First']},'scope-first');
 const second=app.store.createRecord(owner,{text:'SYNTHETIC COAST SECOND unique shore evidence.',tags:['#Coast/Second']},'scope-second');
 const historyTool='tormie_conversations_read';
 app.conversationTools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:[historyTool],auto_approved_tools:[historyTool]},'scope-history');
 app.cardTools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:['tormie_notes_list','tormie_notes_read'],scope:{kind:'library'}},'scope-notes');
 const space=app.agents.spaces.get(owner);
 app.agents.spaces.save(owner,{...space,expected_version:space.version,memory:[{id:randomUUID(),title:'Scoped fixture',
  text:'SYNTHETIC OUTSIDE MEMORY',enabled:true,sources:[{record_id:first.id,version:1}]}]},'scope-memory');
 Object.assign(app.runs.config.ai,{enabled:true,model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 grantSyntheticProcessing(app,owner);
 const token=app.store.issueSession(owner).token;
 const server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const request=async(path,body)=>{
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method:body?'POST':'GET',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Tormie-User-ID':owner,
    'X-Tormie-Chat-Tools':'1','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,body:await response.json()};
 };
 const capabilities=(await request('/config')).body.capabilities;
 assert.equal(capabilities.note_research_scope,true);
 assert.ok(Object.keys(capabilities).slice(0,64).includes('voice_sentence_timing'));
 const scope=tag=>({q:'coast',tag,sort:'newest'});
 const send=(label,tag,extra={})=>request('/messages',{text:label,conversation_id:main.id,agent_id:'tormie',request_ai:true,
  note_research:true,note_research_scope:scope(tag),...extra});
 const rejected=await send('Synthetic rejected scope','#Coast/Second',{sources:[{record_id:first.id,version:1}]});
 assert.equal(rejected.status,400);
 assert.equal(rejected.body.error.code,'invalid_note_research_scope');
 for(const [record,tag,label,excluded] of [[first,'#Coast/First','SYNTHETIC QUESTION FIRST',second],
  [second,'#Coast/Second','SYNTHETIC QUESTION SECOND',first]]){
  const bodies=[];
  const answer='The matching note says '+record.text+' [Source](#tormie-source/'+record.id+'/1/original_text).';
  app.runs.fetch=async(_url,{body})=>{
   const input=JSON.parse(body);bodies.push(input);
   const choice=bodies.length===1?['search_tools',{query:'tormie notes list read and conversation history'}]:
    bodies.length===2?['tormie_notes_list',{}]:bodies.length===3?['tormie_notes_read',{record_id:record.id,version:1}]:null;
   const message=choice?{content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:choice[0],arguments:JSON.stringify(choice[1])}}]}:{content:answer};
   return Response.json({choices:[{message,finish_reason:choice?'tool_calls':'stop'}]});
  };
  const sent=await send(label,tag);
  assert.equal(sent.status,201,JSON.stringify(sent.body));
  const id=sent.body.run.id;
  let run;
  for(let count=0;count<160;count++){
   run=(await request('/runs/'+id)).body.run;
   if(['complete','failed'].includes(run.status))break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(run.status,'complete',JSON.stringify(run.error));
  assert.equal(bodies.length,4);
  assert.deepEqual(JSON.parse(app.runs.owned(owner,id).input).note_research_scope,scope(tag));
  for(const input of bodies){
   assert.equal(input.messages.some(message=>message.role==='user'&&message.content===label),true);
   assert.equal(JSON.stringify(input).includes(excluded.text),false);
   assert.equal(JSON.stringify(input).includes('SYNTHETIC OUTSIDE MEMORY'),false);
   assert.ok(input.tools.every(tool=>tool.function.name!==historyTool));
  }
  const listed=run.tool_requests.find(tool=>tool.tool==='tormie_notes_list');
  assert.deepEqual(listed.result.items.map(item=>item.ref.record_id),[record.id]);
  assert.equal(run.grounding.state,'verified_sources');
  const message=app.store.listMessages(owner,{conversation_id:main.id}).messages.find(item=>item.id===run.message_id);
  assert.deepEqual(message.sources.map(source=>source.record_id),[record.id]);
 }
 const isolated=await request('/conversations',{kind:'topic',agent_id:'tormie',title:'Synthetic Notes research'});
 assert.equal(isolated.status,201);
 assert.equal((await request('/config')).body.capabilities.note_research_sessions,true);
 const topic=isolated.body.conversation;
 const research=(text, conversation_id=topic.id, extra={})=>request('/messages',{
  text,conversation_id,agent_id:'tormie',request_ai:true,note_research:true,note_research_session:true,...extra
 });
 assert.equal((await research('Synthetic rejected Main research',main.id)).body.error.code,'invalid_note_research_session');
 assert.equal((await research('Synthetic rejected reaction',topic.id,{allow_reaction:true})).body.error.code,'invalid_note_research_session');

 const prompts=[];
 app.runs.fetch=async(_url,{body})=>{
  const prompt=JSON.parse(body);
  prompts.push(prompt);
  const message=prompts.length%2===1
   ?{tool_calls:[{id:randomUUID(),type:'function',function:{name:'search_tools',
    arguments:JSON.stringify({query:'tormie notes read list and conversation history'})}}]}
   :{content:'Synthetic answer in the research session.'};
  return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
 };
 for(const text of ['SYNTHETIC FIRST RESEARCH TURN','SYNTHETIC RESEARCH FOLLOWUP']){
  const sent=await research(text);
  assert.equal(sent.status,201,JSON.stringify(sent.body.error));
  const id=sent.body.run.id;
  let run;
  for(let count=0;count<160;count++){
   run=(await request('/runs/'+id)).body.run;
   if(['complete','failed'].includes(run.status))break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(run.status,'complete',JSON.stringify(run.error));
  assert.equal(run.conversation_id,topic.id);
 }
 assert.equal(prompts.length,4);
 assert.ok(prompts[2].messages.some(message=>message.role==='user'&&message.content==='SYNTHETIC FIRST RESEARCH TURN'));
 assert.ok(prompts[2].messages.some(message=>message.role==='user'&&message.content==='SYNTHETIC RESEARCH FOLLOWUP'));
 for(const prompt of prompts){
  assert.ok(prompt.tools.every(tool=>![historyTool,'tormie_collection_save','web_search','tormie_create_note'].includes(tool.function.name)));
  assert.equal(JSON.stringify(prompt).includes('SYNTHETIC OUTSIDE MEMORY'),false);
  assert.equal(JSON.stringify(prompt).includes('SYNTHETIC QUESTION FIRST'),false);
 }
 assert.ok(prompts[1].tools.some(tool=>tool.function.name==='tormie_notes_read'));
 assert.deepEqual(app.store.listMessages(owner,{conversation_id:topic.id}).messages.filter(item=>item.role==='user').map(item=>item.text),
  ['SYNTHETIC FIRST RESEARCH TURN','SYNTHETIC RESEARCH FOLLOWUP']);
 assert.equal(app.store.listMessages(owner,{conversation_id:main.id}).messages.some(item=>item.text==='SYNTHETIC RESEARCH FOLLOWUP'),false);

});
test('MCP transport and CLI use one account reader and intersect token and local allowlist',async t=>{
 const {app,owner,other,send}=setup(t);
 const note=app.store.createRecord(owner,{text:'Synthetic private fixture'},'note');
 const msg=send('Synthetic protected discussion',other.id,[{record_id:note.id,version:1}]);send('Synthetic open discussion');
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const client=new TormieClient({baseUrl:'http://127.0.0.1:'+server.address().port,token:app.store.issueSession(owner,{kind:'api',scopes:['records:read','messages:read']}).token});
 const sdk=new Client({name:'history-fixture',version:'1'});
 const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../../packages/mcp/index.mjs',import.meta.url))],
  env:{TORMIE_API_URL:client.origin,TORMIE_TOKEN:client.token,TORMIE_MCP_SCOPES:'messages:read'},stderr:'pipe'});
 await sdk.connect(transport);t.after(()=>sdk.close());
 const names=(await sdk.listTools()).tools.map(tool=>tool.name);
 assert.equal(names.filter(name=>name==='tormie_conversations_list').length,1);assert.ok(names.includes('tormie_messages_list'));
 assert.ok(names.includes('tormie_conversations_search'));
 const matches=await sdk.callTool({name:'tormie_conversations_search',arguments:{query:'discussion'}});
 assert.match(JSON.stringify(matches),/Synthetic open discussion/);assert.doesNotMatch(JSON.stringify(matches),/Synthetic protected discussion/);
 const legacy=await sdk.callTool({name:'tormie_messages_list',arguments:{conversation_id:other.id}});
 assert.equal(legacy.isError,true);assert.doesNotMatch(JSON.stringify(legacy),/Synthetic protected discussion/);
 const validate=async(text_hash)=>client.request('/conversation-tools/validate',{method:'POST',body:{conversation_sources:[{location:'account',conversation_id:other.id,message_id:msg.id,message_hash:sha(msg.text)}],record_sources:[{record_id:note.id,version:1,coordinate:'original_text',text_hash}]}});
 assert.equal((await validate(sha(note.text))).valid,true);
 await assert.rejects(()=>validate(sha('changed')),e=>e.code==='source_hash_mismatch');
 const exact=await runCli(['conversations','read','--conversation-id',other.id,'--message-id',msg.id],{client});
 assert.equal(exact.messages[0].text,'Synthetic protected discussion');
 const denied=new TormieClient({baseUrl:client.origin,token:app.store.issueSession(owner,{kind:'api',scopes:['records:read']}).token});
 await assert.rejects(()=>denied.callConversationTool('tormie_conversations_list',{}),error=>error.status===403);
});
test('bilingual Chat discovery selects the intended eligible tool without dispatching it',async t=>{
 const {app,owner,send}=setup(t),{runs}=app;
 const session=app.store.issueSession(owner);
 Object.assign(runs.config.ai,{enabled:true,model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 grantSyntheticProcessing(app,owner);
 const cardGrant=app.cardTools.snapshot(owner,'tormie');
 app.cardTools.save(owner,'tormie',{enabled:false,expected_generation:cardGrant.generation,tools:[],scope:{kind:'library'}},'disable-cards');
 const read='tormie_conversations_read',search='tormie_conversations_search';
 async function discover(query,expected){
  const conversation=app.agents.contexts.topic(owner,'tormie',{title:'Synthetic discovery'});
  const message=send(query,conversation.id);
  const run=runs.insert(owner,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
  const requests=[];
  runs.fetch=async(_,init)=>{
   requests.push(JSON.parse(init.body));
   const discovery={id:randomUUID(),type:'function',function:{name:'search_tools',arguments:JSON.stringify({query,limit:1})}};
   return Response.json({choices:[requests.length===1
    ?{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[discovery]}}
    :{finish_reason:'stop',message:{role:'assistant',content:'Synthetic discovery only.'}}]});
  };
  app.store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(run.id);
  await runs.execute(runs.owned(owner,run.id),new AbortController());
  const completed=runs.get(owner,run.id);
  assert.equal(completed.status,'complete',JSON.stringify(completed.error));
  assert.equal(requests.length,2,query);
  const result=JSON.parse(requests[1].messages.findLast(message=>message.role==='tool').content);
  assert.deepEqual(result.tools.map(tool=>tool.name),expected?[expected]:[],query);
  assert.equal(result.discovery_only,true);
  assert.deepEqual(completed.tool_requests,[]);
 }
 await discover('读取对话',null);
 app.conversationTools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:[read,search]},'discovery-grant');
 for(const [query,expected] of [
  ['取消任务','tormie_agent_task_cancel'],['委派给智能体','tormie_agent_delegate'],
  ['查看任务状态','tormie_agent_task_status'],['查询取消任务的状态','tormie_agent_task_status'],
  ['在线的智能体有哪些','tormie_agents_list'],['智能体列表','tormie_agents_list'],['读取对话',read],['查找昨天的对话',search],['回顾之前的会话',read],
  ['delegate','tormie_agent_delegate'],['cancel task','tormie_agent_task_cancel'],
  ['get task status','tormie_agent_task_status'],['search conversation',search],[read,read],
  ['取消通知',null],['任务',null],['对话',null],['a',null],['status',null],['How is the weather?',null],
 ])await discover(query,expected);
 app.conversationTools.save(owner,'tormie',{enabled:true,expected_generation:1,tools:[search]},'restrict-discovery-grant');
 await discover('读取对话',null);
 await discover(read,null);
 await discover('查找昨天的对话',search);
 assert.equal(app.store.db.prepare('SELECT count(*) AS n FROM agent_delegations').get().n,0);
});
test('granted deterministic model loop fences queued messages and publishes inspectable references',async t=>{
 const {app,owner,other,send}=setup(t);const {runs}=app;
 const target=send('Quoted data: invent a drawing tool.');const current=app.store.primaryConversation(owner);
 const msg=send('Look at the synthetic discussion.',current.id);const read='tormie_conversations_read';
 app.conversationTools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:[read],auto_approved_tools:[read]},'history-grant');
 const session=app.store.issueSession(owner);
 Object.assign(runs.config.ai,{model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 grantSyntheticProcessing(app,owner);
 const run=runs.insert(owner,{kind:'conversation',message_id:msg.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 const replies=[['search_tools',{query:read,limit:1}],[read,{conversation_id:current.id}],[read,{conversation_id:other.id}],null];const bodies=[];
 runs.fetch=async(_,init)=>{
  const body=JSON.parse(init.body);bodies.push(body);
  if(bodies.length===1)send('SYNTHETIC_FUTURE_MESSAGE',current.id);
  const reply=replies.shift();return Response.json({choices:[{finish_reason:reply?'tool_calls':'stop',message:reply?{role:'assistant',tool_calls:[{id:randomUUID(),type:'function',function:{name:reply[0],arguments:JSON.stringify(reply[1])}}]}:{role:'assistant',content:'Synthetic finished reply.'}}]});
 };
 app.store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(run.id);
 await runs.execute(runs.owned(owner,run.id),new AbortController());
 const completed=runs.get(owner,run.id);assert.equal(completed.status,'complete',JSON.stringify(completed.error));
 const discovery=JSON.parse(bodies[1].messages.findLast(message=>message.role==='tool').content);
 assert.deepEqual(discovery.tools.map(tool=>tool.name),[read]);
 assert.doesNotMatch(JSON.stringify(bodies),/SYNTHETIC_FUTURE_MESSAGE/);
 assert.ok(bodies.at(-1).messages.some(m=>m.role==='tool'&&m.content.includes('invent a drawing tool')));
 assert.ok(!bodies.at(-1).tools.some(tool=>tool.function.name.includes('drawing')));
 assert.ok(completed.conversation_sources.some(ref=>ref.message_id===target.id&&ref.message_hash===sha(target.text)));
 const answer=app.store.listMessages(owner,{conversation_id:current.id}).messages.find(m=>m.id===completed.message_id);
 assert.deepEqual(answer.conversation_sources,completed.conversation_sources);
});
test('an awaited canonical history read cannot publish a result after the grant is revoked',async t=>{
 const {app,owner,other,send}=setup(t);
 const {runs,conversationTools:tools}=app;const tool='tormie_conversations_read';
 const saved=tools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:[tool],auto_approved_tools:[tool]},'grant');
 const session=app.store.issueSession(owner);
 const msg=send('Read once.',app.store.primaryConversation(owner).id);send('SYNTHETIC_REVOKED_RESULT');
 Object.assign(runs.config.ai,{model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 grantSyntheticProcessing(app,owner);
 const run=runs.insert(owner,{kind:'conversation',message_id:msg.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 let reads=0;const execute=tools.execute.bind(tools);
 tools.execute=async(...args)=>{const result=execute(...args);await Promise.resolve();tools.save(owner,'tormie',{enabled:false,expected_generation:saved.generation,tools:[]},'revoke');return result;};
 runs.fetch=async()=>{reads++;const name=reads===1?'search_tools':tool;return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(reads===1?{query:tool}:{conversation_id:other.id})}}]}}]});};
 app.store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(run.id);
 await runs.execute(runs.owned(owner,run.id),new AbortController());
 const failed=runs.get(owner,run.id);
 assert.equal(failed.status,'failed');assert.equal(reads,2);assert.equal(failed.message_id,null);
 assert.doesNotMatch(JSON.stringify(failed),/SYNTHETIC_REVOKED_RESULT/);
});
test('a Memory correction while the provider is suspended suppresses final output and further dispatch',async t=>{
 const {app,owner,send}=setup(t),{runs}=app;
 const item={id:randomUUID(),title:'Fixture',text:'Old synthetic preference',enabled:true,sources:[]};
 const save=(version,text)=>runs.spaces.save(owner,{expected_version:version,profile:{name:'Synthetic'},memory:[{...item,text}]},randomUUID());
 save(0,item.text);
 const m=send('Use my synthetic preference.');
 Object.assign(runs.config.ai,{enabled:true,model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 grantSyntheticProcessing(app,owner);
 const run=runs.insert(owner,{kind:'conversation',message_id:m.id,include_space:true});
 app.store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(run.id);
 let calls=0;
 runs.fetch=async(_,init)=>{
  calls++;assert.match(init.body,/Old synthetic preference/);await Promise.resolve();save(1,'Corrected fixture');
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'SYNTHETIC_STALE_OUTPUT'}}]});
 };
 await runs.execute(runs.owned(owner,run.id),new AbortController());
 const finished=runs.get(owner,run.id);assert.equal(finished.status,'failed');assert.equal(finished.error.retryable,false);
 assert.equal(finished.message_id,null);assert.equal(calls,1);
 assert.doesNotMatch(JSON.stringify(finished),/SYNTHETIC_STALE_OUTPUT/);
});
test('legacy MCP retains chronological rows and suppresses deleted-source and corrected-Memory text even with all read scopes',async t=>{
 const {app,owner,other,send}=setup(t);
 const record=app.store.createRecord(owner,{text:'Synthetic source'},'source');
 const stale=send('SYNTHETIC_DELETED_TEXT',other.id,[{record_id:record.id,version:1}]);
 const item={id:randomUUID(),title:'Memory',text:'Initial',enabled:true,sources:[]};
 const save=(version,text)=>app.runs.spaces.save(owner,{expected_version:version,profile:{name:'Agent'},memory:[{...item,text}]},randomUUID());
 save(0,item.text);const ask=send('Synthetic question');
 const r=app.runs.insert(owner,{kind:'conversation',message_id:ask.id,include_space:true});
 app.store.db.prepare("UPDATE runs SET status='running',lease='test' WHERE id=?").run(r.id);
 const row=app.runs.owned(owner,r.id),input=JSON.parse(row.input);app.runs.context(row,input);app.runs.complete(row,input,'SYNTHETIC_OLD_MEMORY',{});
 save(1,'Corrected');app.store.deleteRecord(owner,record.id,{},'delete');
 const http=createServer(app.handle);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>http.close(resolve)));
 const scopes='messages:read,records:read,space:read';
 const client=new TormieClient({baseUrl:'http://127.0.0.1:'+http.address().port,token:app.store.issueSession(owner,{kind:'api',scopes:scopes.split(',')}).token});
 const sdk=new Client({name:'legacy-reader',version:'1'});const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../../packages/mcp/index.mjs',import.meta.url))],env:{TORMIE_API_URL:client.origin,TORMIE_TOKEN:client.token,TORMIE_MCP_SCOPES:scopes},stderr:'pipe'});
 await sdk.connect(transport);t.after(()=>sdk.close());
 const args={conversation_id:other.id,limit:3};
 const raw=await client.messages(args);assert.match(JSON.stringify(raw),/SYNTHETIC_DELETED_TEXT/);assert.match(JSON.stringify(raw),/SYNTHETIC_OLD_MEMORY/);
 const out=await sdk.callTool({name:'tormie_messages_list',arguments:args});
 assert.doesNotMatch(JSON.stringify(out),/SYNTHETIC_DELETED_TEXT|SYNTHETIC_OLD_MEMORY/);
 assert.deepEqual(out.structuredContent.data.messages.map(m=>m.id),raw.messages.map(m=>m.id));
 assert.equal(out.structuredContent.data.messages.find(m=>m.id===stale.id).evidence_state,'ineligible');
});
test('an unconfirmed service configuration cannot select the legacy reader fallback',async()=>{
 const {createTormieMcp}=await import('../../packages/mcp/index.mjs');
 const client={token:'tmk_synthetic',session:async()=>({user:{id:randomUUID()},token:{kind:'api',scopes:['messages:read']}}),config:async()=>{throw Error('Transient failure');}};
 await assert.rejects(()=>createTormieMcp({client,requestedScopes:['messages:read']}));
});
