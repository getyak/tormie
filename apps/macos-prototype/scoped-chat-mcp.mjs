import {createServer} from 'node:net';
import {mkdtemp,chmod,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {ListToolsRequestSchema,CallToolRequestSchema,PingRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {SocketTransport} from './mcp-socket.mjs';

// One short-lived socket per admitted task. Only public tool definitions and
// confirmed results cross it. The account, lease and approval state stay here.
export async function startScopedChatMCP(tools,invoke,validate){
 const advertised=tools.map(({name,description,inputSchema})=>({name,description,inputSchema}));
 const names=new Set(advertised.map(tool=>tool.name));
 if(names.size!==tools.length||advertised.some(t=>!/^t(?:ormie)?_[\w-]+$/.test(t.name)||!t.inputSchema||t.inputSchema.type!=='object'))
  throw Error('Invalid scoped tool catalog.');
 // Darwin sockaddr_un paths can be too short for a nested application TMPDIR.
 const directory=await mkdtemp('/tmp/tm-chat-'),socketPath=join(directory,'mcp');
 const peers=new Set();
 let closed=false,delivered=false,queue=Promise.resolve();
 const listener=createServer(socket=>{
  if(closed){socket.destroy();return;}
  peers.add(socket);
  socket.once('close',()=>peers.delete(socket));
  const server=new Server({name:'tormie-chat',version:'1.0.0'},{capabilities:{tools:{}}});
  let initialized=false;
  server.oninitialized=()=>{initialized=true;};
  server.setRequestHandler(PingRequestSchema,async()=>{
   if(closed||!initialized||!await validate())throw Error('The execution lease changed.');
   return {};
  });
  server.setRequestHandler(ListToolsRequestSchema,()=>({tools:advertised}));
  server.setRequestHandler(CallToolRequestSchema,({params},extra)=>{
   // Serialize even concurrent MCP requests. Each dispatch gets a fresh
   // permission check and its own exact-action approval, in arrival order.
   const call=queue.then(async()=>{
    if(closed||!initialized||socket.destroyed||extra.signal.aborted||!names.has(params.name))
     throw Error('Unavailable scoped tool.');
    const value=await invoke(params.name,params.arguments??{},extra.signal);
    return {content:[{type:'text',text:JSON.stringify(value)}],isError:value.result?.isError===true};
   });
   queue=call.catch(()=>{});
   return call.catch(()=>({isError:true,content:[{type:'text',text:'Tormie could not confirm this tool result. Do not assume success.'}]}));
  });
  server.onerror=()=>{};
  const transport=new SocketTransport(socket,message=>{
   if(initialized&&Array.isArray(message.result?.tools))delivered=true;
  });
  void server.connect(transport).catch(()=>socket.destroy());
 });
 async function close(){
  if(closed)return;
  closed=true;
  for(const socket of peers)socket.destroy();
  if(listener.listening)await new Promise(resolve=>listener.close(resolve));
  await rm(directory,{recursive:true,force:true});
 }
 try{
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(socketPath,resolve);});
  await chmod(socketPath,0o600);
 }catch(error){await close();throw error;}
 return {config:{socketPath,toolNames:[...names]},get delivered(){return delivered;},close};
}
