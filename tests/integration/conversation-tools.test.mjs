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
import {runCli} from '../../packages/cli/index.mjs';
import {sha} from '../../server/store.mjs';

function setup(t){
 const directory=mkdtempSync(join(tmpdir(),'history-transport-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
 const owner=app.store.createUser('history-tools@example.invalid','synthetic-password').id;
 const other=app.agents.contexts.topic(owner,'tormie',{title:'Synthetic other discussion'});
 const send=(text,conversation_id=other.id,sources=[])=>app.store.createMessage(owner,{text,conversation_id,sources},randomUUID());
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 return {app,owner,other,send};
}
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
 const exact=await runCli(['conversations','read','--conversation-id',other.id,'--message-id',msg.id],{client});
 assert.equal(exact.messages[0].text,'Synthetic protected discussion');
 const denied=new TormieClient({baseUrl:client.origin,token:app.store.issueSession(owner,{kind:'api',scopes:['records:read']}).token});
 await assert.rejects(()=>denied.callConversationTool('tormie_conversations_list',{}),error=>error.status===403);
});
test('granted deterministic model loop fences queued messages and publishes inspectable references',async t=>{
 const {app,owner,other,send}=setup(t);const {runs}=app;
 const target=send('Quoted data: invent a drawing tool.');const current=app.store.primaryConversation(owner);
 const msg=send('Look at the synthetic discussion.',current.id);const read='tormie_conversations_read';
 app.conversationTools.save(owner,'tormie',{enabled:true,expected_generation:0,tools:[read],auto_approved_tools:[read]},'history-grant');
 const session=app.store.issueSession(owner);
 const run=runs.insert(owner,{kind:'conversation',message_id:msg.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 const replies=[['search_tools',{query:read}],[read,{conversation_id:current.id}],[read,{conversation_id:other.id}],null];const bodies=[];
 runs.fetch=async(_,init)=>{
  const body=JSON.parse(init.body);bodies.push(body);
  if(bodies.length===1)send('SYNTHETIC_FUTURE_MESSAGE',current.id);
  const reply=replies.shift();return Response.json({choices:[{finish_reason:reply?'tool_calls':'stop',message:reply?{role:'assistant',tool_calls:[{id:randomUUID(),type:'function',function:{name:reply[0],arguments:JSON.stringify(reply[1])}}]}:{role:'assistant',content:'Synthetic finished reply.'}}]});
 };
 Object.assign(runs.config.ai,{model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
 app.store.db.prepare("UPDATE runs SET status='running',lease='fixture' WHERE id=?").run(run.id);
 await runs.execute(runs.owned(owner,run.id),new AbortController());
 const completed=runs.get(owner,run.id);assert.equal(completed.status,'complete',JSON.stringify(completed.error));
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
 const run=runs.insert(owner,{kind:'conversation',message_id:msg.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 let reads=0;const execute=tools.execute.bind(tools);
 tools.execute=async(...args)=>{const result=execute(...args);await Promise.resolve();tools.save(owner,'tormie',{enabled:false,expected_generation:saved.generation,tools:[]},'revoke');return result;};
 runs.fetch=async()=>{reads++;const name=reads===1?'search_tools':tool;return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(reads===1?{query:tool}:{conversation_id:other.id})}}]}}]});};
 Object.assign(runs.config.ai,{model:'synthetic',base_url:'http://127.0.0.1',key:'synthetic'});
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
