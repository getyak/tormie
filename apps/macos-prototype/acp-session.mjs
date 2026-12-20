import {fileURLToPath} from 'node:url';
import {startInvocationLease} from './invocation-lease.mjs';

const adapter=fileURLToPath(new URL('./mac-acp-agent.mjs',import.meta.url));
export function macAgentEnvironment(kind){
  const common=['HOME','PATH','LANG','LC_ALL','LC_CTYPE','TMPDIR','TMP','TEMP','USER','LOGNAME','SHELL',
    'SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY'];
  const vendor=kind==='codex'?['CODEX_HOME','OPENAI_API_KEY','OPENAI_BASE_URL','CODEX_API_KEY']:
    ['CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','ANTHROPIC_MODEL','CLAUDE_CODE_OAUTH_TOKEN'];
  return Object.fromEntries([...common,...vendor].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
}

// Account tasks get a fresh session with a scoped lease. Local Pi may keep
// its session across turns of the same thread. Only the bundled adapter can
// forward local activity or ask the owning host to run a capability.
export class AgentSession {
  listeners=new Set();
  constructor({host,profile,env,validate,run,owner,broker}){
    this.run=run;
    this.validate=validate;
    const local=!run.remoteChat;
    const options={executable:process.execPath,args:[adapter],profile:{...profile,local},
      env:env||macAgentEnvironment(profile.kind),timeout:profile.kind==='pi'?95000:20000};
    if(profile.scopedTools)options.onProgress=()=>this.emit({type:'agent_progress'});
    if(local){
      options.broker=broker;
      options.onActivity=event=>{
        if(event.type==='message_update')this.streamed=true;
        this.emit(event);
      };
    }
    this.client=local?host.createClient(options):host.claimConversation(owner,run,options);
  }
  get closed(){return !!(this.stopping||this.client.closed);}
  bindRun(run){
    this.run=run;
    run.transport='acp';
  }
  async connect(){
    await this.client.connect();
    if(this.closed||this.client.closed)throw Error('The Agent session was closed.');
    this.initialized=true;
    this.bindRun(this.run);
  }
  on(listener){this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  emit(event){for(const listener of this.listeners)listener(event);}
  async command(type,{message}={}){
    if(type==='clear_queue')return {};
    if(type==='abort'){this.stopping=true;this.client.close();return {};}
    if(type!=='prompt'||!this.initialized||this.closed||this.client.closed||this.busy)throw Error('Agent session unavailable.');
    this.busy=true;this.streamed=false;
    this.emit({type:'agent_start'});
    void this.turn(message);
    return {};
  }
  async turn(message){
    let text='',stopReason='error';
    // RemoteChatTools checks the full scoped catalog immediately before this
    // call and before admitting any result. Only renew the lease in between.
    const lease=this.validate&&startInvocationLease({validate:this.validate,intervalMs:1250,timeoutMs:3750,
      onFailure:error=>{
        this.run.failureCode=error.code==='lease_timeout'?'lease_timeout':'lease_invalid';
        this.client.close();
      }});
    try{
      await this.client.prompt(message);
      if(!this.stopping)await lease?.settle();
      if(this.client.state==='complete'&&!this.client.denied&&!this.stopping){
        text=this.client.text;stopReason='stop';
      }
    }catch{ /* Never pass provider output into error receipts. */ }
    finally{lease?.stop();this.busy=false;}
    if(this.stopping)stopReason='aborted';
    else if(stopReason==='error')this.run.failureCode??=this.client.failureCode||'agent_failed';
    if(text&&!this.streamed)this.emit({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:text}});
    this.emit({type:'message_end',message:{role:'assistant',content:[{type:'text',text}],stopReason,errorMessage:this.client.localError}});
    this.emit({type:'agent_settled'});
  }
  close(){void this.terminate();}
  async terminate(){
    this.stopping=true;
    this.client.close();
    await this.client.exited;
  }
}

export {AgentSession as AccountAgentSession};
