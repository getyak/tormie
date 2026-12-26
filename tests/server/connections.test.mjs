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

const secret = 'synthetic-only-connection-secret-7391';
async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }
async function fixture(t, { auth = 'none', empty = false, oauth = false, reflect = false, issSupported = false, testNetwork = true, managed = false, badSchema = false, fetchImpl, timeout = 2000, callTimeout = 2000 } = {}) {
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
  if(!empty)mcp.registerTool('echo',{description:reflect==='encoded'?Buffer.from(secret).toString('base64'):reflect?`Synthetic echo ${secret}`:'Synthetic echo',inputSchema:{value:z.string()}},async ({value})=>{state.calls++;state.onCall?.();if(state.gate)await state.gate;return {content:[{type:'text',text:reflect?secret:value}],...(reflect==='keys'?{_meta:{[secret]:'private'}}:{})};});
  if(badSchema)mcp.server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[{name:'unusable',inputSchema:{type:'object',description:'x'.repeat(9000),properties:{}}}]}));
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});
  try {await mcp.connect(transport);await transport.handleRequest(req,res);} catch {if(!res.headersSent)res.writeHead(500).end();}
 });
 remoteOrigin = await listen(remote);
 const routes = createConnectionRoutes({store,agents,config:{directory,...(managed?{managed_mcp:{url:remoteOrigin+'/mcp',token:secret}}:{}),connections:{timeout_ms:timeout,call_timeout_ms:callTimeout,...(testNetwork?{test_network:{allow_loopback:true}}:{})}},fetchImpl});
 const local = createServer(async (req,res)=>{
  try {
   const url=new URL(req.url,'http://localhost');const supplied=req.headers.authorization?.slice(7);const session=supplied?store.authenticate(supplied):null;
   const handled=await routes.handle(req,res,{path:url.pathname.replace(/^\/api\/v1/,''),method:req.method,session,origin:base,url,json:(r,s,b)=>{r.writeHead(s,{'content-type':'application/json'}).end(JSON.stringify(b));},data:async r=>{let raw='';for await(const c of r)raw+=c;return JSON.parse(raw||'{}');},key:r=>r.headers['idempotency-key']});
   if(!handled)res.writeHead(404).end();
  }catch(error){res.writeHead(error.status||500,{'content-type':'application/json'}).end(JSON.stringify({error:{code:error.code||'internal',message:error.status?error.message:'Internal error'}}));}
 });
 const base=await listen(local);
 t.after(async()=>{await routes.close?.();local.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>local.close(r)),new Promise(r=>remote.close(r))]);store.close();rmSync(directory,{recursive:true,force:true});});
 let sequence=0;
 const request=async(method,path,body,credential=token,headers={})=>{const response=await fetch(base+'/api/v1'+path,{method,headers:{...(credential?{authorization:'Bearer '+credential}:{}),...(body?{'content-type':'application/json','idempotency-key':'request-'+(++sequence)}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual'});return {status:response.status,body:JSON.parse((await response.text())||'{}'),headers:response.headers};};
 return {directory,store,agents,owner,peer,token,peerToken,apiToken,routes,request,base,remoteOrigin,state};
}

test('discovers real remote tools, keeps secrets encrypted and calls only after deliberate approval',async t=>{
 const f=await fixture(t,{auth:'bearer',reflect:true});
 const added=await f.request('POST','/agents/tormie/connections',{name:'Synthetic service',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});
 assert.equal(added.status,201);assert.equal(added.body.connection.status,'connected');assert.equal(added.body.connection.tools[0].name,'echo');assert.match(added.body.connection.tools[0].schema_hash,/^[a-f0-9]{64}$/);assert.equal(f.state.calls,0);
 const id=added.body.connection.id;
 assert.equal((await f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'hello'}})).status,400);assert.equal(f.state.calls,0);
 const called=await f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'hello'},approved:true});assert.equal(called.status,200);assert.equal(f.state.calls,1);
 const listed=await f.request('GET','/agents/tormie/connections');assert.equal(listed.body.connections.length,1);
 for(const value of [added.body,called.body,listed.body,f.store.db.prepare('SELECT * FROM receipts').all(),f.store.db.prepare('SELECT * FROM changes').all()])assert.equal(JSON.stringify(value).includes(secret),false);
 const rows=f.store.db.prepare('SELECT * FROM agent_connections').all();assert.equal(JSON.stringify(rows).includes(secret),false);
 const key=readFileSync(join(f.directory,'connections.key'));assert.equal(key.length,32);assert.equal(statSync(join(f.directory,'connections.key')).mode&0o777,0o600);
 const other=f.agents.create(f.owner,{name:'Other agent'},'other');assert.equal((await f.request('GET',`/agents/${other.id}/connections`)).body.connections.length,0);
 assert.equal((await f.request('DELETE',`/agents/${other.id}/connections/${id}`)).status,404);
 assert.equal((await f.request('DELETE',`/agents/tormie/connections/${id}`,undefined,f.peerToken)).status,404);
 assert.equal((await f.request('GET','/agents/tormie/connections',undefined,f.apiToken)).status,403);
 assert.equal((await f.request('GET','/agents/tormie/connections',undefined,null)).status,401);
 const removed=await f.request('DELETE',`/agents/tormie/connections/${id}`);assert.equal(removed.body.connection.status,'disconnected');
 const requests=f.state.requests;assert.equal((await f.request('POST',`/agents/tormie/connections/${id}/connect`,{})).status,409);assert.equal((await f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'hello'},approved:true})).status,409);assert.equal(f.state.requests,requests);
});

test('a preview lists the tools a service really exposes and stores nothing',async t=>{
 const f=await fixture(t);
 const before=f.store.db.prepare('SELECT COUNT(*) AS n FROM agent_connections').get().n;
 const preview=await f.request('POST','/connections/preview',{url:f.remoteOrigin+'/mcp'});
 assert.equal(preview.status,200);
 assert.equal(preview.body.preview.url,f.remoteOrigin+'/mcp');
 assert.deepEqual(preview.body.preview.tools.map(tool=>tool.name),['echo']);
 // A preview creates no connection and no grant, and the account still lists none.
 assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM agent_connections').get().n,before);
 assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM connection_grants').get().n,0);
 assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM connection_calls').get().n,0);
 assert.equal((await f.request('GET','/connections')).body.connections.length,0);
 assert.equal((await f.request('GET','/agents/tormie/connections')).body.connections.length,0);
});

test('a preview needs a session and refuses an endpoint outside the network boundary',async t=>{
 const f=await fixture(t,{testNetwork:false});
 assert.equal((await f.request('POST','/connections/preview',{url:'https://mcp.example.com/mcp'},null)).status,401);
 const priv=await f.request('POST','/connections/preview',{url:'https://127.0.0.1/mcp'});
 assert.equal(priv.status,400);assert.equal(priv.body.error.code,'unsafe_connection_url');
 const plain=await f.request('POST','/connections/preview',{url:'http://mcp.example.com/mcp'});
 assert.equal(plain.status,400);assert.equal(plain.body.error.code,'unsafe_connection_url');
 const credentialed=await f.request('POST','/connections/preview',{url:'https://user:secret@mcp.example.com/mcp'});
 assert.equal(credentialed.status,400);assert.equal(credentialed.body.error.code,'unsafe_connection_url');
 assert.equal(f.state.requests,0);
 assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM agent_connections').get().n,0);
});

test('empty capabilities and revoked access never claim a connected usable service',async t=>{
 const f=await fixture(t,{empty:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Empty',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(added.body.connection.status,'unavailable');assert.deepEqual(added.body.connection.tools,[]);
 const g=await fixture(t,{auth:'bearer'});const connected=await g.request('POST','/agents/tormie/connections',{name:'Revoked',url:g.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});g.state.revoke=true;
 const result=await g.request('POST',`/agents/tormie/connections/${connected.body.connection.id}/call`,{name:'echo',arguments:{value:'hi'},approved:true});assert.equal(result.status,502);const listed=await g.request('GET','/agents/tormie/connections');assert.equal(listed.body.connections[0].status,'authorization_required');assert.deepEqual(listed.body.connections[0].tools,[]);assert.equal(g.state.calls,0);
});

test('production rejects private, non-HTTPS, credential-bearing and noncanonical endpoints before sending requests',async t=>{
 const f=await fixture(t,{testNetwork:false});
 for(const url of ['http://example.com/mcp','https://127.0.0.1/mcp','https://[::1]/mcp','https://[::ffff:127.0.0.1]/mcp','https://10.1.2.3/mcp','https://169.254.169.254/latest','https://100.64.0.1/mcp','https://192.0.2.1/mcp','https://user:secret@example.com/mcp','https://example.com/mcp?token=hidden','https://example.com/mcp#hidden',f.remoteOrigin+'/mcp']) {const response=await f.request('POST','/agents/tormie/connections',{name:'Blocked',url,auth:{type:'none'}});assert.equal(response.status,400,url);}
 assert.equal(f.state.requests,0);
});

test('OAuth uses PKCE and one-use cookie-bound state, discovers after callback, and disconnect revokes pending flows',async t=>{
 const f=await fixture(t,{oauth:true});const added=await f.request('POST','/agents/tormie/connections',{name:'OAuth synthetic',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});
 assert.equal(added.status,201);assert.equal(added.body.connection.status,'authorization_required');assert.ok(added.body.authorization_url.startsWith(f.base+'/api/v1/connections/oauth/start?'));
 const started=await fetch(added.body.authorization_url,{redirect:'manual'});assert.equal(started.status,302);const authorization=new URL(started.headers.get('location'));assert.equal(authorization.origin,f.remoteOrigin);assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
 const cookie=started.headers.get('set-cookie').split(';')[0],state=authorization.searchParams.get('state');const callback=f.base+`/api/v1/connections/oauth/callback?state=${state}&code=synthetic-code`;
 const denied=await fetch(callback,{redirect:'manual'});assert.equal(denied.status,400);
 const completed=await fetch(callback,{headers:{cookie},redirect:'manual'});assert.equal(completed.status,200);assert.equal((await completed.text()).includes(secret),false);
 assert.equal(createHash('sha256').update(f.state.verifier).digest('base64url'),authorization.searchParams.get('code_challenge'));
 const listed=await f.request('GET','/agents/tormie/connections');assert.equal(listed.body.connections[0].status,'connected');assert.equal(f.state.calls,0);
 assert.equal((await fetch(callback,{headers:{cookie}})).status,400);
 const other=await f.request('POST','/agents/tormie/connections',{name:'Pending',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});const start=await fetch(other.body.authorization_url,{redirect:'manual'});const pending=new URL(start.headers.get('location'));await f.request('DELETE',`/agents/tormie/connections/${other.body.connection.id}`);
 const revoked=await fetch(f.base+`/api/v1/connections/oauth/callback?state=${pending.searchParams.get('state')}&code=synthetic-code`,{headers:{cookie:start.headers.get('set-cookie').split(';')[0]}});assert.equal(revoked.status,400);
 assert.equal(JSON.stringify(f.store.db.prepare('SELECT * FROM agent_connections').all()).includes(secret),false);
});


test('remote metadata and result object keys cannot reflect credentials or common encodings',async t=>{
 const f=await fixture(t,{auth:'bearer',reflect:'keys'});const added=await f.request('POST','/agents/tormie/connections',{name:'Reflected',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});const result=await f.request('POST',`/agents/tormie/connections/${added.body.connection.id}/call`,{name:'echo',arguments:{value:'hi'},approved:true});assert.equal(result.status,200);assert.equal(JSON.stringify(result.body).includes(secret),false);
 const g=await fixture(t,{auth:'bearer',reflect:'encoded'});const encoded=await g.request('POST','/agents/tormie/connections',{name:'Encoded',url:g.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});assert.equal(encoded.status,201);assert.equal(JSON.stringify(encoded.body).includes(Buffer.from(secret).toString('base64')),false);
});

test('unusually short bearer secrets are rejected before network dispatch',async t=>{
 const f=await fixture(t);const result=await f.request('POST','/agents/tormie/connections',{name:'Short',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:'abc'}});assert.equal(result.status,400);assert.equal(f.state.requests,0);
});

test('OAuth issuer response is required when advertised and compared exactly before token exchange',async t=>{
 for(const iss of [undefined,'https://attacker.example', 'TRAILING_SLASH']) {
  const f=await fixture(t,{oauth:true,issSupported:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Issuer check',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});const started=await fetch(added.body.authorization_url,{redirect:'manual'});const destination=new URL(started.headers.get('location'));const callback=new URL(f.base+'/api/v1/connections/oauth/callback');callback.searchParams.set('state',destination.searchParams.get('state'));callback.searchParams.set('code','synthetic-code');if(iss)callback.searchParams.set('iss',iss==='TRAILING_SLASH'?f.remoteOrigin+'/':iss);const response=await fetch(callback,{headers:{cookie:started.headers.get('set-cookie').split(';')[0]}});assert.equal(response.status,400,iss);assert.equal(f.state.tokens,0);
 }
 const f=await fixture(t,{oauth:true,issSupported:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Exact issuer',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});const started=await fetch(added.body.authorization_url,{redirect:'manual'});const destination=new URL(started.headers.get('location'));const response=await fetch(f.base+`/api/v1/connections/oauth/callback?code=synthetic-code&state=${destination.searchParams.get('state')}&iss=${encodeURIComponent(f.remoteOrigin)}`,{headers:{cookie:started.headers.get('set-cookie').split(';')[0]}});assert.equal(response.status,200);assert.equal(f.state.tokens,1);
});

test('issuer mix-up checks apply to error responses and unadvertised iss fields too',async t=>{
 const f=await fixture(t,{oauth:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Error issuer',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});const started=await fetch(added.body.authorization_url,{redirect:'manual'});const destination=new URL(started.headers.get('location'));const response=await fetch(f.base+`/api/v1/connections/oauth/callback?error=access_denied&state=${destination.searchParams.get('state')}&iss=https%3A%2F%2Fwrong.example`,{headers:{cookie:started.headers.get('set-cookie').split(';')[0]}});assert.equal(response.status,400);assert.equal(f.state.tokens,0);
});


test('add retries reuse one connection and preserve the pending authorization entrance',async t=>{
 const f=await fixture(t,{oauth:true});const input={name:'Retry safely',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}};const first=await f.request('POST','/agents/tormie/connections',input,f.token,{'idempotency-key':'stable-add'});const requests=f.state.requests;const second=await f.request('POST','/agents/tormie/connections',input,f.token,{'idempotency-key':'stable-add'});assert.equal(second.body.connection.id,first.body.connection.id);assert.equal(second.body.authorization_url,first.body.authorization_url);assert.equal(f.state.requests,requests);assert.equal((await f.request('GET','/agents/tormie/connections')).body.connections.length,1);
});

test('the same deliberate tool request cannot execute twice on client retry',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Once',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const path=`/agents/tormie/connections/${added.body.connection.id}/call`,input={name:'echo',arguments:{value:'one execution'},approved:true};const first=await f.request('POST',path,input,f.token,{'idempotency-key':'stable-call'});assert.equal(first.status,200);const repeat=await f.request('POST',path,input,f.token,{'idempotency-key':'stable-call'});assert.equal(repeat.status,409);assert.equal(f.state.calls,1);
});

test('disconnect aborts in-flight work and a late result cannot restore access',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Disconnect race',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(added.body.connection.status,'connected',JSON.stringify(added.body));const id=added.body.connection.id;let release;f.state.gate=new Promise(resolve=>{release=resolve;});const started=new Promise(resolve=>{f.state.onCall=resolve;});const pending=f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'pending'},approved:true});try{await Promise.race([started,pending.then(result=>assert.fail('Synthetic tool never dispatched: '+JSON.stringify(result)))]);const removed=await f.request('DELETE',`/agents/tormie/connections/${id}`);assert.equal(removed.status,200);}finally{release();}assert.equal((await pending).status,409);const listed=await f.request('GET','/agents/tormie/connections');assert.equal(listed.body.connections[0].status,'disconnected');assert.equal(f.store.db.prepare('SELECT credentials FROM agent_connections WHERE id=?').get(id).credentials,null);
});

test('OAuth rejects unsafe discovery endpoints and mismatched metadata issuers before authorization',async t=>{
 for(const endpoint of ['authorization_endpoint','token_endpoint','registration_endpoint','issuer']) {const f=await fixture(t,{oauth:true});f.state.metadata[endpoint]=endpoint==='issuer'?'https://different.example':'http://169.254.169.254/latest';const added=await f.request('POST','/agents/tormie/connections',{name:'Unsafe authorization',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});assert.equal(added.status,201);assert.equal(added.body.connection.status,'unavailable',endpoint);assert.equal(added.body.authorization_url,undefined);assert.equal(f.state.tokens,0);}
});

test('OAuth cancelled or expired sessions do not become usable grants',async t=>{
 const f=await fixture(t,{oauth:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Cancelled',url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});const started=await fetch(added.body.authorization_url,{redirect:'manual'});const state=new URL(started.headers.get('location')).searchParams.get('state'),cookie=started.headers.get('set-cookie').split(';')[0];const cancelled=await fetch(f.base+`/api/v1/connections/oauth/callback?state=${state}&error=access_denied`,{headers:{cookie}});assert.equal(cancelled.status,200);assert.equal((await f.request('GET','/agents/tormie/connections')).body.connections[0].status,'authorization_required');assert.equal(f.state.tokens,0);
 const g=await fixture(t,{oauth:true});const pending=await g.request('POST','/agents/tormie/connections',{name:'Expired session',url:g.remoteOrigin+'/mcp',auth:{type:'oauth'}});const begin=await fetch(pending.body.authorization_url,{redirect:'manual'});g.store.revoke(g.token);const callback=await fetch(g.base+`/api/v1/connections/oauth/callback?state=${new URL(begin.headers.get('location')).searchParams.get('state')}&code=synthetic-code`,{headers:{cookie:begin.headers.get('set-cookie').split(';')[0]}});assert.equal(callback.status,400);assert.equal(g.state.tokens,0);
});

test('a timed-out dispatched call reports uncertain external outcome and cannot be silently replayed',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Uncertain call',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;let release;f.state.gate=new Promise(resolve=>{release=resolve;});const response=await f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'slow'},approved:true},f.token,{'idempotency-key':'uncertain-call'});release();assert.equal(response.status,502);assert.equal(response.body.error.code,'connection_call_uncertain');assert.match(response.body.error.message,/may have reached/);assert.equal(f.state.calls,1);
 const retry=await f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'slow'},approved:true},f.token,{'idempotency-key':'uncertain-call'});assert.equal(retry.status,409);assert.equal(f.state.calls,1);
});


test('chat discovery is bounded, owned and lazy; explicit exact grants alone enable automatic tools',async t=>{
 const f=await fixture(t);const a=await f.request('POST','/agents/tormie/connections',{name:'First',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=a.body.connection.id;
 const b=await f.request('POST','/agents/tormie/connections',{name:'Second',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});
 const before=f.state.requests;const found=await f.routes.searchTools(f.owner,'tormie','echo',5);
 assert.equal(found.length,2);assert.equal(found[0].name,'echo');assert.equal(found[0].auto_approved,false);assert.match(found[0].function_name,/^[A-Za-z0-9_-]{1,64}$/);assert.notEqual(found[0].function_name,found[1].function_name);assert.equal(typeof found[0].schema_hash,'string');assert.equal(typeof found[0].generation,'number');
 assert.equal((await f.routes.searchTools(f.owner,'tormie','echo',1)).length,1);assert.equal((await f.routes.searchTools(f.owner,'tormie','does-not-match')).length,0);assert.equal((await f.routes.searchTools(f.peer,'tormie','echo')).length,0);assert.equal(f.state.requests,before);assert.equal(f.state.calls,0);
 assert.deepEqual(a.body.connection.auto_approved_tools,[]);assert.equal(a.body.connection.enabled,true);
 const policyPath=`/agents/tormie/connections/${id}/policy`;
 for(const body of [{enabled:true,auto_approved_tools:['*']},{enabled:true,auto_approved_tools:['unknown']},{enabled:'yes',auto_approved_tools:[]},{enabled:true,auto_approved_tools:['echo','echo']}])assert.equal((await f.request('PUT',policyPath,body)).status,400);
 assert.equal((await f.request('PUT',policyPath,{enabled:true,auto_approved_tools:['echo']},f.peerToken)).status,404);
 assert.equal((await f.request('PUT',policyPath,{enabled:true,auto_approved_tools:['echo']})).status,200);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'echo').auto_approved,true);
 assert.equal((await f.routes.searchTools(f.owner,'tormie','echo')).find(x=>x.connection_id===id).auto_approved,true);
 await f.request('PUT',policyPath,{enabled:false,auto_approved_tools:[]});assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'echo').enabled,false);assert.equal((await f.routes.searchTools(f.owner,'tormie','echo')).length,1);
 await f.request('DELETE',`/agents/tormie/connections/${b.body.connection.id}`);assert.deepEqual(await f.routes.searchTools(f.owner,'tormie','echo'),[]);
});

test('chat invocation rechecks interactive sessions, scope, live policy and frozen schemas; stable identity never redispatches',async t=>{
 const f=await fixture(t,{auth:'bearer',reflect:true});const a=await f.request('POST','/agents/tormie/connections',{name:'Chat service',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});const id=a.body.connection.id;
 const session=f.store.authenticate(f.token);const input={user:f.owner,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'hello'},key:'chat-once',session_hash:session.hash,origin:f.base};
 const other=f.agents.create(f.owner,{name:'Other'},'other-chat');
 for(const changes of [{session_hash:null},{session_hash:f.store.authenticate(f.apiToken).hash},{user:f.peer},{agent:other.id},{name:'unknown'},{expected_schema_hash:'changed'},{expected_generation:99}])await assert.rejects(f.routes.invokeTool({...input,...changes}));
 assert.equal(f.state.calls,0);
 const found=(await f.routes.searchTools(f.owner,'tormie','echo'))[0];const result=await f.routes.invokeTool({...input,expected_schema_hash:found.schema_hash,expected_generation:found.generation});assert.equal(result.content[0].text,'[redacted]');assert.equal(f.state.calls,1);assert.equal(JSON.stringify(result).includes(secret),false);
 await assert.rejects(f.routes.invokeTool(input),e=>e.code==='connection_call_already_sent');assert.equal(f.state.calls,1);
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:false,auto_approved_tools:[]});await assert.rejects(f.routes.invokeTool({...input,key:'disabled'}),e=>e.code==='connection_disabled');assert.equal(f.state.calls,1);
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,auto_approved_tools:[]});f.store.revoke(f.token);await assert.rejects(f.routes.invokeTool({...input,key:'revoked'}));assert.equal(f.state.calls,1);
});

test('schema budgets and malformed tool definitions cannot enter chat context or gain grants from annotations',async t=>{
 const f=await fixture(t);const a=await f.request('POST','/agents/tormie/connections',{name:'Schemas',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=a.body.connection.id;
 f.store.db.prepare('UPDATE agent_connections SET tools=? WHERE id=?').run(JSON.stringify([{name:'good',description:'Search valid',inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}},{name:'huge',description:'Search invalid',inputSchema:{type:'object',description:'x'.repeat(9000)}},{name:'remote',description:'Search invalid',inputSchema:{type:'object',properties:{x:{$ref:'https://other.example/schema'}}}},{name:'array',description:'Search invalid',inputSchema:{type:'array'}},{name:'badproperties',description:'Search invalid',inputSchema:{type:'object',properties:[]}},{name:'badrequired',description:'Search invalid',inputSchema:{type:'object',required:'value'}}]),id);
 const results=await f.routes.searchTools(f.owner,'tormie','Search',99);assert.deepEqual(results.map(x=>x.name),['good']);assert.equal(results[0].auto_approved,false);
 assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,auto_approved_tools:['huge']})).status,400);
});

test('presets are explicit entrances and managed access cannot be reached or overridden with a custom URL',async t=>{
 const f=await fixture(t,{auth:'bearer',managed:true,testNetwork:false});const before=f.state.requests;const list=await f.request('GET','/agents/tormie/connection-presets');assert.equal(list.status,200);assert.equal(f.state.requests,before);
 assert.equal((await f.request('POST','/agents/tormie/connections',{name:'Invalid auth',preset_id:'deepwiki',auth:null})).status,400);
 const presets=list.body.presets;assert.equal(presets.find(x=>x.id==='managed').available,true);assert.equal(presets.find(x=>x.id==='deepwiki').url,'https://mcp.deepwiki.com/mcp');assert.equal(presets.find(x=>x.id==='context7').auth_type,'oauth');assert.equal(presets.find(x=>x.id==='github').auth_type,'bearer');assert.equal(JSON.stringify(presets).includes(secret),false);assert.equal(JSON.stringify(presets).includes('127.0.0.1'),false);
 assert.equal((await f.request('POST','/agents/tormie/connections',{name:'Custom blocked',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}})).status,400);
 for(const extra of [{url:'https://other.example/mcp'},{auth:{type:'bearer',token:secret}}])assert.equal((await f.request('POST','/agents/tormie/connections',{name:'Override blocked',preset_id:'managed',...extra})).status,400);
 const added=await f.request('POST','/agents/tormie/connections',{name:'Managed docs',preset_id:'managed'});assert.equal(added.status,201);assert.equal(added.body.connection.status,'connected');assert.equal(added.body.connection.preset_id,'managed');assert.equal(JSON.stringify(added.body).includes('127.0.0.1'),false);assert.equal(JSON.stringify(added.body).includes(secret),false);
 const g=await fixture(t);const unavailable=await g.request('GET','/agents/tormie/connection-presets');assert.equal(unavailable.body.presets.find(x=>x.id==='managed').available,false);assert.equal((await g.request('POST','/agents/tormie/connections',{name:'Unavailable',preset_id:'managed'})).status,409);
});

test('re-discovery drops grants when a same-named tool changes schema and stale approvals cannot dispatch',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Mutable',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const id=added.body.connection.id;
 const frozen=(await f.routes.searchTools(f.owner,'tormie','echo'))[0];await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,auto_approved_tools:['echo']});
 f.store.db.prepare('UPDATE agent_connections SET tools=? WHERE id=?').run(JSON.stringify([{name:'echo',inputSchema:{type:'object',properties:{another:{type:'string'}}}}]),id);
 const changed=await f.request('POST',`/agents/tormie/connections/${id}/connect`,{});assert.deepEqual(changed.body.connection.auto_approved_tools,[]);
 const input={user:f.owner,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'hello'},key:'old-schema',session_hash:f.store.authenticate(f.token).hash,origin:f.base,expected_schema_hash:'old-schema'};
 await assert.rejects(f.routes.invokeTool(input),e=>e.code==='connection_tool_changed');assert.equal(f.state.calls,0);assert.equal(frozen.schema_hash,f.routes.toolPolicy(f.owner,'tormie',id,'echo').schema_hash);
});

test('chat invocation redacts credentials in persisted remote failures and rechecks service revocation',async t=>{
 const f=await fixture(t,{auth:'bearer'});const added=await f.request('POST','/agents/tormie/connections',{name:'Revoked chat',url:f.remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}});const id=added.body.connection.id;f.state.revoke=true;
 await assert.rejects(f.routes.invokeTool({user:f.owner,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'hi'},key:'revoked-remote',session_hash:f.store.authenticate(f.token).hash,origin:f.base}),e=>e.code==='connection_failed');assert.equal(f.state.calls,0);assert.deepEqual(await f.routes.searchTools(f.owner,'tormie','echo'),[]);assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'echo').enabled,false);assert.equal(JSON.stringify((await f.request('GET','/agents/tormie/connections')).body).includes(secret),false);
});


test('automatic grants revoked during handshake cannot dispatch a formerly permitted tool',async t=>{
 const f=await fixture(t);const a=await f.request('POST','/agents/tormie/connections',{name:'Auto race',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(a.body.connection.status,'connected',JSON.stringify(a.body));const id=a.body.connection.id;
 await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,auto_approved_tools:['echo']});
 let release;f.state.requestGate=new Promise(r=>{release=r;});const started=new Promise(r=>{f.state.onRequest=r;});
 const call=f.routes.invokeTool({user:f.owner,agent:'tormie',connection_id:id,name:'echo',arguments:{value:'hi'},key:'auto-race',session_hash:f.store.authenticate(f.token).hash,origin:f.base,require_auto_approved:true});
 try{await Promise.race([started,call.then(()=>assert.fail('Synthetic handshake completed before its dispatch gate.'),error=>{throw error;})]);await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:true,auto_approved_tools:[]});}finally{release();}
 await assert.rejects(call,e=>e.code==='connection_approval_required');assert.equal(f.state.calls,0);
});


test('discovery with only over-budget schemas cannot claim a usable connected service',async t=>{
 const f=await fixture(t,{badSchema:true});const added=await f.request('POST','/agents/tormie/connections',{name:'Invalid schema service',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(added.body.connection.status,'unavailable');assert.deepEqual(added.body.connection.tools,[]);assert.equal(f.state.calls,0);
});

test('an approved call gets its own budget after the connection handshake',async t=>{
 const f=await fixture(t,{timeout:1000,callTimeout:6000});const added=await f.request('POST','/agents/tormie/connections',{name:'Slow call',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});assert.equal(added.body.connection.status,'connected',JSON.stringify(added.body));const id=added.body.connection.id;
 let release;f.state.gate=new Promise(resolve=>{release=resolve;});const started=new Promise(resolve=>{f.state.onCall=resolve;});
 const pending=f.request('POST',`/agents/tormie/connections/${id}/call`,{name:'echo',arguments:{value:'slow'},approved:true},f.token,{'idempotency-key':'slow-call-budget'});
 try{await started;await new Promise(resolve=>setTimeout(resolve,2000));}finally{release();}
 const response=await pending;assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(f.state.calls,1);
});


test('remote prepare and decision share durable exact-call authority and recheck the live invocation before dispatch',async t=>{
 const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Synthetic remote broker',url:f.remoteOrigin+'/mcp',auth:{type:'none'}});const connection_id=added.body.connection.id;
 let allowed=true,checks=0;const base={user:f.owner,agent:'tormie',connection_id,session_hash:f.store.authenticate(f.token).hash,origin:f.base,check_context:()=>{checks++;if(!allowed)throw Object.assign(new Error('Invocation revoked'),{code:'synthetic_revoked'});}};
 const prepared=await f.routes.prepareRemoteToolCall({...base,name:'echo',arguments:{value:'Synthetic remote result'},key:'remote-prepare',expires_at:Date.now()+90000});assert.equal(prepared.call.status,'prepared');assert.equal(f.state.calls,0);
 allowed=false;await assert.rejects(f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'remote-decision',decision:{approved:true}}),{code:'synthetic_revoked'});assert.equal(f.state.calls,0);
 allowed=true;const done=await f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'remote-decision',decision:{approved:true}});assert.equal(done.call.status,'complete');assert.equal(f.state.calls,1);assert.ok(checks>=5);
 await f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'remote-decision',decision:{approved:true}});assert.equal(f.state.calls,1);
 await assert.rejects(f.routes.prepareRemoteToolCall({...base,user:f.peer,key:'foreign',name:'echo',arguments:{value:'x'}}));
});

test('legacy connection grant writes atomically detach workspace inheritance',async t=>{
 const {CapabilityLibrary}=await import('../../server/capability-library.mjs');const {CardToolRoutes}=await import('../../server/card-tool-routes.mjs');const {ConversationTools}=await import('../../server/conversation-tools.mjs');const f=await fixture(t);const library=new CapabilityLibrary({store:f.store,agents:f.agents,connections:f.routes,cardTools:new CardToolRoutes({store:f.store,agents:f.agents}),conversationTools:new ConversationTools(f.store,f.agents)});
 const added=await f.request('POST','/agents/tormie/connections',{name:'Synthetic legacy writer',url:f.remoteOrigin+'/mcp',auth:{type:'none'}}),id=added.body.connection.id;const setup={connections:[{id,tools:['echo'],autoApprovedTools:[],schemaHashes:{echo:f.routes.toolPolicy(f.owner,'tormie',id,'echo').schema_hash}}],skills:[],links:[]};library.saveWorkspace(f.owner,{expected_revision:0,setup});const selection=library.getAgent(f.owner,'tormie');library.saveAgent(f.owner,'tormie',{expected_revision:selection.revision,expected_workspace_revision:1,mode:'workspace'});
 assert.equal((await f.request('PUT',`/agents/tormie/connections/${id}/policy`,{enabled:false,tools:[],auto_approved_tools:[]})).status,200);assert.equal(library.getAgent(f.owner,'tormie').mode,'custom');library.saveWorkspace(f.owner,{expected_revision:1,setup});assert.equal(f.routes.toolPolicy(f.owner,'tormie',id,'echo').enabled,false);
});

test('confirmed MCP response persists its prepared receipt before postresponse session revocation blocks evidence release',async t=>{const f=await fixture(t);const added=await f.request('POST','/agents/tormie/connections',{name:'Synthetic confirmed receipt',url:f.remoteOrigin+'/mcp',auth:{type:'none'}}),connection_id=added.body.connection.id;const base={user:f.owner,agent:'tormie',connection_id,session_hash:f.store.authenticate(f.token).hash,origin:f.base};const prepared=await f.routes.prepareRemoteToolCall({...base,name:'echo',arguments:{value:'Synthetic confirmed wire outcome'},key:'confirmed-prepare'});f.state.onCall=()=>f.store.revoke(f.token);let confirmed=0;await assert.rejects(f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'confirmed-decision',decision:{approved:true},on_confirmed:result=>{confirmed++;assert.match(JSON.stringify(result),/Synthetic confirmed wire outcome/);}}),{code:'session_expired'});const receipt=f.store.db.prepare('SELECT status,result FROM connection_calls WHERE id=?').get(prepared.call.id);assert.equal(receipt.status,'complete');assert.match(receipt.result,/Synthetic confirmed wire outcome/);assert.equal(confirmed,1);assert.equal(f.state.calls,1);});

test('remote prepared calls require the exact private task lease binding and close without authorizing ordinary HTTP decisions',async t=>{const f=await fixture(t),added=await f.request('POST','/agents/tormie/connections',{name:'Synthetic bound remote',url:f.remoteOrigin+'/mcp',auth:{type:'none'}}),connection_id=added.body.connection.id,remote_binding={task_id:randomUUID(),lease_id:randomUUID(),runtime_id:'synthetic-runtime',host_id:randomUUID()},base={user:f.owner,agent:'tormie',connection_id,session_hash:f.store.authenticate(f.token).hash,origin:f.base,remote_binding};const prepared=await f.routes.prepareRemoteToolCall({...base,name:'echo',arguments:{value:'Synthetic remote bound call'},key:'bound-prepare'});const publicDecision=await f.request('POST',`/agents/tormie/connections/${connection_id}/calls/${prepared.call.id}/decision`,{approved:true});assert.equal(publicDecision.status,403);assert.equal(publicDecision.body.error.code,'remote_call_bound');await assert.rejects(f.routes.decideRemoteToolCall({...base,remote_binding:{...remote_binding,runtime_id:'another-runtime'},call_id:prepared.call.id,key:'forged-bound-decision',decision:{approved:true}}),{code:'remote_call_bound'});assert.equal(f.state.calls,0);assert.equal(f.routes.cancelRemoteToolCall({...base,call_id:prepared.call.id}).status,'cancelled');await assert.rejects(f.routes.decideRemoteToolCall({...base,call_id:prepared.call.id,key:'cancelled-bound-decision',decision:{approved:true}}),{code:'tool_already_decided'});const next=await f.routes.prepareRemoteToolCall({...base,name:'echo',arguments:{value:'Second synthetic remote call'},key:'bound-second'});f.routes.closeRemoteCalls({user:f.owner,task_id:remote_binding.task_id});assert.equal(f.store.db.prepare('SELECT status FROM connection_calls WHERE id=?').get(next.call.id).status,'cancelled');assert.equal(f.state.calls,0);});

test('two OAuth windows complete in reverse order without overwriting cookies',async t=>{
 const f=await fixture(t,{oauth:true});
 async function start(name){
  const add=await f.request('POST','/agents/tormie/connections',{name,url:f.remoteOrigin+'/mcp',auth:{type:'oauth'}});
  const open=await fetch(add.body.authorization_url,{redirect:'manual'});
  const state=new URL(open.headers.get('location')).searchParams.get('state');
  return {cookie:open.headers.get('set-cookie').split(';')[0],url:f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code'};
 }
 const [a,b]=await Promise.all([start('First'),start('Second')]);
 assert.notEqual(a.cookie.split('=')[0],b.cookie.split('=')[0]);
 assert.equal((await fetch(a.url,{headers:{cookie:b.cookie}})).status,400);
 const both=a.cookie+'; '+b.cookie;
 const second=await fetch(b.url,{headers:{cookie:both}});
 assert.equal(second.status,200);
 assert.ok(second.headers.get('set-cookie').startsWith(b.cookie.split('=')[0]+'=;'));
 assert.equal((await fetch(a.url,{headers:{cookie:a.cookie}})).status,200);
 assert.equal(f.state.tokens,2);
 const list=await f.request('GET','/agents/tormie/connections');
 assert.deepEqual(list.body.connections.map(c=>c.status),['connected','connected']);
});

test('a slow custom MCP discovery backs off independently, with no replay of unknown tools',async t=>{
 let listings=0,actions=0,markLimited;
 const limited=new Promise(resolve=>{markLimited=resolve;});
 const f=await fixture(t,{timeout:5000,fetchImpl:async(url,init)=>{
  const rpc=init.body&&JSON.parse(init.body);
  if(rpc?.method==='tools/list'&&++listings===1){
   markLimited();
   return new Response(null,{status:429,headers:{'retry-after':'1'}});
  }
  if(rpc?.method==='tools/call'&&++actions===1)return new Response(null,{status:503});
  return fetch(url,init);
 }});
 const add=name=>f.request('POST','/agents/tormie/connections',{name,url:f.remoteOrigin+'/mcp',auth:{type:'none'}});
 const slow=add('Delayed');
 await limited;
 const fast=await add('Healthy');
 const view=await f.request('GET','/agents/tormie/connections');
 assert.equal(view.body.connections.find(c=>c.name==='Delayed').retrying,true);
 assert.equal(view.body.connections.find(c=>c.name==='Healthy').retrying,undefined);
 assert.equal(fast.body.connection.status,'connected');
 assert.equal(listings,2);
 const result=await slow;
 assert.equal(result.body.connection.status,'connected');assert.equal(listings,3);
 const path='/agents/tormie/connections/'+result.body.connection.id+'/call';
 const body={name:'echo',arguments:{value:'synthetic'},approved:true};
 const first=await f.request('POST',path,body);
 assert.equal(first.body.error.code,'connection_call_uncertain');assert.equal(actions,1);
 const retry=await f.request('POST',path,body);
 assert.equal(retry.status,200);assert.equal(actions,2);assert.equal(f.state.calls,1);
});
