import {createServer} from 'node:net';
import {chmodSync,lstatSync} from 'node:fs';
import {unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {ReadBuffer,serializeMessage} from '@modelcontextprotocol/sdk/shared/stdio.js';

// Keep this transport independent of shared-service implementation and credentials.
// The catalog test pins this boundary to the shared service's card tools.
export const CODEX_CARD_TOOL_NAMES=Object.freeze(['tormie_notes_search','tormie_notes_read','tormie_notes_on_date','tormie_notes_terms','tormie_notes_related','tormie_groups_preview','tormie_context_build','tormie_collection_save','tormie_notes_list','tormie_eval']);
const allowedNames=new Set(CODEX_CARD_TOOL_NAMES);
const blocked=()=>new Error('This card tool is not selected for this run.');
const errorResult=error=>({isError:true,content:[{type:'text',text:String(error.message||'This card tool could not finish.').slice(0,1000)}]});

class SocketTransport {
 constructor(socket){this.socket=socket;this.buffer=new ReadBuffer({maxBufferSize:65536});}
 async start(){
  this.socket.on('data',chunk=>{try{this.buffer.append(chunk);let message;while((message=this.buffer.readMessage())!==null)this.onmessage?.(message);}catch{this.onerror?.(new Error('The card tool request could not be read.'));this.socket.destroy();}});
  this.socket.on('error',()=>this.onerror?.(new Error('The card tool transport disconnected.')));
  this.socket.on('close',()=>{this.buffer.clear();this.onclose?.();});
 }
 async send(message){if(this.socket.destroyed)throw new Error('This card tool transport stopped.');const frame=serializeMessage(message);if(Buffer.byteLength(frame)>4*1024*1024)throw new Error('This card tool result is too large.');await new Promise((resolve,reject)=>this.socket.write(frame,error=>error?reject(new Error('This card tool result could not be delivered.')):resolve()));}
 async close(){this.socket.destroy();}
}

/** Codex starts only a credential-free stdio proxy. This private run-bound socket
 * holds the real MCP server and forwards through the existing capability broker.
 * Neither broker tokens nor account credentials enter CLI args, files or env. */
export async function startCodexCardBridge({directory,tools=[],runId,broker,onEvent=()=>{},onCancel}){
 const info=lstatSync(directory);if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.uid!==process.getuid?.())throw new Error('The card tool runtime folder could not be verified.');
 if(!runId||typeof broker!=='function'||typeof onCancel!=='function')throw new Error('This card tool run is unavailable.');
 const names=new Set(tools.map(tool=>tool.name).filter(name=>allowedNames.has(name)));
 const socketPath=join(directory,'c.sock');const sessions=new Set();let closed=false;
 const request=input=>{if(closed)throw new Error('This card tool run stopped.');return broker({...input,runId});};
 const validate=()=>request({operation:'context-check'});
 const describe=async name=>{
  if(!names.has(name))throw blocked();
  const result=await request({operation:'describe',connectionId:'tormie-cards',name});
  const tool=JSON.parse(result?.content?.find(item=>item.type==='text')?.text||'null');
  if(!tool||tool.name!==name||!tool.inputSchema||typeof tool.description!=='string')throw new Error('This card tool definition could not be verified.');
  return {name,description:tool.description,inputSchema:tool.inputSchema};
 };
 const listener=createServer(socket=>{
  if(closed){socket.destroy();return;}
  const id=randomUUID(),mcp=new Server({name:'tormie-cards',version:'1.0.0'},{capabilities:{tools:{}}}),transport=new SocketTransport(socket);
  const session={socket,mcp};sessions.add(session);socket.once('close',()=>sessions.delete(session));
  mcp.setRequestHandler(ListToolsRequestSchema,async()=>{
   await validate();const exposed=[];
   for(const name of names){try{exposed.push(await describe(name));}catch{/* Revoked tools are absent, including on a repeated discovery. */}}
   await validate();return {tools:exposed};
  });
  mcp.setRequestHandler(CallToolRequestSchema,async(message,extra)=>{
   const {name}=message.params,args=message.params.arguments??{},callId='codex:'+id+':'+extra.requestId;
   let started=false;
   // An MCP cancellation withdraws the whole run lease, including a pending
   // native approval. A late UI decision must never revive this request.
   const cancel=()=>{try{Promise.resolve(onCancel({runId,callId})).catch(()=>{});}finally{void close();}};
   extra.signal.addEventListener('abort',cancel,{once:true});
   try{
    if(extra.signal.aborted){cancel();throw new Error('This card tool request was cancelled.');}
    if(!names.has(name))throw blocked();
    await validate();await describe(name);
    const event={toolCallId:callId,toolName:'tormie_service',args:{action:'call',connectionId:'tormie-cards',name,arguments:args}};
    started=true;onEvent({type:'tool_execution_start',...event});
    const result=await request({operation:'call',connectionId:'tormie-cards',name,arguments:args,callId});
    await validate();onEvent({type:'tool_execution_end',...event,isError:result.isError===true,result});return result;
   }catch(error){const result=errorResult(error);if(started)onEvent({type:'tool_execution_end',toolCallId:callId,toolName:'tormie_service',isError:true,result});return result;}finally{extra.signal.removeEventListener('abort',cancel);}
  });
  mcp.onerror=()=>{};void mcp.connect(transport).catch(()=>socket.destroy());
 });
 listener.maxConnections=2;
 await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(socketPath,resolve);});chmodSync(socketPath,0o600);
 async function close(){if(closed)return;closed=true;for(const {socket,mcp} of sessions){socket.destroy();await mcp.close().catch(()=>{});}sessions.clear();await new Promise(resolve=>listener.close(resolve));await unlink(socketPath).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 return {socketPath,get closed(){return closed;},close};
}
