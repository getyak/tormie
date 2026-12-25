import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createTormieMcp} from '../../packages/mcp/index.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {randomUUID} from 'node:crypto';
import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import {runCli} from '../fixtures/cli-before-rust/index.mjs';
import {ConnectionManagement} from '../../server/connection-management.mjs';

async function fixture(t,{fetchImpl,ai=false}={}){
 const directory=mkdtempSync(join(tmpdir(),'tormie-management-'));
 const config=configuration({TORMIE_DATA_DIR:directory});config.connections={...config.connections,test_network:{allow_loopback:true}};
 if(ai)Object.assign(config.ai,{enabled:true,provider:'openrouter',key:'synthetic-key',base_url:'https://model.example.invalid',model:'synthetic'});
 const app=createApplication({config,startBackgroundWork:false,...(fetchImpl?{fetchImpl}:{})});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let calls=0;
 const remote=createServer(async(req,res)=>{const mcp=new McpServer({name:'synthetic',version:'1'});mcp.registerTool('echo',{description:'Synthetic echo',inputSchema:{value:z.string()}},async({value})=>{calls++;return {content:[{type:'text',text:value}]};});const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{transport.close();mcp.close();});await mcp.connect(transport);await transport.handleRequest(req,res);});
 await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 const remoteURL='http://127.0.0.1:'+remote.address().port+'/mcp';
 const owner=app.store.createUser('synthetic-management@example.invalid','synthetic-password');
 const other=app.store.createUser('synthetic-other@example.invalid','synthetic-password');
 const session=app.store.issueSession(owner.id).token,peer=app.store.issueSession(other.id).token;
 const api=app.store.issueSession(owner.id,{kind:'api',scopes:['connections:read','connections:write','tools:run']}).token;
 const read=app.store.issueSession(owner.id,{kind:'api',scopes:['records:read']}).token;
 let sequence=0;
 const request=async(method,path,input,token=session,key)=>{const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,...(input?{'Content-Type':'application/json','Idempotency-Key':key||'synthetic-'+(++sequence)}:{})},...(input?{body:JSON.stringify(input)}:{})});return {status:response.status,body:await response.json()};};
 t.after(async()=>{server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>remote.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 return {app,origin,owner,session,peer,api,read,request,remoteURL,calls:()=>calls};
}

test('connection discovery and setup requests preserve tenant, scope and human authorization boundaries',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request('GET','/connection-tools/catalog',null,f.read)).status,403);
 const catalog=await f.request('GET','/connection-tools/catalog',null,f.api);assert.equal(catalog.status,200);assert.ok(catalog.body.presets.some(x=>x.id==='notion'));
 const input={agent_id:'tormie',name:'Synthetic service',url:f.remoteURL,auth_type:'none'};
 const proposed=await f.request('POST','/connection-requests',input,f.api,'setup');assert.equal(proposed.status,201);
 const receipt=proposed.body.request;assert.equal(receipt.status,'awaiting_review');assert.equal(receipt.auth_type,'none');assert.equal(receipt.default_access,false);assert.match(receipt.review_url,/\/review$/);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
 assert.equal((await f.request('POST','/connection-requests',input,f.api,'setup')).body.request.id,receipt.id);
 assert.equal((await f.request('POST','/connection-requests',{...input,name:'Changed'},f.api,'setup')).status,409);
 assert.equal((await f.request('GET','/connection-requests/'+receipt.id,null,f.peer)).status,404);
 assert.equal((await f.request('POST','/connection-requests/'+receipt.id+'/decision',{approved:true,expected_revision:0},f.api)).status,403);
 const approved=await f.request('POST','/connection-requests/'+receipt.id+'/decision',{approved:true,expected_revision:0});assert.equal(approved.status,200);assert.equal(approved.body.request.connection.status,'connected');
 const id=approved.body.request.connection.id;
 assert.equal((await f.request('POST','/connection-requests/'+receipt.id+'/decision',{approved:true,expected_revision:0})).body.request.connection.id,id);
 assert.deepEqual(await f.app.connections.searchTools(f.owner.id,'tormie','echo'),[]);
 const listed=await f.request('GET','/connection-tools?agent_id=tormie',null,f.api);assert.equal(listed.body.connections[0].id,id);assert.equal(listed.body.connections[0].tools[0].selected,false);
 assert.equal(JSON.stringify(listed.body).includes('credentials'),false);
 const page=await fetch(receipt.review_url);assert.equal(page.status,200);assert.match(await page.text(),/Review connection request/);
});

test('setup review uses the catalogue credential requirement for public, OAuth, and token presets',async t=>{
 const f=await fixture(t);
 for(const [preset_id,requiresCredential] of [['github',true],['context7',false],['context7-public',false]]){
  const proposed=await f.request('POST','/connection-requests',{preset_id},f.api);
  assert.equal(proposed.status,201);
  assert.equal(proposed.body.request.requires_credential,undefined);
  const review=await f.request('GET','/connection-requests/'+proposed.body.request.id);
  assert.equal(review.body.request.requires_credential,requiresCredential);
 }
});

test('human tool selection and external exact-call approval reuse the connection executor once',async t=>{
 const f=await fixture(t);
 const proposed=await f.request('POST','/connection-requests',{name:'Synthetic',url:f.remoteURL,auth_type:'none'},f.api);
 const id=proposed.body.request.id;
 let ready=await f.request('POST','/connection-requests/'+id+'/decision',{approved:true,expected_revision:0});assert.equal(ready.status,200);
 const connection=ready.body.request.connection,tool=connection.tools[0];
 const grant={expected_revision:ready.body.request.revision,expected_generation:connection.generation,expected_agent_revision:ready.body.request.agent_revision,tools:['echo'],schema_hashes:{echo:tool.schemaHash}};
 assert.equal((await f.request('POST','/connection-requests/'+id+'/grant',{...grant,expected_generation:connection.generation+1})).status,409);
 const granted=await f.request('POST','/connection-requests/'+id+'/grant',grant);assert.equal(granted.status,200);
 assert.equal((await f.request('POST','/connection-requests/'+id+'/grant',grant)).status,200);
 assert.equal((await f.request('POST','/connection-requests/'+id+'/grant',{...grant,tools:[]})).status,409);
 const described=await f.request('GET','/connection-tools?agent_id=tormie&query=echo&limit=1',null,f.api);assert.equal(described.body.connections[0].tools[0].inputSchema.properties.value.type,'string');assert.equal(described.body.next_offset,null);
 const args={agent_id:'tormie',connection_id:connection.id,name:'echo',arguments:{value:'Synthetic approved call'}};
 const call=await f.request('POST','/connection-tool-requests',args,f.api,'call');assert.equal(call.status,201);assert.equal(f.calls(),0);
 const callID=call.body.request.id;
 const decision={approved:true,expected_revision:0};
 assert.equal((await f.request('POST','/connection-requests/'+callID+'/decision',decision,f.api)).status,403);
 const result=await f.request('POST','/connection-requests/'+callID+'/decision',decision);assert.equal(result.status,200);assert.equal(result.body.request.status,'complete');assert.equal(f.calls(),1);
 const replay=await f.request('POST','/connection-requests/'+callID+'/decision',decision);assert.equal(replay.status,200);assert.equal(f.calls(),1);
 const read=await f.request('GET','/connection-requests/'+callID,null,f.api);assert.match(JSON.stringify(read.body.request.result),/Synthetic approved call/);
 const mcp=await createTormieMcp({client:new TormieClient({baseUrl:f.origin,token:f.api}),requestedScopes:['connections:read']});
 const [a,b]=InMemoryTransport.createLinkedPair(),consumer=new Client({name:'synthetic-narrow-status',version:'1'});await mcp.connect(a);await consumer.connect(b);t.after(async()=>{await consumer.close();await mcp.close();});
 const withheld=await consumer.callTool({name:'tormie_connection_status',arguments:{id:callID}});assert.equal(withheld.isError,true);assert.doesNotMatch(JSON.stringify(withheld),/Synthetic approved call/);
});

test('MCP default tools never gain connection scopes; explicit scopes expose proposal without self approval',async t=>{
 const f=await fixture(t);
 const run=async scopes=>{const server=await createTormieMcp({client:new TormieClient({baseUrl:f.origin,token:f.api}),requestedScopes:scopes});const [a,b]=InMemoryTransport.createLinkedPair();const client=new Client({name:'synthetic-client',version:'1'});await server.connect(a);await client.connect(b);t.after(async()=>{await client.close();await server.close();});return client;};
 const narrow=await run(undefined);assert.equal((await narrow.listTools()).tools.some(t=>t.name.startsWith('tormie_connection')),false);
 const explicit=await run(['connections:read','connections:write','tools:run']);const names=(await explicit.listTools()).tools.map(t=>t.name);assert.ok(names.includes('tormie_connection_propose'));assert.ok(names.includes('tormie_tool_propose'));assert.equal(names.some(n=>n.includes('approve')),false);
 const proposed=await explicit.callTool({name:'tormie_connection_propose',arguments:{preset_id:'notion',idempotency_key:'mcp-setup'}});assert.equal(proposed.isError,undefined);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
});

test('revocation, stale grants, cancellation and expiry prevent external calls without hiding durable status',async t=>{
 const f=await fixture(t);
 const proposed=await f.request('POST','/connection-requests',{name:'Synthetic',url:f.remoteURL,auth_type:'none'},f.api);
 const id=proposed.body.request.id;
 const ready=await f.request('POST','/connection-requests/'+id+'/decision',{approved:true,expected_revision:0});
 const c=ready.body.request.connection;
 await f.request('POST','/connection-requests/'+id+'/grant',{expected_revision:1,expected_generation:c.generation,expected_agent_revision:ready.body.request.agent_revision,tools:['echo'],schema_hashes:{echo:c.tools[0].schemaHash}});
 const propose=()=>f.request('POST','/connection-tool-requests',{connection_id:c.id,name:'echo',arguments:{value:'Synthetic'}},f.api);
 let call=await propose();const decide=call=>f.request('POST','/connection-requests/'+call.body.request.id+'/decision',{approved:true,expected_revision:0});
 f.app.store.db.prepare("UPDATE connection_setup_requests SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(call.body.request.id);
 assert.equal((await decide(call)).status,409);assert.equal((await f.request('GET','/connection-requests/'+call.body.request.id,null,f.api)).body.request.status,'expired');
 call=await propose();assert.equal((await f.request('POST','/connection-requests/'+call.body.request.id+'/decision',{approved:false,expected_revision:0})).body.request.status,'declined');assert.equal((await decide(call)).status,409);
 call=await propose();f.app.store.db.prepare('UPDATE connection_grants SET revision=revision+1 WHERE connection_id=?').run(c.id);assert.equal((await decide(call)).status,409);
 assert.equal(f.calls(),0);
 const another=await f.request('POST','/connection-requests',{preset_id:'notion'},f.api);f.app.store.revoke(f.api);
 assert.equal((await f.request('POST','/connection-requests/'+another.body.request.id+'/decision',{approved:true,expected_revision:0})).status,409);
 assert.equal((await f.request('GET','/connection-requests/'+another.body.request.id)).body.request.status,'revoked');
});

test('service Agent tool loop discovers and proposes setup without creating a connection or approving itself',async t=>{
 let turns=0,requests=[];
 const f=await fixture(t,{ai:true,fetchImpl:async(url,options)=>{
  requests.push(JSON.parse(options.body));turns++;
  const message=turns===1?{role:'assistant',content:null,tool_calls:[{id:'setup-call',type:'function',function:{name:'tormie_connection_propose',arguments:JSON.stringify({preset_id:'notion'})}}]}:{role:'assistant',content:'The connection request is ready for your review.'};
  return Response.json({choices:[{message,finish_reason:turns===1?'tool_calls':'stop'}]});
 }});
 grantSyntheticProcessing(f.app,f.owner);
 const shared=(await f.request('GET','/conversation')).body.conversation;
 const response=await fetch(f.origin+'/api/v1/messages',{method:'POST',headers:{Authorization:'Bearer '+f.session,'Content-Type':'application/json','Idempotency-Key':'service-loop','X-Tormie-Chat-Tools':'1'},body:JSON.stringify({conversation_id:shared.id,text:'Please connect my Notion workspace.'})});
 assert.equal(response.status,201);const result=await response.json();
 f.app.runs.start();for(let i=0;i<100&&['pending','running'].includes(f.app.runs.get(f.owner.id,result.run.id).status);i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(f.app.runs.get(f.owner.id,result.run.id).status,'complete',JSON.stringify(f.app.runs.get(f.owner.id,result.run.id).error));
 assert.equal(f.app.runs.get(f.owner.id,result.run.id).partial_text,'The connection request is ready for your review.');
 const run=f.app.runs.get(f.owner.id,result.run.id);
 assert.equal(run.grounding.state,'connection_metadata');assert.equal(run.grounding.checked_sources,0);assert.equal(run.grounding.setup_metadata,1);
 const visible=(await f.request('GET','/messages?conversation_id='+shared.id)).body.messages.find(message=>message.id===run.message_id);
 assert.equal(visible.text,run.partial_text);
 assert.equal(f.app.conversationTools.evidence.inspect(f.owner.id,visible,undefined,{agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.owner.id,'tormie')}).state,'ineligible','Visible setup metadata must not become fresh note/history evidence.');
 assert.ok(requests[0].tools.some(t=>t.function.name==='tormie_connection_propose'));
 const toolResult=requests[1].messages.find(m=>m.role==='tool');assert.match(toolResult.content,/awaiting_review/);assert.match(toolResult.content,/review_url/);assert.doesNotMatch(toolResult.content,/connect_session|access_token|session_hash/);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM connection_setup_requests').get().n,1);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
});

test('remote Mac Agent bridge advertises setup without selected connections and saves a human review request',async t=>{
 const f=await fixture(t);grantSyntheticProcessing(f.app,f.owner);
 const shared=(await f.request('GET','/conversation')).body.conversation;
 const host=randomUUID(),local=randomUUID();
 assert.equal((await f.request('POST','/agent-hosts',{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false}]})).status,200);
 const agent=(await f.request('GET','/conversation-agents')).body.agents.find(a=>a.location==='mac');
 const sent=await f.request('POST','/messages',{conversation_id:shared.id,agent_id:agent.id,text:'Connect a service for me.',sources:[],request_ai:true});assert.equal(sent.status,201);
 const task=(await f.request('POST','/agent-hosts/'+host+'/chats/claim',{})).body.task;
 const prefix='/agent-hosts/'+host+'/chats/'+task.id+'/tools/';
 const base={lease_id:task.lease_id,runtime_id:'synthetic-setup-runtime'};
 const discovered=await f.request('POST',prefix+'discover',base);assert.equal(discovered.status,200);assert.ok(discovered.body.tools.some(t=>t.name==='tormie_connection_propose'));
 const call={...base,call_id:'setup',name:'tormie_connection_propose',arguments:{preset_id:'notion'}};
 const proposed=await f.request('POST',prefix+'call',call);assert.equal(proposed.status,200);assert.equal(proposed.body.result.request.status,'awaiting_review');assert.equal(proposed.body.result.request.agent_id,agent.id);
 const replay=await f.request('POST',prefix+'call',call);assert.equal(replay.body.result.request.id,proposed.body.result.request.id);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
 assert.equal(f.app.remoteAgentTools.evidence(f.app.remoteAgentTools.task(f.owner.id,task.id)).external_results,0,'Setup metadata is not note or service evidence.');
 const completed=await f.request('POST','/agent-hosts/'+host+'/chats/'+task.id+'/result',{lease_id:task.lease_id,status:'complete',text:'The connection request is ready for your review.'});assert.equal(completed.status,200);
 const run=f.app.runs.get(f.owner.id,sent.body.run.id);
 assert.equal(run.partial_text,'The connection request is ready for your review.');
 assert.equal(run.grounding.state,'connection_metadata');assert.equal(run.grounding.setup_metadata,1);assert.equal(run.grounding.external_results,0);assert.equal(run.grounding.checked_sources,0);
 const visible=(await f.request('GET','/messages?conversation_id='+shared.id)).body.messages.find(message=>message.id===run.message_id);
 assert.equal(visible.text,run.partial_text);
 assert.equal(f.app.conversationTools.evidence.inspect(f.owner.id,visible,undefined,{agent_id:agent.id,capability_manifest:f.app.capabilities.resolve(f.owner.id,agent.id)}).state,'ineligible');
});

test('all four setup tools can explain current metadata in a shared conversation with no notes',async t=>{
 let turn=0,requestID;
 const names=['tormie_connections_catalog','tormie_connections_list','tormie_connection_propose','tormie_connection_status'];
 const f=await fixture(t,{ai:true,fetchImpl:async(_url,options)=>{
  const body=JSON.parse(options.body),last=body.messages.findLast(message=>message.role==='tool');
  if(last){const value=JSON.parse(last.content);requestID=value.result?.request?.id||requestID;}
  const n=turn++,name=names[n],args=n===2?{preset_id:'notion'}:n===3?{id:requestID}:{};
  const message=name?{role:'assistant',content:null,tool_calls:[{id:'metadata-'+n,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'Review '+requestID+' before connecting.'};
  return Response.json({choices:[{message,finish_reason:name?'tool_calls':'stop'}]});
 }});
 grantSyntheticProcessing(f.app,f.owner);const shared=(await f.request('GET','/conversation')).body.conversation;
 const response=await fetch(f.origin+'/api/v1/messages',{method:'POST',headers:{Authorization:'Bearer '+f.session,'Content-Type':'application/json','Idempotency-Key':randomUUID(),'X-Tormie-Chat-Tools':'1'},body:JSON.stringify({conversation_id:shared.id,text:'Discover services, list my connections, and prepare a Notion request.'})});
 assert.equal(response.status,201);const result=await response.json();f.app.runs.start();
 let run;for(let i=0;i<200;i++){run=f.app.runs.get(f.owner.id,result.run.id);if(['complete','failed'].includes(run.status))break;await new Promise(r=>setTimeout(r,5));}
 assert.equal(run.status,'complete',JSON.stringify(run.error));assert.equal(run.partial_text,'Review '+requestID+' before connecting.');
 assert.equal(run.grounding.setup_metadata,4);assert.equal(run.grounding.checked_sources,0);assert.equal(run.tool_requests.length,0);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM records').get().n,0);assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
});

test('setup metadata is withheld when the session or Agent authority changes during model output',async t=>{
 for(const invalidation of ['session','agent'])await t.test(invalidation,async t=>{
  let turn=0,release,entered;const waiting=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
  const f=await fixture(t,{ai:true,fetchImpl:async(_url,options)=>{
   if(turn++===0)return Response.json({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'setup',type:'function',function:{name:'tormie_connection_propose',arguments:'{"preset_id":"notion"}'}}]},finish_reason:'tool_calls'}]});
   entered();await Promise.race([gate,new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))]);
   return Response.json({choices:[{message:{role:'assistant',content:'Do not release stale setup metadata.'},finish_reason:'stop'}]});
  }});
  t.after(()=>release());grantSyntheticProcessing(f.app,f.owner);const shared=(await f.request('GET','/conversation')).body.conversation;
  const response=await fetch(f.origin+'/api/v1/messages',{method:'POST',headers:{Authorization:'Bearer '+f.session,'Content-Type':'application/json','Idempotency-Key':randomUUID(),'X-Tormie-Chat-Tools':'1'},body:JSON.stringify({conversation_id:shared.id,text:'Prepare a service request.'})});
  assert.equal(response.status,201);const result=await response.json();f.app.runs.start();await waiting;
  if(invalidation==='session')f.app.store.revoke(f.session);
  else assert.equal((await f.request('PATCH','/agents/tormie/capabilities',{expected_revision:0,mode:'none'})).status,200);
  release();let run;for(let i=0;i<200;i++){run=f.app.runs.get(f.owner.id,result.run.id);if(['complete','failed'].includes(run.status))break;await new Promise(r=>setTimeout(r,5));}
  assert.equal(run.status,'failed');assert.equal(run.partial_text,'');assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM messages WHERE role='assistant'").get().n,0);
 });
});

test('remote setup status rechecks its separate requester and current derived request view',async t=>{
 for(const invalidation of ['requester','expiry','decision'])await t.test(invalidation,async t=>{
 const f=await fixture(t);grantSyntheticProcessing(f.app,f.owner);const shared=(await f.request('GET','/conversation')).body.conversation;
 const host=randomUUID(),local=randomUUID();assert.equal((await f.request('POST','/agent-hosts',{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false}]})).status,200);
 const agent=(await f.request('GET','/conversation-agents')).body.agents.find(a=>a.location==='mac');
 const proposal=await f.request('POST','/connection-requests',{agent_id:agent.id,preset_id:'notion'},f.api);assert.equal(proposal.status,201);
 const sent=await f.request('POST','/messages',{conversation_id:shared.id,agent_id:agent.id,text:'Check my pending request.',request_ai:true});assert.equal(sent.status,201);
 const task=(await f.request('POST','/agent-hosts/'+host+'/chats/claim',{})).body.task;
 const checked=await f.request('POST','/agent-hosts/'+host+'/chats/'+task.id+'/tools/call',{lease_id:task.lease_id,runtime_id:'status-runtime',call_id:'status',name:'tormie_connection_status',arguments:{id:proposal.body.request.id}});assert.equal(checked.status,200);
 if(invalidation==='requester')f.app.store.revoke(f.api);
 else if(invalidation==='expiry')f.app.store.db.prepare("UPDATE connection_setup_requests SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(proposal.body.request.id);
 else assert.equal((await f.request('POST','/connection-requests/'+proposal.body.request.id+'/decision',{approved:false,expected_revision:0})).status,200);
 const completed=await f.request('POST','/agent-hosts/'+host+'/chats/'+task.id+'/result',{lease_id:task.lease_id,status:'complete',text:'Do not release revoked requester metadata.'});
 assert.equal(completed.status,409);assert.notEqual(f.app.runs.get(f.owner.id,sent.body.run.id).status,'complete');
 });
});

test('Agent CLI discovery includes connection and exact-tool reviews without account reads',async()=>{
 let requests=0;
 const client=new TormieClient({baseUrl:'https://example.invalid',fetchImpl:async()=>{requests++;throw new Error('Discovery must remain offline.');}});
 for(const args of [['help','--json'],['agent','guide']]){
  const discovered=await runCli(args,{client});
  assert.ok(discovered.legacy_commands.includes('connections catalog|list|propose|status'));
  assert.ok(discovered.legacy_commands.includes('tools propose'));
 }
 const result=await runCli(['help'],{client});assert.match(result.help,/Legacy:.*connections.*tools/);
 for(const args of [['help','connections'],['connections','catalog','--help'],['help','tools'],['tools','propose','--help']]){
  const legacy=await runCli(args,{client});assert.match(legacy.help,/connections catalog/);assert.match(legacy.help,/tools propose/);
 }
 assert.equal(requests,0);
});

test('CLI and issued scopes expose durable setup, and management reconstruction preserves pending receipts',async t=>{
 const f=await fixture(t),client=new TormieClient({baseUrl:f.origin,token:f.api});
 const token=await f.request('POST','/tokens',{name:'Synthetic connection client',scopes:['connections:read','connections:write','tools:run']});assert.equal(token.status,201);
 const catalog=await runCli(['connections','catalog'],{client});assert.ok(catalog.presets.some(p=>p.id==='linear'));
 await assert.rejects(runCli(['connections','propose','--preset-id','notion'],{client}),/idempotency-key/);
 const proposed=await runCli(['connections','propose','--preset-id','notion','--idempotency-key','cli-setup'],{client});
 const before=proposed.request;
 new ConnectionManagement({store:f.app.store,agents:f.app.agents,connections:f.app.connections,capabilities:f.app.capabilities,config:f.app.config});
 const restored=await runCli(['connections','status','--id',before.id],{client});assert.equal(restored.request.id,before.id);assert.equal(restored.request.status,'awaiting_review');assert.equal(restored.request.review_url,before.review_url);
 assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_connections').get().n,0);
});

test('expired connecting entries recover on reconnect without granting access',async t=>{
 const {app,request,remoteURL,owner}=await fixture(t);
 const result=await request('POST','/connections',{name:'Interrupted',url:remoteURL,auth:{type:'none'}});
 const {id}=result.body.connection;
 const db=app.store.db;
 const old=new Date(Date.now()-86400000).toISOString();
 db.prepare("UPDATE agent_connections SET status='connecting',tools='[]',updated_at=? WHERE id=?").run(old,id);
 await app.connections.reconcileBrokerCleanup();
 const row=db.prepare('SELECT status,error FROM agent_connections WHERE user_id=? AND id=?').get(owner.id,id);
 assert.equal(row.status,'unavailable');assert.match(row.error,/Reconnect/);
 assert.equal(db.prepare('SELECT count(*) n FROM connection_grants WHERE connection_id=?').get(id).n,0);
 assert.equal((await request('POST','/connections/'+id+'/connect',{})).body.connection.status,'connected');
});
