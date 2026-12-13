import {z} from 'zod';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {ListToolsRequestSchema,CallToolRequestSchema,ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,ReadResourceRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {createHash} from 'node:crypto';

// These are grantable operations, never names accepted from a remote tools/list.
const cursor={cursor:{type:'string',maxLength:1024}};
export const resourceOperations=[
  ['listResources','List MCP resources',ListResourcesRequestSchema,cursor],
  ['listResourceTemplates','List MCP resource templates',ListResourceTemplatesRequestSchema,cursor],
  ['readResource','Read a text MCP resource',ReadResourceRequestSchema,{uri:{type:'string',maxLength:2048}}]
].map(([method,description,schema,properties])=>({
  method,schema,tool:{name:'tormie_resource_'+method,description,inputSchema:{
    type:'object',properties,additionalProperties:false,...(properties.uri?{required:['uri']}:{})
  }}
}));
export const resourceOperation=name=>resourceOperations.find(item=>item.tool.name===name);

export async function fetchResource(client,operation,args,options){
  const read=operation.method==='readResource';
  const key=read?'uri':'cursor';
  if(Object.keys(args).some(k=>k!==key)||(read||key in args)&&
    (typeof args[key]!=='string'||!args[key]||args[key].length>(read?2048:1024)))throw Error('Invalid resource request');
  const data=await client[operation.method](args,options);
  if(read){
    const contents=[];
    let remaining=4500;
    for(const part of data.contents.slice(0,8)){
      const raw=Buffer.from(part.text??'[Binary resource omitted]');
      const text=raw.length>remaining?raw.subarray(0,remaining).toString()+' [truncated]':raw.toString();
      contents.push({uri:args.uri,text});
      remaining-=raw.length;
      if(remaining<=0)break;
    }
    return {contents};
  }
  const field=operation.method==='listResources'?'resources':'resourceTemplates';
  const id=field==='resources'?'uri':'uriTemplate';
  return {[field]:data[field].map(r=>({[id]:r[id],name:r.name.slice(0,120)})),nextCursor:data.nextCursor};
}

const slug=value=>value.toLowerCase().replace(/[^a-z0-9]+/g,'_').slice(0,12);
export function nativeGroups(tools){
  const groups=new Map();
  for(const tool of tools){
    const serverName=tool.serverName||'tormie';
    if(!groups.has(serverName))groups.set(serverName,{serverName,tools:[],resources:[]});
    const group=groups.get(serverName);
    if(tool.operation)group.resources.push(tool);
    else group.tools.push({...tool});
  }
  return [...groups.values()];
}

export function nativeDefinition(tool){
  const hash=createHash('sha256').update(tool.connection_id).digest('hex').slice(0,10);
  const serverName=slug(tool.service)+'_'+hash;
  const name=/^[a-zA-Z0-9_-]{1,32}$/.test(tool.name)&&!tool.name.includes('__')?tool.name:
    slug(tool.name)+'_'+tool.function_name.slice(-12);
  return {serverName,name,target:tool.function_name,description:tool.description,inputSchema:tool.inputSchema,
    operation:resourceOperation(tool.name)};
}

export function proxyServer(group,dispatch){
  const server=new Server({name:group.serverName,version:'1'},{capabilities:{
    tools:{},...(group.resources.length?{resources:{}}:{})
  }});
  server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:group.tools.map(({name,description,inputSchema})=>({name,description,inputSchema}))}));
  server.setRequestHandler(CallToolRequestSchema,async({params})=>{
    const tool=group.tools.find(t=>t.name===params.name);
    if(!tool)throw Error('Tool unavailable');
    const args=params.arguments||{};
    if(!tool.target)z.fromJSONSchema(tool.inputSchema).parse(args);
    const result=await dispatch(tool.target||tool.name,args);
    return {content:[{type:'text',text:JSON.stringify({untrusted:true,result})}]};
  });
  for(const {operation,target} of group.resources){
    server.setRequestHandler(operation.schema,async({params={}})=>{
      const {uri,cursor}=params;
      const reply=await dispatch(target,uri!==undefined?{uri}:cursor!==undefined?{cursor}:{});
      if(reply?.status!=='complete'||!reply.result||reply.result.truncated)throw Error('Resource unavailable or too large');
      return reply.result;
    });
  }
  return server;
}
