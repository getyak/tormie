import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { OAuthBroker } from '../../server/oauth.mjs';
import { createConnectionRoutes } from '../../server/connections.mjs';
import { CapabilityLibrary } from '../../server/capability-library.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { ConversationTools } from '../../server/conversation-tools.mjs';

async function fixture(t) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-nango-'));
 const store=new Store(directory),agents=new AgentModule(store);
 const user=store.createUser('nango-owner@example.test','synthetic-password').id;
 const peer=store.createUser('nango-peer@example.test','synthetic-password').id;
 const token=store.issueSession(user).token,peerToken=store.issueSession(peer).token;
 const state={sessions:[],connections:[],calls:0,credentialReads:0,metadataReads:0,targetRequests:0,deletes:0,cancels:0,cleanupFails:false};
 const remote=createServer(async(req,res)=>{
  assert.equal(req.headers.authorization,'Bearer synthetic-oauth-access-token');state.targetRequests++;
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-nango-remote',version:'1.0.0'});
  if(state.notionTools)for(const name of state.notionTools){
   mcp.registerTool(name,{inputSchema:{id:z.string().optional()},annotations:{readOnlyHint:!name.includes('update'),destructiveHint:name.includes('delete')}},
    async()=>({content:[{type:'text',text:'Synthetic page'}]}));
  }
  mcp.registerTool('echo',{description:'Return a synthetic value',inputSchema:{value:z.string()}},async({value})=>{state.calls++;return {content:[{type:'text',text:state.reflect?'synthetic-oauth-access-token':value}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});
  await mcp.connect(transport);await transport.handleRequest(req,res);
 });
 await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 const remoteOrigin=`http://127.0.0.1:${remote.address().port}`;
 const endpoint='https://remote.synthetic.test/mcp';
 const brokerFetch=async(url,init={})=>{
  const target=new URL(url);
  if(target.origin==='https://remote.synthetic.test')return fetch(remoteOrigin+target.pathname,init);
  if(target.origin==='https://mcp.notion.com'){
   if(target.pathname.startsWith('/.well-known/oauth-protected-resource'))return Response.json({
    resource:target.origin+'/mcp',authorization_servers:[target.origin],
   });
   if(target.pathname.startsWith('/.well-known/oauth-authorization-server'))return Response.json({
    issuer:target.origin,authorization_endpoint:target.origin+'/authorize',token_endpoint:target.origin+'/token',
    registration_endpoint:target.origin+'/register',response_types_supported:['code'],
    grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],
    token_endpoint_auth_methods_supported:['none'],
   });
   if(target.pathname==='/register')return Response.json({
    client_id:'synthetic-direct-client',redirect_uris:['https://tormie.example.test/api/v1/connections/oauth/callback'],
   },{status:201});
   if(target.pathname==='/token'){
    const form=new URLSearchParams(init.body);
    assert.equal(form.get('code'),'synthetic-code');
    assert.ok(form.get('code_verifier'));
    return Response.json({access_token:'synthetic-oauth-access-token',token_type:'Bearer',expires_in:3600});
   }
   if(target.pathname==='/mcp'&&new Headers(init.headers).has('authorization'))return fetch(remoteOrigin+'/mcp',init);
   if(target.pathname==='/mcp')return new Response(null,{status:401,headers:{
    'WWW-Authenticate':'Bearer resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource"',
   }});
   throw Error('Unexpected direct OAuth test endpoint');
  }
  if(target.origin!=='https://nango.example.test')throw Error('Unexpected synthetic endpoint');
  if(target.pathname==='/connect/sessions'){
   const body=JSON.parse(init.body);state.sessions.push(body);
   if(state.interruptSetup){
    store.db.prepare("UPDATE agent_connections SET generation=generation+1,status='unavailable' WHERE status='connecting'").run();
    return new Response(null,{status:502});
   }
   if(state.sessionUnavailable)return new Response(null,{status:502});
   return Response.json({data:{token:'synthetic-connect-session-token',connect_link:'https://connect.nango.example.test/?session_token=synthetic-connect-session-token',expires_at:new Date(Date.now()+600000).toISOString()}},{status:201});
  }
  if(target.pathname==='/connections'){
   state.metadataReads++;if(state.onMetadataRead)await state.onMetadataRead(init.signal);
   const tags=[...target.searchParams].filter(([key])=>key.startsWith('tags[')).map(([key,value])=>[key.slice(5,-1),value]);
   return Response.json({connections:state.connections.filter(row=>tags.every(([key,value])=>row.tags[key]===value))});
  }
  if(target.pathname==='/connections/synthetic-broker-connection'&&init.method!=='DELETE'){
   state.credentialReads++;if(state.onCredentialRead){const check=state.onCredentialRead;delete state.onCredentialRead;await check();}
   if(state.credentialStatus)return new Response(null,{status:state.credentialStatus});
   return Response.json({...state.connections[0],credentials:{type:'OAUTH2',access_token:'synthetic-oauth-access-token'}});
  }
  if(target.pathname==='/connect/session'){
   state.cancels++;if(state.cleanupFails)throw Error('synthetic offline');return new Response(null,{status:204});
  }
  if(target.pathname.startsWith('/connections/')){
   state.deletes++;if(state.cleanupFails)throw Error('synthetic offline');state.connections=state.connections.filter(c=>!target.pathname.endsWith('/'+c.connection_id));return Response.json({success:true});
  }
  throw Error('Unexpected synthetic broker path');
 };
 const config={directory,nango:{base_url:'https://nango.example.test',connect_origin:'https://connect.nango.example.test',key:'synthetic-nango-service-key',provider:'tormie-mcp-generic',namespace:'tormie'},connections:{timeout_ms:2000,test_network:{allow_loopback:true,lookup:async()=>[{address:'127.0.0.1',family:4}]}}};
 let routes=createConnectionRoutes({store,agents,config,fetchImpl:brokerFetch});
 const origin='https://tormie.example.test';
 let sequence=0;
 async function request(method,path,body,credential=token,key,cookie,options={}){
  const session=store.authenticate(credential),url=new URL(path,origin);let result;
  const request={headers:{origin,cookie,'idempotency-key':key||'nango-test-'+(++sequence)}};
  const response={setHeader(name,value){if(name==='Set-Cookie')state.cookie=value.split(';')[0];},writeHead(status,headers){result={status,headers};return this;},end(body){if(body)result.text=body;return this;}};
  try{
   const handled=await routes.handle(request,response,{...options,path:url.pathname,method,session,origin,url,json:(_r,status,body)=>{result={status,body};},data:async()=>body,key:r=>r.headers['idempotency-key']});
   return handled?result:{status:404};
  }catch(error){return {status:error.status||500,body:{error:{code:error.code||'internal',message:error.message}}};}
 }
 function authorize(overrides={}){
  const session=state.sessions.at(-1);
  state.connections.push({connection_id:'synthetic-broker-connection',provider:'mcp-generic',provider_config_key:'tormie-mcp-generic',tags:{...session.tags,...overrides},connection_config:{mcp_server_url:endpoint}});
 }
 t.after(async()=>{await routes.close?.();remote.closeAllConnections();await new Promise(r=>remote.close(r));store.close();rmSync(directory,{recursive:true,force:true});});
 return {store,agents,user,peer,token,peerToken,get routes(){return routes;},async restart(){await routes.close();routes=createConnectionRoutes({store,agents,config,fetchImpl:brokerFetch});},request,endpoint,state,authorize};
}

test('Nango connection waits for bound consent then discovers and executes through the broker',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 assert.equal(added.status,201);
 assert.equal(added.body.connection.status,'authorization_required');
 assert.equal(f.state.sessions.length,1);
 assert.match(added.body.authorization_url,/^https:\/\/tormie\.example\.test\/api\/v1\/connections\/oauth\/start\?/);
 assert.equal(JSON.stringify(added.body).includes('synthetic-connect-session-token'),false);
 const id=added.body.connection.id;
 const pending=await f.request('GET','/connections');
 assert.equal(pending.body.connections[0].status,'authorization_required');
 assert.equal(f.state.sessions.length,1);
 f.authorize();
 const connected=await f.request('POST',`/connections/${id}/connect`,{});
 assert.equal(connected.status,200);
 assert.equal(connected.body.connection.status,'connected',JSON.stringify(connected.body));
 assert.equal(connected.body.connection.authorization_provider,'nango');
 assert.deepEqual(connected.body.connection.grants,[]);
 const grant=await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[],expected_generation:connected.body.connection.generation});
 assert.equal(grant.status,200);
 const prepared=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'echo',arguments:{value:'synthetic-nango-proof'}});
 assert.equal(prepared.status,201);
 const decided=await f.request('POST',`/agents/tormie/connections/${id}/calls/${prepared.body.call.id}/decision`,{approved:true});
 assert.equal(decided.status,200);
 assert.equal(decided.body.call.status,'complete');
 assert.equal(f.state.calls,1);
 assert.ok(f.state.credentialReads>=3);
 assert.equal((await f.request('GET','/connections',undefined,f.peerToken)).body.connections.length,0);
});

test('a fresh official preset can start direct OAuth while Nango is down',async t=>{
 const f=await fixture(t);
 f.state.sessionUnavailable=true;
 const added=await f.request('POST','/connections',{preset_id:'notion'});
 assert.equal(added.status,201);
 assert.equal(added.body.connection.status,'authorization_required');
 assert.equal(added.body.connection.authorization_provider,undefined);
 assert.deepEqual(added.body.connection.grants,[]);
 assert.ok(added.body.authorization_url);
 const handoff=new URL(added.body.authorization_url);
 const redirect=await f.request('GET',handoff.pathname.slice('/api/v1'.length)+handoff.search);
 assert.equal(redirect.status,302);
 assert.equal(new URL(redirect.headers.Location).origin,'https://mcp.notion.com');

 const custom=await f.request('POST','/connections',{name:'Custom OAuth',url:f.endpoint,auth:{type:'oauth'}});
 assert.equal(custom.body.error.code,'nango_unavailable');
});

test('interrupted Notion setup retries on the same connection through direct OAuth and a reviewed call',async t=>{
 const f=await fixture(t);
 // Reproduce a restart after insertion, before the broker returned a session.
 f.state.interruptSetup=true;
 await f.request('POST','/connections',{preset_id:'notion'});
 f.state.interruptSetup=false;
 await f.restart();
 const library=notionLibrary(f);
 const [interrupted]=(await f.request('GET','/connections')).body.connections;
 assert.equal(interrupted.status,'unavailable');
 const id=interrupted.id;
 const original=f.state.sessions.length;
 f.state.sessionUnavailable=true;
 const retry=await f.request('POST',`/connections/${id}/connect`,{});
 assert.equal(retry.status,200);
 assert.equal(retry.body.connection.authorization_provider,undefined);
 assert.equal(retry.body.connection.id,id);
 assert.deepEqual(retry.body.connection.grants,[]);
 const handoff=new URL(retry.body.authorization_url);
 const redirect=await f.request('GET',handoff.pathname.slice('/api/v1'.length)+handoff.search);
 const target=new URL(redirect.headers.Location);
 assert.equal(target.origin,'https://mcp.notion.com');
 assert.equal(target.searchParams.get('code_challenge_method'),'S256');
 const callback='/connections/oauth/callback?code=synthetic-code&state='+target.searchParams.get('state');
 const cookie=f.state.cookie;
 const done=await f.request('GET',callback,undefined,f.token,undefined,cookie);
 assert.match(done.text,/Connection ready/);
 assert.equal((await f.request('GET',callback,undefined,f.token,undefined,cookie)).status,400);
 const rows=(await f.request('GET','/connections')).body.connections;
 assert.equal(rows.length,1);
 assert.equal(rows[0].status,'connected');
 assert.deepEqual(rows[0].grants.map(g=>g.agent_id),['tormie']);
 assert.equal(library.resolve(f.user,'tormie').connections.find(c=>c.id===id).tools.length,rows[0].tools.length);
 assert.equal(f.state.credentialReads,0);
 assert.equal(f.state.sessions.length,original+1);
 const path=`/agents/tormie/connections/${id}`;
 const policy=await f.request('PUT',path+'/policy',{enabled:true,tools:['echo'],auto_approved_tools:[],expected_generation:rows[0].generation});
 assert.equal(policy.status,200);
 const prepared=await f.request('POST',path+'/calls',{name:'echo',arguments:{value:'synthetic proof'}});
 assert.equal(f.state.calls,0);
 const decision=await f.request('POST',path+'/calls/'+prepared.body.call.id+'/decision',{approved:true});
 assert.equal(decision.body.call.status,'complete');
 assert.equal(f.state.calls,1);
});

function notionLibrary(f){
 const {store,agents}=f;
 f.state.notionTools=['notion-search','notion-fetch','notion-list-pages','notion-update-page','notion-delete-pages','notion-get-users'];
 return new CapabilityLibrary({store,agents,connections:f.routes,cardTools:new CardToolRoutes({store,agents}),conversationTools:new ConversationTools(store,agents)});
}

async function finishNotion(f,options={}){
 f.state.sessionUnavailable=true;
 const added=await f.request('POST','/connections',{preset_id:'notion'},f.token,undefined,undefined,options);
 const start=new URL(added.body.authorization_url);
 const redirect=await f.request('GET',start.pathname.slice('/api/v1'.length)+start.search);
 const state=new URL(redirect.headers.Location).searchParams.get('state');
 const done=await f.request('GET','/connections/oauth/callback?code=synthetic-code&state='+state,undefined,f.token,undefined,f.state.cookie);
 assert.match(done.text,/Connection ready/);
 return (await f.request('GET','/connections')).body.connections.find(c=>c.id===added.body.connection.id);
}

test('Notion offers all discovered tools to Tormie with only ordinary page reads automatic',async t=>{
 const f=await fixture(t),library=notionLibrary(f);
 const other=f.agents.create(f.user,{name:'Other'},'other');
 const c=await finishNotion(f);
 const selected=library.resolve(f.user,'tormie').connections.find(item=>item.id===c.id);
 assert.deepEqual(selected.tools.map(t=>t.name).sort(),c.tools.map(t=>t.name).sort());
 assert.deepEqual(selected.autoApprovedTools.slice().sort(),['notion-fetch','notion-list-pages','notion-search']);
 assert.equal(library.resolve(f.user,other.id).connections.some(x=>x.id===c.id),false);
 const policy=(name,args)=>f.routes.toolPolicy(f.user,'tormie',c.id,name,args);
 for(const name of ['notion-update-page','notion-delete-pages','notion-get-users','echo']){
  assert.equal(policy(name,{}).enabled,true);
  assert.equal(policy(name,{}).auto_approved,false);
 }
 assert.equal(policy('notion-search',{query:'demo'}).auto_approved,true);
 assert.equal(policy('notion-fetch',{id:'synthetic'}).auto_approved,true);
 assert.equal(policy('notion-search',{query_type:'user'}).auto_approved,false);
 const calls=`/agents/tormie/connections/${c.id}/calls`;
 const read=await f.request('POST',calls,{name:'notion-fetch',arguments:{id:'synthetic'}});
 const result=await f.request('POST',calls+'/'+read.body.call.id+'/decision',{approved:true,automatic:true});
 assert.equal(result.body.call.status,'complete');
 assert.equal(result.body.result.content[0].text,'Synthetic page');
 const sensitive=await f.request('POST',calls,{name:'notion-fetch',arguments:{id:'synthetic',include_transcript:true}});
 const pending=calls+'/'+sensitive.body.call.id;
 const blocked=await f.request('POST',pending+'/decision',{approved:true,automatic:true});
 assert.equal(blocked.body.error.code,'connection_approval_required');
 assert.equal((await f.request('GET',pending)).body.call.status,'prepared');
 for(const key of ['include_file_urls','include_transcript','include_discussions','unknown']){
  const args={id:'synthetic',[key]:true};
  assert.equal(policy('notion-fetch',args).auto_approved,false);
  await assert.rejects(f.routes.invokeTool({user:f.user,agent:'tormie',connection_id:c.id,name:'notion-fetch',arguments:args,session_hash:f.store.authenticate(f.token).hash,require_auto_approved:true}),{code:'connection_approval_required'});
 }
 const manual=await f.request('PUT',`/agents/tormie/connections/${c.id}/policy`,{enabled:true,tools:['notion-search'],auto_approved_tools:[]});
 assert.equal(manual.status,200);
 f.state.notionTools.push('notion-new');
 const refreshed=await f.request('POST',`/connections/${c.id}/connect`,{});
 assert.deepEqual(refreshed.body.connection.grants[0].tools,['notion-search']);
 assert.equal(policy('notion-search',{}).auto_approved,false);
 assert.equal(policy('notion-new',{}).enabled,false);
});

for(const mode of ['none','workspace'])test('Notion connection respects '+mode+' setup',async t=>{
 const f=await fixture(t),library=notionLibrary(f);
 library.saveAgent(f.user,'tormie',{expected_revision:0,expected_workspace_revision:0,mode});
 const c=await finishNotion(f);
 assert.deepEqual(c.grants,[]);
 assert.equal(library.rawAgent(f.user,'tormie').mode,mode);
});

test('Notion setup proposal for Tormie applies the default page reads',async t=>{
 const f=await fixture(t),library=notionLibrary(f);
 const c=await finishNotion(f,{setup_agent:'tormie'});
 assert.deepEqual(c.grants.map(g=>g.agent_id),['tormie']);
 assert.deepEqual([...c.grants[0].auto_approved_tools].sort(),['notion-fetch','notion-list-pages','notion-search']);
 assert.equal(library.rawAgent(f.user,'tormie').mode,'custom');
});

test('Notion setup proposal for another Agent does not grant Tormie',async t=>{
 const f=await fixture(t),library=notionLibrary(f);
 const c=await finishNotion(f,{setup_agent:'other-agent'});
 assert.deepEqual(c.grants,[]);
 assert.equal(library.rawAgent(f.user,'tormie').mode,'custom');
});

test('an existing official Nango session retains its authorization path',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{preset_id:'notion'});
 assert.equal(added.body.connection.authorization_provider,'nango');
 f.state.sessionUnavailable=true;
 const retry=await f.request('POST',`/connections/${added.body.connection.id}/connect`,{});
 assert.equal(retry.body.connection.authorization_provider,'nango');
 assert.equal(retry.body.authorization_url,added.body.authorization_url);
 assert.equal(f.state.sessions.length,1);
});

test('Nango metadata from another account cannot connect or enable a tool',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 f.authorize({user_id:f.peer});
 const result=await f.request('POST',`/connections/${added.body.connection.id}/connect`,{});
 assert.notEqual(result.body?.connection?.status,'connected');
 assert.equal(f.state.credentialReads,0);
 assert.equal(f.state.calls,0);
});

test('disconnect keeps encrypted cleanup intent and removes a late OAuth grant after restart',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 const id=added.body.connection.id;
 f.state.cleanupFails=true;
 const deleted=await f.request('DELETE',`/connections/${id}`);
 assert.equal(deleted.status,200);
 assert.equal(deleted.body.connection.status,'disconnected');
 assert.equal(deleted.body.connection.broker_cleanup_pending,true);
 const saved=f.store.db.prepare('SELECT credentials FROM agent_connections WHERE id=?').get(id);
 assert.equal(saved.credentials,null);
 f.authorize();f.state.cleanupFails=false;await f.restart();
 await f.routes.reconcileBrokerCleanup();
 assert.equal(f.state.connections.length,0);
 assert.ok(f.state.deletes>=1);
 assert.equal((await f.request('GET','/connections')).body.connections[0].status,'disconnected');
});

async function connected(f) {
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 f.authorize();
 const ready=await f.request('POST',`/connections/${added.body.connection.id}/connect`,{});
 assert.equal(ready.body.connection.status,'connected');
 const id=ready.body.connection.id;
 const policy=await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:['echo'],expected_generation:ready.body.connection.generation});
 assert.equal(policy.status,200);
 return id;
}

test('transient Nango access tokens are scrubbed when a tool reflects them',async t=>{
 const f=await fixture(t),id=await connected(f);f.state.reflect=true;
 const result=await f.routes.invokeTool({user:f.user,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'synthetic'},key:'reflection-check',session_hash:f.store.authenticate(f.token).hash,origin:'https://tormie.example.test',require_auto_approved:true});
 assert.equal(f.state.calls,1);
 assert.equal(JSON.stringify(result).includes('synthetic-oauth-access-token'),false);
 assert.match(JSON.stringify(result),/redacted/);
 const encrypted=f.store.db.prepare('SELECT credentials FROM agent_connections WHERE id=?').get(id).credentials;
 assert.equal(encrypted.includes('synthetic-oauth-access-token'),false);
});

for(const revoke of ['session','connection','grant'])test(`revoking ${revoke} while Nango reads credentials prevents the target request`,async t=>{
 const f=await fixture(t),id=await connected(f),session=f.store.authenticate(f.token);
 const requests=f.state.targetRequests;
 f.state.onCredentialRead=async()=>{
  if(revoke==='session')f.store.revoke(f.token);
  if(revoke==='connection')await f.request('DELETE',`/connections/${id}`);
  if(revoke==='grant')await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:false,tools:['echo'],auto_approved_tools:[]});
 };
 await assert.rejects(()=>f.routes.invokeTool({user:f.user,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'must-not-run'},key:'revoke-check',session_hash:session.hash,origin:'https://tormie.example.test',require_auto_approved:true}));
 assert.equal(f.state.targetRequests,requests);
 assert.equal(f.state.calls,0);
});

test('a revoked pending initiator is swept without reopening its authorization in another sign-in',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 const id=added.body.connection.id;
 f.store.revoke(f.token);await f.routes.reconcileBrokerCleanup();
 f.authorize();await f.routes.reconcileBrokerCleanup();
 assert.equal(f.state.connections.length,0);
 const newToken=f.store.issueSession(f.user).token;
 const listed=await f.request('GET','/connections',undefined,newToken);
 assert.equal(listed.body.connections[0].status,'authorization_required');
 assert.equal(f.state.sessions.length,1);
 const retry=await f.request('POST',`/connections/${id}/connect`,{},newToken);
 assert.equal(retry.status,200);
 assert.equal(f.state.sessions.length,2);
 assert.equal(f.state.calls,0);
});

test('account erasure preserves only encrypted broker cleanup and removes multiple late grants after restart',async t=>{
 const f=await fixture(t);
 await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 new OAuthBroker({store:f.store,config:{}});
 const privacy=new AccountPrivacy({store:f.store,config:{ai:{},voice:{}}});
 privacy.erase(f.user);
 assert.equal(f.store.db.prepare('SELECT 1 FROM users WHERE id=?').get(f.user),undefined);
 const tombstone=f.store.db.prepare('SELECT payload FROM nango_connection_cleanup').get();
 assert.ok(tombstone);
 assert.equal(tombstone.payload.includes('synthetic-connect-session-token'),false);
 assert.equal(tombstone.payload.includes(f.user),false);
 f.authorize();f.state.connections.push({...f.state.connections[0],connection_id:'synthetic-second-late-grant'});
 await f.restart();await f.routes.reconcileBrokerCleanup();
 assert.equal(f.state.connections.length,0);
 assert.equal(f.state.deletes,2);
});

test('explicit reconnect replaces a rejected Nango authorization without reusing the invalid credential',async t=>{
 const f=await fixture(t),id=await connected(f);
 f.state.credentialStatus=401;
 const failed=await f.request('POST',`/connections/${id}/connect`,{});
 assert.equal(failed.status,200);
 assert.equal(failed.body.connection.status,'unavailable');
 const retry=await f.request('POST',`/connections/${id}/connect`,{});
 assert.equal(retry.status,200);
 assert.equal(retry.body.connection.status,'authorization_required');
 assert.match(retry.body.authorization_url,/\/connections\/oauth\/start\?/);
 assert.equal(f.state.sessions.length,2);
 assert.equal(f.state.calls,0);
});

for(const erase of [false,true])test(`cleanup removes an exact-bound auth-error connection after ${erase?'account erasure':'disconnect'}`,async t=>{
 const f=await fixture(t),id=await connected(f);
 f.state.connections[0].errors=[{type:'auth',log_id:'synthetic-expired-grant'}];
 if(erase){new OAuthBroker({store:f.store,config:{}});new AccountPrivacy({store:f.store,config:{ai:{},voice:{}}}).erase(f.user);}
 else assert.equal((await f.request('DELETE',`/connections/${id}`)).status,200);
 await f.routes.reconcileBrokerCleanup();
 assert.equal(f.state.connections.length,0);
 assert.equal(f.state.deletes,1);
 assert.equal(f.state.calls,0);
});

test('connection lists return cached state while one background poll runs and explicit connect waits for it',async t=>{
 const f=await fixture(t);
 const added=await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 const id=added.body.connection.id;
 const gate=Promise.withResolvers(),started=Promise.withResolvers();
 f.state.onMetadataRead=async()=>{started.resolve();await gate.promise;};
 try{
  let listed;
  const listing=f.request('GET','/connections').then(result=>{listed=result;return result;});
  await started.promise;await new Promise(setImmediate);
  assert.equal(listed?.status,200,'Cached catalog must finish before Nango replies.');
  assert.equal(listed.body.connections[0].status,'authorization_required');
  const again=await f.request('GET','/connections');
  assert.equal(again.status,200);assert.equal(f.state.metadataReads,1,'Repeated reads share one background check.');
  assert.equal(f.state.sessions.length,1,'Reading the catalog cannot create another authorization.');
  let explicitFinished=false;
  const explicit=f.request('POST',`/connections/${id}/connect`,{}).then(result=>{explicitFinished=true;return result;});
  await new Promise(setImmediate);assert.equal(explicitFinished,false,'Explicit connect waits instead of failing busy.');
  f.authorize();delete f.state.onMetadataRead;gate.resolve();
  const connected=await explicit;await listing;
  assert.equal(connected.status,200);assert.equal(connected.body.connection.status,'connected');
  assert.equal(f.state.sessions.length,1);
 }finally{gate.resolve();delete f.state.onMetadataRead;}
});

test('closing connection routes cancels their pending background broker read',async t=>{
 const f=await fixture(t);
 await f.request('POST','/connections',{name:'Synthetic broker',url:f.endpoint,auth:{type:'oauth'}});
 const gate=Promise.withResolvers(),started=Promise.withResolvers();let brokerSignal;
 f.state.onMetadataRead=async signal=>{brokerSignal=signal;started.resolve();await gate.promise;};
 try{
  const listing=f.request('GET','/connections');await started.promise;
  await f.routes.close();assert.equal(brokerSignal.aborted,true,'Close must cancel the owned Nango read.');
  gate.resolve();await listing;
  assert.equal(f.state.credentialReads,0);assert.equal(f.state.calls,0);
 }finally{gate.resolve();delete f.state.onMetadataRead;}
});
