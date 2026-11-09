import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export async function startSyntheticService() {
 const state={calls:[],catalog:[{name:'reading_hint',description:'Return a synthetic calm reading suggestion for the requested minutes. No personal data or external service is used.',inputSchema:{type:'object',properties:{minutes:{type:'integer',minimum:5,maximum:120}},required:['minutes']}},{name:'draft_note',description:'Store a synthetic draft only in this temporary fixture process.',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:2000}},required:['text']}}]};
 const http=createServer(async(req,res)=>{
  if(req.url!=='/mcp'||req.method!=='POST'){res.writeHead(405);res.end();return;}
  if(state.expectedToken&&req.headers.authorization!=='Bearer '+state.expectedToken){res.writeHead(401);res.end();return;}
  let raw='';for await(const part of req){raw+=part;if(raw.length>40000){res.writeHead(413);res.end();return;}}
  let body;try{body=JSON.parse(raw);}catch{res.writeHead(400);res.end();return;}
  const server=new Server({name:'Tormie synthetic reading service',version:'1.0.0'},{capabilities:{tools:{}}});
  server.setRequestHandler(ListToolsRequestSchema,async()=>{await state.onList?.();return {tools:state.catalog};});
  server.setRequestHandler(CallToolRequestSchema,async request=>{
   state.calls.push(structuredClone(request.params));
   const result=request.params.name==='reading_hint'?{synthetic:true,minutes:request.params.arguments.minutes,first_step:'Open the book at your bookmark.',suggestion:'Leave the phone aside. Read at your own pace, then keep one sentence if you want.',verification:'TORMIE-CAPABILITY-SERVICE-20261109'}:{synthetic:true,draft:request.params.arguments.text,receipt:'temporary-'+state.calls.length};
   return {content:[{type:'text',text:JSON.stringify(result)}]};
  });
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{transport.close();server.close();});
  try{await server.connect(transport);await transport.handleRequest(req,res,body);}catch{if(!res.headersSent)res.writeHead(500);if(!res.writableEnded)res.end();}
 });
 await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
 return {url:'http://127.0.0.1:'+http.address().port+'/mcp',state,close:async()=>{http.closeAllConnections();await new Promise(resolve=>http.close(resolve));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const fixture=await startSyntheticService();process.stdout.write(JSON.stringify({url:fixture.url,synthetic:true})+'\n');process.on('SIGTERM',async()=>{await fixture.close();process.exit(0);});}
