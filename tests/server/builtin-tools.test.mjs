import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store,sha} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';

const response=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'content-type':'application/json'}});
const call=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
async function until(read){for(let n=0;n<300;n++){const value=read();if(value)return value;await new Promise(r=>setTimeout(r,5));}throw Error('Synthetic built-in tool did not settle.');}

for(const kind of ['web','agent'])test(`${kind} built-in uses actual discovery, exact approval and typed result`,async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-builtin-')),store=new Store(directory),user=store.createUser('builtin@example.invalid','synthetic-password'),session=store.issueSession(user.id);
 let invoked=0;const name=kind==='web'?'web_search':'tormie_agents_list';
 const descriptor={connection_id:kind==='web'?'tormie-web':'tormie-agents',service:'Synthetic built-in',name,function_name:name,description:'Read synthetic evidence.',inputSchema:{type:'object',properties:{},additionalProperties:false},generation:1,schema_hash:'synthetic-v1'};
 const adapter={searchTools:()=>[descriptor],toolPolicy:()=>({enabled:true,auto_approved:false,generation:1,schema_hash:'synthetic-v1'}),invokeTool:async input=>{assert.equal(input.approved,true);invoked++;return {external_data:true,sources:[{title:'Synthetic source',url:'https://example.com/source'}]};}};
 const connections={reviewTool:async()=>{throw Error('Built-in tools must use their own review policy, never the connection broker.');},searchTools:async()=>{throw Error('A built-in-only invocation must not discover external MCP tools.');},toolPolicy:()=>{throw Error('Built-in must not become an arbitrary connection.');}};
 const bodies=[];const fetchImpl=async(_url,options)=>{const body=JSON.parse(options.body);bodies.push(body);const turns=body.messages.filter(x=>x.role==='tool');return response(!turns.length?call('search_tools',{query:name}):turns.length===1?call(name,{}):{content:'Confirmed synthetic result.'});};
 const config={ai:{enabled:true,base_url:'https://provider.invalid',key:'synthetic-key',model:'synthetic',concurrency:1,timeout_ms:5000,input_budget:16000}};
 const service=new RunService({store,config,connections,fetchImpl,...(kind==='web'?{webTools:adapter}:{agentTools:adapter})});
 t.after(async()=>{await service.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'Use this synthetic tool.'},randomUUID()),run=service.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,builtin_tools_only:true,tool_session_hash:sha(session.token)});service.start();
 const waiting=await until(()=>{const r=service.get(user.id,run.id);if(r.status==='failed')throw Error(JSON.stringify(r.error));return r.status==='awaiting_approval'&&r;});
 assert.equal(invoked,0);service.decideTool(user.id,run.id,waiting.tool_requests[0].id,true,'synthetic-approval',sha(session.token));
 const done=await until(()=>{const r=service.get(user.id,run.id);return r.status==='complete'&&r;});
 assert.equal(invoked,1);assert.equal(done.tool_requests[0].result.sources[0].url,'https://example.com/source');
 assert.equal(store.listMessages(user.id,{}).messages.filter(x=>x.role==='user').length,1);
 assert.ok(bodies.at(-1).messages.some(x=>x.role==='tool'&&x.content.includes('external_data')));
});

test('delegation receipt suspends and releases a single model worker',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-waiting-')),store=new Store(directory),user=store.createUser('waiting@example.invalid','synthetic-password'),session=store.issueSession(user.id);
 const taskID=randomUUID(),name='tormie_agent_delegate',descriptor={connection_id:'tormie-agents',service:'Agents',name,function_name:name,description:'Delegate a synthetic task.',inputSchema:{type:'object',properties:{}},generation:1,schema_hash:'delegate-v1'};
 const agentTools={searchTools:()=>[descriptor],toolPolicy:()=>({enabled:true,auto_approved:false,generation:1,schema_hash:'delegate-v1'}),invokeTool:async()=>({delegation:{id:taskID,status:'queued'},pending:true})};
 const connections={searchTools:async()=>[]};
 const fetchImpl=async(_url,options)=>response(call(JSON.parse(options.body).messages.some(x=>x.role==='tool')?name:'search_tools',JSON.parse(options.body).messages.some(x=>x.role==='tool')?{}:{query:'delegate'}));
 const service=new RunService({store,config:{ai:{enabled:true,base_url:'https://provider.invalid',key:'synthetic',model:'synthetic',timeout_ms:5000,concurrency:1,input_budget:16000}},fetchImpl,connections,agentTools});
 t.after(async()=>{await service.close();store.close();rmSync(directory,{recursive:true,force:true});});
 const message=store.createMessage(user.id,{text:'Delegate a synthetic task.'},randomUUID()),run=service.insert(user.id,{kind:'conversation',message_id:message.id,tools_authorized:true,builtin_tools_only:true,tool_session_hash:sha(session.token)});service.start();
 const before=await until(()=>{const r=service.get(user.id,run.id);if(r.status==='failed')throw Error(JSON.stringify(r.error));return r.status==='awaiting_approval'&&r;});
 service.decideTool(user.id,run.id,before.tool_requests[0].id,true,'approve-delegate',sha(session.token));
 const waiting=await until(()=>{const r=service.get(user.id,run.id);return r.status==='waiting_for_agent'&&r;});
 await until(()=>service.active.size===0);assert.equal(waiting.tool_requests[0].status,'waiting_for_agent');
 assert.equal(JSON.parse(service.owned(user.id,run.id).input).tool_state.requests[0].delegation_id,taskID);
 assert.equal(service.cancel(user.id,run.id).status,'cancelled');
});
