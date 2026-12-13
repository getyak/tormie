import {operation,taskDecision} from '../../packages/capabilities/action-operation.mjs';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import {requiresReview} from './account-connections.mjs';
import {CONNECTION_MANAGEMENT_ID,connectionManagementConnection} from './connection-management.mjs';

const liveStates=new Set(['starting','running','awaiting_approval']);
const failure=(message,status=409)=>Object.assign(new Error(message),{status});
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const denied=()=>({isError:true,content:[{type:'text',text:'This service tool call was declined. No external action was performed.'}]});

/** Session capabilities are private, ephemeral and valid only for the exact
 * active run. The public UI decides the immutable request, never a model-supplied
 * approval flag. Frozen grants are always intersected with current authority. */
export class CapabilityRuntime {
 constructor({current,publish,call,prepare,cancel,validate,skillAccess,approvalTimeoutMs=90000}) {
  this.current=current;this.publish=publish;this.call=call;this.prepare=prepare;this.cancel=cancel;this.validate=validate;this.skillAccess=skillAccess;this.approvalTimeoutMs=approvalTimeoutMs;
  this.tokens=new Map();this.threadTokens=new Map();this.active=new Map();this.pending=new Map();this.calls=new Map();
 }
 register(threadId,context) {
  const previous=this.threadTokens.get(threadId);if(previous)this.tokens.delete(previous);
  const token=randomBytes(32).toString('base64url');this.tokens.set(token,{threadId,...context});this.threadTokens.set(threadId,token);return token;
 }
 begin(run,store,epoch) {this.active.set(run.threadId,{run,store,epoch,controller:new AbortController()});}
 context(token,runId) {
  const session=this.tokens.get(token),active=session&&this.active.get(session.threadId);
  if(!active||active.run.id!==runId||session.store!==active.store||session.epoch!==active.epoch||!this.current(active.store,active.epoch)||!liveStates.has(active.run.status))throw failure('This workspace or run is no longer active.');
  const agent=active.store.data.agents.find(x=>x.id===active.run.agentId);
  if(!agent?.enabled||!active.run.direct&&!active.run.delegation&&!active.store.data.records.some(x=>x.id===active.run.recordId))throw failure('This Agent or original is no longer available.');
  return {...active,profile:active.run.profile||session.profile,agent};
 }
 async validateContext(token,input){const context=this.context(token,input.runId);try{await this.validate?.(context.store,{run:context.run,epoch:context.epoch,isCurrent:()=>{try{this.context(token,input.runId);return true;}catch{return false;}}});}catch(error){context.run.contextError=error.message;this.publish(context.store);throw error;}this.context(token,input.runId);return {valid:true};}
 async skill(token,input){
  if(!['skills-list','skill-read'].includes(input.operation)||!this.skillAccess)throw failure('Selected Skills are unavailable for this invocation.');
  await this.validateContext(token,input);const context=this.context(token,input.runId);
  const data=await this.skillAccess(context.store,{run:context.run,epoch:context.epoch},input);
  this.context(token,input.runId);await this.validateContext(token,input);
  if(Buffer.byteLength(JSON.stringify(data))>32768)throw failure('Narrow this Skill request to a smaller text range.');
  return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data};
 }
 authorizeFile(token,{runId,name}) {
  const {profile,agent}=this.context(token,runId);
  const current=agent.capabilities?.connections.find(x=>x.id==='workspace-files')?.tools||[];
  if(!['read','write','edit'].includes(name)||!profile.tools?.includes(name)||!current.includes(name))throw failure('This file tool is not allowed by the current workspace permission.');
  return {allowed:true};
 }
 service(token,input) {
  const context=this.context(token,input.runId),{profile,agent,store}=context;
  if(input.connectionId===CONNECTION_MANAGEMENT_ID){
   const connection=connectionManagementConnection(profile),current=connectionManagementConnection(agent),tool=connection?.tools.find(tool=>tool.name===input.name);
   if(!tool||!current?.tools.some(item=>item.name===tool.name&&item.schemaHash===tool.schemaHash))throw failure('Connection setup is unavailable for this Agent.');
   return {...context,connection,tool,autoApproved:true,authority:fingerprint({agentRevision:agent.revision,accountAgentID:agent.accountAgentID,mode:agent.accountManifest?.mode})};
  }
  const frozen=profile.capabilitySnapshot?.connections.find(x=>x.id===input.connectionId);
  const grant=agent.capabilities?.connections.find(x=>x.id===input.connectionId);
  const connection=store.data.capabilityLibrary.connections.find(x=>x.id===input.connectionId);
  if(!frozen||!grant?.tools.includes(input.name))throw failure('This service tool is not allowed by the current Agent permission.');
  if(frozen.grantRevision!==undefined&&frozen.grantRevision!==grant.grantRevision)throw failure('This service grant changed. Start a new conversation with the current setup.');
  const tool=frozen.tools.find(x=>x.name===input.name);
  if(!tool)throw failure('This service tool was not included in this run’s permission.');
  if(input.connectionId==='tormie-cards'&&input.name==='tormie_collection_save'&&(!frozen.allowCollectionSave||!grant.allowCollectionSave))throw failure('Grant derivative collection permission before reviewing a collection save.');
  if(!connection||connection.status!=='connected')throw failure('This connection is no longer available. Reconnect it before another call.');
  const currentTool=connection.tools.find(x=>x.name===input.name);
  if(connection.generation!==frozen.generation||currentTool?.schemaHash!==tool.schemaHash)throw failure('This service tool changed. Review its schema and grant again.');
  return {...context,connection,tool,autoApproved:!requiresReview(tool)&&!requiresReview(currentTool)&&frozen.autoApprovedTools.includes(input.name)&&grant.autoApprovedTools.includes(input.name),authority:fingerprint({agentRevision:agent.revision,grant,generation:connection.generation,schemaHash:currentTool.schemaHash,source:context.run.direct?null:store.data.records.find(x=>x.id===context.run.recordId)})};
 }
 describe(token,input) {
  const {connection,tool}=this.service(token,input);
  return {content:[{type:'text',text:JSON.stringify({connectionId:connection.id,connectionName:connection.name,name:tool.name,description:tool.description,inputSchema:tool.inputSchema})}]};
 }
 async invoke(token,input) {
  if(!input||typeof input.callId!=='string'||!input.callId||input.callId.length>160||!input.arguments||typeof input.arguments!=='object'||Array.isArray(input.arguments)||Buffer.byteLength(JSON.stringify(input.arguments))>32768)throw failure('Provide a bounded tool request and identity.',400);
  const context=this.service(token,input),{run}=context;
  const identity=fingerprint({connectionId:input.connectionId,name:input.name,arguments:input.arguments}),key=run.id+':'+input.callId;
  run.toolRequests ||= [];
  const previous=run.toolRequests.find(x=>x.callId===input.callId);
  if(previous) {
   if(previous.fingerprint!==identity)throw failure('This tool request identity has different arguments.');
   if(previous.status==='completed'||previous.status==='declined')return previous.result;
   if(this.calls.has(key))return this.calls.get(key);
   throw failure('This call was already submitted. Inspect its outcome before another attempt.');
  }
  if(run.toolRequests.some(x=>x.status==='uncertain'&&x.connectionId===input.connectionId))throw failure('A previous call has an uncertain outcome. Inspect the service before another attempt.');
  if(run.toolRequests.length>=16)throw failure('This run reached its service tool limit.');
  const promise=this.execute(token,input,context,identity);this.calls.set(key,promise);
  try{return await promise;}finally{this.calls.delete(key);}
 }
 async execute(token,input,initial,identity) {
  const {run,store}=initial;
  const request={id:randomUUID(),callId:input.callId,connectionId:input.connectionId,connectionName:initial.connection.name,name:input.name,arguments:structuredClone(input.arguments),schemaHash:initial.tool.schemaHash,fingerprint:identity,status:'awaiting_approval',createdAt:new Date().toISOString()};
  run.toolRequests.push(request);
  const recheck=()=>{const latest=this.service(token,input);if(latest.authority!==initial.authority)throw failure('The source or Agent grant changed. Review this call again.');return latest;};
  try {
   if(initial.connection.accountOwned){
    if(!this.prepare)throw failure('The account service broker is unavailable.');request.status='preparing';this.publish(store);
    const prepared=await this.prepare(initial.connection,{name:request.name,arguments:structuredClone(request.arguments),requestId:request.id,signal:initial.controller.signal},store,{run,epoch:initial.epoch});
    const latest=recheck();if(typeof prepared?.callId!=='string')throw failure('The account call could not be prepared.');
    const grant=latest.agent.capabilities.connections.find(x=>x.id===input.connectionId);
    if(prepared.generation!==undefined&&prepared.generation!==latest.connection.generation||prepared.schemaHash!==undefined&&prepared.schemaHash!==request.schemaHash||prepared.grantRevision!==undefined&&prepared.grantRevision!==grant.grantRevision)throw failure('The account service schema or grant changed. Refresh abilities before another run.');
    request.preparedCallId=prepared.callId;request.review=structuredClone(prepared.review);request.reviewDigest=prepared.reviewDigest;request.generation=prepared.generation;request.grantRevision=prepared.grantRevision;request.status='awaiting_approval';
    if(request.name==='gmail_send_message'&&request.review?.type!=='email')throw failure('This send request has no verified email review.');
   }
   // Persistent permissions already live in the Agent's tool settings.
   // An inline task decision must never widen one of those settings.
   if(!initial.autoApproved&&initial.connection.kind==='mcp'&&!initial.connection.accountOwned&&!requiresReview(initial.tool)){
    const op=operation({agent_id:run.agentId},{tool:request.name,connection_id:request.connectionId,
      generation:initial.connection.generation,schema_hash:request.schemaHash,grant_revision:initial.authority,
      arguments:request.arguments},{host:'mac',external:true});
    request.action_digest=op.exact;
    request.permissionChoices=op.choices.filter(choice=>choice!=='always');
    const decision=taskDecision(run.toolRequests,op);
    if(decision==='declined'){request.status='declined';request.result=denied();return request.result;}
    if(decision==='task'){request.status='approved';request.permission='task';}
   }
   if(!initial.autoApproved&&request.status!=='approved') {
    run.status='awaiting_approval';
    const approved=await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>{this.pending.delete(request.id);request.status='expired';reject(failure('This approval expired. No service call was sent.'));},this.approvalTimeoutMs);
     this.pending.set(request.id,{run,store,token,input,resolve:value=>{clearTimeout(timer);this.pending.delete(request.id);resolve(value);},reject:error=>{clearTimeout(timer);this.pending.delete(request.id);reject(error);}});
     this.publish(store);
    });
    if(!approved){request.status='declined';if(request.preparedCallId)await this.cancel?.(initial.connection,{preparedCallId:request.preparedCallId},store,{run,epoch:initial.epoch,reviewed:true,approved:false});request.result=denied();return request.result;}
   }
   if(initial.connection.accountOwned)await this.validateContext(token,input);
   const current=recheck();
   if(!initial.autoApproved&&request.status!=='approved')throw failure('This exact tool request has not been approved.');
   if(initial.autoApproved&&!current.autoApproved)throw failure('The automatic tool grant changed. Review this call again.');
   request.status='dispatching';request.dispatchedAt=new Date().toISOString();run.status='running';this.publish(store);
   const result=await this.call(current.connection,{name:input.name,arguments:request.arguments,expectedSchemaHash:request.schemaHash,preparedCallId:request.preparedCallId,signal:current.controller.signal,isCurrent:()=>{try{const latest=recheck();return !initial.autoApproved||latest.autoApproved;}catch{return false;}}},store,{run,epoch:current.epoch,reviewed:!initial.autoApproved&&request.status==='dispatching',requestId:request.id,confirmation:request.confirmation});
   this.context(token,input.runId);request.status='completed';request.result=result;request.finishedAt=new Date().toISOString();return result;
  } catch(error) {
   request.status=initial.connection.kind!=='connection-management'&&(error.code==='connection_call_uncertain'||request.status==='dispatching'&&!error.code)?'uncertain':request.status==='expired'?'expired':'blocked';
   request.error=request.status==='uncertain'?'The service outcome is uncertain. It may have completed; inspect it before another attempt.':error.message;
   throw Object.assign(failure(request.error),{code:request.status==='uncertain'?'connection_call_uncertain':error.code});
  } finally {
   if(run.status==='awaiting_approval')run.status='running';this.publish(store);
  }
 }
 decide(store,runId,requestId,approved,confirmation,permission='once') {
  if(typeof approved!=='boolean')throw failure('Choose Allow once or Decline.',400);
  const pending=this.pending.get(requestId);
  if(!pending||pending.store!==store||pending.run.id!==runId)throw failure('This request is no longer waiting, or was already decided.');
  const request=pending.run.toolRequests.find(x=>x.id===requestId);
  if(request.status!=='awaiting_approval')throw failure('This request was already decided.');
  if(!(request.permissionChoices||['once']).includes(permission)||!approved&&permission!=='once')
    throw failure('Choose an available permission for this action.',400);
  if(approved&&request.name==='gmail_send_message'){
   if(!request.reviewDigest||confirmation?.type!=='email_send'||confirmation.review_digest!==request.reviewDigest)throw failure('Open the full email preview and choose Send to confirm this message.');
   request.confirmation={type:'email_send',review_digest:confirmation.review_digest};
  }
  if(approved)request.permission=permission;
  request.status=approved?'approved':'declined';request.decidedAt=new Date().toISOString();pending.resolve(approved);this.publish(store);
 }
 reconcile(store) {
  for(const pending of this.pending.values())if(pending.store===store){try{this.service(pending.token,pending.input);}catch(error){pending.reject(error);}}
 }
 end(run) {
  const active=this.active.get(run.threadId);if(active?.run.id!==run.id)return;
  this.active.delete(run.threadId);active.controller.abort();
  for(const pending of this.pending.values())if(pending.run.id===run.id)pending.reject(failure('This run stopped before the tool request finished.'));
 }
 close() {
  for(const active of this.active.values())active.controller.abort();this.active.clear();
  for(const pending of this.pending.values())pending.reject(failure('This workspace or run is no longer active.'));
  this.tokens.clear();this.threadTokens.clear();
 }
}
