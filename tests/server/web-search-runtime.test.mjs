import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {WebSearchTools} from '../../server/web-search.mjs';
import {AgentModule} from '../../server/agents.mjs';
import {CapabilityLibrary} from '../../server/capability-library.mjs';
import {CardToolRoutes} from '../../server/card-tool-routes.mjs';
import {ConversationTools} from '../../server/conversation-tools.mjs';
import {createConnectionRoutes} from '../../server/connections.mjs';
const reply=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
const call=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
async function until(read){for(let n=0;n<500;n++){const value=read();if(value)return value;await new Promise(r=>setTimeout(r,5));}throw Error('Synthetic web-tool runtime did not settle.');}

test('real web adapters require two reviewed actions and preserve public sources in the model continuation',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-web-runtime-')),store=new Store(directory),user=store.createUser('web-runtime@example.invalid','synthetic-password'),session=store.issueSession(user.id),requests=[];
 const fetchImpl=async(url,options)=>{
  const input=JSON.parse(options.body);
  if(String(url).includes('/v1/tools/')){
   requests.push({url:String(url),input});
   if(String(url).endsWith('/search'))return new Response(JSON.stringify({results:[{url:'https://example.com/public-source',title:'Public source',snippet:'Synthetic snippet.',summary:'Synthetic evidence.',date:'2026-11-11T00:00:00Z'}]}));
   return new Response(JSON.stringify({title:'Public source',content:'# Synthetic page\n\nPublic evidence.'}));
  }
  const turns=input.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(x.content));
  if(!turns.length)return reply(call('search_tools',{query:'web search fetch'}));
  if(turns.length===1)return reply(call('web_search',{queries:['synthetic public source']}));
  if(turns.length===2)return reply(call('web_fetch',{url:'https://example.com/public-source'}));
  assert.equal(turns.at(-1).result.kind,'web_fetch');assert.equal(turns.at(-1).result.url,'https://example.com/public-source');
  return reply({content:'Synthetic evidence. [Public source](https://example.com/public-source)'});
 };
 const config={ai:{enabled:true,base_url:'https://model.invalid',key:'synthetic-model',model:'synthetic',concurrency:1,timeout_ms:5000,input_budget:18000},web_search:{enabled:true,key:'synthetic-web',timeout_ms:5000}};
 const webTools=new WebSearchTools({config,fetchImpl}),runs=new RunService({store,config,fetchImpl,webTools,connections:{searchTools:async()=>[]}});
 t.after(async()=>{await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'PRIVATE_SYNTHETIC_CONTEXT: research a public source without including this marker.'},randomUUID()),run=runs.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});runs.start();
 for(let n=0;n<2;n++){
  const pending=await until(()=>{const current=runs.get(user.id,run.id);if(current.status==='failed')throw Error(JSON.stringify(current.error));return current.status==='awaiting_approval'&&current.tool_requests.length===n+1&&current;});
  assert.equal(requests.length,n);runs.decideTool(user.id,run.id,pending.tool_requests[n].id,true,'approve-'+n,sha(session.token));
 }
 const complete=await until(()=>{const current=runs.get(user.id,run.id);return current.status==='complete'&&current;});
 assert.equal(requests.length,2);assert.doesNotMatch(JSON.stringify(requests),/PRIVATE_SYNTHETIC_CONTEXT|ori_question|synthetic-web|synthetic-model/);
 assert.equal(complete.tool_requests[0].result.sources[0].published_at,'2026-11-11T00:00:00Z');assert.match(complete.partial_text,/https:\/\/example.com\/public-source/);
});

for (const scenario of ['fetch','revoke','discovery','masked','namespaced']) test({
  fetch:'saved reference links are discovered by ID and fetched only after exact review',
  revoke:'withdrawing a saved link invalidates an already displayed fetch review',
  discovery:'withdrawing a saved link excludes a reply based on its private label',
  masked:'reference discovery masks URLs in labels and caller-supplied IDs',
  namespaced:'a reference namespace first loads the list, then loads exact URL review after listing'
}[scenario], async t => {
 const directory=mkdtempSync(join(tmpdir(),'tormie-link-runtime-'));
 const store=new Store(directory);
 const user=store.createUser('reference-runtime@example.invalid','synthetic-password');
 const session=store.issueSession(user.id);
 const link={id:randomUUID(),label:'Synthetic handbook',url:'https://example.com/reference-only-path'};
 if(scenario==='masked')Object.assign(link,{id:link.url,label:'Handbook '+link.url});
 const pages=[];
 let modelCalls=0;
 const modelInputs=[];
 const fetchImpl=async(url,options)=>{
  const input=JSON.parse(options.body);
  if(String(url).endsWith('/tools/fetch')){
   pages.push(input);
   return new Response(JSON.stringify({title:'Synthetic handbook',content:'Page evidence.'}));
  }
  modelCalls++;
  modelInputs.push(input);
  const turns=input.messages.filter(item=>item.role==='tool').map(item=>JSON.parse(item.content));
  const namespaced=scenario==='namespaced';
  if(namespaced && modelCalls===1){
   assert.ok(!input.tools.some(tool=>tool.function.name.startsWith('tormie_reference_link')));
   return reply(call('load_tool_namespace',{namespace:'references'}));
  }
  const round=modelCalls-Number(namespaced);
  if(round===1){
   assert.ok(input.tools.some(tool=>tool.function.name==='tormie_reference_links_list'));
   assert.ok(!input.tools.some(tool=>tool.function.name==='tormie_reference_link_fetch'));
   return reply(call('tormie_reference_links_list',{}));
  }
  if(round===2){
   assert.ok(input.tools.some(tool=>tool.function.name==='tormie_reference_link_fetch'));
   const references=turns.at(-1).references;
   const [reference]=references;
   assert.equal(references.length,1);
   assert.notEqual(reference.id,link.id);
   assert.equal(reference.label,scenario==='masked'?'Saved reference 1':link.label);
   assert.doesNotMatch(JSON.stringify(input),/reference-only-path/);
   if(scenario==='discovery')return reply({content:link.label});
   return reply(call('tormie_reference_link_fetch',{id:reference.id}));
  }
  assert.equal(turns.at(-1).result.kind,'web_fetch');
  return reply({content:'Page evidence.'});
 };
 const config={ai:{enabled:true,base_url:'https://model.invalid',key:'synthetic-model',model:'synthetic',concurrency:1,timeout_ms:5000,input_budget:18000,tool_namespaces:scenario==='namespaced'},web_search:{enabled:true,key:'synthetic-web',timeout_ms:5000}};
 const webTools=new WebSearchTools({config,fetchImpl});
 const agents=new AgentModule(store);
 const cardTools=new CardToolRoutes({store,agents});
 const conversationTools=new ConversationTools(store,agents);
 const connections=createConnectionRoutes({store,agents,config:{directory}});
 const capabilities=new CapabilityLibrary({store,agents,connections,cardTools,conversationTools});
 capabilities.saveAgent(user.id,'tormie',{expected_revision:0,mode:'custom',setup:{connections:[],skills:[],links:[link]}});
 const runs=new RunService({store,config,fetchImpl,webTools,capabilities,connections,agents,cardTools,conversationTools});
 t.after(async()=>{await runs.close();await connections.close?.();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'Read the handbook I saved.'},randomUUID());
 const run=runs.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 runs.start();
 if(scenario==='discovery'){
  const complete=await until(()=>{
   const latest=runs.get(user.id,run.id);
   if(latest.status==='failed')throw Error(JSON.stringify(latest.error));
   return latest.status==='complete'&&latest;
  });
  const result=conversationTools.evidence.message(user.id,complete.message_id);
  conversationTools.evidence.capabilities=capabilities;
  const inspect=()=>conversationTools.evidence.inspect(user.id,result,undefined,{agent_id:'tormie'}).state;
  assert.equal(inspect(),'eligible');
  capabilities.saveAgent(user.id,'tormie',{expected_revision:1,mode:'none'});
  assert.equal(inspect(),'ineligible');
  assert.equal(pages.length,0);
  return;
 }
 const pending=await until(()=>{
  const current=runs.get(user.id,run.id);
  if(current.status==='failed')throw Error(JSON.stringify(current.error));
  return current.status==='awaiting_approval'&&current;
 });
 assert.deepEqual(pages,[]);
 assert.doesNotMatch(JSON.stringify(modelInputs[0]),/reference-only-path|Synthetic handbook/);
 assert.equal(modelInputs[0].tools.some(tool=>tool.function.name==='tormie_reference_links_list'),scenario!=='namespaced');
 const [request]=pending.tool_requests;
 assert.equal(request.tool,'web_fetch');
 assert.deepEqual(request.arguments,{url:link.url});
 if(scenario==='revoke'){
  capabilities.saveAgent(user.id,'tormie',{expected_revision:1,mode:'none'});
  assert.throws(()=>runs.decideTool(user.id,run.id,request.id,true,'approve-reference',sha(session.token)),
   {code:'capability_permission_changed'});
  assert.equal(modelCalls,2);
  assert.deepEqual(pages,[]);
  return;
 }
 runs.decideTool(user.id,run.id,request.id,true,'approve-reference',sha(session.token));
 const complete=await until(()=>runs.get(user.id,run.id).status==='complete');
 assert.equal(complete,true);
 assert.deepEqual(pages,[{url:link.url}]);
});

test('web search and fetch are resident and repeated discovery is idempotent',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-namespace-runtime-'));
 const store=new Store(directory);
 const user=store.createUser('namespace-runtime@example.invalid','synthetic-password');
 const session=store.issueSession(user.id);
 const inputs=[];
 let connectorQueries=0;
 const fetchImpl=async(_url,options)=>{
  const input=JSON.parse(options.body);
  inputs.push(input);
  return reply(inputs.length===1
   ? call('load_tool_namespace',{namespace:'web'})
   : {content:'The web namespace is ready.'});
 };
 const config={ai:{enabled:true,base_url:'https://model.invalid',model:'synthetic',key:'synthetic-key',tool_namespaces:true,timeout_ms:5000,input_budget:18000},web_search:{enabled:true,key:'synthetic-key'}};
 const runs=new RunService({store,config,fetchImpl,webTools:new WebSearchTools({config,fetchImpl}),connections:{searchTools:async()=>{connectorQueries++;return [];}}});
 t.after(async()=>{await runs.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'Find a web tool.'},randomUUID());
 const run=runs.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(session.token)});
 runs.start();
 const result=await until(()=>{
  const latest=runs.get(user.id,run.id);
  return ['complete','failed'].includes(latest.status)&&latest;
 });
 assert.equal(result.status,'complete',JSON.stringify(result.error));
 const before=inputs[0].tools.map(entry=>entry.function.name);
 const after=inputs[1].tools.map(entry=>entry.function.name);
 assert.ok(before.includes('load_tool_namespace'));
 assert.deepEqual(before.filter(name=>name.startsWith('web_')).sort(),['web_fetch','web_search']);
 assert.deepEqual(after,before);
 assert.equal(connectorQueries,0);
 assert.deepEqual(result.tool_requests,[]);
});
