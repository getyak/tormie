import {createHash} from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const connectionIdentity=connection=>hash(canonical({id:connection.id,url:connection.url,authType:connection.authType,generation:connection.generation,tools:connection.tools.map(({name,schemaHash})=>({name,schemaHash}))}));
const blocked=()=>Object.assign(new Error('This Mac’s selected local capability or execution lease changed.'),{status:409});
/** The account broker owns the exact review and single dispatch nonce. This
 * adapter supplies the local schema/ceiling and performs one Mac-only call. */
export class HostLocalRemoteBroker{
 constructor({broker,store,agent,run,client,publish=()=>store.save(),signal}){
  Object.assign(this,{broker,store,agent,run,client,publish,signal});this.selected=new Map();
  this.ceiling=structuredClone(agent.localCapabilityCeilings??agent.capabilities?.connections??[]);
  this.localIdentities=new Map(store.data.capabilityLibrary.connections.filter(row=>!row.accountOwned&&row.kind==='mcp'&&row.location==='local').map(row=>[row.id,connectionIdentity(row)]));
 }
 local(tool){
  const agent=this.store.data.agents.find(item=>item.id===this.agent.id);
  if(!agent?.enabled||agent.revision!==this.run.profile.revision||this.signal?.aborted||!['starting','running','awaiting_approval'].includes(this.run.status))throw blocked();
  if(tool.installation_id&&tool.installation_id!==this.store.data.agentInstallationID)throw blocked();
  if(tool.hostCatalogHash&&tool.hostCatalogHash!==this.store.data.hostCapabilityPublication?.hash)throw blocked();
  const id=tool.localConnectionId,connection=this.store.data.capabilityLibrary.connections.find(row=>row.id===id&&!row.accountOwned&&row.kind==='mcp'&&row.location==='local');
  const frozen=this.ceiling.find(row=>row.id===id),live=(agent.localCapabilityCeilings??agent.capabilities?.connections)?.find(row=>row.id===id);
  const name=tool.original_name||tool.name,schema=connection?.tools.find(row=>row.name===name);
  if(connection?.status!=='connected'||this.localIdentities.get(id)!==connectionIdentity(connection)||!frozen?.tools.includes(name)||!live?.tools.includes(name)||frozen.schemaHashes?.[name]!==tool.schemaHash||live.schemaHashes?.[name]!==tool.schemaHash||!schema||schema.schemaHash!==tool.schemaHash)throw blocked();
  return {connection,schema,name};
 }
 async validateLease(){
  const receipt=await this.broker.validateLease();
  for(const tool of this.selected.values())this.local(tool);
  return receipt;
 }
 async discover(){
  const catalog=await this.broker.discover();
  const selected=new Map();
  const tools=catalog.tools.map(tool=>{
   if(tool.location!=='host')return tool;
   const {schema}=this.local(tool);selected.set(tool.name,structuredClone(tool));
   return {...tool,description:schema.description,inputSchema:structuredClone(schema.inputSchema)};
  });
  this.selected=selected;return {...catalog,tools};
 }
 async release(input,receipt){
  // Persist a confirmed outcome before checking whether its content may enter
  // model context. Revocation cannot turn a confirmed effect into a retry.
  const result=await this.broker.call({...input,phase:'dispatch-result',dispatch_nonce:receipt.nonce,outcome:receipt.outcome});
  receipt.outcomeAcknowledged=true;this.publish(this.store);this.local(this.selected.get(input.name));return result;
 }
 async call(input){
  const tool=this.selected.get(input.name);if(!tool)return this.broker.call(input);
  const local=this.local(tool),fingerprint=hash(canonical({name:input.name,arguments:input.arguments}));
  this.run.hostLocalCalls||=[];
  const prior=this.run.hostLocalCalls.find(row=>row.callId===input.call_id);
  if(prior){
   if(prior.fingerprint!==fingerprint||!prior.outcome)throw Object.assign(blocked(),{code:'host_local_outcome_uncertain'});
   return this.release(input,prior);
  }
  const dispatch=await this.broker.call(input);this.local(tool);
  if(dispatch.status!=='host_dispatch')return dispatch;
  if(dispatch.connection_id!==tool.connection_id||dispatch.localConnectionId!==tool.localConnectionId||dispatch.name!==local.name||dispatch.schemaHash!==tool.schemaHash||typeof dispatch.dispatch_nonce!=='string'||JSON.stringify(canonical(dispatch.arguments))!==JSON.stringify(canonical(input.arguments)))throw blocked();
  const receipt={callId:input.call_id,fingerprint,nonce:dispatch.dispatch_nonce,connectionId:local.connection.id,name:local.name,schemaHash:local.schema.schemaHash,request:structuredClone({call_id:input.call_id,name:input.name,arguments:input.arguments}),status:'dispatching',startedAt:new Date().toISOString()};
  this.run.hostLocalCalls.push(receipt);this.publish(this.store); // Persist before dispatch; a crash is uncertain, never replayable.
  try{
   const result=await this.client.call(local.connection,{name:local.name,arguments:structuredClone(input.arguments),expectedSchemaHash:local.schema.schemaHash,signal:this.signal,beforeDispatch:async()=>{await this.broker.call({...input,phase:'dispatch-check',dispatch_nonce:receipt.nonce});this.local(tool);},isCurrent:()=>{try{this.local(tool);return true;}catch{return false;}}});
   receipt.status='confirmed';receipt.finishedAt=new Date().toISOString();
   receipt.outcome=Buffer.byteLength(JSON.stringify(result))>24000?{status:'withheld',result_digest:hash(result),error:'result_limit'}:{status:'complete',result};
  }catch(error){
   receipt.status=error.dispatched===false?'not_dispatched':'uncertain';receipt.finishedAt=new Date().toISOString();receipt.outcome={status:receipt.status};this.publish(this.store);
   try{await this.broker.call({...input,phase:'dispatch-result',dispatch_nonce:receipt.nonce,outcome:receipt.outcome});}catch{/* Retain local uncertain receipt; never redispatch. */}
   throw Object.assign(new Error('The local service outcome could not be confirmed. Inspect it before another action.'),{code:'host_local_outcome_uncertain'});
  }
  this.publish(this.store);return this.release(input,receipt);
 }
}

/** Crash/reconnect recovery sends immutable receipts only. It never re-admits a
 * model, restores an approval or obtains another physical dispatch nonce. */
export async function flushHostLocalOutcomes({account,store,epoch,run}){
 const task=run.remoteChat;if(!task?.runtime_id||!task.host_id)return;
 const current=()=>account.status==='signed_in'&&account.store===store&&account.current(epoch,store);
 for(const receipt of run.hostLocalCalls||[]){
  if(!receipt.outcome||receipt.outcomeAcknowledged||!receipt.request)continue;
  if(!current())throw blocked();
  const result=await account.signedInRequest('agent-hosts/'+task.host_id+'/chats/'+task.id+'/tools/call',{method:'POST',body:{...structuredClone(receipt.request),lease_id:task.lease_id,runtime_id:task.runtime_id,phase:'dispatch-result',dispatch_nonce:receipt.nonce,outcome:structuredClone(receipt.outcome),receipt_only:true}},epoch);
  if(!current()||result.status!=='receipt_recorded')throw blocked();
  receipt.outcomeAcknowledged=true;store.save();
 }
}
