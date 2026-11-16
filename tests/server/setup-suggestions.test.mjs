import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {configuration} from '../../server/config.mjs';

const output=catalog=>({summary:'Review these tools for your goal.',connections:catalog.connections.slice(0,1).map(c=>({key:c.key,tools:c.tools.slice(0,1).map(t=>t.key)})),skills:[],presets:catalog.presets.slice(0,1).map(p=>({key:p.key,reason:'Useful for the requested project.'}))});
async function fixture(t,{enabled=true,timeout=2000}={}){
 const {createApplication}=await import('../../server/http.mjs');
 const directory=mkdtempSync(join(tmpdir(),'tormie-setup-suggestions-'));
 const state={calls:0};
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,...(enabled?{DEEPSEEK_API_KEY:'synthetic-provider-secret'}:{}),TORMIE_AI_TIMEOUT_MS:String(timeout)}),startBackgroundWork:false,fetchImpl:async(url,options)=>{
  state.calls++;state.request=JSON.parse(options.body);state.options=options;
  state.catalog=JSON.parse(state.request.messages.at(-1).content).catalog;
  state.started?.();if(state.gate)await state.gate;
  if(state.fetchError)throw new Error('private upstream diagnostics');
  if(state.response)return state.response();
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(state.result??output(state.catalog))}}]});
 }});
 const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}/api/v1`;
 t.after(async()=>{state.release?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('setup@example.invalid','synthetic-pass').id,peer=app.store.createUser('peer@example.invalid','synthetic-pass').id;
 const token=app.store.issueSession(user).token,peerToken=app.store.issueSession(peer).token,apiToken=app.store.issueSession(user,{kind:'api',scopes:['space:read','agent:run']}).token;
 app.agents.resolve(user,'tormie');
 const consent=()=>app.store.privacy.update(user,{ai_processing:true,voice_transcription:false,disclosure_version:app.store.privacy.disclosure().version});consent();
 const request=async(input={goal:'Help me research a project',agent_id:'tormie'},{auth=token,owner=user,method='POST',path='/setup-suggestions'}={})=>{
  const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{}),...(owner?{'X-Tormie-User-ID':owner}:{})},...(method==='POST'?{body:JSON.stringify(input)}:{})});return {status:response.status,body:await response.json()};
 };
 const connect=(owner=user,status='connected')=>{const id=randomUUID();app.store.db.prepare('INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,tools,generation,updated_at,account_library) VALUES(?,?,?,?,?,?,?,?,?,?,1)').run(id,owner,'tormie','Synthetic app','https://private.example.invalid/secret-endpoint','bearer',status,JSON.stringify([{name:'project_search',description:'private tool description',inputSchema:{type:'object',properties:{secret:{const:'private schema'}}}}]),1,new Date().toISOString());return id;};
 return {app,state,user,peer,token,peerToken,apiToken,request,consent,connect};
}

test('suggestion support requires the existing configured compatible provider',async()=>{
 const {SetupSuggestions}=await import('../../server/setup-suggestions.mjs');
 for(const ai of [{enabled:false},{enabled:true,provider:'invented',key:'secret',model:'model',base_url:'https://provider.invalid'},{enabled:true,provider:'deepseek',model:'model',base_url:'https://api.deepseek.com'}])assert.equal(new SetupSuggestions({config:{ai}}).supported,false);
 assert.equal(new SetupSuggestions({config:{ai:configuration({DEEPSEEK_API_KEY:'synthetic'}).ai}}).supported,true);
});

test('HTTP returns exact read-only selections and transmits only explicit goal and bounded names',async t=>{
 const f=await fixture(t),id=f.connect();f.connect(f.peer);f.connect(f.user,'authorization_required');
 const skill=f.app.capabilities.skills.create(f.user,{name:'Project helper',instructions:'PRIVATE SKILL INSTRUCTIONS',resources:[{path:'references/private.md',text:'PRIVATE RESOURCE'}]});
 f.app.capabilities.hostCatalogs=()=>[{id:'host-local:secret',name:'Private Mac',location:'host',status:'connected',tools:[]}];
 const before=f.app.capabilities.getAgent(f.user,'tormie');
 const tables=['workspace_capability_setup','agent_capability_selection','connection_grants','agent_card_tool_policies','agent_conversation_tool_policies','connection_calls','connection_setup_requests','messages','runs','receipts'];
 const rows=()=>Object.fromEntries(tables.map(table=>[table,f.app.store.db.prepare(`SELECT * FROM ${table}`).all()]));
 const beforeRows=rows();
 f.state.response=()=>{const c=f.state.catalog.connections.find(c=>c.name==='Synthetic app'),s=f.state.catalog.skills.find(s=>s.name==='Project helper');return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...output(f.state.catalog),connections:[{key:c.key,tools:[c.tools[0].key]}],skills:[s.key]})}}]});};
 const result=await f.request();assert.equal(result.status,200,JSON.stringify(result.body));
 const selected=result.body.suggestion.setup;
 assert.deepEqual(selected.connections,[{id,tools:['project_search'],schemaHashes:{project_search:f.app.capabilities.catalog(f.user).find(c=>c.id===id).tools[0].schemaHash},autoApprovedTools:[]}]);
 assert.deepEqual(selected.skills,[{id:skill.id,version:1}]);assert.deepEqual(selected.links,[]);
 assert.deepEqual(f.app.capabilities.getAgent(f.user,'tormie'),before);
 assert.deepEqual(rows(),beforeRows,'suggesting setup cannot write setup, policies, calls, messages, runs or receipts');
 const sent=JSON.stringify(f.state.request);
 for(const secret of ['private.example','secret-endpoint','private tool description','private schema','PRIVATE SKILL','PRIVATE RESOURCE','Private Mac','account-conversations',f.peer,id,skill.id])assert.equal(sent.includes(secret),false,secret);
 assert.equal(f.state.options.redirect,'error');assert.equal(f.state.request.tools,undefined);assert.equal(f.state.request.stream,false);
 assert.equal((await f.request(null,{method:'GET',path:'/config'})).body.capabilities.setup_suggestions,true);
});

test('notes proposals use selected scope and never suggest collection saving or automatic calls',async t=>{
 const f=await fixture(t);const result=await f.request();assert.equal(result.status,200,JSON.stringify(result.body));
 const notes=result.body.suggestion.setup.connections[0];assert.equal(notes.id,'tormie-cards');assert.equal(notes.scope,'selected');assert.equal(notes.allowCollectionSave,false);assert.deepEqual(notes.autoApprovedTools,[]);
 assert.equal(f.state.catalog.connections.flatMap(c=>c.tools).some(t=>t.name==='tormie_collection_save'),false);
});

test('interactive identity, consent and configured provider are required before provider dispatch',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request(undefined,{auth:null})).status,401);
 assert.equal((await f.request(undefined,{auth:f.apiToken})).status,403);
 assert.equal((await f.request(undefined,{auth:f.peerToken})).status,409);
 f.app.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false});
 assert.equal((await f.request()).body.error.code,'ai_consent_required');assert.equal(f.state.calls,0);
 const g=await fixture(t,{enabled:false});assert.equal((await g.request()).status,503);assert.equal(g.state.calls,0);
 assert.equal((await g.request(null,{method:'GET',path:'/config'})).body.capabilities.setup_suggestions,false);
});

test('untrusted model output rejects invented or duplicate choices and authority fields',async t=>{
 const f=await fixture(t);
 for(const mutate of [v=>({...v,connections:[{key:'invented',tools:['t0']}]}),v=>({...v,connections:[{...v.connections[0],tools:['invented']}]}),v=>({...v,connections:[v.connections[0],v.connections[0]]}),v=>({...v,skills:['invented']}),v=>({...v,presets:[{key:'invented',reason:'Connect'}]}),v=>({...v,links:[{url:'https://attacker.invalid'}]}),v=>({...v,connections:[{...v.connections[0],scope:'library',autoApprovedTools:['*']}]}),v=>({...v,summary:'x'.repeat(10000)})]){
  f.state.response=()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(mutate(output(f.state.catalog)))}}]});
  const result=await f.request();assert.equal(result.status,502,JSON.stringify(result.body));assert.equal(result.body.error.code,'setup_suggestion_invalid');
 }
 assert.equal(f.app.capabilities.getAgent(f.user,'tormie').revision,0);
});

test('provider failure, malformed JSON, tool requests and oversized responses are honest errors',async t=>{
 const f=await fixture(t);
 for(const response of [()=>new Response('private provider failure',{status:500}),()=>Response.json({choices:[{finish_reason:'stop',message:{content:'not JSON'}}]}),()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{}',tool_calls:[{}]}}]}),()=>new Response('x'.repeat(70000)),()=>Response.json({choices:[]})]){
  f.state.response=response;const result=await f.request();assert.equal(result.status,502);assert.equal(JSON.stringify(result.body).includes('private provider failure'),false);
 }
 f.state.fetchError=true;f.state.response=null;assert.equal((await f.request()).status,502);
});

test('provider must finish normally with no malformed tool call fields',async t=>{
 const f=await fixture(t);
 for(const finish_reason of [undefined,null,'length','content_filter','tool_calls']){
  f.state.response=()=>Response.json({choices:[{finish_reason,message:{content:JSON.stringify(output(f.state.catalog))}}]});
  assert.equal((await f.request()).status,502,String(finish_reason));
 }
 f.state.response=()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output(f.state.catalog)),tool_calls:{}}}]});
 assert.equal((await f.request()).status,502);
});

test('explicit multiline goals are accepted, unsafe labels are withheld and catalog errors stay honest',async t=>{
 const f=await fixture(t);f.connect();f.app.store.db.prepare("UPDATE agent_connections SET name='https://private.invalid/path'").run();
 const result=await f.request({goal:'Help me plan\na project\twith notes',agent_id:'tormie'});
 assert.equal(result.status,200);assert.equal(JSON.stringify(f.state.request).includes('private.invalid'),false);
 assert.equal(JSON.parse(f.state.request.messages.at(-1).content).goal,'Help me plan\na project\twith notes');
 f.app.capabilities.catalog=()=>{throw new Error('private database diagnostics');};
 const failed=await f.request();assert.equal(failed.status,503);assert.equal(failed.body.error.code,'setup_catalog_unavailable');
});

test('a stalled provider response body also times out and releases admission',async t=>{
 const f=await fixture(t,{timeout:100});
 f.state.response=()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{'));}}));
 assert.equal((await f.request()).status,504);f.state.response=null;
 assert.equal((await f.request()).status,200);
});

test('unavailable and private-source Skill requirements cannot become setup selections',async t=>{
 const f=await fixture(t),id=f.connect();
 const available=f.app.capabilities.skills.create(f.user,{name:'Requires connected search',instructions:'Synthetic',requires:[{connectionId:id,tools:['project_search']}]});
 for(const [name,requires,resources] of [['Requires history',['account-conversations'],[]],['Requires Mac',['host-local:private'],[]],['Requires unavailable',['missing'],[]],['Requires script',[],[{path:'scripts/run.sh',text:'synthetic'}]]])f.app.capabilities.skills.create(f.user,{name,instructions:'Synthetic',requires,resources});
 f.state.response=()=>{
  assert.deepEqual(f.state.catalog.skills.map(s=>s.name),['Requires connected search']);
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...output(f.state.catalog),skills:[f.state.catalog.skills[0].key]})}}]});
 };
 // The default synthetic proposal selects notes, not the required external tool.
 assert.equal((await f.request()).status,502);
 f.state.response=()=>{const c=f.state.catalog.connections.find(c=>c.name==='Synthetic app');return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...output(f.state.catalog),connections:[{key:c.key,tools:[c.tools[0].key]}],skills:[f.state.catalog.skills[0].key]})}}]});};
 assert.deepEqual((await f.request()).body.suggestion.setup.skills,[{id:available.id,version:1}]);
});

test('Skills with missing referenced resources or unavailable script runners stay out of suggestions',async t=>{
 const f=await fixture(t);
 for(const input of [
  {name:'Missing reference',instructions:'Read references/missing.txt.',resources:[]},
  {name:'Missing script',instructions:'Run scripts/missing.sh.',resources:[]},
  {name:'Script runner unavailable',instructions:'Run scripts/ready.sh.',resources:[{path:'scripts/ready.sh',text:'Synthetic script'}]},
  {name:'Ready reference',instructions:'Read references/ready.txt.',resources:[{path:'references/ready.txt',text:'Synthetic reference'}]},
 ])f.app.capabilities.skills.create(f.user,input);
 assert.equal((await f.request()).status,200);
 assert.deepEqual(f.state.catalog.skills.map(s=>s.name),['Ready reference']);
});

test('session, account, catalog and consent changes fence late provider responses',async t=>{
 for(const change of ['session','account','catalog','consent','regrant','disclosure','skill']){
  const f=await fixture(t),id=f.connect();let started;const ready=new Promise(resolve=>{started=resolve;});f.state.started=started;f.state.gate=new Promise(resolve=>{f.state.release=resolve;});
  const skill=f.app.capabilities.skills.create(f.user,{name:'Helper',instructions:'Synthetic'});
  const pending=f.request();await ready;
  if(change==='session')f.app.store.revoke(f.token);
  if(change==='account')f.app.store.db.prepare('UPDATE sessions SET user_id=? WHERE hash=?').run(f.peer,f.app.store.authenticate(f.token).hash);
  if(change==='catalog')f.app.store.db.prepare("UPDATE agent_connections SET status='disconnected',generation=generation+1 WHERE id=?").run(id);
  if(change==='consent'||change==='regrant')f.app.store.privacy.update(f.user,{ai_processing:false,voice_transcription:false});
  if(change==='regrant')f.consent();
  if(change==='disclosure')f.app.config.ai.model='different-model';
  if(change==='skill')f.app.capabilities.skills.update(f.user,skill.id,{expected_version:1,name:'Helper',instructions:'Changed'});
  f.state.release();const result=await pending;assert.ok([401,403,409].includes(result.status),change+JSON.stringify(result.body));assert.equal(result.body.suggestion,undefined);
 }
});

test('one active request per user, bounded input and hard provider timeout release admission',async t=>{
 const f=await fixture(t,{timeout:100});
 let started;const ready=new Promise(resolve=>{started=resolve;});f.state.started=started;f.state.gate=new Promise(resolve=>{f.state.release=resolve;});
 const pending=f.request();await ready;assert.equal((await f.request()).status,429);
 assert.equal((await pending).status,504);f.state.release();f.state.gate=null;
 assert.equal((await f.request()).status,200);
 for(const input of [{goal:' ',agent_id:'tormie'},{goal:'x'.repeat(5000),agent_id:'tormie'},{goal:'goal',agent_id:'tormie',history:[]}])assert.equal((await f.request(input)).status,400);
 assert.equal((await f.request({goal:'x'.repeat(20000),agent_id:'tormie'})).status,413);
});
