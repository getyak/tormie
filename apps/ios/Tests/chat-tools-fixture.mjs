import {createServer} from 'node:http';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
import {createPreviewServer} from '../../../scripts/serve.mjs';

// Real disposable service and MCP transport; provider decisions are deterministic.
export async function chatToolsFixture(respond, options = {}) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-native-chat-tools-'));
 let calls=0;const remote=createServer(async(req,res)=>{
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'synthetic-counter',version:'1.0.0'});
  mcp.registerTool('counter_add',{description:'Add a synthetic number to the counter.',inputSchema:{amount:z.number().int()}},async({amount})=>{calls++;return {content:[{type:'text',text:`Synthetic counter total: ${amount}.`}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{transport.close();mcp.close();});await mcp.connect(transport);await transport.handleRequest(req,res);
 });
 await new Promise(r=>remote.listen(0,'127.0.0.1',r));
 const remoteURL=`http://127.0.0.1:${remote.address().port}/mcp`;
 const config=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
 config.connections={timeout_ms:2000,test_network:{allow_loopback:true}};
 config.ai={...config.ai,enabled:true,base_url:'https://synthetic-provider.invalid/v1',model:'synthetic',key:'synthetic-provider-only',input_budget:options.input_budget??config.ai.input_budget,output_tokens:options.output_tokens??128,timeout_ms:5000};
 const call=(name,args)=>({content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
 const app=createApplication({config,fetchImpl:async(url,options)=>{
  if(!String(url).startsWith('https://synthetic-provider.invalid/'))return fetch(url,options);
  const body=JSON.parse(options.body),results=body.messages.filter(m=>m.role==='tool');let message;
  if(respond)message=respond({body,results,call});
  else if(!results.length)message=call('search_tools',{query:'counter add',limit:1});
  else if(results.length===1){const discovered=JSON.parse(results[0].content).tools?.[0];if(!discovered||!body.tools.some(t=>t.function.name===discovered.name&&t.function.parameters.properties?.amount))throw Error('The synthetic counter was not discovered and loaded.');message=call(discovered.name,{amount:7});}
  else message={content:JSON.parse(results.at(-1).content).status==='denied'?'The synthetic request was declined; no tool was run.':'The connected synthetic counter is now 7.'};
  return new Response(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}),{headers:{'Content-Type':'application/json'}});
 }});
 const preview=createPreviewServer({application:app});
 const server=createServer((req,res)=>{
  if(req.url==='/api/v1/__fixture_info'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({remote_url:remoteURL,calls}));return;}
  preview.emit('request',req,res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {app,server,origin:`http://127.0.0.1:${server.address().port}`,remoteURL,get calls(){return calls},async close(){server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>remote.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});}};
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
 if(!process.env.NODE_TEST_CONTEXT)throw Error('Use explicit synthetic native test context.');
 const fixture=await chatToolsFixture();writeFileSync(process.argv[2],String(fixture.server.address().port));
 const close=async()=>{await fixture.close();process.exit(0)};process.on('SIGTERM',close);process.on('SIGINT',close);
}
