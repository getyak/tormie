import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { Store, sha } from '../../server/store.mjs';
import { AgentModule } from '../../server/agents.mjs';
import { createConnectionRoutes } from '../../server/connections.mjs';
import { RunService } from '../../server/runs.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let n=0;n<400;n++){const value=f();if(value)return value;await pause(5);}throw Error('Synthetic local MCP chat did not finish.');}
async function listen(server){await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return `http://127.0.0.1:${server.address().port}`;}
const providerResponse=message=>new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'Content-Type':'application/json'}});
const toolCall=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});

test('real local MCP transport, lazy provider discovery and persisted interactive consent complete chat',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-chat-mcp-')),store=new Store(directory),agents=new AgentModule(store),user=store.createUser('local-mcp@example.invalid','synthetic-password').id,token=store.issueSession(user).token;
 const secret='synthetic-mcp-access-only-secret';let externalCalls=0;let externalValue;
 const remote=createServer(async(req,res)=>{
  if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(401).end();return;}
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-local-counter',version:'1.0.0'});
  mcp.registerTool('counter_add',{description:'Add a synthetic amount to a counter.',inputSchema:{amount:z.number().int()}},async({amount})=>{externalCalls++;externalValue=amount;return {content:[{type:'text',text:`Synthetic counter total: ${amount}. ${secret}`}]};});
  mcp.registerTool('unrelated_calendar',{description:'Unrelated calendar synthetic service.',inputSchema:{day:z.string()}},async()=>{throw Error('Unrelated tool must never run.');});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{transport.close();mcp.close();});
  try{await mcp.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500).end();}
 });
 const remoteOrigin=await listen(remote);
 const connections=createConnectionRoutes({store,agents,config:{directory,connections:{timeout_ms:2000,test_network:{allow_loopback:true}}}});
 let origin;
 const local=createServer(async(req,res)=>{try{const url=new URL(req.url,origin),session=store.authenticate(token);const handled=await connections.handle(req,res,{path:url.pathname,method:req.method,session,origin,url,json:(r,s,b)=>r.writeHead(s,{'Content-Type':'application/json'}).end(JSON.stringify(b)),data:async r=>{let body='';for await(const chunk of r)body+=chunk;return JSON.parse(body);},key:()=>randomUUID()});if(!handled)res.writeHead(404).end();}catch(error){res.writeHead(error.status||500,{'Content-Type':'application/json'}).end(JSON.stringify({error:{code:error.code}}));}});
 origin=await listen(local);let runs;
 t.after(async()=>{await runs?.close();await connections.close();for(const server of [local,remote]){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}store.close();rmSync(directory,{recursive:true,force:true});});
 const added=await fetch(origin+'/agents/tormie/connections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Synthetic private counter',url:remoteOrigin+'/mcp',auth:{type:'bearer',token:secret}})});assert.equal(added.status,201);const connection=(await added.json()).connection;assert.equal(connection.status,'connected');assert.equal(externalCalls,0);
 const bodies=[];
 runs=new RunService({store,agents,connections,config:{ai:{enabled:true,base_url:'https://synthetic-provider.invalid/v1',model:'synthetic',key:'synthetic-provider-only',input_budget:18000,output_tokens:128,timeout_ms:5000}},fetchImpl:async(_url,options)=>{
  const body=JSON.parse(options.body);bodies.push(body);const results=body.messages.filter(message=>message.role==='tool');
  if(!results.length)return providerResponse(toolCall('search_tools',{query:'counter add',limit:1}));
  if(results.length===1){const loaded=body.tools.find(tool=>tool.function.name!=='search_tools');assert.ok(loaded);assert.ok(!JSON.stringify(body).includes('unrelated_calendar'));return providerResponse(toolCall(loaded.function.name,{amount:7}));}
  const actual=JSON.parse(results.at(-1).content);assert.equal(actual.status,'complete');assert.ok(!JSON.stringify(actual).includes(secret));assert.match(JSON.stringify(actual),/counter total: 7/);return providerResponse({content:'The connected synthetic counter is now 7.'});
 }});
 const message=store.createMessage(user,{text:'Add seven to the connected synthetic counter.'},'synthetic-chat');const run=runs.insert(user,{kind:'conversation',message_id:message.id,tools_authorized:true,tool_session_hash:sha(token),tool_origin:origin});runs.start();
 const pending=await until(()=>{const value=runs.get(user,run.id);return value.status==='awaiting_approval'&&value;});assert.equal(externalCalls,0);assert.deepEqual(pending.tool_requests[0].arguments,{amount:7});assert.equal(pending.tool_requests[0].service,'Synthetic private counter');
 runs.decideTool(user,run.id,pending.tool_requests[0].id,true,'approve-real-mcp',sha(token));const completed=await until(()=>{const value=runs.get(user,run.id);return value.status==='complete'&&value;});
 assert.equal(externalCalls,1);assert.equal(externalValue,7);assert.equal(completed.tool_requests[0].status,'complete');assert.equal(store.listMessages(user,{}).messages.length,2);assert.equal(store.listRecords(user,{}).records.length,0);assert.ok(!JSON.stringify(completed).includes(secret));assert.ok(!JSON.stringify(store.db.prepare('SELECT data FROM changes').all()).includes(secret));assert.deepEqual(bodies[0].tools.map(tool=>tool.function.name),['search_tools']);
});
