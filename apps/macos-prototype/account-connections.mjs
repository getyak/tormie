import {requiresSingleApproval} from '../../packages/capabilities/action-operation.mjs';
import {randomUUID} from 'node:crypto';
const fail=message=>Object.assign(new Error(message),{status:409,code:'connection_stale'});
const array=value=>Array.isArray(value)?value:[];
export const requiresReview=tool=>requiresSingleApproval(tool)||tool?.requiresConfirmation===true||tool?.requires_confirmation===true;

/** Credential-free account projection. Provider credentials stay in the service. */
export class AccountConnections {
 constructor({account,publish}){this.account=account;this.publish=publish;this.checks=new WeakMap();}
 current(store,epoch){return this.account.status==='signed_in'&&this.account.store===store&&this.account.current(epoch,store);}
 assert(store,epoch){if(!this.current(store,epoch))throw fail('The account changed before this service request finished.');}
 changed(store){const library=store.data.capabilityLibrary;library.accountMutationGeneration=(library.accountMutationGeneration||0)+1;}
 async request(store,epoch,path,input={}){this.assert(store,epoch);const result=await this.account.signedInRequest(path,input,epoch);this.assert(store,epoch);return result;}
 async refresh(store,epoch,{force=false}={}){
  if(!this.current(store,epoch))return;
  const previous=this.checks.get(store);if(previous?.pending){if(!force)return previous.pending;await previous.pending;this.assert(store,epoch);}if(!force&&previous&&Date.now()-previous.at<30000)return;
  const mutation=store.data.capabilityLibrary.accountMutationGeneration||0;const state={at:Date.now(),pending:null};this.checks.set(store,state);
  state.pending=(async()=>{try{const result=await this.request(store,epoch,'connections');if((store.data.capabilityLibrary.accountMutationGeneration||0)!==mutation)return;this.project(store,result);this.publish(store);}catch(error){if(this.current(store,epoch)){store.data.capabilityLibrary.accountStatus='unavailable';this.publish(store);}}finally{state.pending=null;}})();return state.pending;
 }
 project(store,result){
  const library=store.data.capabilityLibrary;const incoming=array(result.connections).map(row=>({id:row.id,name:row.name,kind:'mcp',accountOwned:true,presetId:row.preset_id,provider:row.kind==='gmail'?'gmail':undefined,url:row.url,location:'remote',authType:row.kind==='gmail'?'oauth':row.auth_type||row.authType||'none',status:row.status,generation:row.generation,account:row.account?{email:row.account.email}:undefined,checkedAt:row.checked_at||row.updated_at,error:row.error,tools:array(row.tools).map(tool=>({name:tool.name,description:tool.description,inputSchema:tool.inputSchema||tool.input_schema,schemaHash:tool.schema_hash||tool.schemaHash,requiresConfirmation:requiresReview(tool)}))}));
  const oldIDs=new Set(library.connections.filter(x=>x.accountOwned).map(x=>x.id));const ids=new Set(incoming.map(x=>x.id));
  library.connections=[...library.connections.filter(x=>!x.accountOwned&&!ids.has(x.id)),...incoming];library.gmail={available:result.gmail?.available===true};library.accountStatus='ready';
  for(const agent of store.data.agents){
   agent.capabilities||={skills:[],connections:[]};const before=JSON.stringify([...agent.capabilities.connections].sort((a,b)=>a.id.localeCompare(b.id)));
   const local=agent.capabilities.connections.filter(x=>!oldIDs.has(x.id)&&!ids.has(x.id));
   for(const row of array(result.connections)){
    const grant=array(row.grants).find(x=>x.agent_id===(agent.accountAgentID||agent.id));if(!grant)continue;
    const tools=grant.enabled?array(grant.tools):[];const catalog=incoming.find(x=>x.id===row.id).tools;
    local.push({id:row.id,tools:tools.filter(name=>catalog.some(x=>x.name===name)),autoApprovedTools:array(grant.auto_approved_tools).filter(name=>tools.includes(name)&&!requiresReview(catalog.find(x=>x.name===name))),grantRevision:grant.revision??grant.generation});
   }
   agent.capabilities.connections=local;if(before!==JSON.stringify([...local].sort((a,b)=>a.id.localeCompare(b.id))))agent.revision=(agent.revision||0)+1;
  }
 }
 async ensureAgent(store,epoch,agent){
  if(agent.kind==='tormie')return 'tormie';if(agent.accountAgentID)return agent.accountAgentID;if(agent.kind!=='pi')throw fail('Register this Mac Agent and choose its account setup before selecting service tools.');
  let result;try{result=await this.request(store,epoch,'agents/'+encodeURIComponent(agent.id));}catch(error){this.assert(store,epoch);if(error.status!==404)throw error;result=await this.request(store,epoch,'agents',{method:'POST',receipt:'mac-agent-'+agent.id,body:{id:agent.id,name:agent.name}});}
  if(result.agent?.id!==agent.id)throw fail('The account Agent identity could not be verified.');return agent.id;
 }
 async saveGrants(store,epoch,agent,input){
  this.assert(store,epoch);const rows=store.data.capabilityLibrary.connections.filter(x=>x.accountOwned);const selected=array(input.connections);const updates=rows.filter(row=>selected.some(x=>x.id===row.id)||agent.capabilities?.connections.some(x=>x.id===row.id&&x.tools.length));
  if(!updates.length)return;const id=await this.ensureAgent(store,epoch,agent);
  for(const row of updates){const binding=selected.find(x=>x.id===row.id),tools=array(binding?.tools);if(tools.some(name=>!row.tools.some(x=>x.name===name)))throw fail('Choose tools discovered from this connection.');
   await this.request(store,epoch,`agents/${id}/connections/${row.id}/policy`,{method:'PUT',receipt:'mac-grant-'+randomUUID(),body:{enabled:tools.length>0,tools,auto_approved_tools:array(binding?.autoApprovedTools).filter(name=>tools.includes(name)&&!requiresReview(row.tools.find(x=>x.name===name))),expected_generation:row.generation}});this.changed(store);
  }
 }
 authorizationURL(value){if(!value)return undefined;let url;try{url=new URL(value);}catch{throw fail('The service authorization address could not be verified.');}if(url.origin!==new URL(this.account.origin).origin||!url.pathname.startsWith('/api/v1/connections/')||url.username||url.password)throw fail('The service authorization address could not be verified.');return url.href;}
 async create(store,epoch,input){
  const body=input.preset_id==='gmail'?{preset_id:'gmail',name:input.name||'Gmail'}:{name:input.name,url:input.url,auth:{type:input.authType||'none',...(input.token?{token:input.token}:{}),...(input.client_id?{client_id:input.client_id}:{}),...(input.client_secret?{client_secret:input.client_secret}:{})}};
  const result=await this.request(store,epoch,'connections',{method:'POST',receipt:'mac-connection-'+randomUUID(),body});this.changed(store);const authorization_url=this.authorizationURL(result.authorization_url);await this.refresh(store,epoch,{force:true});this.assert(store,epoch);return {authorization_url};
 }
 async manage(store,epoch,row,method,input={}){
  const path='connections/'+encodeURIComponent(row.id)+(method==='POST'?'/connect':'');const body=method==='PATCH'?{expected_generation:input.expectedGeneration,token:input.token}:{};
  const result=await this.request(store,epoch,path,{method,receipt:'mac-connection-'+randomUUID(),...(method==='DELETE'?{}:{body})});this.changed(store);
  if(result.connection){row.status=result.connection.status;row.generation=result.connection.generation??row.generation;}
  if(method==='DELETE'||row.status!=='connected'){row.tools=[];for(const agent of store.data.agents){const binding=agent.capabilities?.connections.find(x=>x.id===row.id);if(binding?.tools.length){binding.tools=[];binding.autoApprovedTools=[];agent.revision++;}}this.publish(store);}
  const authorization_url=this.authorizationURL(result.authorization_url);await this.refresh(store,epoch,{force:true});this.assert(store,epoch);return {authorization_url};
 }
 async prepare(connection,call,store,context){
  const {run,epoch}=context;const refs=new Map();
  const visit=value=>{if(!value||typeof value!=='object')return;if(typeof value.record_id==='string'&&Number.isSafeInteger(value.version)&&value.version>0)refs.set(value.record_id+':'+value.version,{record_id:value.record_id,version:value.version});for(const child of Object.values(value))visit(child);};
  if(!run.direct)visit({record_id:run.recordId,version:run.recordVersion});
  for(const previous of array(store.data.runs).filter(x=>x.threadId===run.threadId))for(const request of array(previous.toolRequests).filter(x=>x.connectionId==='tormie-cards'&&x.status==='completed')){visit(request.arguments);visit(request.result?.structuredContent?.data??request.result);for(const item of array(request.result?.content))if(item.type==='text'){try{visit(JSON.parse(item.text));}catch{}}}
  if(refs.size>100)throw fail('This conversation has too many source versions. Start a new conversation with selected context.');const sources=[...refs.values()];
  const agentID=run.profile?.accountManifest?.agent_id||run.agentId;
  const result=await this.request(store,epoch,`agents/${agentID}/connections/${connection.id}/calls`,{method:'POST',receipt:'mac-prepare-'+run.id+'-'+call.requestId,signal:call.signal,body:{name:call.name,arguments:call.arguments,sources}});
  if(typeof result.call?.id!=='string')throw fail('The service did not return a prepared call identity.');return {callId:result.call.id,review:structuredClone(result.call.review),reviewDigest:result.call.review_digest,generation:result.call.generation,schemaHash:result.call.schema_hash,grantRevision:result.call.grant_revision};
 }
 async call(connection,call,store,context){
  this.assert(store,context.epoch);if(!call.preparedCallId)throw fail('Prepare this account tool before execution.');if(call.isCurrent&&!call.isCurrent())throw fail('The run or grant changed before dispatch.');
  const agentID=context.run.profile?.accountManifest?.agent_id||context.run.agentId;
  let result;try{result=await this.request(store,context.epoch,`agents/${agentID}/connections/${connection.id}/calls/${call.preparedCallId}/decision`,{method:'POST',receipt:'mac-decision-'+call.preparedCallId+'-'+(context.approved!==false),signal:call.signal,body:{approved:context.approved!==false,automatic:!context.reviewed,...(context.reviewed&&context.approved!==false&&context.confirmation?{confirmation:context.confirmation}:{})}});}catch(error){
   if(context.approved!==false&&(!error.status||error.status>=500||error.code==='connection_stale'))throw Object.assign(new Error('The account service outcome is uncertain. Inspect it before another attempt.'),{status:409,code:'connection_call_uncertain'});throw error;
  }
  if(context.approved!==false&&['uncertain','dispatching'].includes(result.call?.status))throw Object.assign(new Error('The account service outcome is uncertain. Inspect it before another attempt.'),{status:409,code:'connection_call_uncertain'});
  return result.result||{isError:true,content:[{type:'text',text:'The account tool was not dispatched. Inspect its recorded state: '+String(result.call?.status||'unknown')}]};
 }
}
