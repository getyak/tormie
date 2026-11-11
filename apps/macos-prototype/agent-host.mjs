import {randomUUID} from 'node:crypto';

const active=new Set(['queued','starting','running','cancel_requested','awaiting_approval','waiting_for_agent']);
const terminal=new Set(['completed','failed','cancelled','interrupted']);
const boundedText=(value,limit)=>{let result=String(value||'');while(Buffer.byteLength(result)>limit)result=result.slice(0,Math.max(0,Math.floor(result.length*.9)));return result;};

/** Outbound, account-bound adapter. Its native credential never enters Pi. */
export class AgentHost {
  constructor({account,getStore,getHost,admit,cancel,now=()=>Date.now(),pollMs=2000}) {
    Object.assign(this,{account,getStore,getHost,admit,cancel,now,pollMs});
    this.registered=null;this.lastHeartbeat=0;this.fingerprint='';this.busy=false;this.closed=false;
  }
  current(store,epoch){return !this.closed&&this.account.status==='signed_in'&&this.account.store===store&&this.account.current(epoch,store);}
  metadata(store){
    const ready=this.getHost().connected===true;
    return store.data.agents.filter(x=>x.kind==='pi').map(agent=>({id:agent.id,name:agent.name,revision:agent.revision,enabled:agent.enabled===true,ready,busy:store.data.runs.some(run=>run.agentId===agent.id&&active.has(run.status))}));
  }
  start(){if(this.timer||this.closed)return;this.timer=setInterval(()=>{void this.tick();},this.pollMs);this.timer.unref?.();void this.tick();}
  close(){this.closed=true;clearInterval(this.timer);this.timer=null;}
  async tick(){
    if(this.busy||this.closed||this.account.status!=='signed_in')return;
    const store=this.getStore(),epoch=this.account.epoch;if(!this.current(store,epoch)||store.data.agentHostRevoked)return;
    this.busy=true;
    try{
      store.data.agentHostID ||= randomUUID();store.data.agentTaskReceipts ||= {};
      const hostID=store.data.agentHostID,registration=epoch+':'+hostID;
      const request=(suffix,body={})=>this.account.signedInRequest('agent-hosts'+suffix,{method:'POST',body},epoch);
      const agents=this.metadata(store),fingerprint=JSON.stringify(agents);
      let heartbeat;
      if(this.registered!==registration){
        store.save();await request('',{host_id:hostID,name:'My Mac',agents});
        if(!this.current(store,epoch))return;
        this.registered=registration;this.lastHeartbeat=this.now();this.fingerprint=fingerprint;
      }else if(this.now()-this.lastHeartbeat>=15000||fingerprint!==this.fingerprint||Object.values(store.data.agentTaskReceipts).some(x=>!x.acknowledged)){
        heartbeat=await request('/'+hostID+'/heartbeat',{agents});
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
        if(!receipt.result&&!run){receipt.result={lease_id:receipt.lease_id,status:'uncertain',error:'Local admission was interrupted; inspect its outcome before trying again.'};store.save();}
        if(!receipt.result&&run&&terminal.has(run.status)){
          const artifacts=(run.artifacts||[]).filter(x=>typeof x.name==='string'&&Buffer.byteLength(x.name)<=160&&!/[\\/\0]/.test(x.name)).slice(0,8).map(({id,name,size,sha256})=>({id,name,size,sha256}));
          const status=run.status==='completed'?(run.text?.trim()||artifacts.length?'complete':'failed'):run.status==='interrupted'?'uncertain':run.status;
          receipt.result={lease_id:receipt.lease_id,status,...(status==='complete'?{text:boundedText(run.text?.trim()?run.text:'The Agent completed and produced the listed local artifacts.',12000)}:{}),...(status==='failed'||status==='uncertain'?{error:status==='uncertain'?'Local execution was interrupted; review its outcome before trying again.':'The delegated Agent could not finish this task.'}:{}),artifacts};
          store.save();
        }
        if(!receipt.result)continue;
        try{await request('/'+hostID+'/tasks/'+taskID+'/result',receipt.result);}
        catch(error){
          if(!['task_outcome_closed','task_outcome_expired'].includes(error.code))throw error;
          const remote=await this.account.signedInRequest('agent-delegations/'+taskID,{},epoch);
          if(!['complete','failed','cancelled','uncertain'].includes(remote.task?.status))throw error;
          receipt.serverStatus=remote.task.status;
        }
        if(!this.current(store,epoch))return;
        receipt.acknowledged=true;store.save();
      }
      if(!this.getHost().connected||store.data.runs.some(run=>run.profile?.kind!=='tormie'&&active.has(run.status))||Object.values(store.data.agentTaskReceipts).some(x=>!x.acknowledged))return;
      const {task}=await request('/'+hostID+'/claim');if(!task||!this.current(store,epoch))return;
      if(store.data.agentTaskReceipts[task.id])return;
      const receipt={lease_id:task.lease_id,runId:null,acknowledged:false};
      store.data.agentTaskReceipts[task.id]=receipt;store.save();
      try{
        const agent=store.data.agents.find(x=>x.id===task.local_agent_id);
        if(!agent?.enabled||agent.kind!=='pi'||agent.revision!==task.agent_revision)throw Error('Agent setup changed.');
        const run=this.admit(task,agent,store,epoch);receipt.runId=run.id;store.save();
      }catch{
        // Admission may have crossed a local persistence boundary. Preserve the
        // task identity and report uncertainty instead of executing it again.
        receipt.result={lease_id:task.lease_id,status:'uncertain',error:'Local admission could not be confirmed; inspect the task before trying again.'};store.save();
      }
    }catch(error){
      // Authentication and capability errors carry no note or provider output.
      // A later tick retries the persisted result, never the Agent execution.
      if(this.current(store,epoch)&&error.code==='host_session_mismatch'){
        for(const receipt of Object.values(store.data.agentTaskReceipts||{}))if(!receipt.acknowledged){receipt.retired=true;receipt.acknowledged=true;}
        store.data.agentHostID=randomUUID();this.registered=null;store.save();
      }else if(this.current(store,epoch)&&error.code==='host_revoked'){
        store.data.agentHostRevoked=true;store.save();
        for(const run of store.data.runs.filter(x=>x.delegation&&active.has(x.status)))await this.cancel(run);
      }else if([401,403,404,409].includes(error.status))this.registered=null;
    }finally{this.busy=false;}
  }
}
