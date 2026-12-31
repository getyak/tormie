import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {CardToolRoutes} from '../../server/card-tool-routes.mjs';
import {ConversationTools} from '../../server/conversation-tools.mjs';
import {createConnectionRoutes} from '../../server/connections.mjs';
import {CapabilityLibrary} from '../../server/capability-library.mjs';
const empty=()=>({connections:[],skills:[],links:[]});
const a='00000000-0000-4000-8000-000000000091',b='00000000-0000-4000-8000-000000000092';
const tool=(type='string')=>({name:'search',inputSchema:{type:'object',properties:{query:{type}}}});
function fixture(t){const directory=mkdtempSync(join(tmpdir(),'tormie-review-')),store=new Store(directory);t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});const user=store.createUser('synthetic-review@example.invalid','synthetic-password').id,agents=new AgentModule(store),cards=new CardToolRoutes({store,agents}),history=new ConversationTools(store,agents),connections=createConnectionRoutes({store,agents,config:{directory}}),library=new CapabilityLibrary({store,agents,connections,cardTools:cards,conversationTools:history});for(const id of [a,b])store.db.prepare("INSERT INTO agent_connections(id,user_id,agent_id,name,url,auth_type,status,tools,updated_at,account_library) VALUES(?,?,'tormie','Synthetic research','https://synthetic.invalid','none','connected',?,?,1)").run(id,user,JSON.stringify([tool()]),new Date().toISOString());const session=store.authenticate(store.issueSession(user).token);const reviewed=setup=>({...setup,connections:setup.connections.map(c=>({...c,schemaHashes:Object.fromEntries(c.tools.map(name=>[name,library.catalog(user).find(d=>d.id===c.id).tools.find(t=>t.name===name).schemaHash]))}))});const mutate=async kind=>{if(kind==='cards'){const current=cards.snapshot(user,'tormie');return cards.save(user,'tormie',{expected_generation:current.generation,enabled:false,tools:[],scope:{kind:'selected',refs:[]}},'legacy-cards');}if(kind==='history'){const current=history.snapshot(user,'tormie');return history.save(user,'tormie',{expected_generation:current.generation,enabled:false,tools:[]},'legacy-history');}const path=`/agents/tormie/connections/${b}/policy`;let status;await connections.handle({headers:{}},{},{path,method:'PUT',session,origin:'https://tormie.example.invalid',url:new URL(path,'https://tormie.example.invalid'),json:(_r,s)=>status=s,data:async()=>({enabled:true,tools:['search'],auto_approved_tools:[]})});assert.equal(status,200);};return {store,user,agents,cards,history,connections,library,reviewed,mutate};}
for(const kind of ['cards','history','other-connection'])test(`unrelated legacy ${kind} edit preserves reviewed changed-schema tuple`,async t=>{const f=fixture(t),setup=f.reviewed({...empty(),connections:[a,b].map(id=>({id,tools:['search'],autoApprovedTools:[]}))});f.library.saveWorkspace(f.user,{expected_revision:0,setup});f.library.saveAgent(f.user,'tormie',{expected_revision:0,expected_workspace_revision:1,mode:'workspace'});const old=f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a);f.store.db.prepare('UPDATE agent_connections SET tools=?,generation=generation+1 WHERE id=?').run(JSON.stringify([tool('number')]),a);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);await f.mutate(kind);assert.deepEqual(f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a),old);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);});
test('removed external tool cannot prevent an unrelated legacy permission revocation',async t=>{const f=fixture(t),setup=f.reviewed({...empty(),connections:[{id:a,tools:['search'],autoApprovedTools:[]}]});f.library.saveAgent(f.user,'tormie',{expected_revision:0,mode:'custom',setup});const old=f.library.getAgent(f.user,'tormie').setup.connections[0];f.store.db.prepare('UPDATE agent_connections SET tools=?,generation=generation+1 WHERE id=?').run('[]',a);await f.mutate('cards');assert.deepEqual(f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a),old);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);});
test('workspace inheritance requires the exact reviewed defaults revision inside the mutation',t=>{const f=fixture(t);const reviewed=f.library.getWorkspace(f.user);f.library.saveWorkspace(f.user,{expected_revision:0,setup:f.reviewed({...empty(),connections:[{id:a,tools:['search'],autoApprovedTools:[]}]})});assert.throws(()=>f.library.saveAgent(f.user,'tormie',{expected_revision:0,expected_workspace_revision:reviewed.revision,mode:'workspace'}),{code:'setup_revision_conflict'});assert.equal(f.library.getAgent(f.user,'tormie').revision,0);assert.equal(f.store.db.prepare('SELECT count(*) n FROM connection_grants WHERE user_id=?').get(f.user).n,0);});
test('payload-bound workspace and Agent receipts recover a lost successful acknowledgment without a second grant mutation',t=>{const f=fixture(t),payload={expected_revision:0,setup:f.reviewed({...empty(),connections:[{id:a,tools:['search'],autoApprovedTools:[]}]})};const first=f.library.saveWorkspace(f.user,payload,'save-defaults-once');assert.deepEqual(f.library.saveWorkspace(f.user,payload,'save-defaults-once'),first);assert.throws(()=>f.library.saveWorkspace(f.user,{...payload,setup:empty()},'save-defaults-once'),{code:'idempotency_mismatch'});const selection={expected_revision:0,expected_workspace_revision:1,mode:'workspace'},agent=f.library.saveAgent(f.user,'tormie',selection,'apply-once'),generation=f.cards.snapshot(f.user,'tormie').generation;assert.deepEqual(f.library.saveAgent(f.user,'tormie',selection,'apply-once'),agent);assert.equal(f.cards.snapshot(f.user,'tormie').generation,generation);});
test('unified tool selections cannot grant an unreviewed current schema',t=>{const f=fixture(t);assert.throws(()=>f.library.saveWorkspace(f.user,{expected_revision:0,setup:{...empty(),connections:[{id:a,tools:['search'],autoApprovedTools:[]}]}}),{code:'invalid_capability_setup'});});
test('stats filters use selected exact revision metadata and apply exact-version discussion exclusions inside the count',t=>{const f=fixture(t),record=f.store.createRecord(f.user,{text:'Synthetic original',tags:['#Reviewed']},'stats-reviewed');f.store.updateRecord(f.user,record.id,{expected_version:1,text:'Synthetic later',tags:['#LaterSecret']},'stats-later');const scope={kind:'selected',refs:[{record_id:record.id,version:1}]};assert.equal(f.cards.executor.execute(f.user,'tormie_notes_stats',{filters:{tags:['#LaterSecret']}},{scope}).count,0);assert.equal(f.cards.executor.execute(f.user,'tormie_notes_stats',{filters:{tags:['#Reviewed']}},{scope}).count,1);assert.equal(f.cards.executor.execute(f.user,'tormie_notes_stats',{}, {scope,excludedSources:[{record_id:record.id,version:1,coordinate:'original_text'}]}).count,0);assert.equal(f.cards.executor.execute(f.user,'tormie_notes_stats',{}, {scope:{kind:'library'},excludedSources:[{record_id:record.id,version:2,coordinate:'original_text'}]}).count,0);});

test('conversation-only mode advertises no service tools and rejects forged built-in discovery or actions',async t=>{const {RunTools}=await import('../../server/run-tools.mjs');const f=fixture(t);f.library.saveAgent(f.user,'tormie',{expected_revision:0,mode:'none'});const manifest=f.library.resolve(f.user,'tormie'),session=f.store.authenticate(f.store.issueSession(f.user).token);let attempted=0;const service={store:f.store,agents:f.agents,connections:f.connections,capabilities:f.library,sources(){},current:()=>true,agentTools:{searchTools:()=>{attempted++;return [];}},webTools:{searchTools:()=>{attempted++;return [];}}};const runtime=new RunTools(service,{kind:'conversation',user_id:f.user},{agent_id:'tormie',tools_authorized:true,tool_session_hash:session.hash,capability_manifest:manifest});assert.deepEqual(runtime.definitions(),[]);await assert.rejects(runtime.accept([{id:'forged',type:'function',function:{name:'search_tools',arguments:'{"query":"agents web"}'}}],'',new AbortController().signal),{code:'tools_unavailable'});assert.throws(()=>runtime.policy({connection_id:'tormie-web',tool:'web_fetch'}),{code:'tools_unavailable'});assert.equal(attempted,0);});

test('service stats call honors discussion exclusions despite returning no source references',async t=>{const {RunService}=await import('../../server/runs.mjs');const f=fixture(t),record=f.store.createRecord(f.user,{text:'SYNTHETIC_EXCLUDED_NOTE'},'excluded-stats');f.cards.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_stats'],scope:{kind:'library'}},'enable-count');const session=f.store.authenticate(f.store.issueSession(f.user).token),bodies=[];const service=new RunService({store:f.store,agents:f.agents,connections:f.connections,cardTools:f.cards,conversationTools:f.history,capabilities:f.library,config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic',input_budget:24000,output_tokens:128,timeout_ms:5000}},fetchImpl:async(_url,options)=>{const body=JSON.parse(options.body);bodies.push(body);const results=body.messages.filter(m=>m.role==='tool'),request=results.length===0?['search_tools',{query:'tormie_notes_stats'}]:results.length===1?['tormie_notes_stats',{}]:null;return Response.json({choices:[{finish_reason:request?'tool_calls':'stop',message:request?{tool_calls:[{id:'count-'+bodies.length,type:'function',function:{name:request[0],arguments:JSON.stringify(request[1])}}]}:{content:'There are zero notes within this discussion ceiling.'}}]});}});try{const message=f.store.createMessage(f.user,{text:'Count visible notes.'},'count-message'),run=service.insert(f.user,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:session.hash});const input=JSON.parse(service.owned(f.user,run.id).input);input.excluded_sources=[{record_id:record.id,version:1,coordinate:'original_text'}];f.store.db.prepare("UPDATE runs SET status='running',lease='stats-review',input=? WHERE id=?").run(JSON.stringify(input),run.id);await service.execute(service.owned(f.user,run.id),new AbortController());const done=service.get(f.user,run.id);assert.equal(done.status,'complete',JSON.stringify(done.error));assert.equal(done.tool_requests[0].result.count,0);assert.equal(JSON.stringify(bodies).includes('SYNTHETIC_EXCLUDED_NOTE'),false);}finally{await service.close();}});

test('selected stats exclude Trash through the saved policy without reading a removed source body',async t=>{const f=fixture(t),record=f.store.createRecord(f.user,{text:'Synthetic selected before Trash'},'stats-trash'),grant=f.cards.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_stats'],scope:{kind:'selected',refs:[{record_id:record.id,version:1}]}},'grant-selected-stats');f.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),record.id);const result=await f.cards.invokeTool({user:f.user,agent:'tormie',name:'tormie_notes_stats',arguments:{},frozen:grant});assert.equal(result.count,0);assert.equal(result.scope,'selected');assert.equal(JSON.stringify(result).includes(record.id),false);});

test('missing legacy schemas remain omitted string-map entries and cannot gain a rediscovered tool after an unrelated edit',async t=>{const f=fixture(t);f.store.db.prepare('UPDATE agent_connections SET tools=? WHERE id=?').run('[]',a);f.store.db.prepare('INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,1,?,?,0,0)').run(a,f.user,'tormie',JSON.stringify(['search']),'[]');const legacy=f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a);assert.deepEqual(legacy.schemaHashes,{});assert.deepEqual(legacy.tools,['search']);await f.mutate('cards');f.store.db.prepare('UPDATE agent_connections SET tools=?,generation=generation+1 WHERE id=?').run(JSON.stringify([tool('number')]),a);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);assert.deepEqual(f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a).schemaHashes,{});});

test('legacy stored schema objects retain their exact hash before the first unified setup review',async t=>{const f=fixture(t);f.store.db.prepare('INSERT INTO connection_grants(connection_id,user_id,agent_id,enabled,tools,auto_approved_tools,revision,legacy_full) VALUES(?,?,?,1,?,?,0,0)').run(a,f.user,'tormie',JSON.stringify([tool('string')]),'[]');const oldHash=f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a).schemaHashes.search;f.store.db.prepare('UPDATE agent_connections SET tools=?,generation=generation+1 WHERE id=?').run(JSON.stringify([tool('number')]),a);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);await f.mutate('cards');assert.equal(f.library.getAgent(f.user,'tormie').setup.connections.find(c=>c.id===a).schemaHashes.search,oldHash);assert.equal(f.connections.toolPolicy(f.user,'tormie',a,'search').enabled,false);});

test('previously reviewed first-party searches survive a documentation-only schema update', t => {
 const f=fixture(t);
 const current=f.reviewed({...empty(),connections:[{id:'tormie-cards',tools:['tormie_notes_search'],scope:'library'}]});
 f.library.saveWorkspace(f.user,{expected_revision:0,setup:current});
 f.library.saveAgent(f.user,'tormie',{mode:'workspace',expected_revision:0,expected_workspace_revision:1});
 const previous=structuredClone(current);
 for (const prior of ['24ed892cfff10d603d974f283403b9728f9a1a97540776cf43293c4511ce274c', 'fc801dff095d50eaadd21f6d0d53d1e3ff090c92dabe8affee5898e61f30d1b5', '184574ac27b064d93ba871daac43a33266d7b12e62cc601556461f524ddcd5dc', '941cf48ce1f1e81e49424594e787e677265972eb4a123c05498dafa66fbf25a4']) {
  previous.connections[0].schemaHashes.tormie_notes_search=prior;
  f.store.db.prepare('UPDATE workspace_capability_setup SET setup=? WHERE user_id=?').run(JSON.stringify(previous),f.user);
  assert.equal(f.library.getAgent(f.user,'tormie').manifest.connections[0].tools[0].name,'tormie_notes_search');
  assert.deepEqual(f.library.getWorkspace(f.user).setup.connections[0].schemaHashes,current.connections[0].schemaHashes);
 }
 previous.connections[0].schemaHashes.tormie_notes_search='a'.repeat(64);
 f.store.db.prepare('UPDATE workspace_capability_setup SET setup=? WHERE user_id=?').run(JSON.stringify(previous),f.user);
 assert.deepEqual(f.library.getAgent(f.user,'tormie').manifest.connections[0].tools,[]);
});

for (const stream of [false,true]) test('granted parallel note searches share a model round and bound evidence ('+(stream?'SSE':'JSON')+')',async t=>{
 const {RunService}=await import('../../server/runs.mjs');
 const f=fixture(t),terms=['alpha','bravo','charlie'],bodies=[];
 for(const term of terms)for(let index=0;index<12;index++)
  f.store.createRecord(f.user,{text:`Synthetic ${term} ${index} `+' with bounded evidence and original context.'.repeat(40)},term+index);
 f.cards.save(f.user,'tormie',{expected_generation:0,enabled:true,tools:['tormie_notes_search'],scope:{kind:'library'}},'enable-notes-search');
 let active=0,release;
 const gate=new Promise(resolve=>release=resolve),invoke=f.cards.invokeTool.bind(f.cards);
 f.cards.invokeTool=async input=>{
  active++;
  if(active===3)release();
  await Promise.race([gate,new Promise(resolve=>setTimeout(resolve,500))]);
  return invoke(input);
 };
 const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
 const service=new RunService({store:f.store,agents:f.agents,connections:f.connections,cardTools:f.cards,conversationTools:f.history,capabilities:f.library,
  config:{ai:{enabled:true,key:'synthetic',base_url:'https://synthetic.invalid',model:'synthetic',input_budget:24000,output_tokens:128,timeout_ms:6000}},
  fetchImpl:async(_url,options)=>{
   const body=JSON.parse(options.body);bodies.push(body);
   const n=body.messages.filter(m=>m.role==='tool').length;
   const calls=n===0?[call('search_tools',{query:'tormie_notes_search'},'discovery')]:n===1?terms.map(term=>call('tormie_notes_search',{query:term,mode:'hybrid'},term)):null;
   if(!stream||!calls)return Response.json({choices:[{finish_reason:calls?'tool_calls':'stop',message:calls?{tool_calls:calls}:{content:'I found separate notes for the three subjects.'}}]});
   const chunk=(choice)=>'data: '+JSON.stringify({choices:[choice]})+'\n\n';
   return new Response(chunk({delta:{tool_calls:calls.map((item,index)=>({...item,index}))}})+
    chunk({delta:{},finish_reason:'tool_calls'})+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  }});
 try {
  const message=f.store.createMessage(f.user,{text:'Compare independent subjects. '+'Background '.repeat(300)},'parallel-message');
  const run=service.insert(f.user,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:f.store.authenticate(f.store.issueSession(f.user).token).hash});
  f.store.db.prepare("UPDATE runs SET status='running',lease='parallel-search' WHERE id=?").run(run.id);
  await service.execute(service.owned(f.user,run.id),new AbortController());
  const done=service.get(f.user,run.id);
  assert.equal(done.status,'complete',JSON.stringify(done.error));
  assert.equal(bodies.length,3);
  assert.equal(bodies[1].parallel_tool_calls,true);
  assert.equal(active,3);
  assert.equal(done.tool_requests.length,3);
  assert.ok(done.tool_requests.every(request=>request.status==='complete'&&request.result.items.length&&Buffer.byteLength(JSON.stringify(request.result))<=3000));
  assert.deepEqual(bodies[2].messages.filter(m=>m.role==='tool').slice(1).map(m=>m.tool_call_id).sort(),[...terms].sort());
 }finally{await service.close();}
});
