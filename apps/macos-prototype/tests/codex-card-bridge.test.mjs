import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {CapabilityRuntime} from '../capability-runtime.mjs';
import {cardToolDefinitions,CARD_TOOL_NAMES} from '../../../server/card-tools.mjs';
import {startCodexCardBridge,CODEX_CARD_TOOL_NAMES} from '../codex-card-bridge.mjs';

async function fixture(t,{selected=['tormie_notes_read'],auto=true,library=false}={}){
 const directory=mkdtempSync(join(tmpdir(),'tormie-codex-mcp-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const tools=cardToolDefinitions.map(tool=>({...tool,schemaHash:tool.name}));
 const grant={id:'tormie-cards',tools:selected,autoApprovedTools:auto?selected.filter(name=>name!=='tormie_collection_save'):[],scope:library?'library':'selected',allowCollectionSave:selected.includes('tormie_collection_save')};
 const connection={id:'tormie-cards',name:'Tormie cards',kind:'cards',status:'connected',generation:1,tools};
 const agent={id:'a',enabled:true,revision:1,capabilities:{connections:[grant]}};
 const profile={capabilitySnapshot:{connections:[{...structuredClone(grant),generation:1,tools:tools.filter(tool=>selected.includes(tool.name))}]}};
 const run={id:'run',threadId:'thread',agentId:'a',recordId:'synthetic',status:'running',profile,toolRequests:[]};
 const store={data:{agents:[agent],records:[{id:'synthetic'}],runs:[run],capabilityLibrary:{connections:[connection]}}};
 let active=true,valid=true,calls=0,validations=0;const writes=[];const events=[];
 const runtime=new CapabilityRuntime({current:()=>active,publish:()=>{},validate:async()=>{validations++;if(!valid)throw Object.assign(new Error('Synthetic source was deleted.'),{code:'card_tool_blocked'});},approvalTimeoutMs:1000,call:async(_connection,input,_store,context)=>{
  calls++;if(input.name==='tormie_notes_read'&&input.arguments.record_id!=='synthetic'&&grant.scope!=='library')throw Object.assign(new Error('Outside selected scope.'),{code:'card_tool_blocked'});
  if(input.name==='tormie_collection_save'){assert.equal(context.reviewed,true);writes.push(structuredClone(input.arguments));}
  return {content:[{type:'text',text:JSON.stringify({record_id:input.arguments.record_id||'synthetic',version:1,text:'Synthetic exact original'})}]};
 }});
 const token=runtime.register('thread',{profile,store,epoch:1});runtime.begin(run,store,1);t.after(()=>runtime.close());
 const broker=async input=>{assert.equal(input.runId,'run');if(input.operation==='context-check')return runtime.validateContext(token,input);if(input.operation==='describe')return runtime.describe(token,input);return runtime.invoke(token,input);};
 const bridge=await startCodexCardBridge({directory,tools:profile.capabilitySnapshot.connections[0].tools,runId:'run',broker,onEvent:event=>events.push(event),onCancel:()=>{runtime.end(run);void bridge.close();}});t.after(()=>bridge.close());
 const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../codex-card-mcp.mjs',import.meta.url)),bridge.socketPath],stderr:'pipe',env:{PATH:process.env.PATH}});
 const client=new Client({name:'synthetic-process-test',version:'1'},{capabilities:{}});await client.connect(transport);t.after(()=>client.close());
 return {directory,bridge,client,runtime,run,grant,profile,store,events,writes,get calls(){return calls;},get validations(){return validations;},invalidate(){valid=false;},switchAccount(){active=false;}};
}
const read={name:'tormie_notes_read',arguments:{record_id:'synthetic',version:1}};
const waitFor=async predicate=>{const start=Date.now();while(!predicate()){if(Date.now()-start>2000)throw new Error('Timed out waiting for broker review');await new Promise(resolve=>setTimeout(resolve,5));}};

test('a separate MCP stdio process lists only selected exact card tools and calls the native broker',async t=>{
 assert.deepEqual(CODEX_CARD_TOOL_NAMES,CARD_TOOL_NAMES);
 const f=await fixture(t);assert.equal(statSync(f.directory).mode&0o777,0o700);
 assert.deepEqual((await f.client.listTools()).tools.map(x=>x.name),['tormie_notes_read']);
 const result=await f.client.callTool(read);assert.equal(result.isError,undefined);assert.match(result.content[0].text,/Synthetic exact original/);assert.equal(f.calls,1);assert.ok(f.validations>=3);
 assert.equal(f.run.toolRequests[0].status,'completed');assert.deepEqual(f.run.toolRequests[0].arguments,read.arguments);
 assert.equal(f.events.filter(event=>event.type==='capability_delivery_ack').length,1);assert.equal(f.bridge.deliveryAcknowledged,true);
 const executions=f.events.filter(event=>event.type.startsWith('tool_execution_'));assert.equal(executions[0].type,'tool_execution_start');assert.equal(executions[0].toolName,'tormie_service');assert.equal(executions[1].type,'tool_execution_end');
 assert.equal((await f.client.callTool({name:'tormie_notes_search',arguments:{query:'Synthetic'}})).isError,true);assert.equal(f.calls,1);
});

test('all shared card tools can be listed; other connection names remain unavailable',async t=>{
 const f=await fixture(t,{selected:[...CARD_TOOL_NAMES]});assert.deepEqual((await f.client.listTools()).tools.map(x=>x.name),CARD_TOOL_NAMES);
 for(const name of ['read','shell','gmail_send_message','search_tools'])assert.equal((await f.client.callTool({name,arguments:{}})).isError,true);
 assert.equal(f.calls,0);
});

test('discovery and dispatch require the frozen and live derivative grant for collection saves',async t=>{
 const f=await fixture(t,{selected:['tormie_notes_read','tormie_collection_save']});
 assert.equal((await f.client.listTools()).tools.length,2);
 f.grant.allowCollectionSave=false;
 assert.deepEqual((await f.client.listTools()).tools.map(tool=>tool.name),['tormie_notes_read']);
 assert.equal((await f.client.callTool({name:'tormie_collection_save',arguments:{reviewed:true}})).isError,true);
 assert.equal(f.runtime.pending.size,0);assert.equal(f.calls,0);
 f.grant.allowCollectionSave=true;f.profile.capabilitySnapshot.connections[0].allowCollectionSave=false;
 assert.deepEqual((await f.client.listTools()).tools.map(tool=>tool.name),['tormie_notes_read']);
});

test('selected and explicit library scope follow the actual native grant; revocation removes callable tools',async t=>{
 const selected=await fixture(t);assert.equal((await selected.client.callTool({...read,arguments:{record_id:'another-synthetic',version:1}})).isError,true);
 const library=await fixture(t,{library:true});assert.equal((await library.client.callTool({...read,arguments:{record_id:'another-synthetic',version:1}})).isError,undefined);
 library.grant.tools=[];assert.deepEqual((await library.client.listTools()).tools,[]);assert.equal((await library.client.callTool(read)).isError,true);assert.equal(library.calls,1);
});

test('collection save ignores model approval flags, decline writes nothing, and exact UI approval saves once',async t=>{
 const f=await fixture(t,{selected:['tormie_collection_save']});
 const input={name:'tormie_collection_save',arguments:{title:'Synthetic topic',draft:{sources:[{record_id:'synthetic',version:1}]},reviewed:true,expected_revision:0}};
 const pending=f.client.callTool(input);await waitFor(()=>f.runtime.pending.size===1);assert.equal(f.writes.length,0);const first=f.run.toolRequests[0];assert.deepEqual(first.arguments,input.arguments);
 f.runtime.decide(f.store,'run',first.id,false);assert.equal((await pending).isError,true);assert.equal(f.writes.length,0);
 const next=f.client.callTool(input);await waitFor(()=>f.runtime.pending.size===1);const second=f.run.toolRequests[1];f.runtime.decide(f.store,'run',second.id,true);await next;
 assert.deepEqual(f.writes,[input.arguments]);assert.equal(second.status,'completed');assert.throws(()=>f.runtime.decide(f.store,'run',second.id,true),/waiting|already/);
});

test('source deletion and account switching reject evidence before further dispatch',async t=>{
 const f=await fixture(t);await f.client.callTool(read);f.invalidate();assert.equal((await f.client.callTool(read)).isError,true);assert.equal(f.calls,1);await assert.rejects(f.client.listTools(),/deleted|source|validate|closed/i);
 const g=await fixture(t);g.switchAccount();assert.equal((await g.client.callTool(read)).isError,true);assert.equal(g.calls,0);
});

test('stop rejects pending review and destroys the transport without leaving a socket',async t=>{
 const f=await fixture(t,{selected:['tormie_collection_save']});const socket=f.bridge.socketPath;
 const pending=f.client.callTool({name:'tormie_collection_save',arguments:{reviewed:true}}).catch(error=>error);
 await waitFor(()=>f.runtime.pending.size===1);f.runtime.end(f.run);await f.bridge.close();await pending;
 assert.equal(f.writes.length,0);assert.equal(f.runtime.pending.size,0);assert.equal(existsSync(socket),false);assert.equal(f.bridge.closed,true);
});

test('a cancelled MCP request withdraws its native review so a stale approval cannot save',async t=>{
 const f=await fixture(t,{selected:['tormie_collection_save']});const controller=new AbortController();
 const pending=f.client.callTool({name:'tormie_collection_save',arguments:{reviewed:true}},undefined,{signal:controller.signal}).catch(error=>error);
 await waitFor(()=>f.runtime.pending.size===1);const request=f.run.toolRequests[0];controller.abort();await pending;
 await waitFor(()=>f.runtime.pending.size===0);assert.equal(f.writes.length,0);assert.throws(()=>f.runtime.decide(f.store,'run',request.id,true),/waiting|already/);assert.equal(f.bridge.closed,true);
});
