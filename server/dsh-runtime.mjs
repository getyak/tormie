import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname, join} from 'node:path';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {Fault} from './store.mjs';

const deniedPlugins = [
  'session-log-deepseek','plugin-package-inventory-deepseek','deepseek-llm-api-extensions',
  'tool-fs','tool-working-directory','persistent-bash','persistent-pwsh','compaction-basic','image-offload','mcp-resources'
];
const protocolFailure = () => new Fault(502,'dsh_protocol','The isolated DSH execution did not complete.');
const sandboxQuote = path => JSON.stringify(path);

export function dshSandboxProfile({node,bin,directory,port}){
  return `(version 1)
(allow default)
(deny network*)
(allow network-outbound (remote ip "localhost:${port}"))
(deny file-read-data (subpath "/Users") (subpath "/Volumes")
  (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data
  (subpath ${sandboxQuote(dirname(dirname(node)))})
  (subpath ${sandboxQuote(dirname(dirname(dirname(dirname(bin)))))})
  (subpath ${sandboxQuote(directory)}))
(deny file-write*)
(allow file-write* (subpath ${sandboxQuote(directory)}) (literal "/dev/null"))
(deny process-exec)
(allow process-exec (literal ${sandboxQuote(node)}))`;
}

async function modelBody(request,cap){
  const chunks=[];
  let size=0;
  for await (const chunk of request){
    size+=chunk.length;
    if(size>cap)throw new Fault(413,'context_too_large','The DSH model request exceeded its budget.');
    chunks.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(chunks));}
  catch{throw protocolFailure();}
}

function workerTransport(child, signal, sessionID){
  const lines=createInterface({input:child.stdout});
  let pending, nextID=0, finalText='', completed=false;
  const stop=()=>{
    pending?.reject(protocolFailure());
    pending=undefined;
  };
  child.on('error',stop);
  child.stdin.on('error',stop);
  lines.on('close',stop);
  signal.addEventListener('abort',()=>{
    stop();
    child.kill('SIGKILL');
  },{once:true});
  lines.on('line',line=>{
    if(Buffer.byteLength(line)>1024*1024){stop();child.kill('SIGKILL');return;}
    let frame;
    try{frame=JSON.parse(line);}
    catch{stop();child.kill('SIGKILL');return;}
    if(pending && frame.id===pending.id){
      const request=pending;
      pending=undefined;
      if(frame.error)request.reject(protocolFailure());
      else request.resolve(frame.result);
      return;
    }
    if(frame.method!=='session.event' || frame.params?.sessionId!==sessionID)return;
    const event=frame.params.event;
    if(event?.type==='assistant/message')
      finalText=(event.data?.message?.content||[]).filter(item=>item.type==='text'&&typeof item.text==='string').map(item=>item.text).join('');
    if(event?.type==='turn/end')completed=event.data?.reason?.kind==='completed';
  });
  return {
    rpc(method,params){
      signal.throwIfAborted();
      if(child.exitCode!==null || child.signalCode!==null || child.stdin.destroyed)throw protocolFailure();
      return new Promise((resolve,reject)=>{
        const id=++nextID;
        pending={id,resolve,reject};
        child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,...(params===undefined?{}:{params})})+'\n');
      });
    },
    result(){
      if(!completed || !finalText.trim())throw protocolFailure();
      return finalText;
    }
  };
}

/** An experimental, single-attempt macOS worker. All upstream requests and tool grants belong to its caller. */
export async function runDshReadOnly({runtime, context, model, tools, invoke, authorize, dispatch, signal, inputBudget, maxTokens}){
  if(process.platform!=='darwin')throw new Fault(503,'dsh_platform','The DSH worker needs a verified macOS sandbox.');
  signal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);
  const [node,bin,artifact]=await Promise.all([realpath(runtime.node),realpath(runtime.bin),realpath(runtime.artifact)]);
  const manifest=JSON.parse(await readFile(join(dirname(dirname(bin)),'package.json'),'utf8'));
  if(manifest.name!=='@deepseek-ai/dsh' || manifest.version!==runtime.version)
    throw new Fault(403,'dsh_version','The DSH package does not match its approved version.');
  const directory=await mkdtemp(join(artifact,'dsh-attempt-'));
  const brokerKey=randomUUID(), modelKey=randomUUID(), sessionID=randomUUID();
  let child, closed, requests=0, gatewayError, invoking=false;
  const permitted=new Set(tools.map(tool=>'mcp__tormie__'+tool.name));
  const server=createServer((request,response)=>{
    const handle=async()=>{
      authorize();
      signal.throwIfAborted();
      if(request.url==='/mcp' && request.headers.authorization==='Bearer '+brokerKey){
        const toolServer=new McpServer({name:'tormie-read-only',version:'1'});
        for(const tool of tools)
          toolServer.registerTool(tool.name,{description:tool.description,inputSchema:z.fromJSONSchema(tool.inputSchema).shape},
            async args=>{
              authorize();
              signal.throwIfAborted();
              if(invoking)throw new Fault(409,'tool_parallel_unsupported','Wait for the current read to finish.');
              invoking=true;
              try{
                const result=await invoke(tool.name,args);
                authorize();
                signal.throwIfAborted();
                return {content:[{type:'text',text:JSON.stringify({untrusted:true,result})}]};
              }finally{invoking=false;}
            });
        const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
        response.once('close',()=>{void toolServer.close().catch(()=>{});});
        await toolServer.connect(transport);
        await transport.handleRequest(request,response);
        return;
      }
      if(request.method!=='POST' || !['/v1/messages','/messages'].includes(request.url) ||
         (request.headers['x-api-key']!==modelKey && request.headers.authorization!=='Bearer '+modelKey)){
        response.writeHead(404).end();return;
      }
      if(++requests>12)throw new Fault(413,'tool_loop_limit','The DSH turn exceeded the model step limit.');
      const body=await modelBody(request,inputBudget);
      if(body.model!==model || body.stream!==true || !Array.isArray(body.messages) ||
        (body.tools||[]).some(tool=>!permitted.has(tool.name)))
        throw protocolFailure();
      const {messages,system,tools:definitions,thinking,tool_choice}=body;
      const outbound={model,messages,system,tools:definitions,thinking,tool_choice,stream:true,max_tokens:maxTokens};
      authorize();
      const upstream=await dispatch(outbound,signal);
      try{signal.throwIfAborted();authorize();}
      catch(error){await upstream.body?.cancel().catch(()=>{});throw error;}
      if(!upstream.ok || !upstream.body)throw protocolFailure();
      response.writeHead(200,{'content-type':'text/event-stream'});
      Readable.fromWeb(upstream.body).on('error',()=>response.destroy()).pipe(response);
    };
    void handle().catch(error=>{
      gatewayError=error;
      if(!response.headersSent)response.writeHead(400).end();
      else response.destroy();
    });
  });
  try{
    server.listen(0,'127.0.0.1');
    await once(server,'listening',{signal});
    const port=server.address().port;
    const base='http://127.0.0.1:'+port;
    const patch=join(directory,'profile.json');
    await writeFile(patch,JSON.stringify([
      ...deniedPlugins.map(id=>({id,disabled:true})),
      {id:'llm-deepseek',config:{baseURL:base,apiKeyEnv:'DEEPSEEK_API_KEY'}},
      {insert:[{id:'mcp-tormie',name:'@deepseek-ai/dsh-mcp-client',config:{
        serverName:'tormie',transport:'streamable-http',url:base+'/mcp',
        headers:{Authorization:'Bearer '+brokerKey},failOnStartupError:true,reconnect:{enabled:false}
      }}]}
    ]),{mode:0o600});
    const sandbox=dshSandboxProfile({node,bin,directory,port});
    child=spawn('/usr/bin/sandbox-exec',['-p',sandbox,node,bin,'--profile','sdk-minimal','--patch',patch],{
      cwd:directory,stdio:['pipe','pipe','ignore'],
      env:{PATH:'/usr/bin:/bin',HOME:directory,DSH_HOME:directory,TMPDIR:directory,
        DSH_SYSTEM_PROMPT:context[0].content,DEEPSEEK_API_KEY:modelKey}
    });
    closed=once(child,'close').catch(()=>{});
    const worker=workerTransport(child,signal,sessionID);
    const identity=await worker.rpc('initialize',{cwd:directory,provider:'deepseek-official',model,maxTokens});
    if(identity?.serverInfo?.name!=='deepseek-harness-sdk-runtime')throw protocolFailure();
    const prompt='Use these admitted conversation messages and reference data for this turn. Reply to the newest user message.\n'+JSON.stringify(context.slice(1));
    await worker.rpc('session/prompt',{sessionId:sessionID,contentBlocks:[{type:'text',text:prompt}]});
    await worker.rpc('session/wait',{sessionId:sessionID});
    if(gatewayError)throw gatewayError;
    const text=worker.result();
    authorize();
    await worker.rpc('shutdown');
    return {text,requests};
  }catch(error){
    throw gatewayError||error;
  }finally{
    if(child && child.exitCode===null && child.signalCode===null)child.kill('SIGKILL');
    await closed;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
}
