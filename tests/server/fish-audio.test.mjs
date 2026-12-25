import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { Store } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { createConnectionRoutes } from '../../server/connections.mjs';
import { CapabilityLibrary } from '../../server/capability-library.mjs';
import { CardToolRoutes } from '../../server/card-tool-routes.mjs';
import { ConversationTools } from '../../server/conversation-tools.mjs';
import { RunService } from '../../server/runs.mjs';
import { RunTools } from '../../server/run-tools.mjs';
import { fishSpeech } from '../../server/fish-audio.mjs';
import { ConnectionManagement } from '../../server/connection-management.mjs';

const secret='synthetic-only-fish-token-8431';
const audio=Buffer.from('ID3synthetic-fish-audio-bytes-001');
const fishOrigin='https://api.fish.audio';
async function listen(server){await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port;}

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-fish-audio-'));
 const store=new Store(directory),agents=new AgentModule(store);
 const owner=store.createUser('owner@example.test','password').id;
 const token=store.issueSession(owner).token;
 const state={calls:[],voiceResult:{audio_url:'https://cdn.fish.audio/generated/synthetic.mp3',text:'Synthetic speech',voice_id:'voice-ad',model:'s3-pro-free'}};
 let remoteOrigin;
 const remote=createServer(async(req,res)=>{
  if(req.url!=='/mcp'){res.writeHead(404).end();return;}
  if(req.headers.authorization!=='Bearer '+secret){res.writeHead(401,{'WWW-Authenticate':'Bearer resource_metadata="https://api.fish.audio/.well-known/oauth-protected-resource"','content-type':'application/json'}).end(JSON.stringify({error:'authorization_required'}));return;}
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-fish',version:'1.0.0'});
  mcp.registerTool('search_voices',{description:'Search voices in your Fish Audio library',inputSchema:{query:z.string().optional(),language:z.string().optional()}},async(args)=>{state.calls.push(['search_voices',args]);return {content:[{type:'text',text:JSON.stringify({voices:[{id:'voice-ad',name:'AD'}]})}]};});
  mcp.registerTool('get_credit_balance',{description:'Read your Fish Audio credit balance',inputSchema:{}},async()=>({content:[{type:'text',text:JSON.stringify({credits:7378})}]}));
  mcp.registerTool('text_to_speech',{description:'Generate speech audio from text using Fish Audio',inputSchema:{text:z.string(),voice_id:z.string().optional(),model:z.string().optional()}},async(args)=>{state.calls.push(['text_to_speech',args]);return {content:[{type:'text',text:JSON.stringify(state.voiceResult)}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();mcp.close();});
  try{await mcp.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}
 });
 remoteOrigin=await listen(remote);
 const authServer={issuer:fishOrigin,authorization_endpoint:fishOrigin+'/authorize',token_endpoint:fishOrigin+'/token',registration_endpoint:fishOrigin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],authorization_response_iss_parameter_supported:true};
 const fetchImpl=async(url,init={})=>{
  const target=new URL(String(url));
  if(target.origin===fishOrigin){
   if(target.pathname.startsWith('/.well-known/oauth-protected-resource'))return Response.json({resource:fishOrigin+'/mcp',authorization_servers:[fishOrigin],scopes_supported:['mcp'],bearer_methods_supported:['header'],resource_name:'Fish Audio'});
   if(target.pathname.startsWith('/.well-known/oauth-authorization-server'))return Response.json(authServer);
   if(target.pathname==='/register')return Response.json({client_id:'synthetic-fish-client',client_name:'Tormie',redirect_uris:[],token_endpoint_auth_method:'none'},{status:201});
   if(target.pathname==='/token')return Response.json({access_token:secret,token_type:'Bearer',refresh_token:'synthetic-fish-refresh',expires_in:3600});
   if(target.pathname==='/mcp')return fetch(remoteOrigin+'/mcp',init);
  }
  if(target.hostname==='cdn.fish.audio'){
   if(target.pathname.includes('missing'))return new Response('missing',{status:404,headers:{'content-type':'text/plain'}});
   return new Response(audio,{status:200,headers:{'content-type':'audio/mpeg','content-length':String(audio.length)}});
  }
  throw new Error('Unexpected synthetic request: '+target.href);
 };
 const config={directory,connections:{timeout_ms:2000,call_timeout_ms:2000,test_network:{allow_loopback:true,lookup:async()=>[{address:'127.0.0.1',family:4}]}}};
 const routes=createConnectionRoutes({store,agents,config,fetchImpl});
 const library=new CapabilityLibrary({store,agents,connections:routes,cardTools:new CardToolRoutes({store,agents}),conversationTools:new ConversationTools(store,agents)});
 const management=new ConnectionManagement({store,agents,connections:routes,capabilities:library,config});
 const local=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost');const supplied=req.headers.authorization?.slice(7);const session=supplied?store.authenticate(supplied):null;
   const context={path:url.pathname.replace(/^\/api\/v1/,''),method:req.method,session,origin:base,url,json:(r,s,b)=>{r.writeHead(s,{'content-type':'application/json'}).end(JSON.stringify(b));},data:async r=>{let raw='';for await(const c of r)raw+=c;return JSON.parse(raw||'{}');},key:r=>r.headers['idempotency-key']};
   const handled=await routes.handle(req,res,context)||await management.handle(req,res,context);
   if(!handled)res.writeHead(404).end();
  }catch(error){res.writeHead(error.status||500,{'content-type':'application/json'}).end(JSON.stringify({error:{code:error.code||'internal',message:error.status?error.message:'Internal error'}}));}
 });
 const base=await listen(local);
 t.after(async()=>{await routes.close?.();local.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>local.close(r)),new Promise(r=>remote.close(r))]);store.close();rmSync(directory,{recursive:true,force:true});});
 let sequence=0;
 const request=async(method,path,body,credential=token)=>{const response=await fetch(base+'/api/v1'+path,{method,headers:{...(credential?{authorization:'Bearer '+credential}:{}),...(body?{'content-type':'application/json','idempotency-key':'fish-request-'+(++sequence)}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:JSON.parse((await response.text())||'{}')};};
 async function install(){
  const added=await request('POST','/connections',{preset_id:'fish-audio'});
  assert.equal(added.status,201);assert.equal(added.body.connection.status,'authorization_required');
  const started=await fetch(added.body.authorization_url,{redirect:'manual'});assert.equal(started.status,302);
  const authorization=new URL(started.headers.get('location'));assert.equal(authorization.origin,fishOrigin);
  const cookie=started.headers.get('set-cookie').split(';')[0],state=authorization.searchParams.get('state');
  const callback=base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code&iss='+encodeURIComponent(fishOrigin);
  const completed=await fetch(callback,{headers:{cookie}});assert.equal(completed.status,200);
  const listed=await request('GET','/agents/tormie/connections');
  return listed.body.connections.find(item=>item.id===added.body.connection.id);
 }
 function service(){
  return new RunService({store,agents,connections:routes,cardTools:new CardToolRoutes({store,agents}),config:{ai:{enabled:false,input_budget:36000}}});
 }
 return {directory,store,agents,owner,token,routes,library,management,request,install,state,service,base};
}

test('Fish Audio preset is an OAuth entrance with explicit voice permissions',async t=>{
 const f=await fixture(t);
 const list=await f.request('GET','/agents/tormie/connection-presets');
 assert.equal(list.status,200);
 const preset=list.body.presets.find(item=>item.id==='fish-audio');
 assert.equal(preset.url,'https://api.fish.audio/mcp');
 assert.equal(preset.auth_type,'oauth');assert.equal(preset.flow,'browser');assert.equal(preset.available,true);
 assert.match(preset.access_summary,/credits/);
 const connected=await f.install();
 assert.equal(connected.status,'connected');
 assert.equal(connected.preset_id,'fish-audio');
 assert.deepEqual(connected.grants.map(item=>item.agent_id),['tormie']);
 assert.deepEqual([...connected.grants[0].auto_approved_tools].sort(),['get_credit_balance','search_voices']);
 assert.deepEqual(connected.grants[0].tools.slice().sort(),['get_credit_balance','search_voices','text_to_speech']);
 const tool=name=>connected.tools.find(item=>item.name===name);
 assert.equal(tool('search_voices').requires_confirmation,false);
 assert.equal(tool('text_to_speech').requires_confirmation,true);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',connected.id,'search_voices',{query:'ad'}).auto_approved,true);
 const speech=f.routes.toolPolicy(f.owner,'tormie',connected.id,'text_to_speech',{text:'hello'});
 assert.equal(speech.auto_approved,false);assert.equal(speech.once_only,true);
 await assert.rejects(f.routes.invokeTool({user:f.owner,agent:'tormie',connection_id:connected.id,name:'text_to_speech',arguments:{text:'hello'},key:'fish-auto-deny',session_hash:f.store.authenticate(f.token).hash,origin:f.base,require_auto_approved:true}),error=>error.code==='connection_approval_required');
 assert.equal(f.state.calls.length,0);
});

test('generated Fish Audio speech becomes an owned asset and appears on the assistant message',async t=>{
 const f=await fixture(t);const connected=await f.install();
 const message=f.store.createMessage(f.owner,{text:'Read this aloud.'},'fish-voice');
 const job=f.service().insert(f.owner,{kind:'conversation',message_id:message.id,agent_id:'tormie',tools_authorized:true,tool_session_hash:f.store.authenticate(f.token).hash,tool_origin:f.base});
 f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(job.id);
 const row=f.service().owned(f.owner,job.id),input=JSON.parse(row.input),runtime=new RunTools(f.service(),row,input);
 const call=(name,args)=>({id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}});
 runtime.checkBudget({messages:[{role:'user',content:'Read this aloud.'}]});
 const signal=new AbortController().signal;
 await runtime.accept([call('search_tools',{query:'speech'})],'',signal);
 const speechTool=runtime.definitions().find(item=>item.function.name.includes('text_to_speech'));
 assert.ok(speechTool,'Fish Audio speech tool should be discoverable');
 await runtime.accept([call(speechTool.function.name,{text:'Read this aloud.',voice_id:'voice-ad',model:'s3-pro-free'})],'',signal);
 const request=runtime.state.requests.findLast(item=>item.tool==='text_to_speech');
 assert.equal(request.status,'awaiting_approval');
 request.permission='tool_task';request.status='approved';
 f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(job.id);
 runtime.row.status='running';runtime.row.lease='synthetic-lease';
 await runtime.dispatch(request,signal);
 assert.equal(request.status,'complete');
 assert.equal(runtime.input.voice_replies.length,1);
 const reply=runtime.input.voice_replies[0];
 assert.equal(reply.filename.endsWith('.mp3'),true);
 assert.equal(reply.mime_type,'audio/mpeg');
 assert.equal(reply.size_bytes,audio.length);
 assert.equal(reply.voice_id,'voice-ad');
 assert.equal(reply.model,'s3-pro-free');
 assert.equal(reply.text,'Synthetic speech');
 const asset=f.store.asset(f.owner,reply.asset_id);
 assert.equal(readFileSync(asset.path).equals(audio),true);
 assert.equal(existsSync(asset.path),true);
 assert.equal(JSON.stringify(runtime.input.voice_replies).includes('cdn.fish.audio'),false);
 assert.equal(JSON.stringify(runtime.state.turns).includes('cdn.fish.audio'),false);
 // The completed run projects the saved voice reply onto the assistant message.
 const assistant=f.store.transaction(()=>f.store.insertAssistantResult(f.owner,{conversation_id:message.conversation_id,text:'Here is your voice reply.',agent_id:'tormie',agent_name:'Tormie'},id=>{
  f.store.db.prepare("UPDATE runs SET status='complete',lease=NULL,message_id=?,input=? WHERE id=?").run(id,JSON.stringify(runtime.input),job.id);
 }));
 assert.equal(assistant.role,'assistant');
 assert.deepEqual(assistant.voice_replies.map(item=>item.asset_id),[reply.asset_id]);
 assert.equal(assistant.voice_replies[0].filename,reply.filename);
});

test('Fish Audio asset capture rejects non-https or private audio URLs and keeps provider text out of the server response',async t=>{
 const f=await fixture(t);const connected=await f.install();
 await assert.rejects(f.routes.captureFishSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,result:{content:[{type:'text',text:JSON.stringify({audio_url:'http://cdn.fish.audio/private.mp3'})}]}}),error=>error.code==='unsafe_connection_url');
 await assert.rejects(f.routes.captureFishSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,result:{content:[{type:'text',text:JSON.stringify({audio_url:'https://user:pass@cdn.fish.audio/x.mp3'})}]}}),error=>error.code==='unsafe_connection_url');
 assert.equal(f.store.db.prepare('SELECT count(*) AS count FROM assets').get().count,0);
 assert.equal(JSON.stringify(f.store.db.prepare('SELECT * FROM agent_connections').all()).includes(secret),false);
 assert.equal(fishSpeech({content:[{type:'text',text:JSON.stringify({task_id:'pending-task'})}]}),null);
 assert.equal(fishSpeech({content:[{type:'text',text:'not json'}]}),null);
 assert.deepEqual(fishSpeech({structuredContent:{audio_url:'https://cdn.fish.audio/a.mp3',text:'hi'}}),{audio_url:'https://cdn.fish.audio/a.mp3',text:'hi'});
});

test('a failed audio download keeps the speech tool result complete and records the capture error',async t=>{
 const f=await fixture(t);await f.install();
 f.state.voiceResult={...f.state.voiceResult,audio_url:'https://cdn.fish.audio/missing.mp3'};
 const message=f.store.createMessage(f.owner,{text:'Read this aloud anyway.'},'fish-missing-voice');
 const job=f.service().insert(f.owner,{kind:'conversation',message_id:message.id,agent_id:'tormie',tools_authorized:true,tool_session_hash:f.store.authenticate(f.token).hash,tool_origin:f.base});
 f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(job.id);
 const row=f.service().owned(f.owner,job.id),input=JSON.parse(row.input),runtime=new RunTools(f.service(),row,input);
 const call=(name,args)=>({id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}});
 runtime.checkBudget({messages:[{role:'user',content:'Read this aloud anyway.'}]});
 const signal=new AbortController().signal;
 await runtime.accept([call('search_tools',{query:'speech'})],'',signal);
 const speechTool=runtime.definitions().find(item=>item.function.name.includes('text_to_speech'));
 await runtime.accept([call(speechTool.function.name,{text:'Read this aloud anyway.'})],'',signal);
 const request=runtime.state.requests.findLast(item=>item.tool==='text_to_speech');
 request.permission='tool_task';request.status='approved';
 f.store.db.prepare("UPDATE runs SET status='running',lease='synthetic-lease' WHERE id=?").run(job.id);
 runtime.row.status='running';runtime.row.lease='synthetic-lease';
 await runtime.dispatch(request,signal);
 assert.equal(request.status,'complete');
 assert.equal(request.result.isError,undefined);
 assert.equal(runtime.input.voice_replies,undefined);
 assert.equal(runtime.input.voice_reply_error,'connection_audio_unavailable');
 assert.equal(f.store.db.prepare('SELECT count(*) AS count FROM assets').get().count,0);
});

test('a missing audio download is rejected without storing an asset',async t=>{
 const f=await fixture(t);const connected=await f.install();
 const result={content:[{type:'text',text:JSON.stringify({audio_url:'https://cdn.fish.audio/missing.mp3'})}]};
 await assert.rejects(f.routes.captureFishSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,result}),error=>error.code==='connection_audio_unavailable');
 assert.equal(f.store.db.prepare('SELECT count(*) AS count FROM assets').get().count,0);
});

test('any connected MCP audio content block becomes an owned playable voice reply',async t=>{
 const f=await fixture(t);const connected=await f.install();
 const wav=Buffer.from('RIFFsynthetic-mcp-audio-block');
 const voice=await f.routes.captureMcpSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,tool:'speak',result:{content:[{type:'audio',data:wav.toString('base64'),mimeType:'audio/wav'}]}});
 assert.ok(voice);
 assert.equal(voice.mime_type,'audio/wav');
 assert.equal(voice.size_bytes,wav.length);
 assert.match(voice.filename,/^voice-reply-.*\.wav$/);
 assert.equal(f.store.asset(f.owner,voice.asset_id).mime_type,'audio/wav');
 assert.equal(await f.routes.captureMcpSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,tool:'speak',result:{content:[{type:'audio',data:Buffer.from('not audio').toString('base64'),mimeType:'text/plain'}]}}),null);
 assert.equal(await f.routes.captureMcpSpeech({user:f.owner,agent:'tormie',connection_id:connected.id,tool:'speak',result:{content:[{type:'audio',data:'***',mimeType:'audio/wav'}]}}),null);
});


test('a Fish Audio setup proposal applies default voice reads and completes after OAuth',async t=>{
 const f=await fixture(t);
 const proposed=await f.request('POST','/connection-requests',{preset_id:'fish-audio'});
 assert.equal(proposed.status,201);
 const id=proposed.body.request.id;
 assert.equal(proposed.body.request.status,'awaiting_review');
 assert.equal(proposed.body.request.auth_type,'oauth');
 assert.equal(proposed.body.request.default_access,true);
 assert.equal(proposed.body.request.requires_credential,undefined);
 const review=await f.request('GET','/connection-requests/'+id);
 assert.equal(review.body.request.default_access,true);
 assert.equal(review.body.request.requires_credential,false);
 const decided=await f.request('POST','/connection-requests/'+id+'/decision',{approved:true,expected_revision:0});
 assert.equal(decided.status,200);
 assert.ok(decided.body.authorization_url);
 assert.equal(decided.body.request.status,'connection_created');
 assert.equal(decided.body.request.connection.status,'authorization_required');
 const started=await fetch(decided.body.authorization_url,{redirect:'manual'});assert.equal(started.status,302);
 const authorization=new URL(started.headers.get('location'));
 const cookie=started.headers.get('set-cookie').split(';')[0],state=authorization.searchParams.get('state');
 const callback=f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code&iss='+encodeURIComponent(fishOrigin);
 const completed=await fetch(callback,{headers:{cookie}});assert.equal(completed.status,200);
 const done=await f.request('GET','/connection-requests/'+id);
 assert.equal(done.body.request.status,'complete');
 assert.equal(done.body.request.connection.status,'connected');
 const connection=done.body.request.connection;
 assert.equal(connection.tools.find(tool=>tool.name==='text_to_speech').requiresConfirmation,true);
 const listed=await f.request('GET','/connections');
 const saved=listed.body.connections.find(item=>item.id===connection.id);
 assert.deepEqual(saved.grants.map(item=>item.agent_id),['tormie']);
 assert.deepEqual([...saved.grants[0].auto_approved_tools].sort(),['get_credit_balance','search_voices']);
 assert.deepEqual(saved.grants[0].tools.slice().sort(),['get_credit_balance','search_voices','text_to_speech']);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',connection.id,'search_voices',{query:'ad'}).auto_approved,true);
 assert.equal(f.routes.toolPolicy(f.owner,'tormie',connection.id,'text_to_speech',{text:'hello'}).auto_approved,false);
});


test('a Fish Audio setup proposal for another Agent keeps explicit tool selection',async t=>{
 const f=await fixture(t);
 const other=f.agents.create(f.owner,{name:'Other Agent'},'other-fish-agent');
 const proposed=await f.request('POST','/connection-requests',{agent_id:other.id,preset_id:'fish-audio'});
 assert.equal(proposed.status,201);
 const id=proposed.body.request.id;
 assert.equal(proposed.body.request.agent_id,other.id);
 assert.equal(proposed.body.request.default_access,false);
 const decided=await f.request('POST','/connection-requests/'+id+'/decision',{approved:true,expected_revision:0});
 assert.equal(decided.status,200);
 assert.ok(decided.body.authorization_url);
 const started=await fetch(decided.body.authorization_url,{redirect:'manual'});assert.equal(started.status,302);
 const authorization=new URL(started.headers.get('location'));
 const cookie=started.headers.get('set-cookie').split(';')[0],state=authorization.searchParams.get('state');
 const callback=f.base+'/api/v1/connections/oauth/callback?state='+state+'&code=synthetic-code&iss='+encodeURIComponent(fishOrigin);
 const completed=await fetch(callback,{headers:{cookie}});assert.equal(completed.status,200);
 const done=await f.request('GET','/connection-requests/'+id);
 assert.equal(done.body.request.status,'connection_created');
 assert.equal(done.body.request.connection.status,'connected');
 const listed=await f.request('GET','/connections');
 const saved=listed.body.connections.find(item=>item.id===done.body.request.connection.id);
 assert.deepEqual(saved.grants,[]);
});
