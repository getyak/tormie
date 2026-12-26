// Bundled stdio ACP agent. The owning Mac process selects the executable and
// supplies a frozen profile on a private pipe, never via a model prompt.
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {Socket} from 'node:net';
import {CLIHarness} from './cli-harness.mjs';
import {PiRPC,PI_INITIALIZATION_TIMEOUT_MS} from './pi-rpc.mjs';

const setup=new Socket({fd:3,readable:true,writable:false});
let bytes='';
for await(const chunk of setup.setEncoding('utf8')){
  bytes+=chunk;
  if(bytes.length>2*1024*1024)throw Error('Invalid Agent profile.');
}
const profile=JSON.parse(bytes);
bytes='';
let rpc,sessionId,sessionInfo,turn,initialized=false,closing=false;
function send(packet){
  if(!closing)process.stdout.write(JSON.stringify({jsonrpc:'2.0',...packet})+'\n');
}
const reject=(id,code=-32602,reason)=>send({id,error:{code,message:'Agent request failed.',...(reason?{data:{reason}}:{})}});
// Reverse requests carry data only. The capability token and the authority
// to validate, approve or decline a call stay in the owning Mac process.
const pending=new Map();
function broker(input){
  if(!turn||turn.cancelled||closing)return Promise.reject(Error('Inactive Agent turn.'));
  return new Promise((resolve,reject)=>{
    const id=randomUUID();
    pending.set(id,{resolve,reject});
    send({method:'_tormie/broker',id,params:{sessionId,input}});
  });
}
function activity(event){
  send({method:'_tormie/activity',params:{sessionId,event}});
}
async function start(){
  if(profile.kind!=='pi')return new CLIHarness({...profile,retrievalGuidance:profile.local,grouped:true,broker:profile.local?broker:undefined});
  if(profile.scopedTools){
    const index=profile.args.indexOf('--no-tools');
    if(index<0||profile.local)throw Error('Invalid scoped Pi profile.');
    profile.args.splice(index,1,'--no-builtin-tools','--extension',fileURLToPath(new URL('./pi-scoped-tools.mjs',import.meta.url)));
    process.env.TORMIE_SCOPED_SOCKET=profile.scopedTools.socketPath;
  }
  const pi=new PiRPC(profile.executable,profile.args,{cwd:profile.cwd,env:process.env});
  try{
    const state=await pi.command('get_state',{},PI_INITIALIZATION_TIMEOUT_MS);
    if(state.model?.id!==profile.model||state.model?.provider!==profile.provider)
      await pi.command('set_model',{provider:profile.provider,modelId:profile.model});
    if(profile.scopedTools)await pi.command('set_auto_compaction',{enabled:true});
    if(profile.local)sessionInfo={sessionFile:state.sessionFile,sessionId:state.sessionId};
    return pi;
  }catch(error){await pi.terminate();throw error;}
}
// Keep vendor messages, paths and credentials out of ACP diagnostics.
function safeReason(last){
  const detail=last?.errorMessage||'';
  if(/\b401\b|invalid[_ ](?:api[_ ]?)?key|unauthori[sz]ed/i.test(detail))return 'model_auth';
  if(/\b429\b|quota|rate.limit/i.test(detail))return 'model_busy';
  if(/context.length|context.window|too many tokens/i.test(detail))return 'context_limit';
}
function finish(error){
  if(!turn)return;
  const {id,cancelled,last,blocked}=turn;turn=null;
  if(cancelled)return send({id,result:{stopReason:'cancelled'}});
  if(error||blocked||!last||['error','aborted'].includes(last.stopReason))return reject(id,-32603,safeReason(last));
  const text=last.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n');
  if(!text?.trim())return reject(id,-32603);
  // Never release partial protocol JSON from an unconfirmed vendor turn.
  send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
  send({id,result:{stopReason:'end_turn'}});
}
function event(e){
  if(e.type==='process_exit'&&!turn)return void shutdown();
  if(!turn)return;
  if(profile.scopedTools&&!turn.cancelled&&['message_update','agent_progress','compaction_start','compaction_end','auto_compaction_start','auto_compaction_end'].includes(e.type)){
    // Progress can extend inactivity deadlines. Do not transmit draft text.
    if(!turn.progressAt||Date.now()-turn.progressAt>=1000){
      turn.progressAt=Date.now();
      send({method:'_tormie/progress',params:{sessionId}});
    }
  }
  if(profile.local&&!turn.cancelled){
    if(e.type==='history_compacted')activity({type:e.type,retained:e.retained,omitted:e.omitted});
    if(['compaction_start','auto_compaction_start'].includes(e.type))activity({type:'compaction_start'});
    if(['compaction_end','auto_compaction_end'].includes(e.type))activity({type:'compaction_end',success:!!e.result&&!e.aborted});
    if(e.type==='tool_execution_start')activity({type:e.type,toolName:e.toolName,toolCallId:e.toolCallId,args:{path:e.args?.path}});
    if(e.type==='tool_execution_end')activity({type:e.type,toolName:e.toolName,toolCallId:e.toolCallId,isError:e.isError,
      result:e.toolName==='read'?{content:e.result?.content}:undefined});
    if(e.type==='message_update'&&e.assistantMessageEvent?.type==='text_delta')
      activity({type:e.type,assistantMessageEvent:{type:'text_delta',delta:e.assistantMessageEvent.delta}});
    if(e.type==='message_end'&&e.message?.role==='assistant'&&typeof e.message.errorMessage==='string')
      activity({type:'model_error',errorMessage:e.message.errorMessage.slice(0,1024)});
    if(e.type==='process_exit')activity({type:e.type});
  }
  if(e.type==='message_end'&&e.message?.role==='assistant')turn.last=e.message;
  if(!profile.local&&e.type==='tool_execution_start'&&!profile.scopedTools?.toolNames.includes(e.toolName)){turn.blocked=true;void rpc.command('abort').catch(()=>finish(true));}
  if(e.type==='agent_settled'||e.type==='process_exit')finish(e.type==='process_exit');
}
async function handle({method,params,id}){
  if(method==='initialize'&&!initialized&&params?.protocolVersion===1){
    initialized=true;
    return send({id,result:{protocolVersion:1,agentCapabilities:{},authMethods:[],agentInfo:{name:'tormie-'+profile.kind,version:'1'}}});
  }
  if(!initialized)return reject(id);
  if(method==='session/new'&&!sessionId&&params?.cwd===process.cwd()&&params.mcpServers?.length===0){
    sessionId=randomUUID();
    rpc=await start();
    rpc.on(event);
    return send({id,result:{sessionId,_meta:sessionInfo?{tormieSession:sessionInfo}:undefined}});
  }
  if(!rpc||params?.sessionId!==sessionId)return reject(id);
  if(method==='session/cancel'){
    if(turn){turn.cancelled=true;await rpc.command('abort');}
    return;
  }
  if(method!=='session/prompt')return reject(id,-32601);
  const content=params.prompt;
  if(turn||content?.length!==1||content[0]?.type!=='text'||typeof content[0].text!=='string')return reject(id);
  turn={id};
  try{await rpc.command('prompt',{message:content[0].text});}catch(error){if(error.code==='context_limit'){turn=null;return reject(id,-32603,'context_limit');}finish(true);}
}
async function shutdown(){
  if(closing)return;
  closing=true;
  try{await rpc?.terminate();}finally{process.exit(0);}
}
process.on('SIGTERM',shutdown);
process.stdout.on('error',shutdown);
const input=createInterface({input:process.stdin});
input.on('close',shutdown);
input.on('line',line=>{
  let packet;
  try{packet=JSON.parse(line);}catch{return reject(null,-32700);}
  if(!packet?.method&&pending.has(packet?.id)){
    const call=pending.get(packet.id);pending.delete(packet.id);
    if(packet.error)call.reject(Object.assign(Error(packet.error.message),{status:packet.error.data?.status}));
    else call.resolve(packet.result);
    return;
  }
  void handle(packet).catch(()=>reject(packet?.id,-32603));
});
