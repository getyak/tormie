// ACP v1 over stdio. The client offers no files, terminals, MCP servers or automatic approvals.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const fail=message=>Object.assign(new Error(message),{status:409});
const disconnected='Agent disconnected. Start a new chat to reconnect.';
export class ACPClient {
  pending=new Map();
  counter=0;
  buffer='';
  text='';
  state='connecting';
  constructor({executable,args=[],env={},timeout=20000,profile,broker,onActivity,onProgress}){
    this.directory=realpathSync(mkdtempSync(join(tmpdir(),'tormie-acp-')));
    this.timeout=timeout;
    if(profile?.local){this.broker=broker;this.onActivity=onActivity;}
    // Scoped turns carry only the admitted question and source context.
    // The host owns inactivity timeouts while the native runtime uses tools.
    this.scoped=!!profile?.scopedTools;
    if(this.scoped)this.onProgress=onProgress;
    this.limit=this.scoped?Infinity:profile?159000:32000;
    const child=this.child=spawn(executable,args,{cwd:this.directory,env,shell:false,
      detached:process.platform!=='win32',stdio:['pipe','pipe','ignore',profile?'pipe':'ignore']});
    this.exited=new Promise(resolve=>child.once('close',resolve));
    if(profile){
      child.stdio[3].on('error',()=>this.close('Agent setup failed.'));
      child.stdio[3].end(JSON.stringify(profile));
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>this.read(chunk));
    child.stdin.on('error',()=>this.close());
    child.once('error',()=>this.close('Could not launch this Agent. Check its installation.'));
    child.once('close',()=>{clearTimeout(this.stopTimer);clearTimeout(this.killTimer);this.closedProcess=true;this.close();});
    this.touch();
  }
  touch(){
    clearTimeout(this.expiry);
    if(this.scoped&&this.state==='running')return;
    this.expiry=setTimeout(()=>this.close('Session expired. Reconnect to start again.'),15*60*1000);
    this.expiry.unref();
  }
  write(packet){
    if(!this.closed)this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',...packet})+'\n');
  }
  request(method,params,timeout=this.timeout){
    if(this.closed)return Promise.reject(fail(this.error||disconnected));
    const id=++this.counter;
    return new Promise((resolve,reject)=>{
      const timer=timeout===null?null:setTimeout(()=>this.close('Agent timed out. Check its sign-in and try again.'),timeout);
      this.pending.set(id,{resolve,reject,timer});
      this.write({id,method,params});
    });
  }
  async brokerCall(id,input){
    try{
      const result=await this.broker(input);
      this.write({id,result:result??null});
    }catch(error){
      this.write({id,error:{code:-32603,message:error.status?error.message:'Tool request failed.',data:{status:error.status}}});
    }
  }
  read(chunk){
    this.buffer+=chunk;
    if(this.buffer.length>2*1024*1024)return this.close('Agent response too large.');
    let index;
    while(!this.closed && (index=this.buffer.indexOf('\n'))>=0){
      const line=this.buffer.slice(0,index).trim();
      this.buffer=this.buffer.slice(index+1);
      if(!line)continue;
      let event;
      try{event=JSON.parse(line);}catch{return this.close('This program did not speak ACP over stdio.');}
      if(event?.jsonrpc!=='2.0')return this.close('Invalid ACP response.');
      const {id,params,method}=event;
      if(method){
        if(id!==undefined){
          if(method==='_tormie/broker'&&this.broker&&this.state==='running'&&params?.sessionId===this.sessionId){
            void this.brokerCall(id,params.input);
          }else if(method==='session/request_permission'){
            this.write({id,result:{outcome:{outcome:'cancelled'}}});
            this.denied=true;
          }else this.write({id,error:{code:-32601,message:'Unsupported client method'}});
        }else if(this.state==='running'&&params?.sessionId===this.sessionId){
          if(method==='_tormie/progress')this.onProgress?.();
          if(method==='_tormie/activity'&&this.onActivity){
            const {event}=params;
            if(event?.type==='model_error')this.localError=event.errorMessage;
            else if(event)this.onActivity(event);
          }
          if(method!=='session/update')continue;
          const update=params.update;
          if(update?.sessionUpdate==='agent_message_chunk' && update.content?.type==='text' && typeof update.content.text==='string'){
            this.text+=update.content.text;
            if(this.text.length>256000)return this.close('Reply exceeded the message limit.');
          }
        }
        continue;
      }
      const call=this.pending.get(id);
      if(!call)continue;
      clearTimeout(call.timer);this.pending.delete(id);
      if(['context_limit','model_auth','model_busy'].includes(event.error?.data?.reason))this.failureCode=event.error.data.reason;
      if(event.error)call.reject(fail(event.error.code===-32000?'Sign in with the Agent on this Mac, then reconnect.':'The Agent declined this request. Check its setup and sign-in.'));
      else call.resolve(event.result);
    }
  }
  async connect(){
    const init=await this.request('initialize',{protocolVersion:1,clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false},clientInfo:{name:'tormie',version:'1'}});
    if(init?.protocolVersion!==1)throw fail('This Agent needs a different ACP version.');
    const session=await this.request('session/new',{cwd:this.directory,mcpServers:[]});
    if(typeof session?.sessionId!=='string'||!session.sessionId)throw fail('Could not create a new Agent session.');
    this.sessionId=session.sessionId;
    if(this.onActivity)this.sessionInfo=session._meta?.tormieSession;
    this.state='ready';
  }
  prompt(message){
    if(this.closed || !['ready','complete'].includes(this.state))throw fail('This session is not ready.');
    if(typeof message==='string'&&message.length>this.limit)this.failureCode='context_limit';
    if(typeof message!=='string'||!message.trim()||message.length>this.limit)throw fail('Enter a message of up to '+this.limit.toLocaleString('en-US')+' characters.');
    this.state='running';this.touch();this.localError=undefined;this.text='';this.denied=false;
    return this.request('session/prompt',{sessionId:this.sessionId,prompt:[{type:'text',text:message}]},this.scoped?null:170000)
      .then(result=>{
        if(this.closed)return;
        if(result?.stopReason!=='end_turn'||!this.text.trim())return this.close(this.denied?'A tool request was declined. Try a text-only question.':'The Agent stopped without completing its reply.');
        this.state='complete';this.touch();
      }).catch(error=>this.close(error.message));
  }
  snapshot(){
    return {state:this.state,text:this.text,error:this.error,denied:!!this.denied};
  }
  close(message=disconnected){
    if(this.closed)return;
    if(this.state==='running')this.write({method:'session/cancel',params:{sessionId:this.sessionId}});
    this.closed=true;this.error=message;this.state='closed';
    clearTimeout(this.expiry);
    for(const call of this.pending.values()){clearTimeout(call.timer);call.reject(fail(message));}
    this.pending.clear();
    const kill=signal=>{
      if(!this.child.pid||this.closedProcess)return;
      try{process.platform==='win32'?this.child.kill(signal):process.kill(-this.child.pid,signal);}catch{}
    };
    this.child.stdin.end();
    if(!this.closedProcess){
      this.stopTimer=setTimeout(()=>kill('SIGTERM'),150);
      this.killTimer=setTimeout(()=>kill('SIGKILL'),1300);
      this.killTimer.unref();
    }
    this.onClose?.();
    try{rmSync(this.directory,{recursive:true,force:true,maxRetries:2});}catch{}
  }
}
