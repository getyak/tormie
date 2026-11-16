import {createServer} from 'node:net';
import {chmodSync,lstatSync} from 'node:fs';
import {unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {ReadBuffer,serializeMessage} from '@modelcontextprotocol/sdk/shared/stdio.js';
import {capabilityToolAlias} from '../../packages/capabilities/tool-alias.mjs';
import {selectedSkillMetadata,selectedSkillRequest} from './skill-access.mjs';
import {startInvocationLease,validateInvocationContext} from './invocation-lease.mjs';
const errorResult=error=>({isError:true,content:[{type:'text',text:String(error.message||'This capability could not finish.').slice(0,1000)}]});
const parse=result=>result?.content?JSON.parse(result.content.find(item=>item.type==='text')?.text||'null'):result;
const skillTools=[{name:'tormie_skills_list',description:'List selected immutable Skill versions and resource paths. Skills do not grant tool access.',inputSchema:{type:'object',properties:{},additionalProperties:false}},{name:'tormie_skill_read',description:'Read an exact selected Skill version. Omit path to read its instruction body; supply a listed resource path to read that text resource. Do not guess SKILL.md or instruction filenames. Use offset/limit to continue bounded text.',inputSchema:{type:'object',properties:{skillId:{type:'string'},version:{type:'integer',minimum:1},path:{type:'string'},offset:{type:'integer',minimum:0,maximum:1000000},limit:{type:'integer',minimum:1,maximum:8000}},required:['skillId','version'],additionalProperties:false}}];
const discoveryTools=[
 {name:'tormie_tools_list',description:'Discover selected tools by bounded metadata. Use query and offset/limit for more results, then describe an exact alias before calling it.',inputSchema:{type:'object',properties:{query:{type:'string',maxLength:200},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:20}},additionalProperties:false}},
 {name:'tormie_tool_describe',description:'Get the exact input schema for one discovered, selected tool alias. This never executes the tool.',inputSchema:{type:'object',properties:{alias:{type:'string'}},required:['alias'],additionalProperties:false}},
 {name:'tormie_tool_call',description:'Call one selected tool by its exact discovered alias and schema arguments. Tormie checks live authority and exact-action approval.',inputSchema:{type:'object',properties:{alias:{type:'string'},arguments:{type:'object'}},required:['alias','arguments'],additionalProperties:false}}
];
class SocketTransport {
 constructor(socket,onDelivered=()=>{}){this.socket=socket;this.onDelivered=onDelivered;this.buffer=new ReadBuffer({maxBufferSize:65536});}
 async start(){this.socket.on('data',chunk=>{try{this.buffer.append(chunk);let message;while((message=this.buffer.readMessage())!==null)this.onmessage?.(message);}catch{this.onerror?.(new Error('The capability request could not be read.'));this.socket.destroy();}});this.socket.on('error',()=>this.onerror?.(new Error('The capability transport disconnected.')));this.socket.on('close',()=>{this.buffer.clear();this.onclose?.();});}
 async send(message){if(this.socket.destroyed)throw new Error('This capability transport stopped.');const frame=serializeMessage(message);if(Buffer.byteLength(frame)>4*1024*1024)throw new Error('This capability result is too large.');await new Promise((resolve,reject)=>this.socket.write(frame,error=>error?reject(new Error('The capability result could not be delivered.')):resolve()));this.onDelivered(message);}
 async close(){this.socket.destroy();}
}
/** The child receives only a private socket path. All invocation identity and
 * credentials stay in the trusted host broker; model arguments cannot set them. */
export async function startCapabilityBridge({directory,connections=[],skills=[],runId,broker,onEvent=()=>{},onCancel,leaseIntervalMs=4000}) {
 const info=lstatSync(directory);if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.uid!==process.getuid?.())throw new Error('The capability runtime folder could not be verified.');
 if(!runId||typeof broker!=='function'||typeof onCancel!=='function')throw new Error('This capability run is unavailable.');
 const catalog=new Map();
 for(const connection of structuredClone(connections))for(const tool of connection.tools||[]){
  if(!tool?.name||!tool.inputSchema||typeof tool.description!=='string')throw new Error('The selected tool definition is incomplete.');
  const alias=capabilityToolAlias(connection.id,tool.name);if(catalog.has(alias)||[...skillTools,...discoveryTools].some(item=>item.name===alias))throw new Error('Two selected tools have the same adapter identity.');
  catalog.set(alias,{...tool,connectionId:connection.id});
 }
 const progressive=catalog.size>32||Buffer.byteLength(JSON.stringify([...catalog.values()]))>32768;
 const frozenSkills=structuredClone(skills),metadata=selectedSkillMetadata(frozenSkills),toolNames=[...(progressive?discoveryTools.map(tool=>tool.name):catalog.keys()),...(skills.length?skillTools.map(tool=>tool.name):[])];
 const socketPath=join(directory,'c'),sessions=new Set();let closed=false,cancelled=false,lease,deliveryAcknowledged=false;
 const request=input=>{if(closed)throw new Error('This capability run stopped.');return broker({...input,runId});};
 const cancel=async detail=>{if(cancelled||closed)return;cancelled=true;try{await onCancel({runId,...detail});}finally{await close();}};
 if(Buffer.byteLength(socketPath)>(process.platform==='darwin'?103:107))throw new Error('The private capability socket path is too long. Use a shorter temporary directory.');
 const check=async()=>{const result=await validateInvocationContext(()=>request({operation:'context-check'}));if(result?.valid===false)throw new Error('This invocation lease is no longer valid.');return result;};
 const validate=async()=>{try{await check();}catch(error){const timer=setTimeout(()=>void cancel({reason:'lease-validation-failed'}),10);timer.unref();throw error;}};
 const describe=async alias=>{
  const entry=catalog.get(alias);if(!entry)throw new Error('This capability is not selected for this run.');
  const tool=parse(await request({operation:'describe',connectionId:entry.connectionId,name:entry.name,schemaHash:entry.schemaHash}));
  if(tool?.name!==entry.name||typeof tool.description!=='string'||!isDeepStrictEqual(tool.inputSchema,entry.inputSchema)||tool.schemaHash!==undefined&&entry.schemaHash!==tool.schemaHash)throw new Error('This selected tool schema changed. Review its setup before another invocation.');
  return {name:alias,description:tool.description,inputSchema:entry.inputSchema};
 };
 await check();
 const listener=createServer(socket=>{
  if(closed){socket.destroy();return;}
  const id=randomUUID(),mcp=new Server({name:'tormie-capabilities',version:'1.0.0'},{capabilities:{tools:{}}});
  const session={socket,mcp,initialized:false,listed:false};
  const acknowledge=()=>{if(!deliveryAcknowledged&&session.initialized&&session.listed){deliveryAcknowledged=true;onEvent({type:'capability_delivery_ack',runId,toolNames:[...toolNames]});}};
  const transport=new SocketTransport(socket,message=>{
   if(Array.isArray(message.result?.tools)&&toolNames.every(name=>message.result.tools.some(tool=>tool.name===name))){session.listed=true;acknowledge();}
  });
  mcp.oninitialized=()=>{session.initialized=true;acknowledge();};
  sessions.add(session);socket.once('close',()=>{for(const session of sessions)if(session.socket===socket)sessions.delete(session);});
  mcp.setRequestHandler(ListToolsRequestSchema,async()=>{await validate();const tools=progressive?[...discoveryTools]:[];if(!progressive)for(const alias of catalog.keys()){try{tools.push(await describe(alias));}catch{/* Revoked or changed tools are no longer advertised. */}}if(skills.length)tools.push(...skillTools);await validate();return {tools};});
  mcp.setRequestHandler(CallToolRequestSchema,async(message,extra)=>{
   const {name}=message.params,args=message.params.arguments??{},callId='cap:'+id+':'+extra.requestId;let event;
   const abort=()=>void cancel({callId,reason:'mcp-cancelled'});extra.signal.addEventListener('abort',abort,{once:true});
   try{
    if(extra.signal.aborted){abort();throw new Error('This capability request was cancelled.');}
    if(!args||typeof args!=='object'||Array.isArray(args)||Buffer.byteLength(JSON.stringify(args))>32768)throw new Error('Provide bounded tool arguments.');
    await validate();let result;
    if(name==='tormie_tools_list'&&progressive){
     const {query='',offset=0,limit=10}=args;
     if(typeof query!=='string'||query.length>200||!Number.isSafeInteger(offset)||offset<0||offset>catalog.size||!Number.isSafeInteger(limit)||limit<1||limit>20)throw new Error('Use a bounded tool query and page.');
     const matches=[...catalog].filter(([alias,entry])=>(alias+' '+entry.connectionId+' '+entry.name+' '+entry.description).toLowerCase().includes(query.toLowerCase())),page=matches.slice(offset,offset+limit),tools=[];
     for(const [alias,entry] of page){try{const live=await describe(alias);tools.push({alias,connectionId:entry.connectionId,name:entry.name,description:live.description.slice(0,320),schemaHash:entry.schemaHash});}catch{/* Changed or revoked definitions are not discoverable. */}}
     result={content:[{type:'text',text:JSON.stringify({tools,total:matches.length,nextOffset:offset+page.length<matches.length?offset+page.length:null})}]};
    }else if(name==='tormie_tool_describe'&&progressive){
     result={content:[{type:'text',text:JSON.stringify(await describe(args.alias))}]};
    }else if(name==='tormie_skills_list'&&skills.length){
     // Re-check the live Skill authority; publish only the frozen selected metadata.
     const current=parse(await request({operation:'skills-list'}));const live=current?.skills||[];
     result={content:[{type:'text',text:JSON.stringify({skills:metadata.filter(skill=>live.some(item=>item.id===skill.id&&item.version===skill.version&&(!skill.hash||item.hash===skill.hash)))})}]};
    }else if(name==='tormie_skill_read'&&skills.length){
     const input=selectedSkillRequest(frozenSkills,args);event={toolCallId:callId,toolName:'tormie_skills',args:{action:'read',...input}};onEvent({type:'tool_execution_start',...event});
     result=await request({operation:'skill-read',...input,callId});
    }else{
     const alias=progressive&&name==='tormie_tool_call'?args.alias:name,arguments_=progressive&&name==='tormie_tool_call'?args.arguments:args;
     if(progressive&&name!=='tormie_tool_call'||!arguments_||typeof arguments_!=='object'||Array.isArray(arguments_))throw new Error('Use the selected tool call interface and exact schema arguments.');
     await describe(alias);const entry=catalog.get(alias);event={toolCallId:callId,toolName:'tormie_service',args:{action:'call',connectionId:entry.connectionId,name:entry.name,arguments:arguments_}};onEvent({type:'tool_execution_start',...event});
     result=await request({operation:'call',connectionId:entry.connectionId,name:entry.name,schemaHash:entry.schemaHash,arguments:arguments_,callId});
    }
    await validate();if(Buffer.byteLength(JSON.stringify(result))>4*1024*1024)throw new Error('This capability result is too large.');if(event)onEvent({type:'tool_execution_end',...event,isError:result?.isError===true,result});return result;
   }catch(error){const result=errorResult(error);if(event)onEvent({type:'tool_execution_end',...event,isError:true,result});return result;}finally{extra.signal.removeEventListener('abort',abort);}
  });mcp.onerror=()=>{};void mcp.connect(transport).catch(()=>socket.destroy());
 });listener.maxConnections=2;
 let bound=false;
 try{await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(socketPath,resolve);});bound=true;chmodSync(socketPath,0o600);
  lease=startInvocationLease({validate:check,onFailure:()=>cancel({reason:'lease-validation-failed'}),intervalMs:leaseIntervalMs});
 }catch(error){closed=true;lease?.stop();for(const {socket,mcp} of sessions){socket.destroy();await mcp.close().catch(()=>{});}sessions.clear();if(listener.listening)await new Promise(resolve=>listener.close(resolve));if(bound)await unlink(socketPath).catch(()=>{});throw error;}
 async function close(){if(closed)return;closed=true;lease?.stop();for(const {socket,mcp} of sessions){socket.destroy();await mcp.close().catch(()=>{});}sessions.clear();await new Promise(resolve=>listener.close(resolve));await unlink(socketPath).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 return {socketPath,toolNames,get deliveryAcknowledged(){return deliveryAcknowledged;},manifest:[...catalog].map(([alias,{connectionId,name,schemaHash}])=>({alias,connectionId,name,schemaHash})),get closed(){return closed;},close};
}
