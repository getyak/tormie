import {historyReducer,continuityExcerpts,preserveSummaryExcerpts} from './context-recovery.mjs';
import {observeStep} from './run-progress.mjs';
import {describeScheduleTool} from './dsh-schedule.mjs';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname, join} from 'node:path';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {nativeGroups,proxyServer} from './dsh-mcp.mjs';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import {Fault} from './store.mjs';
import {DSH_VERSION} from './config.mjs';
import {dshLinuxCommand, dshLinuxRelay, dshLinuxRelayPort} from './dsh-linux.mjs';
import {dshUserPrompt,compactDshTurns,checkpointUserTurns,separateCurrentRequest} from './dsh-prompt.mjs';
import {tormieProfile} from './dsh-profile.mjs';
import {MAX_REQUEST_BYTES} from './model-transport.mjs';

const deniedPlugins = [
  'session-log-deepseek','plugin-package-inventory-deepseek','deepseek-llm-api-extensions',
  'tool-fs','tool-working-directory','persistent-bash','persistent-pwsh','image-offload','mcp-resources'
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

export const DSH_CONTEXT_WINDOW = 1_000_000;
const summaryTokens = 65536;
const compress = promisify(gzip);
const decompress = promisify(gunzip);
const resumeFailure=()=>new Fault(503,'dsh_resume_failed','The saved Agent session could not be restored.',true);

async function modelBody(request){
  const chunks=[];
  let size=0;
  for await (const chunk of request){
    size+=chunk.length;
    if(size>MAX_REQUEST_BYTES)throw new Fault(413,'dsh_transport_limit','The worker request exceeded the transport limit.');
    chunks.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(chunks));}
  catch{throw protocolFailure();}
}

const namespaceFailure = error => ['ENOENT', 'EACCES', 'EPERM', 'ENAMETOOLONG'].includes(error?.code);

function workerTransport(child, signal, sessionID, setCompacting,onTodos,onCommentary){
  const lines=createInterface({input:child.stdout});
  let pending, nextID=0, finalText='', stopReason;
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
    if(Buffer.byteLength(line)>MAX_REQUEST_BYTES){stop();child.kill('SIGKILL');return;}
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
    if(event?.type==='todo/write'){
      try{onTodos?.(event.data?.todos);}
      catch{stop();child.kill('SIGKILL');return;}
    }
    if(event?.type==='compaction/start')setCompacting(true);
    if(event?.type==='compaction/end')setCompacting(false);
    if(event?.type==='assistant/message'){
      const blocks=event.data?.message?.content||[];
      finalText=blocks.filter(item=>item.type==='text'&&typeof item.text==='string').map(item=>item.text).join('');
      // Only settle visible text from a committed step. Never project the
      // reasoning stream, tool arguments or a discarded model attempt.
      if(!event.data?.interrupted && blocks.some(item=>item.type==='tool-call')){
        const text=finalText.trim();
        finalText='';
        try{if(text)onCommentary?.(text);}
        catch(error){pending?.reject(error);stop();child.kill('SIGKILL');}
      }
    }
    if(event?.type==='turn/end')stopReason=event.data?.reason?.kind;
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
      if(stopReason==='max-tokens')throw new Fault(413,'provider_output_limit','The model reached its output limit.');
      if(stopReason!=='completed' || !finalText.trim())throw protocolFailure();
      return finalText;
    }
  };
}

/** One isolated SDK session. Tormie owns all provider requests and tool decisions. */
export async function runDsh({runtime, context, model, tools, invoke, authorize, dispatch, signal, checkpoint, persist = false, maxTokens, maxRequests, profile={},timing,standby}){
  const linux = process.platform === 'linux';
  if(!linux && process.platform!=='darwin')throw new Fault(503,'dsh_platform','The isolated DSH worker is unavailable on this platform.');
  signal.throwIfAborted();
  const [node,bin,artifact]=await Promise.all([realpath(runtime.node),realpath(runtime.bin),realpath(runtime.artifact)]);
  const manifest=JSON.parse(await readFile(join(dirname(dirname(bin)),'package.json'),'utf8'));
  if(manifest.name!=='@deepseek-ai/dsh' || manifest.version!==(runtime.version ?? DSH_VERSION))
    throw new Fault(403,'dsh_version','The DSH package does not match its approved version.');

  const brokerKey=randomUUID(), modelKey=randomUUID(), sessionID=checkpoint?.id ?? randomUUID();

  let requests=0, gatewayError, toolQueue=Promise.resolve();
  let compacting=false;
  const requestProgress={};
  let summarized=false, restoredRequest=false;
  const sendSummary=body=>{
    signal.throwIfAborted();
    authorize();
    requests++;
    return dispatch(body,signal,true);
  };
  const reducer=historyReducer({model,send:sendSummary,signal,authorize});
  // A cold checkpoint replay used to be one indivisible user message. Reduce
  // only earlier chat turns, never selected evidence, steering or the new turn.
  const history=new Set(profile.historyTurns||[]);
  const previous=context.slice(1,-1).filter(m=>history.has(m));
  let earlier=checkpoint?undefined:previous;
  const allowance=Math.floor((runtime.contextWindow??DSH_CONTEXT_WINDOW)*0.75);
  if(maxRequests===undefined&&previous.length&&Buffer.byteLength(JSON.stringify(previous))>allowance){
    // Keep a verbatim tail as well as the newest request. Only collapse an
    // older prefix so summaries do not displace the most recent correction.
    let tail=0, cut=previous.length;
    while(cut>0){
      const cost=Buffer.byteLength(JSON.stringify(previous[cut-1]))+1;
      if(tail+cost>allowance*0.16)break;
      tail+=cost;
      cut--;
    }
    const prefix=previous.slice(0,cut);
    const reduced=await reducer.rebuild(prefix,Math.floor(allowance/2));
    reduced.content+=continuityExcerpts(prefix);
    const index=context.indexOf(prefix[0]),remove=new Set(prefix);
    context=context.filter(m=>!remove.has(m));
    context.splice(index,0,reduced);
    profile.onReduced?.(prefix.length,Buffer.byteLength(JSON.stringify(prefix)),Buffer.byteLength(JSON.stringify([reduced])));
  }
  const prompt=dshUserPrompt(context);
  const groups=nativeGroups(tools);
  const endpoints=new Map(groups.map(group=>['/mcp/'+group.serverName,group]));
  const resources=groups.some(group=>group.resources.length);
  const permitted=new Set(groups.flatMap(group=>group.tools.map(tool=>'mcp__'+group.serverName+'__'+tool.name)));
  if(resources)for(const name of ['list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'])permitted.add(name);
  const server=createServer((request,response)=>{
    const handle=async()=>{
      if(request.method==='POST' && ['/catalog','/skill','/question','/schedule'].includes(request.url) && request.headers.authorization==='Bearer '+brokerKey){
        authorize();
        const data=await modelBody(request);
        signal.throwIfAborted();
        authorize();
        let value;
        if(request.url==='/catalog')value=(profile.skills||[]).map(({name,description})=>({name,description}));
        else if(request.url==='/schedule' && profile.schedule){
          const pending=toolQueue.then(()=>{
            signal.throwIfAborted();
            authorize();
            return profile.schedule(data,sessionID);
          });
          toolQueue=pending.catch(()=>{});
          value=await pending;
        }
        else if(request.url==='/question' && profile.ask){
          // Never park a lease in the middle of an admitted operation.
          const pending=toolQueue.then(()=>{
            signal.throwIfAborted();
            authorize();
            return profile.ask(data.questions,signal);
          });
          toolQueue=pending.catch(()=>{});
          value=await pending;
        }
        else {
          const skill=request.url==='/skill' && profile.skills?.find(item=>item.name===data.name);
          if(!skill){response.writeHead(403).end();return;}
          value={content:await skill.load()};
        }
        signal.throwIfAborted();
        authorize();
        response.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
        return;
      }
      if(endpoints.has(request.url) && request.headers.authorization==='Bearer '+brokerKey){
        authorize();
        signal.throwIfAborted();
        // Each HTTP frame keeps its own stateless server; the admitted tool
        // shapes are fixed for the lifetime of this isolated turn.
        const toolServer=proxyServer(endpoints.get(request.url),(name,args)=>{
          const pending=toolQueue.then(async()=>{
            authorize();
            signal.throwIfAborted();
            const result=await invoke(name,args,signal);
            authorize();
            signal.throwIfAborted();
            return result;
          });
          toolQueue=pending.catch(()=>{});
          return pending;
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
      authorize();
      signal.throwIfAborted();
      const body=await modelBody(request);
      if(body.model!==model || body.stream!==true || !Array.isArray(body.messages) ||
        (body.tools||[]).some(tool=>!permitted.has(tool.name)))
        throw protocolFailure();
      const {messages,system,tools:definitions,thinking,tool_choice}=body;
      const summary=compacting || body.max_tokens===summaryTokens;
      observeStep(requestProgress,[summary,messages,system]);
      requests++;
      if(maxRequests!==undefined && requests>maxRequests)
        throw new Fault(413,'tool_loop_limit','The DSH turn exceeded the model step limit.');
      // The SDK can fold the entire current envelope into a checkpoint on
      // overflow. Reattach the exact request at user priority, not as a tool
      // result or a new session turn. Keep calls paired with their receipts.
      if(!summary && summarized){
        const missing=!messages.some(m=>m.role==='user'&&m.content?.some?.(b=>b.type==='text'&&b.text===prompt));
        const current=context.at(-1);
        if(missing && current?.role==='user' && typeof current.content==='string'){
          restoredRequest=true;
          const reminder={type:'text',text:dshUserPrompt([context[0],current])};
          const index=messages.findIndex(m=>m.role==='user'&&m.content?.some?.(b=>b.type==='text')&&!m.content.some(b=>b.type==='tool_result'));
          if(index>=0)messages[index]={...messages[index],content:[...messages[index].content,reminder]};
          else messages.unshift({role:'user',content:[reminder]});
        }
      }
      const turns=summary?messages:separateCurrentRequest(messages,context,profile.currentRequest);
      const rendered=profile.compactUser && !summary ? compactDshTurns(turns) : turns;
      const exposed=profile.schedule?definitions?.map(describeScheduleTool):definitions;
      const outbound={model,messages:rendered,system,tools:exposed,thinking,tool_choice,stream:true,max_tokens:summary?summaryTokens:maxTokens};
      authorize();
      const pending=dispatch(outbound,signal,summary);
      void standby?.fill();
      let upstream=await pending;
      if(summary&&maxRequests===undefined){
        upstream=await reducer.recover(outbound,upstream);
        if(upstream.ok){
          // Re-read the authorized log only when needed. The live model input
          // may already contain a lossy summary from a previous compaction.
          signal.throwIfAborted();
          authorize();
          earlier??=checkpointUserTurns(await decompress(checkpoint.log));
          upstream=await preserveSummaryExcerpts(upstream,earlier,signal,authorize);
          summarized=true;
        }
      }
      try{signal.throwIfAborted();authorize();}
      catch(error){await upstream.body?.cancel().catch(()=>{});throw error;}
      if ([400,413].includes(upstream.status)) {
        response.writeHead(upstream.status,{'content-type':'application/json'}).end(await upstream.text());
        return;
      }
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel().catch(()=>{});
        throw protocolFailure();
      }
      response.writeHead(200,{'content-type':'text/event-stream'});
      const stream=Readable.fromWeb(upstream.body);
      stream.on('error', error=>{gatewayError=error;response.destroy();});
      response.once('close',()=>stream.destroy());
      stream.pipe(response);
    };
    void handle().catch(error=>{
      gatewayError=error;
      if(!response.headersSent)response.writeHead(400).end();
      else response.destroy();
    });
  });
  const slot=linux && standby?.take({node,bin,artifact});
  let child=slot?.child, closed=slot?.closed;
  const directory=slot?.directory ?? await mkdtemp(join(artifact,'dsh-attempt-'));
  const sessions=join(directory,'sessions');
  try{
    timing?.mark(slot?'worker_warm':'worker_cold');
    if(checkpoint){
      if(!/^[a-f0-9-]{36}$/.test(sessionID) || !/^--[a-zA-Z0-9._~-]+--$/.test(checkpoint.project) ||
         !/^session(?:\.v\d+)?\.jsonl$/.test(checkpoint.file))throw resumeFailure();
      const target=join(sessions,checkpoint.project,sessionID);
      await mkdir(target,{recursive:true,mode:0o700});
      const log=await decompress(checkpoint.log).catch(()=>{throw resumeFailure();});
      await writeFile(join(target,checkpoint.file),log,{mode:0o600,flag:'wx'});
    }
    const namespace = linux ? dshLinuxCommand({ node, bin, directory }) : null;
    if (namespace) {
      if(!slot)await writeFile(join(directory, 'relay.mjs'), dshLinuxRelay, { mode: 0o600 });
      server.listen(namespace.socket);
    } else server.listen(0,'127.0.0.1');
    await once(server,'listening',{signal});
    const port=namespace ? dshLinuxRelayPort : server.address().port;
    const base='http://127.0.0.1:'+port;
    const inside = namespace?.directory ?? directory;
    const selected=tormieProfile({...profile,base,brokerKey,inside});
    for(const tool of selected.tools)permitted.add(tool);
    if(profile.skills?.length || profile.ask || profile.schedule){
      await writeFile(join(directory,'package.json'),JSON.stringify({name:'tormie-bridge',version:'1.0.0',private:true,type:'module'}),{mode:0o600});
      await writeFile(join(directory,'tormie-bridge.mjs'),await readFile(new URL('./dsh-bridge.mjs',import.meta.url)),{mode:0o600});
    }
    const patch=join(directory,'profile.json');
    await writeFile(patch,JSON.stringify([
      ...deniedPlugins.map(id=>({id,disabled:!(resources&&id==='mcp-resources')})),
      {id:'compaction-basic',disabled:false,config:{auto:true,maxTokens:summaryTokens}},
      {id:'llm-deepseek',config:{baseURL:base,apiKeyEnv:'DEEPSEEK_API_KEY',defaultContextWindow:runtime.contextWindow??DSH_CONTEXT_WINDOW}},
      {insert:[...selected.plugins,...groups.map(({serverName})=>({id:'mcp-'+serverName,name:'@deepseek-ai/dsh-mcp-client',config:{
        serverName,transport:'streamable-http',url:base+'/mcp/'+serverName,
        headers:{Authorization:'Bearer '+brokerKey},failOnStartupError:true,reconnect:{enabled:false}
      }}))]}
    ]),{mode:0o600});
    signal.throwIfAborted();
    authorize();
    const command = namespace?.command ?? '/usr/bin/sandbox-exec';
    const args = namespace?.args ?? ['-p',dshSandboxProfile({node,bin,directory,port}),
      node,bin,'--profile','sdk-minimal','--patch',patch];
    if(slot)slot.release({timeZone:profile.timeZone||'UTC',prompt:context[0].content,key:modelKey});
    else child=spawn(command,args,{
      cwd:directory,stdio:['pipe','pipe','ignore'],
      env:{PATH:namespace ? '/runtime' : '/usr/bin:/bin',HOME:inside,DSH_HOME:inside,TMPDIR:inside,
        TZ:profile.timeZone || 'UTC',DSH_SYSTEM_PROMPT:context[0].content,DEEPSEEK_API_KEY:modelKey}
    });
    closed??=once(child,'close').catch(()=>{});
    const worker=workerTransport(child,signal,sessionID,value=>{compacting=value;},profile.onTodos,profile.onCommentary);
    const identity=await worker.rpc('initialize',{cwd:namespace?.directory ?? dirname(bin),provider:'deepseek-official',model,maxTokens}).catch(()=>{
      if (gatewayError) throw gatewayError;
      signal.throwIfAborted();
      throw new Fault(503,'dsh_unavailable','The isolated DSH worker could not start.',true);
    });
    if(identity?.serverInfo?.name!=='deepseek-harness-sdk-runtime')throw protocolFailure();
    if(checkpoint)await worker.rpc('session/resume',{sessionId:sessionID}).catch(()=>{
      signal.throwIfAborted();
      throw resumeFailure();
    });
    timing?.mark('worker_ready');
    await worker.rpc('session/prompt',{sessionId:sessionID,contentBlocks:[{type:'text',text:prompt}]});
    await worker.rpc('session/wait',{sessionId:sessionID});
    if(timing){ timing.mark('worker_done'); timing.phase='finish'; }
    if(gatewayError)throw gatewayError;
    const text=worker.result();
    authorize();
    await worker.rpc('shutdown');
    timing?.mark('worker_shutdown');
    // A broker-only reminder is absent from the worker log. Rebuild from
    // original messages next turn instead of caching a lossy checkpoint.
    if(!persist||restoredRequest)return {text,requests};
    const files=await readdir(sessions,{recursive:true});
    const path=files.find(name=>name.includes('/'+sessionID+'/') && /\/session(?:\.v\d+)?\.jsonl$/.test(name));
    if(!path)throw protocolFailure();
    const [project,,file]=path.split('/');
    const log=await compress(await readFile(join(sessions,path)),{level:1});
    timing?.mark('checkpoint_ready');
    return {text,requests,checkpoint:{id:sessionID,project,file,log}};
  }catch(error){
    if (gatewayError) throw gatewayError;
    if (namespaceFailure(error)) throw new Fault(503,'dsh_unavailable','The isolated DSH runtime could not start.');
    throw error;
  }finally{
    if(child && child.exitCode===null && child.signalCode===null)child.kill('SIGKILL');
    await closed;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
    timing?.mark('worker_cleaned');
    void standby?.fill();
  }
}

// Observe visible deltas without changing the bytes consumed by the pinned SDK.
// The SDK still parses and validates the complete Anthropic response.
export function observeDshResponse(response, observe) {
  if (!response.body) return response;
  const decoder = new TextDecoder();
  let partial = '';
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      partial += decoder.decode(chunk, { stream: true });
      let newline;
      while ((newline = partial.indexOf('\n')) !== -1) {
        const line = partial.slice(0, newline);
        partial = partial.slice(newline + 1);
        if (!line.startsWith('data: ')) continue;
        let event;
        try { event = JSON.parse(line.slice(6)); } catch { continue; }
        observe(event);
      }
      if (Buffer.byteLength(partial) > 1024 * 1024) throw protocolFailure();
    }
  }));
  return new Response(stream, { status: response.status, headers: response.headers });
}
