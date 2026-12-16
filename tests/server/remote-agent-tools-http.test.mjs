import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';

test('shared phone conversation executes scoped note tools over HTTP and commits their exact sources',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-tools-http-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('tool-http@synthetic.invalid','synthetic-password'),hostToken=app.store.issueSession(user.id).token,phoneToken=app.store.issueSession(user.id).token;
 grantSyntheticProcessing(app,user);
 const request=async(path,{body,token=phoneToken,method=body?'POST':'GET'}={})=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,value:await response.json()};};
 const host=randomUUID(),local=randomUUID();await request('/agent-hosts',{token:hostToken,body:{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Codex',kind:'codex',revision:1,enabled:true,ready:true,busy:false}]}});
 const agent=(await request('/conversation-agents')).value.agents.find(x=>x.location==='mac');
 const note=app.store.createRecord(user.id,{text:'45 synthetic minutes'},'synthetic-note');
 await request('/agents/'+agent.id+'/card-tools',{method:'PATCH',body:{expected_generation:0,enabled:true,tools:['tormie_notes_list','tormie_notes_read','tormie_eval'],scope:{kind:'library'}}});
 const conversation=(await request('/conversation')).value.conversation;
 const sent=await request('/messages',{body:{agent_id:agent.id,conversation_id:conversation.id,text:'Calculate the minutes in my synthetic note.',sources:[],request_ai:true}});assert.equal(sent.status,201);
 const task=(await request('/agent-hosts/'+host+'/chats/claim',{token:hostToken,body:{}})).value.task;assert.equal(task.agent_id,agent.id);
 const prefix='/agent-hosts/'+host+'/chats/'+task.id+'/tools/';
 const discovered=await request(prefix+'discover',{token:hostToken,body:{lease_id:task.lease_id}});assert.equal(discovered.status,200);assert.ok(discovered.value.tools.some(x=>x.name==='tormie_eval'));
 const read=await request(prefix+'call',{token:hostToken,body:{lease_id:task.lease_id,call_id:'read-1',name:'tormie_notes_read',arguments:{record_id:note.id,version:1}}});assert.equal(read.value.result.text,note.text);
 const computed=await request(prefix+'call',{token:hostToken,body:{lease_id:task.lease_id,call_id:'eval-1',name:'tormie_eval',arguments:{refs:[{record_id:note.id,version:1}],code:'return Number(notes[0].text.match(/\\d+/)[0]);'}}});assert.equal(computed.status,200);assert.equal(computed.value.result.result,45);
 const completed=await request('/agent-hosts/'+host+'/chats/'+task.id+'/result',{token:hostToken,body:{lease_id:task.lease_id,status:'complete',text:'The admitted note contains 45 synthetic minutes.'}});assert.equal(completed.status,200);
 const answer=(await request('/messages?conversation_id='+conversation.id)).value.messages.find(x=>x.role==='assistant');assert.equal(answer.agent_name,'Codex');assert.equal(answer.sources[0].record_id,note.id);assert.equal(answer.sources[0].version,1);
 assert.equal((await request('/runs/'+sent.value.run.id)).value.run.grounding.state,'verified_sources');

 const unrelated=app.store.createRecord(user.id,{text:'An unrelated synthetic note'},'outside-search');
 const scoped=await request('/messages',{body:{agent_id:agent.id,conversation_id:conversation.id,
  text:'Describe the matching notes.',request_ai:true,note_research:true,note_research_scope:{q:'45 synthetic',sort:'newest'}}});
 assert.equal(scoped.status,201,JSON.stringify(scoped.value));
 assert.equal(scoped.value.message.conversation_id,conversation.id);
 const scopedTask=(await request('/agent-hosts/'+host+'/chats/claim',{token:hostToken,body:{}})).value.task;
 assert.deepEqual(scopedTask.history,[]);
 const scopedPrefix='/agent-hosts/'+host+'/chats/'+scopedTask.id+'/tools/';
 const lease={lease_id:scopedTask.lease_id};
 const catalog=await request(scopedPrefix+'discover',{token:hostToken,body:lease});
 assert.deepEqual(catalog.value.tools.map(tool=>tool.name).sort(),['tormie_notes_list','tormie_notes_read']);
 const call=(call_id,name,args)=>request(scopedPrefix+'call',{token:hostToken,body:{...lease,call_id,name,arguments:args}});
 assert.equal((await call('unlisted','tormie_eval',{refs:[],code:'return 1;'})).value.error.code,'tool_scope_denied');
 assert.equal((await call('unrelated','tormie_notes_read',{record_id:unrelated.id,version:1})).value.error.code,'card_out_of_scope');
 const result=await call('matching','tormie_notes_read',{record_id:note.id,version:1});
 assert.equal(result.value.result.text,note.text);
 const scopedAnswer=await request('/agent-hosts/'+host+'/chats/'+scopedTask.id+'/result',{token:hostToken,
  body:{...lease,status:'complete',text:'A scoped answer in the same conversation.'}});
 assert.equal(scopedAnswer.status,200,JSON.stringify(scopedAnswer.value));
 const after=(await request('/messages?conversation_id='+conversation.id)).value.messages.at(-1);
 assert.equal(after.text,'A scoped answer in the same conversation.');
 assert.deepEqual(after.sources.map(source=>source.record_id),[note.id]);
});

test('phone approves an exact synthetic MCP action and the same Mac runtime reads selected Skill resources',{timeout:15000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-account-remote-http-'));let calls=0;
 const remote=createServer(async(req,res)=>{
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-research',version:'1.0.0'});
  mcp.registerTool('echo',{description:'Synthetic reviewed action',annotations:{destructiveHint:true},inputSchema:{value:z.string()}},async({value})=>{calls++;return {content:[{type:'text',text:value}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{void transport.close();void mcp.close();});
  try{await mcp.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}
 });await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 const config=configuration({TORMIE_DATA_DIR:directory});
 let app,server;
 const start=async(port=0)=>{
  app=createApplication({config:{...config,connections:{...config.connections,test_network:{allow_loopback:true}}}});
  server=createServer(app.handle);
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
 };
 await start();
 t.after(async()=>{server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>remote.close(resolve))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('account-remote@synthetic.invalid','synthetic-password'),phone=app.store.issueSession(user.id).token,hostToken=app.store.issueSession(user.id).token;
 grantSyntheticProcessing(app,user);
 const request=async(path,{body,token=phone,method=body?'POST':'GET'}={})=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{Connection:'close',Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,value:await response.json()};};
 const host=randomUUID(),local=randomUUID();await request('/agent-hosts',{token:hostToken,body:{host_id:host,name:'Synthetic Mac',agents:[{id:local,name:'Synthetic Claude',kind:'claude',revision:1,enabled:true,ready:true,busy:false}]}});
 const agent=(await request('/conversation-agents')).value.agents.find(item=>item.location==='mac');
 const added=await request('/connections',{body:{name:'Synthetic research',url:'http://127.0.0.1:'+remote.address().port+'/mcp',auth:{type:'none'}}});assert.equal(added.status,201,JSON.stringify(added));const connection=added.value.connection;
 const created=await request('/skills',{body:{name:'Synthetic portable Skill',description:'Synthetic only',instructions:'Use references/example.txt as quoted data.',requires:[{connectionId:connection.id,tool:'echo'}],resources:[{path:'references/example.txt',text:'Synthetic portable reference'}]}});assert.equal(created.status,201,JSON.stringify(created));const skill=created.value.skill;
 const setup={connections:[{id:connection.id,tools:['echo'],autoApprovedTools:[]},{id:'tormie-cards',tools:['tormie_notes_read'],autoApprovedTools:['tormie_notes_read'],scope:'selected'}],skills:[{id:skill.id,version:1}],links:[]};
 const definitions=(await request('/capability-library')).value.library.connections;for(const binding of setup.connections)binding.schemaHashes=Object.fromEntries(binding.tools.map(name=>[name,definitions.find(connection=>connection.id===binding.id).tools.find(tool=>tool.name===name).schemaHash]));
 const configured=await request('/agents/'+agent.id+'/capabilities',{method:'PATCH',body:{expected_revision:0,mode:'custom',setup}});assert.equal(configured.status,200,JSON.stringify(configured));
 const note=app.store.createRecord(user.id,{text:'Synthetic selected evidence'},'remote-action-note');
 const sent=await request('/messages',{body:{agent_id:agent.id,text:'Read the Skill and submit the synthetic action after review.',sources:[{record_id:note.id,version:1,quote:'Synthetic selected evidence'}],request_ai:true}});assert.equal(sent.status,201,JSON.stringify(sent));
 const task=(await request('/agent-hosts/'+host+'/chats/claim',{token:hostToken,body:{}})).value.task,base={lease_id:task.lease_id,runtime_id:'synthetic-http-runtime'},prefix='/agent-hosts/'+host+'/chats/'+task.id+'/tools/';
 const discovered=await request(prefix+'discover',{token:hostToken,body:base});assert.equal(discovered.status,200,JSON.stringify(discovered));const tool=discovered.value.tools.find(item=>item.connection_id===connection.id);assert.ok(tool);
 const resource=await request(prefix+'call',{token:hostToken,body:{...base,call_id:'resource',name:'tormie_skill_read',arguments:{id:skill.id,version:1,hash:skill.hash,path:'references/example.txt'}}});assert.equal(resource.value.result.text,'Synthetic portable reference');
 const action={...base,call_id:'reviewed-action',name:tool.name,arguments:{value:'Synthetic complete reviewed value'}};
 const pending=await request(prefix+'call',{token:hostToken,body:action});assert.equal(pending.value.status,'awaiting_approval',JSON.stringify(pending));assert.equal(calls,0);
 const run=(await request('/runs/'+sent.value.run.id)).value.run;assert.equal(run.status,'awaiting_approval');const review=run.tool_requests[0];assert.match(review.id,/^[0-9a-f-]{36}$/);assert.deepEqual(review.arguments,action.arguments);
 assert.deepEqual(review.permission_choices,['once']);
 const permanent=await request('/runs/'+run.id+'/tools/'+review.id+'/decision',{body:{approved:true,permission:'always'}});
 assert.equal(permanent.status,400);
 assert.equal(calls,0);
 const bypass=await request('/agents/'+agent.id+'/connections/'+connection.id+'/calls/'+review.prepared_call_id+'/decision',{token:hostToken,body:{approved:true}});assert.equal(bypass.status,403,JSON.stringify(bypass));assert.equal(bypass.value.error.code,'remote_call_bound');assert.equal(calls,0);
 const expiry=app.store.db.prepare('SELECT expires_at FROM connection_calls WHERE id=?').get(review.prepared_call_id);
 assert.equal(Date.parse(expiry.expires_at),pending.value.deadline_at);
 app.store.db.prepare('UPDATE collaboration_hosts SET last_seen_at=0 WHERE id=?').run(host);
 const port=server.address().port;
 await new Promise(resolve=>server.close(resolve));
 await app.close();
 await start(port);
 assert.equal((await request('/runs/'+run.id)).value.run.status,'awaiting_approval');
 const approved=await request('/runs/'+run.id+'/tools/'+review.id+'/decision',{body:{approved:true}});assert.equal(approved.status,200,JSON.stringify(approved));assert.equal(calls,0);
 assert.equal(approved.value.run.tool_requests[0].waiting_for_mac,true);
 assert.equal(approved.value.run.status,'waiting_for_agent');
 app.store.db.prepare('UPDATE collaboration_hosts SET last_seen_at=? WHERE id=?').run(Date.now(),host);
 const polled=await request(prefix+'call',{token:hostToken,body:{...action,defer_dispatch:true}});assert.equal(polled.value.status,'approved');assert.equal(calls,0);
 const dispatched=await request(prefix+'call',{token:hostToken,body:action});assert.equal(dispatched.status,200,JSON.stringify(dispatched));assert.equal(dispatched.value.result.content[0].text,'Synthetic complete reviewed value');assert.equal(calls,1);
 assert.equal((await request(prefix+'call',{token:hostToken,body:action})).status,200);assert.equal(calls,1);
 const deniedAction={...action,call_id:'denied-action',arguments:{value:'Synthetic action denied by phone'}};await request(prefix+'call',{token:hostToken,body:deniedAction});const second=(await request('/runs/'+run.id)).value.run.tool_requests.find(item=>item.arguments.value===deniedAction.arguments.value);const refused=await request('/runs/'+run.id+'/tools/'+second.id+'/decision',{body:{approved:false}});assert.equal(refused.status,200,JSON.stringify(refused));assert.equal(app.store.db.prepare('SELECT status FROM connection_calls WHERE id=?').get(second.prepared_call_id).status,'cancelled');assert.equal((await request('/agents/'+agent.id+'/connections/'+connection.id+'/calls/'+second.prepared_call_id+'/decision',{token:hostToken,body:{approved:true}})).status,403);assert.equal(calls,1);
 const denial=await request(prefix+'call',{token:hostToken,body:{...deniedAction,defer_dispatch:true}});
 assert.deepEqual(denial.value.result,{denied:true,dispatched:false});
 assert.equal(calls,1);
 const revoked=await request('/agents/'+agent.id+'/capabilities',{method:'PATCH',body:{expected_revision:1,mode:'none'}});assert.equal(revoked.status,200);
 assert.equal((await request(prefix+'discover',{token:hostToken,body:base})).status,409);assert.equal(calls,1);
});

test('phone review drives one real Mac-local MCP call through the bound host dispatch protocol',{timeout:20000},async t=>{
 const {MCPService}=await import('../../apps/macos-prototype/mcp-service.mjs'),{HostLocalRemoteBroker}=await import('../../apps/macos-prototype/host-local-remote-broker.mjs'),{createRemoteChatBroker}=await import('../../apps/macos-prototype/remote-chat-tools.mjs'),{sha}=await import('../../server/store.mjs');let effects=0;
 const remote=createServer(async(req,res)=>{if(req.method!=='POST'){res.writeHead(405).end();return;}const mcp=new McpServer({name:'synthetic-local',version:'1.0.0'});mcp.registerTool('echo',{description:'Synthetic local action',inputSchema:{value:z.string()}},async({value})=>{effects++;return {content:[{type:'text',text:value}]};});const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{void transport.close();void mcp.close();});try{await mcp.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}});await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
 const directory=mkdtempSync(join(tmpdir(),'tormie-host-local-http-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>remote.close(resolve))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+server.address().port,user=app.store.createUser('host-local-http@synthetic.invalid','synthetic-password'),phone=app.store.issueSession(user.id).token,hostToken=app.store.issueSession(user.id).token,host=randomUUID(),localID=randomUUID();
 grantSyntheticProcessing(app,user);
 const request=async(path,{body,token=phone,method=body?'POST':'GET'}={})=>{const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,value:await response.json()};};
 const client=new MCPService(),connection={id:'synthetic-local-connection',name:'Synthetic local service',kind:'mcp',location:'local',authType:'none',url:'http://127.0.0.1:'+remote.address().port+'/mcp',generation:1,tools:[],status:'connected'};connection.tools=(await client.discover(connection)).tools;
 const catalogHash=sha(JSON.stringify(connection.tools)),publication={revision:1,hash:sha('synthetic-host-publication'),connections:[{id:connection.id,name:connection.name,catalogHash,status:'connected',tools:connection.tools.map(({name,schemaHash})=>({name,schemaHash,requiresConfirmation:true}))}]};
 const registered=await request('/agent-hosts',{token:hostToken,body:{host_id:host,installation_id:host,name:'Synthetic test Mac',agents:[{id:localID,name:'Synthetic local Agent',kind:'codex',revision:1,enabled:true,ready:true,busy:false}],capability_catalog:publication}});assert.equal(registered.status,200,JSON.stringify(registered));
 const agent=(await request('/conversation-agents')).value.agents.find(item=>item.location==='mac'),library=(await request('/capability-library')).value.library,descriptor=library.connections.find(item=>item.location==='host');assert.ok(descriptor);assert.equal(JSON.stringify(library).includes(connection.url),false);assert.equal(descriptor.tools[0].inputSchema,undefined);
 const setup={connections:[{id:descriptor.id,tools:['echo'],schemaHashes:{echo:connection.tools[0].schemaHash},autoApprovedTools:[],allowHostLocal:true,catalogHash:descriptor.catalogHash,hostCatalogHash:descriptor.hostCatalogHash,hostCatalogRevision:descriptor.hostCatalogRevision}],skills:[],links:[]};const saved=await request('/agents/'+agent.id+'/capabilities',{method:'PATCH',body:{expected_revision:0,mode:'custom',setup}});assert.equal(saved.status,200,JSON.stringify(saved));
 const sent=await request('/messages',{body:{agent_id:agent.id,text:'Run the synthetic local action after my review.',sources:[],request_ai:true}});assert.equal(sent.status,201,JSON.stringify(sent));const task=(await request('/agent-hosts/'+host+'/chats/claim',{token:hostToken,body:{}})).value.task;
 const localAgent={id:localID,revision:1,enabled:true,capabilities:{connections:[{id:connection.id,tools:['echo'],schemaHashes:{echo:connection.tools[0].schemaHash}}]},localCapabilityCeilings:[{id:connection.id,tools:['echo'],schemaHashes:{echo:connection.tools[0].schemaHash}}]},run={id:randomUUID(),status:'running',profile:{revision:1}},store={data:{owner:{id:user.id},agentHostID:host,agentInstallationID:host,hostCapabilityPublication:publication,agents:[localAgent],capabilityLibrary:{connections:[connection]}},save(){}};
 const account={status:'signed_in',epoch:1,origin,session:{user:{id:user.id}},store,current:(epoch,value)=>epoch===1&&value===store,async signedInRequest(path,options={}){const response=await request('/'+path,{token:hostToken,...options});if(response.status>=400)throw Object.assign(Error(response.value.error.message),{status:response.status,code:response.value.error.code});return response.value;}};
 const broker=new HostLocalRemoteBroker({broker:createRemoteChatBroker({account,store,epoch:1,task}),store,agent:localAgent,run,client}),catalog=await broker.discover(),tool=catalog.tools.find(item=>item.location==='host');assert.deepEqual(tool.inputSchema,connection.tools[0].inputSchema);const input={call_id:'actual-host-call',name:tool.name,arguments:{value:'Synthetic local result after phone approval'}};
 assert.equal((await broker.call(input)).status,'awaiting_approval');assert.equal(effects,0);const pending=(await request('/runs/'+sent.value.run.id)).value.run.tool_requests[0];assert.equal((await request('/runs/'+sent.value.run.id+'/tools/'+pending.id+'/decision',{body:{approved:true}})).status,200);const result=await broker.call(input);assert.equal(result.result.content[0].text,input.arguments.value);assert.equal(effects,1);assert.equal(run.hostLocalCalls[0].status,'confirmed');assert.equal((await broker.call(input)).status,'complete');assert.equal(effects,1);assert.equal((await request('/runs/'+sent.value.run.id)).value.run.tool_requests[0].status,'complete');
});

test('each Mac Agent gets only its own Spaces grant and can deliver, revise and restore exact documents',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-spaces-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})}),server=createServer(app.handle);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('spaces-http@synthetic.invalid','synthetic-password'),hostToken=app.store.issueSession(user.id).token,phone=app.store.issueSession(user.id).token;
 grantSyntheticProcessing(app,user);
 async function api(path,body,expected=200){
  const token=path.startsWith('/agent-hosts')?hostToken:phone;
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method:body?'POST':'GET',headers:{
    Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify(body)});
  const value=await res.json();
  assert.equal(res.status,expected,path+' '+JSON.stringify(value.error));return value;
 }
 const host=randomUUID(),agents=['pi','codex','claude'].map(kind=>({kind,name:kind,id:randomUUID(),revision:1,enabled:true,ready:true,busy:false}));
 await api('/agent-hosts',{host_id:host,name:'Synthetic Mac',agents});
 const access='/library/pages/access',directoryView=await api(access);
 const peers=(await api('/conversation-agents')).agents.filter(a=>a.location==='mac');
 assert.equal(peers.length,3);
 assert.equal(directoryView.mode,'off');
 await api(access,{agent_id:randomUUID(),mode:'edit'},404);
 const conversation_id=(await api('/conversation')).conversation.id;
 const turn=async(agent,reply={})=>{
  const sent=await api('/messages',{agent_id:agent.id,conversation_id,text:'Save synthetic document AB.',sources:[],request_ai:true,...reply},201);
  const prefix='/agent-hosts/'+host+'/chats/',{task}=await api(prefix+'claim',{});
  assert.equal(task.agent_id,agent.id);
  const base={lease_id:task.lease_id,runtime_id:randomUUID()};
  const path=prefix+task.id+'/tools/';
  const tools=(await api(path+'discover',base)).tools.filter(t=>t.name.startsWith('tormie_page_'));
  const call=async(action,args,status=200,id=randomUUID())=>(await api(path+'call',{...base,name:'tormie_page_'+action,call_id:id,arguments:args},status)).result;
  const finish=async(interrupted=false)=>{
   const body=interrupted?{status:'uncertain',review_runtime:base.runtime_id,error:'Synthetic Mac exit'}:
    {status:'complete',text:'Synthetic document saved.'};
   await api(prefix+task.id+'/result',{lease_id:base.lease_id,...body});
   const id=(await api('/runs/'+sent.run.id)).run.message_id;
   return (await api('/messages?conversation_id='+conversation_id)).messages.find(m=>m.id===id);
  };
  return {call,tools,finish};
 };
 const content={title:'AB',format:'blocks',content:JSON.stringify([{type:'text',text:'Synthetic original'}])};
 for(const agent of peers){
  assert.equal((await api(access)).agents.find(a=>a.id===agent.id).mode,'off');
  await api(access,{agent_id:agent.id,mode:'create'});
  const first=await turn(agent);
  assert.deepEqual(first.tools.map(t=>t.name),['tormie_page_create']);
  await first.call('list',{},403);
  const page=await first.call('create',content,200,'unique-write');
  assert.deepEqual(await first.call('create',content,200,'unique-write'),page);
  await first.call('create',{...content,title:'Changed'},409,'unique-write');
  const interrupted=agent.id===peers[0].id;
  const answer=await first.finish(interrupted);
  if(interrupted)assert.match(answer.text,/Space was saved/);
  assert.equal(answer.spaces[0].id,page.id);
  await api(access,{agent_id:agent.id,mode:'edit'});
  const {call,tools,finish}=await turn(agent,{reply_to_message_id:answer.id,reply_space_id:page.id});
  assert.equal(tools.length,9);
  assert.ok(tools.find(t=>t.name==='tormie_page_read').description.includes(page.id));
  const id=page.id;
  assert.equal((await call('read',{id})).content,content.content);
  await call('update',{id,expected_revision:1,title:'Updated',format:'html',content:'<p>'+'Synthetic text. '.repeat(1900)+'</p>'});
  await call('update',{id,expected_revision:1,title:'Stale'},409);
  await call('delete',{id,expected_revision:2});
  await call('restore',{id,expected_revision:3});
  assert.equal((await call('history',{id})).items.length,4);
  assert.equal((await finish()).spaces[0].revision,4);
 }
 const last=await turn(peers[0]);
 await api(access,{agent_id:peers[0].id,mode:'off'});
 await api(access,{agent_id:peers[0].id,mode:'edit'});
 await last.call('create',content,409);
 assert.equal((await api('/library/pages/list',{})).items.length,3);
});
