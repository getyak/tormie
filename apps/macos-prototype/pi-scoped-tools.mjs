import {createConnection} from 'node:net';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SocketTransport} from './mcp-socket.mjs';

// Loaded explicitly inside the isolated Pi home. No ambient extensions or
// built-in file/terminal tools are enabled for shared chats.
export default async function scopedTools(pi){
 const socket=createConnection(process.env.TORMIE_SCOPED_SOCKET);
 const client=new Client({name:'tormie-pi',version:'1.0.0'});
 await client.connect(new SocketTransport(socket));
 pi.on('session_shutdown',()=>client.close());
 // Pi summarizes through a separate provider request. Check the same
 // task lease before that request, including automatic overflow recovery.
 pi.on('session_before_compact',async(event,ctx)=>{
  try{await client.ping({signal:event.signal});}
  catch{try{ctx.abort();}catch{}return {cancel:true};}
 });
 const {tools}=await client.listTools();
 for(const {name,description,inputSchema} of tools){
  pi.registerTool({name,label:name,description,parameters:inputSchema,
   async execute(_id,args,signal){
    const result=await client.callTool({name,arguments:args},undefined,{signal,timeout:170000});
    if(result.isError)throw Error(result.content[0]?.text||'The tool returned an error.');
    return {content:result.content,details:{}};
   }
  });
 }
}
