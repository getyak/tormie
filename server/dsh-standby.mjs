// One pristine, disposable Linux namespace. Only pinned modules are loaded
// before a lease. No profile, model, credentials, tools or user session exist.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {dshLinuxCommand,dshLinuxRelay} from './dsh-linux.mjs';

const preload = `
await Promise.all(['app-boot','official-bundles','sdk-jsonrpc-server','mcp-client',
  'llm-deepseek','session-persistence-jsonl','agent-loop','compaction-basic']
  .map(name=>import('/runtime/node_modules/@deepseek-ai/dsh-'+name+'/lib/index.js')));
const gate=createConnection('/attempt/ready.sock');
let data='';
gate.setEncoding('utf8');
for await(const part of gate)data+=part;
const config=JSON.parse(data);
process.env.TZ=config.timeZone;
process.env.DSH_SYSTEM_PROMPT=config.prompt;
process.env.DEEPSEEK_API_KEY=config.key;
`;

async function prepare({node,bin,artifact},signal){
  const directory=await mkdtemp(join(artifact,'dsh-attempt-'));
  const gate=createServer();
  let child,closed,socket;
  const discard=async()=>{
    gate.close();
    socket?.destroy();
    if(child && child.exitCode===null && child.signalCode===null)child.kill('SIGKILL');
    await closed;
    await rm(directory,{recursive:true,force:true});
  };
  try{
    const ns=dshLinuxCommand({node,bin,directory});
    await writeFile(join(directory,'relay.mjs'),dshLinuxRelay+preload,{mode:0o600});
    signal.throwIfAborted();
    gate.listen(join(directory,'ready.sock'));
    await once(gate,'listening',{signal});
    child=spawn(ns.command,ns.args,{cwd:directory,stdio:['pipe','pipe','ignore'],
      env:{PATH:'/runtime',HOME:ns.directory,DSH_HOME:ns.directory,TMPDIR:ns.directory}});
    closed=once(child,'close').catch(()=>{});
    const [stream]=await Promise.race([once(gate,'connection',{signal}),closed.then(()=>{throw Error('Worker unavailable');})]);
    socket=stream;
    socket.on('error',()=>{});
    gate.close();
    return {directory,child,closed,discard,
      get alive(){return !socket.destroyed && child.exitCode===null && child.signalCode===null;},
      release(config){socket.end(JSON.stringify(config));}};
  }catch(error){await discard();throw error;}
}

// Keep startup off the request path. Contention and speculative boot
// failures always fall back to a fresh worker without queuing a user.
export class DshStandby {
  #ready;
  #booting;
  #stop=new AbortController();
  constructor(runtime){this.runtime=runtime;}
  fill(){
    if(this.#stop.signal.aborted||this.#ready)return;
    if(this.#booting)return this.#booting;
    const signal=AbortSignal.any([this.#stop.signal,AbortSignal.timeout(30000)]);
    this.#booting=prepare(this.runtime,signal).then(async slot=>{
      if(this.#stop.signal.aborted){await slot.discard();return;}
      this.#ready=slot;
      slot.closed.then(()=>{
        if(this.#ready===slot){this.#ready=null;return slot.discard();}
      }).catch(()=>{});
    }).catch(()=>{}).finally(()=>{this.#booting=null;});
    return this.#booting;
  }
  take({node,bin,artifact}){
    if(node!==this.runtime.node||bin!==this.runtime.bin||artifact!==this.runtime.artifact)return;
    const slot=this.#ready;
    this.#ready=null;
    if(slot?.alive)return slot;
    if(slot)void slot.discard().catch(()=>{});
  }
  async close(){
    this.#stop.abort();
    const slot=this.#ready;
    this.#ready=null;
    await Promise.all([this.#booting,slot?.discard()]);
  }
}
