import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {startCapabilityBridge} from '../capability-bridge.mjs';
const tool={name:'search',description:'Synthetic search',inputSchema:{type:'object',properties:{query:{type:'string'}}},schemaHash:'exact-schema'};
const skills=[{id:'method',name:'Synthetic method',description:'Read selected research',version:2,hash:'exact-skill',resources:[{path:'guide.txt',hash:'exact-resource'}]}];
async function fixture(t,{leaseIntervalMs=4000,broker:custom,connections=[{id:'research-a',tools:[tool]},{id:'research-b',tools:[tool]}]}={}) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-capabilities-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const calls=[],events=[];let valid=true,cancelled=0;
 const broker=async input=>{calls.push(input);if(custom)return custom(input);if(input.operation==='context-check'){if(!valid)throw new Error('Synthetic lease revoked');return {valid:true};}if(input.operation==='describe')return {content:[{type:'text',text:JSON.stringify(tool)}]};if(input.operation==='skills-list')return {skills};if(input.operation==='skill-read')return {content:[{type:'text',text:input.path?'Synthetic resource':'Synthetic instructions'}]};return {content:[{type:'text',text:'Synthetic result '+input.connectionId}]};};
 const bridge=await startCapabilityBridge({directory,connections,skills,runId:'run',broker,onEvent:event=>events.push(event),onCancel:()=>{cancelled++;},leaseIntervalMs});t.after(()=>bridge.close());
 const client=new Client({name:'synthetic-capability-process',version:'1'},{capabilities:{}});await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../codex-card-mcp.mjs',import.meta.url)),bridge.socketPath],stderr:'pipe',env:{PATH:process.env.PATH}}));t.after(()=>client.close());
 return {bridge,client,calls,events,revoke(){valid=false;},get cancelled(){return cancelled;}};
}
test('generic stdio bridge exposes distinct bounded service aliases with exact schemas, and selected Skill readers',async t=>{
 const f=await fixture(t);const listed=(await f.client.listTools()).tools;
 const searches=listed.filter(item=>item.description==='Synthetic search');assert.equal(searches.length,2);assert.notEqual(searches[0].name,searches[1].name);
 for(const item of searches){assert.ok(item.name.length<=64);assert.deepEqual(item.inputSchema,tool.inputSchema);}
 const results=await Promise.all(searches.map(item=>f.client.callTool({name:item.name,arguments:{query:'Synthetic'}})));
 assert.match(results[0].content[0].text,/research-a/);assert.match(results[1].content[0].text,/research-b/);
 assert.equal((await f.client.callTool({name:'search',arguments:{}})).isError,true);
 assert.match((await f.client.callTool({name:'tormie_skills_list',arguments:{}})).content[0].text,/method/);
 assert.match((await f.client.callTool({name:'tormie_skill_read',arguments:{skillId:'method',version:2,path:'guide.txt',offset:10,limit:100}})).content[0].text,/Synthetic resource/);
 const read=f.calls.find(x=>x.operation==='skill-read');assert.equal(read.skillId,'method');assert.equal(read.offset,10);assert.equal(read.limit,100);assert.equal(read.version,2);
 for(const args of [{skillId:'other',version:2},{skillId:'method',version:1},{skillId:'method',version:2,path:'../secret'},{skillId:'method',version:2,path:'missing.txt'}])assert.equal((await f.client.callTool({name:'tormie_skill_read',arguments:args})).isError,true);
 assert.equal(f.calls.filter(x=>x.operation==='call').length,2);assert.equal(f.events.filter(x=>x.type==='tool_execution_start').length,3);
});
test('changed schemas cannot be released or dispatched through a frozen service alias',async t=>{
 const f=await fixture(t,{broker:async input=>input.operation==='context-check'?{valid:true}:{content:[{type:'text',text:JSON.stringify({...tool,inputSchema:{type:'object',properties:{changed:{type:'number'}}}})}]}});
 const listed=(await f.client.listTools()).tools;assert.equal(listed.some(x=>x.description==='Synthetic search'),false);
});
test('a failed live lease cancels its owner and closes an idle private MCP bridge',async t=>{
 const f=await fixture(t,{leaseIntervalMs:20});f.revoke();await new Promise(resolve=>setTimeout(resolve,100));assert.equal(f.cancelled,1);assert.equal(f.bridge.closed,true);
});
test('invalid source context suppresses new tool results and cancels the invocation',async t=>{
 const f=await fixture(t);const name=(await f.client.listTools()).tools[0].name;f.revoke();const result=await f.client.callTool({name,arguments:{}}).catch(error=>error);assert.ok(result instanceof Error||result.isError);assert.equal(f.calls.filter(x=>x.operation==='call').length,0);await new Promise(resolve=>setTimeout(resolve,20));assert.equal(f.cancelled,1);
});

test('large selected catalogs expose bounded metadata discovery and exact schema lookup before dispatch',async t=>{
 const tools=Array.from({length:40},(_,i)=>({...tool,name:'lookup_'+i}));
 const f=await fixture(t,{connections:[{id:'research',tools}],broker:async input=>input.operation==='context-check'?{valid:true}:input.operation==='describe'?{content:[{type:'text',text:JSON.stringify(tools.find(tool=>tool.name===input.name))}]}:{content:[{type:'text',text:'Synthetic large catalog result'}]}});
 const exposed=(await f.client.listTools()).tools;assert.ok(exposed.length<=5);assert.equal(f.calls.some(input=>input.operation==='describe'),false);
 const listing=await f.client.callTool({name:'tormie_tools_list',arguments:{limit:10}});const page=JSON.parse(listing.content[0].text);assert.equal(page.tools.length,10);assert.equal(page.nextOffset,10);assert.equal(page.tools[0].inputSchema,undefined);
 const alias=page.tools[0].alias;const described=await f.client.callTool({name:'tormie_tool_describe',arguments:{alias}});assert.deepEqual(JSON.parse(described.content[0].text).inputSchema,tool.inputSchema);assert.equal(f.calls.some(input=>input.operation==='call'),false);
 const result=await f.client.callTool({name:'tormie_tool_call',arguments:{alias,arguments:{query:'Synthetic'}}});assert.equal(result.isError,undefined);assert.equal(f.calls.find(input=>input.operation==='call').name,'lookup_0');
 assert.equal((await f.client.callTool({name:'tormie_tool_call',arguments:{alias:'unselected',arguments:{}}})).isError,true);
});
