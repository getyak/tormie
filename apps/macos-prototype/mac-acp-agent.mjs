// Bundled stdio ACP agent. The owning Mac process selects the executable and
// supplies a frozen profile on a private pipe, never via a model prompt.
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
let rpc,sessionId,turn,initialized=false,closing=false;
function send(packet){
  if(!closing)process.stdout.write(JSON.stringify({jsonrpc:'2.0',...packet})+'\n');
}
const reject=(id,code=-32602)=>send({id,error:{code,message:'Agent request failed.'}});
async function start(){
  if(profile.kind!=='pi')return new CLIHarness({...profile,retrievalGuidance:false,grouped:true});
  const pi=new PiRPC(profile.executable,profile.args,{cwd:profile.cwd,env:process.env});
  try{
    const state=await pi.command('get_state',{},PI_INITIALIZATION_TIMEOUT_MS);
    if(state.model?.id!==profile.model||state.model?.provider!==profile.provider)
      await pi.command('set_model',{provider:profile.provider,modelId:profile.model});
    return pi;
  }catch(error){await pi.terminate();throw error;}
}
function finish(error){
  if(!turn)return;
  const {id,cancelled,last,blocked}=turn;turn=null;
  if(cancelled)return send({id,result:{stopReason:'cancelled'}});
  if(error||blocked||!last||['error','aborted'].includes(last.stopReason))return reject(id,-32603);
  const text=last.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n');
  if(!text?.trim())return reject(id,-32603);
  // Never release partial protocol JSON from an unconfirmed vendor turn.
  send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
  send({id,result:{stopReason:'end_turn'}});
}
function event(e){
  if(!turn)return;
  if(e.type==='message_end'&&e.message?.role==='assistant')turn.last=e.message;
  if(e.type==='tool_execution_start'){turn.blocked=true;void rpc.command('abort').catch(()=>finish(true));}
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
    return send({id,result:{sessionId}});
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
  try{await rpc.command('prompt',{message:content[0].text});}catch{finish(true);}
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
  void handle(packet).catch(()=>reject(packet?.id,-32603));
});
