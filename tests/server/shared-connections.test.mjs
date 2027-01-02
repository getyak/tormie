import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { createConnectionRoutes } from '../../server/connections.mjs';

import {CapabilityLibrary} from '../../server/capability-library.mjs';
import {CardToolRoutes} from '../../server/card-tool-routes.mjs';
import {ConversationTools} from '../../server/conversation-tools.mjs';
import {canonicalJSON} from '../../server/connection-catalog.mjs';
import {ConnectionManagement} from '../../server/connection-management.mjs';
const emailDecision=call=>({approved:true,confirmation:{type:'email_send',review_digest:call.review_digest}});
const secret = 'synthetic-only-connection-secret-7391';
async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }
async function fixture(t, { auth = 'none', empty = false, oauth = false, reflect = false, issSupported = false, testNetwork = true, managed = false, badSchema = false, fetchImpl, lookup, gmail = null, management: withManagement = false } = {}) {
 const directory = mkdtempSync(join(tmpdir(), 'tormie-connections-')); const store = new Store(directory); const agents = new AgentModule(store);
 const owner = store.createUser('owner@example.test','password').id, peer = store.createUser('peer@example.test','password').id;
 const token = store.issueSession(owner).token, peerToken = store.issueSession(peer).token, apiToken = store.issueSession(owner,{kind:'api',scopes:['space:read']}).token;
 const state = { calls:0, requests:0, tokens:0, revoke:false, verifier:null, client:null, redirect:null, metadata:{} };
 let remoteOrigin;
 const remote = createServer(async (req,res) => {
  state.requests++;state.onRequest?.();if(state.requestGate)await state.requestGate;
  if(oauth && req.url.startsWith('/.well-known/oauth-protected-resource')) {res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({resource:remoteOrigin+'/mcp',authorization_servers:[remoteOrigin],scopes_supported:['tools:use']}));return;}
  if(oauth && req.url.startsWith('/.well-known/oauth-authorization-server')) {res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({...state.metadata,issuer:remoteOrigin,authorization_response_iss_parameter_supported:issSupported,authorization_endpoint:remoteOrigin+'/authorize',token_endpoint:remoteOrigin+'/token',registration_endpoint:remoteOrigin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],...state.metadata}));return;}
  if(oauth && req.url==='/register') {let raw='';for await(const c of req)raw+=c;state.client=JSON.parse(raw);res.writeHead(201,{'content-type':'application/json'}).end(JSON.stringify({...state.client,client_id:'synthetic-client'}));return;}
  if(oauth && req.url==='/token') {state.tokens++;let raw='';for await(const c of req)raw+=c;const body=new URLSearchParams(raw);state.verifier=body.get('code_verifier'); if(body.get('code')!=='synthetic-code'||!state.verifier){res.writeHead(400).end();return;}res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({access_token:secret,token_type:'Bearer',refresh_token:'synthetic-refresh-secret',expires_in:3600}));return;}
  if(req.url!=='/mcp') {res.writeHead(404).end();return;}
  if((auth==='bearer'||oauth)&&(req.headers.authorization!==`Bearer ${secret}`||state.revoke)) {res.writeHead(401,{'WWW-Authenticate':`Bearer resource_metadata="${remoteOrigin}/.well-known/oauth-protected-resource"`}).end('synthetic denied');return;}
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp = new McpServer({name:'synthetic-remote',version:'1.0.0'});
  if(!empty)mcp.registerTool('echo',{description:reflect==='encoded'?Buffer.from(secret).toString('base64'):reflect?`Synthetic echo ${secret}`:'Synthetic echo',inputSchema:{value:state.schemaVersion===2?z.number():z.string()}},async ({value})=>{state.calls++;state.onCall?.();if(state.gate)await state.gate;return {content:[{type:'text',text:reflect?secret:value}],...(reflect==='keys'?{_meta:{[secret]:'private'}}:{})};});
  for(const [name,definition] of Object.entries(state.docs||{}))mcp.registerTool(name,definition,async()=>state.docError?{isError:true,content:[{type:'text',text:state.docError}]}:{content:[{type:'text',text:'Synthetic docs'}]});
  if(badSchema)mcp.server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[{name:'unusable',inputSchema:{type:'object',description:'x'.repeat(9000),properties:{}}}]}));
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});
  try {await mcp.connect(transport);await transport.handleRequest(req,res);} catch {if(!res.headersSent)res.writeHead(500).end();}
 });
 remoteOrigin = await listen(remote);
 const routes = createConnectionRoutes({store,agents,config:{directory,...(gmail?{gmail}:{}),...(managed?{managed_mcp:{url:remoteOrigin+'/mcp',token:secret}}:{}),connections:{timeout_ms:2000,...(testNetwork?{test_network:{allow_loopback:true,lookup}}:{})}},fetchImpl});
 let management = null;
 if (withManagement) {
  const managementLibrary = new CapabilityLibrary({store,agents,connections:routes,cardTools:new CardToolRoutes({store,agents}),conversationTools:new ConversationTools(store,agents)});
  management = new ConnectionManagement({store,agents,connections:routes,capabilities:managementLibrary,config:{directory,connections:{timeout_ms:2000,test_network:{allow_loopback:true,lookup}}}});
 }
 const local = createServer(async (req,res)=>{
  try {
   const url=new URL(req.url,'http://localhost');const supplied=req.headers.authorization?.slice(7);const session=supplied?store.authenticate(supplied):null;
   const context={path:url.pathname.replace(/^\/api\/v1/,''),method:req.method,session,origin:state.originOverride||base,url,json:(r,s,b)=>{r.writeHead(s,{'content-type':'application/json'}).end(JSON.stringify(b));},data:async r=>{let raw='';for await(const c of r)raw+=c;if(state.bodyGate&&r.url.endsWith('/policy')){state.onBodyGate?.();await state.bodyGate;}return JSON.parse(raw||'{}');},key:r=>r.headers['idempotency-key']};
   const handled = await routes.handle(req,res,context)||(management?await management.handle(req,res,context):false);
   if(!handled)res.writeHead(404).end();
  }catch(error){res.writeHead(error.status||500,{'content-type':'application/json'}).end(JSON.stringify({error:{code:error.code||'internal',message:error.status?error.message:'Internal error'}}));}
 });
 const base=await listen(local);
 t.after(async()=>{await routes.close?.();local.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>local.close(r)),new Promise(r=>remote.close(r))]);store.close();rmSync(directory,{recursive:true,force:true});});
 let sequence=0;
 const request=async(method,path,body,credential=token,headers={})=>{const response=await fetch(base+'/api/v1'+path,{method,headers:{...(credential?{authorization:'Bearer '+credential}:{}),...(body?{'content-type':'application/json','idempotency-key':'request-'+(++sequence)}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual'});return {status:response.status,body:JSON.parse((await response.text())||'{}'),headers:response.headers};};
 return {directory,store,agents,owner,peer,token,peerToken,apiToken,routes,management,request,base,remoteOrigin,state};
}

import { configuration } from '../../server/config.mjs';

test('Gmail configuration uses dedicated operator credentials', () => {
 const config = configuration({TORMIE_GOOGLE_CLIENT_ID:'signin',TORMIE_GOOGLE_CLIENT_SECRET:'signin-secret',TORMIE_GMAIL_CLIENT_ID:'gmail',TORMIE_GMAIL_CLIENT_SECRET:'gmail-secret'});
 assert.deepEqual(config.gmail,{client_id:'gmail',client_secret:'gmail-secret'});
});

test('account library uses separate explicit per-agent grants',async t=>{
 const f=await fixture(t);const other=f.agents.create(f.owner,{name:'Synthetic second agent'},'shared-agent');
 const added=await f.request('POST','/connections',{name:'Shared synthetic',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(added.status,201);
 const id=added.body.connection.id;assert.deepEqual(added.body.connection.grants,[]);
 assert.equal((await f.request('GET','/connections',undefined,f.peerToken)).body.connections.length,0);
 assert.equal((await f.routes.searchTools(f.owner,'tormie','echo')).length,0);
 const generation=added.body.connection.generation;
 for(const agent of ['tormie',other.id]){const res=await f.request('PUT',`/agents/${agent}/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[],expected_generation:generation});assert.equal(res.status,200);}
 assert.equal((await f.routes.searchTools(f.owner,'tormie','echo')).length,1);assert.equal((await f.routes.searchTools(f.owner,other.id,'echo')).length,1);
 assert.equal((await f.request('PUT',`/agents/${other.id}/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[],expected_generation:generation+1})).status,409);
});

test('prepared call freezes content, survives inspection and dispatches once',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/connections',{name:'Shared',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[]});
 const prepared=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'echo',arguments:{value:'synthetic'}});assert.equal(prepared.status,201);assert.equal(f.state.calls,0);
 const call=prepared.body.call;assert.equal(call.status,'prepared');assert.deepEqual(call.arguments,{value:'synthetic'});
 assert.equal((await f.request('GET',`/agents/tormie/connections/${id}/calls/${call.id}`)).body.call.status,'prepared');
 const decided=await f.request('POST',`/agents/tormie/connections/${id}/calls/${call.id}/decision`,{approved:true});assert.equal(decided.status,200);assert.equal(decided.body.call.status,'complete');assert.equal(f.state.calls,1);
 await f.request('POST',`/agents/tormie/connections/${id}/calls/${call.id}/decision`,{approved:true});assert.equal(f.state.calls,1);
});

test('synthetic Gmail requires exact durable confirmation and claims a send once',async t=>{
 let sends=0,lose=false;const scopes=['gmail.readonly','gmail.compose','gmail.send'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');
 const provider=async (url,options)=>{const target=String(url);if(target==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope:scopes,token_type:'Bearer'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/profile')return Response.json({emailAddress:'sender@example.test'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send'){sends++;if(lose)throw Error('Synthetic lost acknowledgement');return Response.json({id:'syntheticmessage'});}return fetch(url,options);};
 const f=await fixture(t,{gmail:{client_id:'synthetic-client',client_secret:'synthetic-secret'},fetchImpl:provider});
 assert.equal((await f.request('GET','/connections')).body.gmail.available,true);
 const added=await f.request('POST','/connections',{preset_id:'gmail'});assert.equal(added.status,201);const id=added.body.connection.id;
 const start=await fetch(added.body.authorization_url,{redirect:'manual'});const url=new URL(start.headers.get('location'));const state=url.searchParams.get('state');const cookie=start.headers.get('set-cookie').split(';')[0];
 const cb=await fetch(f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code',{headers:{cookie},redirect:'manual'});assert.equal(cb.status,200);
 const list=await f.request('GET','/connections');const connection=list.body.connections.find(x=>x.id===id);assert.equal(connection.account.email,'sender@example.test');assert.equal(connection.tools.find(x=>x.name==='gmail_send_message').requires_confirmation,true);
 const policy={enabled:true,tools:['gmail_send_message'],auto_approved_tools:[]};assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{...policy,auto_approved_tools:['gmail_send_message']})).status,400);
 assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,policy)).status,200);
 const args={to:['recipient@example.test'],subject:'Synthetic subject',body:'Synthetic body'};
 const invoke={user:f.owner,agent:'tormie',connection_id:id,name:'gmail_send_message',arguments:args,key:'forged',session_hash:createHash('sha256').update(f.token).digest('hex'),origin:f.base};
 await assert.rejects(f.routes.invokeTool({...invoke,reviewed_call:{run_id:randomUUID(),request_id:randomUUID()}}));
 await assert.rejects(f.routes.invokeTool({...invoke,reviewed_call:{call_id:randomUUID()}}));
 const source=f.store.createRecord(f.owner,{text:'Synthetic selected source'},randomUUID());const stale=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'gmail_send_message',arguments:args,sources:[{record_id:source.id,version:source.version}]});f.store.db.prepare('UPDATE records SET version=version+1 WHERE id=?').run(source.id);assert.equal((await f.request('POST',`/agents/tormie/connections/${id}/calls/${stale.body.call.id}/decision`,emailDecision(stale.body.call))).status,409);assert.equal(sends,0);
 const direct=await f.request('POST',`/agents/tormie/connections/${id}/call`,{approved:true,name:'gmail_send_message',arguments:args});assert.notEqual(direct.status,200);assert.equal(sends,0);
 const prepared=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'gmail_send_message',arguments:args});assert.equal(prepared.status,201);assert.equal(prepared.body.call.review.from,'sender@example.test');assert.deepEqual(prepared.body.call.review.attachments,[]);
 const call=prepared.body.call.id;assert.notEqual((await f.request('POST',`/agents/tormie/connections/${id}/calls/${call}/decision`,{approved:true,automatic:true})).status,200);assert.equal(sends,0);
 const decisionPath=`/agents/tormie/connections/${id}/calls/${call}/decision`;
 for(const confirmation of [undefined,{type:'email_send',review_digest:'0'.repeat(64)}]){
  const rejected=await f.request('POST',decisionPath,{approved:true,confirmation});
  assert.equal(rejected.status,403);assert.match(rejected.body.error.message,/full email preview/i);assert.equal(sends,0);
 }
 assert.equal(prepared.body.call.review_digest,createHash('sha256').update(canonicalJSON(prepared.body.call.review)).digest('hex'));
 const result=await f.request('POST',decisionPath,emailDecision(prepared.body.call));assert.equal(result.status,200);assert.equal(sends,1);
 await f.request('POST',decisionPath,emailDecision(prepared.body.call));assert.equal(sends,1);
 const again=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'gmail_send_message',arguments:args});lose=true;const missing=await f.request('POST',`/agents/tormie/connections/${id}/calls/${again.body.call.id}/decision`,emailDecision(again.body.call));assert.equal(missing.status,502);assert.equal(sends,2);const uncertain=await f.request('GET',`/agents/tormie/connections/${id}/calls/${again.body.call.id}`);assert.equal(uncertain.body.call.status,'uncertain');await f.request('POST',`/agents/tormie/connections/${id}/calls/${again.body.call.id}/decision`,emailDecision(again.body.call));assert.equal(sends,2);
});

test('prepared calls cannot dispatch after denial, expiry, source edits or grant changes',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/connections',{name:'Shared',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;const policy={enabled:true,tools:['echo'],auto_approved_tools:[]};const grant=()=>f.request('PUT',`/agents/tormie/connections/${id}/policy`,policy);await grant();
 const prepare=extra=>f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'echo',arguments:{value:'synthetic'},...extra});const decide=(call,approved=true,automatic=false)=>f.request('POST',`/agents/tormie/connections/${id}/calls/${call}/decision`,{approved,automatic});
 let p=await prepare();let id1=p.body.call.id;assert.equal((await decide(id1,false)).body.call.status,'denied');assert.equal((await decide(id1,true)).status,409);
 p=await prepare();let id2=p.body.call.id;f.store.db.prepare('UPDATE connection_calls SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',id2);assert.equal((await decide(id2)).status,409);assert.equal((await f.request('GET',`/agents/tormie/connections/${id}/calls/${id2}`)).body.call.status,'expired');
 p=await prepare();let id3=p.body.call.id;await grant();assert.equal((await decide(id3)).status,409);
 const source=f.store.createRecord(f.owner,{text:'Synthetic record.'},randomUUID());p=await prepare({sources:[{record_id:source.id,version:source.version}]});let id4=p.body.call.id;f.store.db.prepare('UPDATE records SET version=version+1 WHERE id=?').run(source.id);assert.equal((await decide(id4)).status,409);
 p=await prepare();assert.equal((await decide(p.body.call.id,true,true)).status,403);const otherSession=f.store.issueSession(f.owner);assert.equal((await f.request('POST',`/agents/tormie/connections/${id}/calls/${p.body.call.id}/decision`,{approved:true},otherSession.token)).status,403);assert.equal(f.state.calls,0);
});

test('credential replacement rejects stale generations and invalidates the old credential',async t=>{
 const f=await fixture(t,{auth:'bearer'});const added=await f.request('POST','/connections',{name:'Synthetic bearer',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});const id=added.body.connection.id,generation=added.body.connection.generation;
 assert.equal((await f.request('PATCH',`/connections/${id}`,{expected_generation:generation+1,token:'new-synthetic-secret-12345'})).status,409);
 const updated=await f.request('PATCH',`/connections/${id}`,{expected_generation:generation,token:'new-synthetic-secret-12345'});assert.equal(updated.status,200);assert.equal(updated.body.connection.generation,generation+1);assert.equal(updated.body.connection.status,'authorization_required');assert.ok(!JSON.stringify(updated.body).includes('new-synthetic-secret'));
});

test('restarting with an in-flight prepared call preserves uncertainty',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/connections',{name:'Shared',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[]});
 const prepared=await f.request('POST',`/agents/tormie/connections/${id}/calls`,{name:'echo',arguments:{value:'synthetic'}});const call=prepared.body.call.id;
 f.store.db.prepare("UPDATE connection_calls SET status='dispatching' WHERE id=?").run(call);
 const restarted=createConnectionRoutes({store:f.store,agents:f.agents,config:{directory:f.directory,connections:{test_network:{allow_loopback:true}}}});await restarted.close();
 const result=await f.request('GET',`/agents/tormie/connections/${id}/calls/${call}`);assert.equal(result.body.call.status,'uncertain');await f.request('POST',`/agents/tormie/connections/${id}/calls/${call}/decision`,{approved:true});assert.equal(f.state.calls,0);
});

test('Gmail run receipt rejects automatic, altered and replayed requests',async t=>{
 let sends=0;const scopes=['gmail.readonly','gmail.compose','gmail.send'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');
 const provider=async(url,options)=>{const target=String(url);if(target==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope:scopes,token_type:'Bearer'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/profile')return Response.json({emailAddress:'sender@example.test'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send'){sends++;return Response.json({id:'syntheticmessage'});}return fetch(url,options);};
 const f=await fixture(t,{gmail:{client_id:'synthetic-client',client_secret:'synthetic-secret'},fetchImpl:provider});const added=await f.request('POST','/connections',{preset_id:'gmail'});const id=added.body.connection.id;const start=await fetch(added.body.authorization_url,{redirect:'manual'});const state=new URL(start.headers.get('location')).searchParams.get('state');await fetch(f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code',{headers:{cookie:start.headers.get('set-cookie').split(';')[0]}});
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['gmail_send_message'],auto_approved_tools:[]});
 const args={to:['recipient@example.test'],subject:'Exact',body:'Synthetic body'},policy=f.routes.toolPolicy(f.owner,'tormie',id,'gmail_send_message'),review=f.routes.reviewTool(f.owner,'tormie',id,'gmail_send_message',args);const runID=randomUUID(),requestID=randomUUID(),sessionHash=createHash('sha256').update(f.token).digest('hex');
 const request={id:requestID,connection_id:id,tool:'gmail_send_message',arguments:args,status:'dispatching',automatic:true,generation:policy.generation,schema_hash:policy.schema_hash,grant_revision:policy.grant_revision,review};const input={tools_authorized:true,tool_session_hash:sessionHash,tool_origin:f.base,sources:[],tool_state:{requests:[request]}};
 f.store.db.prepare("INSERT INTO runs(id,user_id,kind,input,status,metrics,created_at,updated_at) VALUES(?,?,'conversation',?,'running','{}',?,?)").run(runID,f.owner,JSON.stringify(input),new Date().toISOString(),new Date().toISOString());
 const invoke={user:f.owner,agent:'tormie',connection_id:id,name:'gmail_send_message',arguments:args,key:'caller-one',session_hash:sessionHash,origin:f.base,reviewed_call:{run_id:runID,request_id:requestID}};
 await assert.rejects(f.routes.invokeTool(invoke));request.automatic=false;f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),runID);
 await assert.rejects(f.routes.invokeTool({...invoke,arguments:{...args,body:'Altered'}}));assert.equal(sends,0);
 await assert.rejects(f.routes.invokeTool(invoke));
 request.confirmed_review_digest=createHash('sha256').update(canonicalJSON(review)).digest('hex');f.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),runID);
 await f.routes.invokeTool(invoke);assert.equal(sends,1);await assert.rejects(f.routes.invokeTool({...invoke,key:'different-caller-key'}));assert.equal(sends,1);
});

test('account OAuth uses supplied client credentials without dynamic registration',async t=>{
 const f=await fixture(t,{oauth:true});const added=await f.request('POST','/connections',{name:'Synthetic preregistered',url:f.remoteOrigin+'/mcp',auth:{type:'oauth',client_id:'synthetic-client-id',client_secret:'synthetic-client-secret'}});assert.equal(added.status,201);assert.equal(added.body.connection.status,'authorization_required');assert.equal(f.state.client,null);assert.ok(added.body.authorization_url);assert.ok(!JSON.stringify(added.body).includes('synthetic-client-secret'));
});

test('legacy owner can restrict an explicit selected-tool policy',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Legacy',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;
 const tools=[{name:'echo',description:'Synthetic echo',inputSchema:{type:'object',properties:{}}},{name:'second',description:'Synthetic second',inputSchema:{type:'object',properties:{}}}];f.store.db.prepare('UPDATE agent_connections SET tools=? WHERE id=?').run(JSON.stringify(tools),id);
 assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[]})).status,200);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'echo').enabled,true);assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'second').enabled,false);
});

async function gmailSynthetic(t){
 const state={email:'first@example.test',drafts:0,lose:false};const scopes=['gmail.readonly','gmail.compose','gmail.send'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');
 const provider=async(url,options)=>{const target=String(url);if(target==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope:scopes,token_type:'Bearer'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/profile')return Response.json({emailAddress:state.email});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/drafts'){state.drafts++;if(state.lose)throw Error('Synthetic acknowledgement lost');return Response.json({id:'draft'+state.drafts,message:{id:'message'+state.drafts}});}return fetch(url,options);};
 const f=await fixture(t,{gmail:{client_id:'synthetic-client',client_secret:'synthetic-secret'},fetchImpl:provider});
 async function finish(url){const start=await fetch(url,{redirect:'manual'}),stateValue=new URL(start.headers.get('location')).searchParams.get('state');return fetch(f.base+'/api/v1/connections/oauth/callback?state='+stateValue+'&code=synthetic-code',{headers:{cookie:start.headers.get('set-cookie').split(';')[0]},redirect:'manual'});}
 const added=await f.request('POST','/connections',{preset_id:'gmail'}),id=added.body.connection.id;assert.equal((await finish(added.body.authorization_url)).status,200);return {...f,mail:state,id,finish};
}

test('reconnecting Gmail retains the verified mailbox identity',async t=>{
 const f=await gmailSynthetic(t);const policy={enabled:true,tools:['gmail_search'],auto_approved_tools:['gmail_search']};await f.request('PUT',`/agents/tormie/connections/${f.id}/policy`,policy);
 let reconnect=await f.request('POST',`/connections/${f.id}/connect`,{});assert.equal((await f.finish(reconnect.body.authorization_url)).status,200);let c=(await f.request('GET','/connections')).body.connections.find(x=>x.id===f.id);assert.equal(c.status,'connected');assert.equal(c.account.email,'first@example.test');
 reconnect=await f.request('POST',`/connections/${f.id}/connect`,{});f.mail.email='second@example.test';const callback=await f.finish(reconnect.body.authorization_url);assert.notEqual(callback.status,200);c=(await f.request('GET','/connections')).body.connections.find(x=>x.id===f.id);assert.equal(c.account.email,'first@example.test');assert.notEqual(c.status,'connected');
});

test('catalog generation rejects stale automatic policy including during asynchronous save',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/connections',{name:'Shared',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id,old=added.body.connection.generation;const policy={enabled:true,tools:['echo'],auto_approved_tools:['echo'],expected_generation:old};assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,policy)).status,200);
 let release,entered;const started=new Promise(r=>entered=r);f.state.bodyGate=new Promise(r=>release=r);f.state.onBodyGate=entered;const pending=f.request('PUT',`/agents/tormie/connections/${id}/policy`,policy);await started;f.state.schemaVersion=2;const refreshed=await f.request('POST',`/connections/${id}/connect`,{});assert.ok(refreshed.body.connection.generation>old);release();f.state.bodyGate=null;assert.equal((await pending).status,409);
 assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,policy)).status,409);const latest=refreshed.body.connection.generation;assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{...policy,expected_generation:latest})).status,200);
 const same=await f.request('POST',`/connections/${id}/connect`,{});assert.equal(same.body.connection.generation,latest);
});

test('prepared calls and replay remain bound to original session and origin',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/connections',{name:'Shared',url:f.remoteOrigin+'/mcp',auth:{type:'none'}}),id=added.body.connection.id;await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['echo'],auto_approved_tools:[]});
 const body={name:'echo',arguments:{value:'synthetic'}},key={'idempotency-key':'same-prepare'},path=`/agents/tormie/connections/${id}/calls`,p=await f.request('POST',path,body,f.token,key),call=p.body.call.id;const second=f.store.issueSession(f.owner).token;
 const foreignReplay=await f.request('POST',path,body,second,key);assert.equal(foreignReplay.status,403);assert.ok(!JSON.stringify(foreignReplay.body).includes('synthetic'));assert.equal((await f.request('GET',`${path}/${call}`,undefined,second)).status,403);assert.equal((await f.request('POST',`${path}/${call}/decision`,{approved:false},second)).status,403);f.state.originOverride='http://127.0.0.1:54321';assert.equal((await f.request('GET',`${path}/${call}`)).status,403);f.state.originOverride=null;
 assert.equal((await f.request('POST',`${path}/${call}/decision`,{approved:true})).status,200);assert.equal((await f.request('GET',`${path}/${call}`,undefined,second)).status,403);assert.equal((await f.request('POST',`${path}/${call}/decision`,{approved:true},second)).status,403);assert.equal(f.state.calls,1);
});

test('direct Gmail draft retries never duplicate provider writes',async t=>{
 const f=await gmailSynthetic(t);await f.request('PUT',`/agents/tormie/connections/${f.id}/policy`,{enabled:true,tools:['gmail_create_draft'],auto_approved_tools:[]});const path=`/agents/tormie/connections/${f.id}/call`,body={approved:true,name:'gmail_create_draft',arguments:{to:['recipient@example.test'],subject:'Synthetic',body:'Draft'}},key={'idempotency-key':'draft-one'};
 assert.equal((await f.request('POST',path,body,f.token,key)).status,200);assert.notEqual((await f.request('POST',path,body,f.token,key)).status,200);assert.equal((await f.request('POST',path,{...body,arguments:{...body.arguments,body:'Changed'}},f.token,key)).status,409);assert.equal(f.mail.drafts,1);
 f.mail.lose=true;const lost={'idempotency-key':'draft-lost'};assert.equal((await f.request('POST',path,body,f.token,lost)).status,502);await f.request('POST',path,body,f.token,lost);assert.equal(f.mail.drafts,2);
});

test('account catalog exposes provider workflows and Gmail readiness without creating grants',async t=>{
 const local=await fixture(t);
 const catalog=await local.request('GET','/connection-catalog');
 assert.equal(catalog.status,200);
 const byID=Object.fromEntries(catalog.body.presets.map(preset=>[preset.id,preset]));
 assert.equal(byID.deepwiki.flow,'public');
 assert.equal(byID['context7-public'].flow,'public');
 assert.equal(byID['context7-public'].auth_type,'none');
 assert.equal(byID.context7.flow,'browser');
 assert.equal(byID.context7.url,'https://mcp.context7.com/mcp/oauth');
 assert.equal(byID.github.flow,'credential');
 assert.equal(byID.github.recommended,false);
 assert.equal(byID.gmail.available,false);
 assert.equal(byID.gmail.flow,'browser');
 assert.ok(catalog.body.presets.every(preset=>preset.category && preset.icon && preset.access_summary));
 assert.equal((await local.request('GET','/connection-catalog',undefined,local.apiToken)).status,403);
 const configured=await fixture(t,{gmail:{client_id:'synthetic-catalog-client',client_secret:secret}});
 const ready=(await configured.request('GET','/connection-catalog')).body.presets.find(preset=>preset.id==='gmail');
 assert.equal(ready.available,true);
 assert.ok(!JSON.stringify(ready).includes(secret));
 assert.ok(!(await configured.request('GET','/agents/tormie/connection-presets')).body.presets.some(preset=>preset.id==='gmail'));
 assert.equal(configured.state.requests,0);
});

test('concurrent public adds reuse the same account connection without granting tool access',async t=>{
 let f;
 f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>fetch(f.remoteOrigin+'/mcp',init)});
 const add=()=>f.request('POST','/connections',{preset_id:'deepwiki'});
 const [first,second]=await Promise.all([add(),add()]);
 assert.equal(first.status,201);
 assert.equal(second.status,201);
 assert.equal(first.body.connection.id,second.body.connection.id);
 const rows=(await f.request('GET','/connections')).body.connections;
 assert.equal(rows.length,1);
 assert.equal(rows[0].status,'connected');
 assert.deepEqual(rows[0].grants,[]);
 assert.equal(f.state.calls,0);
 const other=await f.request('POST','/connections',{preset_id:'deepwiki'},f.peerToken);
 assert.notEqual(other.body.connection.id,rows[0].id);
});

test('account library expands trusted public and managed presets without granting an Agent',async t=>{
 const requests=[];
 const f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:async(url,init)=>{
  requests.push({url:String(url),bearer:new Headers(init.headers).get('authorization')});
  return fetch(f.remoteOrigin+'/mcp',init);
 }});
 const {presets}=(await f.request('GET','/agents/tormie/connection-presets')).body;
 for(const id of ['deepwiki','notion','context7-public','context7','linear','github']){
  const preset=presets.find(item=>item.id===id),bearer=preset.auth_type==='bearer';
  requests.length=0;
  const added=await f.request('POST','/connections',{preset_id:id,...(bearer?{auth:{type:'bearer',token:secret}}:{})});
  assert.equal(added.status,201);assert.equal(added.body.connection.status,'connected');
  assert.equal(added.body.connection.url,preset.url);assert.equal(added.body.connection.preset_id,id);assert.deepEqual(added.body.connection.grants,[]);
  assert.ok(requests.length>0);assert.ok(requests.every(r=>r.url===preset.url&&r.bearer===(bearer?'Bearer '+secret:null)));
 }
 requests.length=0;
 const legacyKey=await f.request('POST','/connections',{preset_id:'context7',auth:{type:'bearer',token:secret}});
 assert.equal(legacyKey.status,201);
 assert.equal(legacyKey.body.connection.url,'https://mcp.context7.com/mcp');
 assert.equal(legacyKey.body.connection.auth_type,'bearer');
 assert.ok(requests.every(r=>r.url==='https://mcp.context7.com/mcp'&&r.bearer==='Bearer '+secret));
 const g=await fixture(t,{managed:true,auth:'bearer',testNetwork:false});
 for(const input of [{preset_id:'deepwiki',url:'https://synthetic.example/mcp'},{preset_id:'deepwiki',auth:{type:'bearer',token:secret}},{preset_id:'managed',auth:{type:'bearer',token:secret}},{preset_id:'managed',url:g.remoteOrigin+'/mcp'},{preset_id:'github',auth:{type:'none'}}]){
  assert.equal((await g.request('POST','/connections',input)).status,400);
 }
 const managed=await g.request('POST','/connections',{preset_id:'managed'});
 assert.equal(managed.status,201);assert.equal(managed.body.connection.status,'connected');assert.deepEqual(managed.body.connection.grants,[]);
 assert.ok(!JSON.stringify(managed.body).includes(secret));assert.ok(!JSON.stringify(managed.body).includes(g.remoteOrigin));
 assert.deepEqual((await g.request('GET','/agents/tormie/connections')).body.connections,[]);
 assert.equal((await g.request('PATCH','/connections/'+managed.body.connection.id,{expected_generation:managed.body.connection.generation,token:'synthetic-replacement-token'})).status,400);
});

test('exact Gmail prepared receipt remains complete when the original session is revoked after confirmed send',async t=>{let f,sends=0;const scopes=['gmail.readonly','gmail.compose','gmail.send'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');const provider=async(url,options)=>{const target=String(url);if(target==='https://oauth2.googleapis.com/token')return Response.json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope:scopes,token_type:'Bearer'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/profile')return Response.json({emailAddress:'sender@example.test'});if(target==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send'){sends++;f.store.revoke(f.token);return Response.json({id:'syntheticconfirmedsend'});}return fetch(url,options);};f=await fixture(t,{gmail:{client_id:'synthetic-client',client_secret:'synthetic-secret'},fetchImpl:provider});const added=await f.request('POST','/connections',{preset_id:'gmail'}),id=added.body.connection.id;const start=await fetch(added.body.authorization_url,{redirect:'manual'}),state=new URL(start.headers.get('location')).searchParams.get('state');await fetch(f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code',{headers:{cookie:start.headers.get('set-cookie').split(';')[0]}});await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,tools:['gmail_send_message'],auto_approved_tools:[]});const base={user:f.owner,agent:'tormie',connection_id:id,session_hash:f.store.authenticate(f.token).hash,origin:f.base},prepared=await f.routes.prepareRemoteToolCall({...base,name:'gmail_send_message',arguments:{to:['recipient@example.test'],subject:'Synthetic confirmed',body:'Synthetic test only'},key:'mail-confirmed-prepare'});let confirmed=0;await assert.rejects(f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'mail-confirmed-decision',decision:emailDecision(prepared.call),on_confirmed:()=>confirmed++}),{code:'session_expired'});const receipt=f.store.db.prepare('SELECT status,result FROM connection_calls WHERE id=?').get(prepared.call.id);assert.equal(receipt.status,'complete');assert.match(receipt.result,/syntheticconfirmedsend/);assert.equal(confirmed,1);assert.equal(sends,1);});


for(const id of ['context7-public','deepwiki'])test(id+' enables only official document reads automatically and preserves edits',async t=>{
 const f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>fetch(f.remoteOrigin+'/mcp',init)});
 const {store,agents,owner,routes}=f;
 const library=new CapabilityLibrary({store,agents,connections:routes,cardTools:new CardToolRoutes({store,agents}),conversationTools:new ConversationTools(store,agents)});
 const repoName=z.string(),query=z.string();
 f.state.docs={
  'resolve-library-id':{inputSchema:{query,libraryName:z.string()},annotations:{readOnlyHint:true}},
  'query-docs':{inputSchema:{query,libraryId:z.string()}},
  read_wiki_contents:{inputSchema:{repoName}},read_wiki_structure:{inputSchema:{repoName}},
  ask_wiki_question:{inputSchema:{question:query,repoName:z.union([repoName,z.array(repoName)])}},
 };
 const add=await f.request('POST','/connections',{preset_id:id});
 assert.equal(add.status,201);
 const c=add.body.connection;
 assert.equal(c.status,'connected');
 assert.deepEqual(c.grants.map(g=>g.agent_id),['tormie']);
 const expected=id==='deepwiki'?['ask_wiki_question','read_wiki_contents','read_wiki_structure']:['query-docs','resolve-library-id'];
 const selected=library.resolve(owner,'tormie').connections.find(item=>item.id===c.id);
 assert.deepEqual(selected.tools.map(tool=>tool.name).sort(),c.tools.map(t=>t.name).sort());
 assert.deepEqual(selected.autoApprovedTools.slice().sort(),expected);
 const name=expected[0],args=id==='deepwiki'?{question:'Layout?',repoName:['org/project']}:{libraryId:'/org/lib',query:'Layout?'};
 const policy=args=>routes.toolPolicy(owner,'tormie',c.id,name,args);
 assert.equal(policy(args).auto_approved,true);
 assert.equal(policy({...args,credentials:'sentinel'}).auto_approved,false);
 assert.equal(policy({...args,query:{nested:true}}).auto_approved,false);
 const calls='/agents/tormie/connections/'+c.id+'/calls';
 const read=await f.request('POST',calls,{name,arguments:args});
 const decision=await f.request('POST',calls+'/'+read.body.call.id+'/decision',{approved:true,automatic:true});
 assert.equal(decision.body.call.status,'complete');
 const manual=await f.request('PUT','/agents/tormie/connections/'+c.id+'/policy',{enabled:true,tools:[name],auto_approved_tools:[],expected_generation:c.generation});
 assert.equal(manual.status,200);
 await f.request('POST','/connections/'+c.id+'/connect',{});
 assert.equal(policy(args).auto_approved,false);
 const duplicate=await f.request('POST','/connections',{preset_id:id});
 assert.deepEqual(duplicate.body.connection.grants[0].tools,[name]);
 const custom=await f.request('POST','/connections',{name:c.name,url:c.url,auth:{type:'none'}});
 assert.deepEqual(custom.body.connection.grants,[]);
 f.state.docs[name].annotations={readOnlyHint:false};
 const unsafe=await f.request('POST','/connections',{name:'Risk changed',preset_id:id});
 assert.equal(unsafe.body.connection.grants[0].auto_approved_tools.includes(name),false);
 f.state.docs[name].annotations={readOnlyHint:true};
 f.state.docs[name].inputSchema.token=z.string();
 const changed=await f.request('POST','/connections',{name:'Schema changed',preset_id:id});
 assert.equal(changed.body.connection.grants[0].auto_approved_tools.includes(name),false);
});

function attachLibrary(f){
 const {store,agents,routes}=f;
 return new CapabilityLibrary({store,agents,connections:routes,cardTools:new CardToolRoutes({store,agents}),conversationTools:new ConversationTools(store,agents)});
}

test('Linear token preset accepts a large authenticated catalog but only reviewed reads run automatically',async t=>{
 let f;
 f=await fixture(t,{auth:'bearer',lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>fetch(f.remoteOrigin+'/mcp',init)});
 const library=attachLibrary(f);
 const query=z.string();
 f.state.docs=Object.fromEntries(Array.from({length:140},(_,i)=>['Test'+i,{description:'a'.repeat(2000),inputSchema:{query}}]));
 f.state.docs.ListIssues={inputSchema:{query},annotations:{readOnlyHint:true}};
 f.state.docs.CreateIssue={inputSchema:{title:z.string().describe('x'.repeat(9200))},annotations:{readOnlyHint:false}};
 const add=await f.request('POST','/connections',{preset_id:'linear',auth:{type:'bearer',token:secret}});
 assert.equal(add.status,201);
 const c=add.body.connection;
 assert.equal(c.status,'connected');
 assert.equal(c.tools.length,143);
 assert.ok(Buffer.byteLength(JSON.stringify(c.tools))>256*1024);
 assert.equal(JSON.stringify(c).includes(secret),false);
 assert.deepEqual(c.grants.map(g=>g.agent_id),['tormie']);
 assert.deepEqual(c.grants[0].auto_approved_tools,['ListIssues']);
 assert.equal(library.resolve(f.owner,'tormie').connections.find(t=>t.id===c.id).tools.length,143);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',c.id,'ListIssues',{query:'example'}).auto_approved,true);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',c.id,'ListIssues',{unexpected:true}).auto_approved,false);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',c.id,'CreateIssue').auto_approved,false);
 const write={enabled:true,tools:['CreateIssue'],auto_approved_tools:['CreateIssue']};
 assert.equal((await f.request('PUT','/agents/tormie/connections/'+c.id+'/policy',write)).status,400);
});

for(const preset of ['gmail','google-calendar','google-drive'])test(preset+' grants only that service and keeps writes manual',async t=>{
 const calls=[];
 let scope,changed=false;
 const provider=async(url,init)=>{
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'access-token',refresh_token:'refresh-token',scope,expires_in:3600});
  if(url.endsWith('/userinfo'))return Response.json({email:'synthetic@example.test',verified_email:true});
  if(url.endsWith('/profile'))return Response.json({emailAddress:'synthetic@example.test'});
  calls.push({url,init});
  if(url.includes('/messages?'))return Response.json({messages:[]});
  if(url.includes('/drive/v3/files?'))return Response.json({files:[]});
  if(url.includes('/files/file1?'))return Response.json({mimeType:'application/vnd.google-apps.document',id:'file1'});
  if(url.includes('/files/file1/export?'))return new Response('synthetic document');
  if(url.includes('/events?')&&init.method==='GET')return Response.json({items:[]});
  return Response.json({id:'event1',etag:changed?'"2"':'"1"',start:{dateTime:'2026-12-21T02:00:00Z'},organizer:{self:true},eventType:'default'});
 };
 const f=await fixture(t,{gmail:{client_id:'synthetic-client',client_secret:'synthetic-secret'},fetchImpl:provider});
 attachLibrary(f);
 const add=await f.request('POST','/connections',{preset_id:preset});
 assert.equal(add.status,201);
 const start=await fetch(add.body.authorization_url,{redirect:'manual'});
 const consent=new URL(start.headers.get('location'));
 scope=consent.searchParams.get('scope');
 assert.equal(scope.includes('gmail.'),preset==='gmail');
 assert.equal(scope.includes('calendar.events.owned'),preset==='google-calendar');
 assert.equal(scope.includes('drive.readonly'),preset==='google-drive');
 const callback=await fetch(f.base+'/api/v1/connections/oauth/callback?state='+consent.searchParams.get('state')+'&code=synthetic-code',{headers:{cookie:start.headers.get('set-cookie').split(';')[0]},redirect:'manual'});
 assert.equal(callback.status,200);
 const [c]=(await f.request('GET','/connections')).body.connections;
 assert.equal(c.account.email,'synthetic@example.test');
 const reads={gmail:['gmail_search','gmail_read_thread'],'google-calendar':['calendar_search','calendar_get_event'],'google-drive':['drive_search','drive_read_file']}[preset];
 assert.deepEqual(c.grants.map(g=>g.agent_id),['tormie']);
 assert.deepEqual(c.grants[0].auto_approved_tools,reads);
 assert.deepEqual(c.grants[0].tools,c.tools.map(t=>t.name));
 const path='/agents/tormie/connections/'+c.id+'/calls';
 async function call(name,args,automatic=true){
  const prep=await f.request('POST',path,{name,arguments:args});
  if(prep.status!==201)return prep;
  return f.request('POST',path+'/'+prep.body.call.id+'/decision',{approved:true,automatic});
 }
 assert.equal((await call(reads[0],{query:"synthetic's test"})).body.call.status,'complete');
 if(preset==='google-calendar'){
  const change={title:'Test',start:'2027-01-01T12:00:00+08:00',end:'2027-01-01T13:00:00+08:00'};
  assert.equal((await call('calendar_create_event',change)).status,403);
  assert.equal((await call('calendar_create_event',{...change,attendees:['outside@example.test']},false)).status,400);
  assert.equal((await call('calendar_create_event',{...change,end:change.start},false)).status,400);
  assert.equal(calls.length,1);
  assert.equal((await call('calendar_create_event',change,false)).body.call.status,'complete');
  assert.equal(calls.at(-1).init.method,'POST');
  const update={...change,event_id:'event1',etag:'"1"'};
  assert.equal((await call('calendar_update_event',update,false)).body.call.status,'complete');
  assert.equal(calls.at(-1).init.headers['If-Match'],'"1"');
  changed=true;
  assert.equal((await call('calendar_update_event',update,false)).status,409);
  assert.equal(calls.at(-1).init.method,'GET');
 }else if(preset==='google-drive'){
  assert.equal((await call('drive_read_file',{file_id:'../bad'})).status,400);
  const result=await call('drive_read_file',{file_id:'file1'});
  assert.equal(result.body.result.data.text,'synthetic document');
  assert.ok(calls.every(c=>c.init.method==='GET'));
 }else{
  assert.equal((await call('gmail_create_draft',{to:['x@example.test'],subject:'Test',body:'Synthetic'})).status,403);
  assert.equal(calls.length,1);
 }
});


test('public Context7 quota failures are visible without copying provider text or dropping grants',async t=>{
 const f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>fetch(f.remoteOrigin+'/mcp',init)});
 attachLibrary(f);
 f.state.docs={'query-docs':{inputSchema:{query:z.string(),libraryId:z.string()}}};
 const added=await f.request('POST','/connections',{preset_id:'context7-public'});
 const initial=added.body.connection;
 const path='/agents/tormie/connections/'+initial.id+'/calls';
 const invoke=async()=>{
  const pending=await f.request('POST',path,{name:'query-docs',arguments:{query:'test',libraryId:'/org/lib'}});
  await f.request('POST',path+'/'+pending.body.call.id+'/decision',{approved:true,automatic:true});
  return (await f.request('GET','/connections')).body.connections[0];
 };
 f.state.docError='Monthly quota exceeded. Synthetic provider text.';
 const limited=await invoke();
 assert.match(limited.error,/monthly public quota/);
 assert.doesNotMatch(limited.error,/Synthetic/);
 assert.deepEqual(limited.grants,initial.grants);
 f.state.docError=null;
 assert.equal((await invoke()).error,undefined);
});


test('a reviewed public tool resumes under its original decision after a short limit',async t=>{
 let attempts=0;
 const f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>{
  const rpc=init.body&&JSON.parse(init.body);
  if(rpc?.method==='tools/call'&&++attempts===1)return new Response(null,{status:429,headers:{'retry-after':'0'}});
  return fetch(f.remoteOrigin+'/mcp',init);
 }});
 attachLibrary(f);
 f.state.docs={read_wiki_structure:{inputSchema:{repoName:z.string()}}};
 const c=(await f.request('POST','/connections',{preset_id:'deepwiki'})).body.connection;
 const path='/agents/tormie/connections/'+c.id+'/calls';
 const prep=await f.request('POST',path,{name:'read_wiki_structure',arguments:{repoName:'example/synthetic'}});
 const decision=path+'/'+prep.body.call.id+'/decision';
 const approved={approved:true,automatic:true};
 const result=await f.request('POST',decision,approved);
 assert.equal(result.body.call.status,'complete');
 assert.equal(result.body.result.content[0].text,'Synthetic docs');
 assert.equal((await f.request('POST',decision,approved)).body.call.status,'complete');
 assert.equal(attempts,2);
});


test('official public setup proposals complete with default document reads',async t=>{
 const f=await fixture(t,{management:true,lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>fetch(f.remoteOrigin+'/mcp',init)});
 const repoName=z.string(),query=z.string();
 f.state.docs={
  read_wiki_structure:{inputSchema:{repoName}},
  read_wiki_contents:{inputSchema:{repoName}},
  ask_wiki_question:{inputSchema:{question:query,repoName:z.union([repoName,z.array(repoName)])}},
  write_wiki:{inputSchema:{repoName}}
 };
 const proposed=await f.request('POST','/connection-requests',{preset_id:'deepwiki'});
 assert.equal(proposed.status,201);
 const id=proposed.body.request.id;
 assert.equal(proposed.body.request.status,'awaiting_review');
 assert.equal(proposed.body.request.auth_type,'none');
 assert.equal(proposed.body.request.default_access,true);
 const decided=await f.request('POST','/connection-requests/'+id+'/decision',{approved:true,expected_revision:0});
 assert.equal(decided.status,200);
 assert.equal(decided.body.request.status,'complete');
 assert.equal(decided.body.request.connection.status,'connected');
 const listed=await f.request('GET','/connections');
 const connection=listed.body.connections.find(item=>item.id===decided.body.request.connection.id);
 assert.deepEqual(connection.grants.map(g=>g.agent_id),['tormie']);
 assert.deepEqual([...connection.grants[0].auto_approved_tools].sort(),['ask_wiki_question','read_wiki_contents','read_wiki_structure']);
 assert.equal(connection.grants[0].tools.includes('write_wiki'),true);
 const after=await f.request('GET','/connection-requests/'+id);
 assert.equal(after.body.request.status,'complete');
});

test('a newly discovered read uses its trusted contract, independently of automatic approval',async t=>{
 let attempts=0,failSetup=false;
 const f=await fixture(t,{lookup:async()=>[{address:'93.184.216.34',family:4}],fetchImpl:(_url,init)=>{
  const rpc=init.body&&JSON.parse(init.body);
  if(rpc?.method==='initialize'&&failSetup)return new Response(null,{status:503,headers:{'retry-after':'120'}});
  if(rpc?.method==='tools/call'&&++attempts===1)return new Response(null,{status:503,headers:{'retry-after':'0'}});
  return fetch(f.remoteOrigin+'/mcp',init);
 }});
 attachLibrary(f);
 const name='synthetic_'+randomUUID().slice(0,8);
 f.state.docs={[name]:{inputSchema:{},annotations:{readOnlyHint:true,destructiveHint:false}}};
 const c=(await f.request('POST','/connections',{preset_id:'deepwiki'})).body.connection;
 const policy=()=>f.routes.toolPolicy(f.owner,'tormie',c.id,name,{});
 assert.ok(policy().enabled&&!policy().auto_approved);
 const invoke=()=>f.routes.invokeTool({user:f.owner,agent:'tormie',connection_id:c.id,name,arguments:{},
   origin:f.base,key:randomUUID(),session_hash:f.store.authenticate(f.token).hash});
 failSetup=true;
 await assert.rejects(invoke(),e=>e.receipt?.outcome==='not_sent'&&e.receipt.phase==='initialize'&&e.receipt.attempts===0);
 assert.equal(attempts,0);
 failSetup=false;
 assert.equal((await invoke()).content[0].text,'Synthetic docs');
 assert.equal(attempts,2);
 assert.ok(policy().enabled&&!policy().auto_approved);
});

test('an expired connection returns a non-retryable result without admitting a new grant',async t=>{
 const {RunService}=await import('../../server/runs.mjs');
 const {RunTools}=await import('../../server/run-tools.mjs');
 const f=await fixture(t,{auth:'bearer'});
 const capabilities=attachLibrary(f);
 const c=(await f.request('POST','/connections',{name:'Synthetic',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}})).body.connection;
 const policy=await f.request('PUT',`/agents/tormie/connections/${c.id}/policy`,
   {enabled:true,tools:['echo'],auto_approved_tools:['echo'],expected_generation:c.generation});
 assert.equal(policy.status,200);
 const runs=new RunService({store:f.store,agents:f.agents,connections:f.routes,capabilities,
   config:{ai:{enabled:true,model:'synthetic',input_budget:48000,output_tokens:128,timeout_ms:5000}}});
 try{
  const message=f.store.createMessage(f.owner,{text:'Inspect synthetic echo.'},randomUUID());
  const r=runs.insert(f.owner,{kind:'conversation',message_id:message.id,tools_authorized:true,
    tool_session_hash:f.store.authenticate(f.token).hash,tool_origin:f.base});
  f.store.db.prepare("UPDATE runs SET status='running',lease='test' WHERE id=?").run(r.id);
  const row=runs.owned(f.owner,r.id), input=JSON.parse(row.input);
  const rt=new RunTools(runs,row,input);
  rt.prepareDshTools();
  rt.checkBudget({messages:[{role:'user',content:'Inspect synthetic echo.'}]});
  const signal=new AbortController().signal;
  await rt.invokeDshTool('search_tools',{query:'echo'},signal);
  const name=rt.state.tools.find(t=>t.connection_id===c.id).function_name;
  f.state.revoke=true;
  const result=await rt.invokeDshTool(name,{value:'synthetic'},signal);
  assert.equal(result.result.error.code,'authorization_required');
  assert.equal(result.result.error.outcome,'not_sent');
  assert.equal(result.result.error.retryable,false);
  assert.equal(result.result.error.http_status,401);
  const count=f.state.requests;
  rt.recordDshModelTurn();
  assert.equal((await rt.invokeDshTool(name,{value:'other'},signal)).result.error.retryable,false);
  assert.equal(f.state.requests,count);
  assert.equal(f.state.calls,0);
  assert.equal(rt.definitions().some(t=>t.function.name===name),false);
  const before=JSON.parse(row.input).capability_manifest;
  f.store.db.prepare("UPDATE connection_grants SET revision=revision+1 WHERE connection_id=?").run(c.id);
  input.capability_manifest=before;
  assert.throws(()=>rt.withdrawConnection(c.id,'authorization_required'),{code:'capability_permission_changed'});
  assert.equal(input.capability_manifest,before);
 }finally{await runs.close();}
});
