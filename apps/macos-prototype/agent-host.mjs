import {randomUUID} from 'node:crypto';
import {hostCapabilityPublication} from './host-capability-publication.mjs';

// Only public, fixed diagnostics cross the device boundary.
const chatFailures=new Map([
  ['lease_timeout','The Mac could not verify access in time. Check its connection.'],
  ['lease_invalid','The Mac could not confirm access. Check Agent permissions.'],
  ['access_failed','The Mac could not reach the access service.'],
  ['session_failed','The Mac could not start the Agent session. Check its setup.'],
  ['protocol_invalid','The Agent returned an unreadable reply.'],
  ['model_auth','The model rejected the Mac Agent’s credentials. Check the selected provider on the Mac.'],
  ['model_busy','The selected model is rate limited or out of quota. Check its usage on the Mac.'],
  ['context_limit','The conversation exceeded the available context. Narrow the request or start a new conversation.'],
  ['tool_delivery_failed','The Agent did not load its selected tools. Check its setup on the Mac.'],
  ['source_changed','A source no longer matches the requested version. Refresh the note and try again.'],
  ['tool_failed','A tool could not confirm its result. Check its status before retrying.'],
  ['evidence_missing','The Agent did not verify the requested notes. Try a more specific note search.'],
  ['reply_too_large','The reply was too long to deliver. Ask for a shorter summary.'],
  ['agent_timeout','The Agent stopped making progress. Check the Mac connection before trying again.'],
  ['agent_failed','The Mac Agent stopped before completing its reply.'],
]);
const active=new Set(['queued','starting','running','cancel_requested','awaiting_approval','waiting_for_agent']);
const suspended=run=>run?.executionSuspended===true&&run.status==='awaiting_approval';
const terminal=new Set(['completed','failed','cancelled','interrupted']);
const boundedText=(value,limit)=>{let result=String(value||'');while(Buffer.byteLength(result)>limit)result=result.slice(0,Math.max(0,Math.floor(result.length*.9)));return result;};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const safeSettingsText=value=>String(value).replace(/^\s*(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=.*$/gm,'[Mac-managed value]').replace(/\b(?:tm[sk]_|sk-)[A-Za-z0-9_-]{12,}/g,'[redacted credential]').replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/gi,'[redacted credential]').replace(/\b(?:api[_-]?key|access[_-]?token|token|secret|password|authorization)\s*[:=]\s*[\"']?[^\s\"'<>]+/gi,'[redacted credential]').replace(/(^|[\s(\"'=])\/(?!\/)[^\s\n\"'<>),;]+/g,'$1[local file]').replace(/[A-Za-z]:\\(?:[^\s\n"'<>]+\\)*[^\s\n"'<>]*/g,'[local file]');
const settingsFor=agent=>({schema_version:1,prompt:boundedText(safeSettingsText(agent.instructions||''),12000),...Object.fromEntries(['provider','model'].filter(key=>typeof agent[key]==='string').map(key=>[key,boundedText(safeSettingsText(agent[key]),160)]))});

/** Outbound, account-bound adapter. Its native credential never enters Pi. */
export class AgentHost {
  constructor({account,getStore,getHost,getHarnesses,admit,admitChat,cancel,onSettingsApplied,remoteReady,flushOutcomes,resumeReview,now=()=>Date.now(),pollMs=2000}) {
    Object.assign(this,{account,getStore,getHost,getHarnesses,admit,admitChat,cancel,onSettingsApplied,remoteReady,flushOutcomes,resumeReview,now,pollMs});
    this.registered=null;this.lastHeartbeat=0;this.fingerprint='';this.busy=false;this.closed=false;
  }
  current(store,epoch){return !this.closed&&this.account.status==='signed_in'&&this.account.store===store&&this.account.current(epoch,store);}
  ready(kind){const harness=this.getHarnesses?.().find(item=>item.kind===kind);return harness?harness.connected===true:kind==='pi'&&this.getHost().connected===true;}
  metadata(store){
    return store.data.agents.filter(x=>['pi','codex','claude'].includes(x.kind)).map(agent=>({id:agent.id,name:boundedText(safeSettingsText(agent.name),120),kind:agent.kind,revision:agent.revision,enabled:agent.enabled===true,ready:this.ready(agent.kind),chat_ready:this.ready(agent.kind)&&this.remoteReady?.(agent)!==false,busy:store.data.runs.some(run=>run.agentId===agent.id&&active.has(run.status)&&!suspended(run)),settings:settingsFor(agent)}));
  }
  async settings(store,epoch,hostID,request){
    const owner=JSON.stringify(store.data.owner??null),installation=store.data.agentInstallationID;
    const source=()=>JSON.stringify({origin:this.account.origin??null,user:this.account.session?.user?.id??null}),origin=source();
    const current=()=>this.current(store,epoch)&&store.data.agentHostID===hostID&&store.data.agentInstallationID===installation&&JSON.stringify(store.data.owner??null)===owner&&source()===origin;
    const flush=async(id,receipt)=>{
      if(receipt.acknowledged||receipt.hostID!==hostID||receipt.installationID!==installation||receipt.owner!==owner||receipt.source!==origin)return;
      if(!receipt.result){receipt.result={lease_id:receipt.lease_id,status:'uncertain'};store.save();}
      try{await request('/'+hostID+'/settings/'+id+'/result',receipt.result);}
      catch(error){if(!['settings_update_closed','settings_host_mismatch','agent_session_expired'].includes(error.code))throw error;if(current())receipt.serverStatus=error.code;}
      if(current()){receipt.acknowledged=true;store.save();}
    };
    for(const [id,receipt]of Object.entries(store.data.agentSettingsReceipts)){
      if(!current())return false;
      await flush(id,receipt);
    }
    if(!current()||store.data.runs.some(run=>run.profile?.kind!=='tormie'&&active.has(run.status))||Object.values(store.data.agentTaskReceipts).some(receipt=>!receipt.acknowledged))return false;
    const {command}=await request('/'+hostID+'/settings/claim');
    if(!current())return true;
    if(!command)return false;
    if(store.data.agentSettingsReceipts[command.id])return false;
    if(typeof command.id!=='string'||typeof command.lease_id!=='string'||command.host_id!==hostID||command.installation_id!==installation)return false;
    const receipt={hostID,installationID:installation,owner,source:origin,lease_id:command.lease_id,acknowledged:false,result:null};
    store.data.agentSettingsReceipts[command.id]=receipt;store.save();
    const agent=store.data.agents.find(item=>item.id===command.local_agent_id),changes=command.changes;
    const valid=object(changes)&&Object.keys(changes).length>0&&Object.keys(changes).every(key=>['name','instructions'].includes(key))&&Object.entries(changes).every(([key,value])=>typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value)<=(key==='name'?120:12000)&&safeSettingsText(value)===value&&(key!=='name'||value.trim()===value&&value.length>0&&[...value].length<=80));
    if(!valid||!agent||!['pi','codex','claude'].includes(agent.kind))receipt.result={lease_id:receipt.lease_id,status:'failed'};
    else if(agent.revision!==command.expected_version||store.data.runs.some(run=>run.agentId===agent.id&&active.has(run.status)&&!suspended(run)))receipt.result={lease_id:receipt.lease_id,status:'conflict'};
    else{
      const previous=structuredClone(agent);
      Object.assign(agent,changes,{revision:agent.revision+1});
      receipt.result={lease_id:receipt.lease_id,status:'applied',revision:agent.revision,name:safeSettingsText(agent.name),settings:settingsFor(agent)};
      try{store.save();}catch(error){Object.assign(agent,previous);receipt.result=null;throw error;}
      this.fingerprint='';
      this.onSettingsApplied?.(agent,store);
    }
    if(receipt.result.status!=='applied')store.save();
    if(current())await flush(command.id,receipt);
    return true;
  }
  start(){if(this.timer||this.closed)return;this.timer=setInterval(()=>{void this.tick();},this.pollMs);this.timer.unref?.();void this.tick();}
  close(){this.closed=true;clearInterval(this.timer);this.timer=null;}
  #pollFinished=null;
  async waitForIdle(timeoutMs){
    const poll=this.#pollFinished;
    if(!poll)return true;
    let timeout;
    try{
      return await Promise.race([poll.then(()=>true),new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),timeoutMs);})]);
    }finally{clearTimeout(timeout);}
  }
  async tick(){
    if(this.busy||this.closed||this.restartPaused||this.account.status!=='signed_in')return;
    const store=this.getStore(),epoch=this.account.epoch;if(!this.current(store,epoch)||store.data.agentHostRevoked)return;
    const poll=Promise.withResolvers();this.#pollFinished=poll.promise;
    this.busy=true;
    try{
      store.data.agentHostID ||= randomUUID();store.data.agentInstallationID ||= store.data.agentHostID;store.data.agentTaskReceipts ||= {};store.data.agentSettingsReceipts ||= {};
      const hostID=store.data.agentHostID,registration=epoch+':'+hostID;
      // Startup probes run alongside account restore. Publishing an empty
      // harness list would make the first recovery look like revoked access.
      if(this.registered!==registration&&this.getHost()?.checking)return;
      const request=(suffix,body={})=>this.account.signedInRequest('agent-hosts'+suffix,{method:'POST',body},epoch);
      const agents=this.metadata(store),catalog=hostCapabilityPublication(store,{displayName:safeSettingsText}),metadata={agents,...(catalog?{capability_catalog:catalog}:{})},fingerprint=JSON.stringify(metadata);
      let heartbeat;
      if(this.registered!==registration){
        store.save();await request('',{host_id:hostID,installation_id:store.data.agentInstallationID,name:'My Mac',...metadata});
        if(!this.current(store,epoch))return;
        this.registered=registration;this.lastHeartbeat=this.now();this.fingerprint=fingerprint;
      }else if(this.now()-this.lastHeartbeat>=15000||fingerprint!==this.fingerprint||Object.values(store.data.agentTaskReceipts).some(x=>!x.acknowledged)){
        const leases=Object.entries(store.data.agentTaskReceipts)
          .filter(([,receipt])=>receipt.transport==='chat'&&!receipt.acknowledged&&!receipt.result &&
            store.data.runs.some(run=>run.id===receipt.runId&&active.has(run.status)))
          .map(([id,receipt])=>({id,lease_id:receipt.lease_id}));
        heartbeat=await request('/'+hostID+'/heartbeat',this.renewable===registration&&leases.length
          ?{...metadata,chat_leases:leases}:metadata);
        this.renewable=heartbeat?.renewable_chats?registration:null;
        if(!this.current(store,epoch))return;
        this.lastHeartbeat=this.now();this.fingerprint=fingerprint;
      }
      for(const taskID of heartbeat?.cancel_task_ids||[]){
        const receipt=store.data.agentTaskReceipts[taskID],run=receipt&&store.data.runs.find(x=>x.id===receipt.runId);
        if(run&&active.has(run.status)){await this.cancel(run);if(!this.current(store,epoch))return;}
      }
      for(const [taskID,receipt] of Object.entries(store.data.agentTaskReceipts)){
        if(receipt.acknowledged)continue;
        const run=store.data.runs.find(x=>x.id===receipt.runId);
        if(run?.remoteChat&&terminal.has(run.status))await this.flushOutcomes?.(store,epoch,run);
        if(!receipt.result&&!run){receipt.result={lease_id:receipt.lease_id,status:'uncertain',error:'Local admission was interrupted; inspect its outcome before trying again.'};store.save();}
        if(!receipt.result&&run&&terminal.has(run.status)){
          const artifacts=(run.artifacts||[]).filter(x=>typeof x.name==='string'&&Buffer.byteLength(x.name)<=160&&!/[\\/\0]/.test(x.name)).slice(0,8).map(({id,name,size,sha256})=>({id,name,size,sha256}));
          const status=run.status==='completed'?(run.text?.trim()||artifacts.length?'complete':'failed'):run.status==='interrupted'?'uncertain':run.status;
          receipt.result={lease_id:receipt.lease_id,status,...(status==='complete'?{text:boundedText(run.text?.trim()?run.text:'The Agent completed and produced the listed local artifacts.',12000)}:{}),...(status==='failed'||status==='uncertain'?{error:status==='uncertain'?'Local execution was interrupted; review its outcome before trying again.':(run.remoteChat&&chatFailures.get(run.failureCode))||'The delegated Agent could not finish this task.'}:{}),artifacts};
          store.save();
        }
        if(!receipt.result)continue;
        try{
          // Keep the terminal model receipt stable across reconnects. Only the
          // signed-in original Mac can reclaim an undispatched, approved call.
          const remote=run?.remoteChat;
          const recover=this.resumeReview&&remote?.review_recovery&&remote.host_id===hostID&&remote.runtime_id&&
            ['failed','uncertain'].includes(receipt.result.status);
          const reply=await request('/'+hostID+'/'+(receipt.transport==='chat'?'chats':'tasks')+'/'+taskID+'/result',
            recover?{...receipt.result,review_runtime:remote.runtime_id}:receipt.result);
          if(!this.current(store,epoch))return;
          if(recover&&reply?.task?.status==='suspended'&&reply.task.id===taskID){
            receipt.parked=true;store.save();
            if(reply.task.resume)await this.resumeReview(store,epoch,run,reply.task.resume);
            continue;
          }
        }
        catch(error){
          if(receipt.transport==='chat'||!['task_outcome_closed','task_outcome_expired'].includes(error.code))throw error;
          const remote=await this.account.signedInRequest('agent-delegations/'+taskID,{},epoch);
          if(!['complete','failed','cancelled','uncertain'].includes(remote.task?.status))throw error;
          receipt.serverStatus=remote.task.status;
        }
        if(!this.current(store,epoch))return;
        receipt.acknowledged=true;store.save();
      }
      if(await this.settings(store,epoch,hostID,request)||!this.current(store,epoch))return;
      if(!agents.some(agent=>agent.enabled&&agent.ready)||store.data.runs.some(run=>run.profile?.kind!=='tormie'&&active.has(run.status)&&!suspended(run))||Object.values(store.data.agentTaskReceipts).some(receipt=>!receipt.acknowledged&&!receipt.parked&&!suspended(store.data.runs.find(run=>run.id===receipt.runId))))return;
      let task,transport='delegation';
      if(agents.some(agent=>agent.kind==='pi'&&agent.enabled&&agent.ready))({task}=await request('/'+hostID+'/claim'));
      if(!this.current(store,epoch))return;
      if(!task&&this.admitChat&&agents.some(agent=>agent.enabled&&agent.chat_ready)){transport='chat';({task}=await request('/'+hostID+'/chats/claim'));}
      if(!task||!this.current(store,epoch))return;
      if(store.data.agentTaskReceipts[task.id])return;
      const receipt={lease_id:task.lease_id,transport,runId:null,acknowledged:false};
      store.data.agentTaskReceipts[task.id]=receipt;store.save();
      try{
        const agent=store.data.agents.find(x=>x.id===task.local_agent_id);
        if(!agent?.enabled||!this.ready(agent.kind)||agent.revision!==task.agent_revision||(transport==='delegation'?agent.kind!=='pi':task.transport!=='chat'||!['pi','codex','claude'].includes(agent.kind)))throw Error('Agent setup changed.');
        if(transport==='chat'&&task.deadline_at!==undefined&&(!Number.isSafeInteger(task.deadline_at)||this.now()>=task.deadline_at))throw Error('This remote conversation expired before local admission.');
        if(transport==='chat'&&this.remoteReady?.(agent)===false)throw Error('This Agent setup is unavailable for phone conversations.');
        const run=(transport==='chat'?this.admitChat:this.admit)(task,agent,store,epoch);receipt.runId=run.id;store.save();
      }catch{
        // Admission may have crossed a local persistence boundary. Preserve the
        // task identity and report uncertainty instead of executing it again.
        receipt.result={lease_id:task.lease_id,status:'uncertain',error:'Local admission could not be confirmed; inspect the task before trying again.'};store.save();
      }
    }catch(error){
      // Authentication and capability errors carry no note or provider output.
      // A later tick retries the persisted result, never the Agent execution.
      if(this.current(store,epoch)&&error.code==='host_session_mismatch'){
        const outstanding=new Set(Object.values(store.data.agentTaskReceipts||{}).filter(receipt=>!receipt.acknowledged).map(receipt=>receipt.runId));
        // The new binding may acknowledge old leases for this installation only
        // after their local execution stops. Keep every unacknowledged receipt.
        store.data.agentHostID=randomUUID();this.registered=null;store.save();
        for(const run of store.data.runs.filter(x=>(x.delegation||x.remoteChat||outstanding.has(x.id))&&active.has(x.status))){if(!this.current(store,epoch))return;await this.cancel(run);}
      }else if(this.current(store,epoch)&&error.code==='host_revoked'){
        store.data.agentHostRevoked=true;store.save();
        for(const run of store.data.runs.filter(x=>(x.delegation||x.remoteChat)&&active.has(x.status))){if(!this.current(store,epoch))return;await this.cancel(run);}
      }else if([401,403,404,409].includes(error.status))this.registered=null;
    }finally{this.busy=false;this.#pollFinished=null;poll.resolve();}
  }
}
