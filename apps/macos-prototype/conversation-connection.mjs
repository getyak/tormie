import {admittedEvidenceRuns} from './invocation-profile.mjs';
import {conversationDefinitions,digest,fault,unique} from './conversation-contract.mjs';
import {readLocalConversationTool,validateLocalReference} from './local-conversation-reader.mjs';

export const accountHistory='account-conversations',localHistory='local-conversations';
const blocked=()=>fault(409,'conversation_access_changed','The conversation access or workspace changed.');
export function installConversationConnections(store,{accountAvailable=true}={}){
 const connections=store.data.capabilityLibrary.connections;
 for(const [id,name,location] of [[accountHistory,'Account conversations','account'],[localHistory,'Conversations on this Mac','local']]){
  const tools=conversationDefinitions.map(tool=>({...tool,schemaHash:digest(JSON.stringify(tool.inputSchema))}));
  const existing=connections.find(c=>c.id===id);
  const status=id===accountHistory&&!accountAvailable?'unavailable':'connected';
  if(!existing)connections.push({id,name,kind:'history',location,authType:location==='account'?'account':'none',status,generation:1,tools});
  else {if(!existing.accountManaged&&JSON.stringify(tools)!==JSON.stringify(existing.tools)){existing.tools=tools;existing.generation++;}existing.status=status;}
 }
}
function references(result){
 const rows=result.messages||result.matches||result.conversations||[];
 return rows.filter(r=>r.message_hash||r.title_hash).map(r=>r.message_hash?{location:result.location,conversation_id:r.conversation_id,message_id:r.message_id,message_hash:r.message_hash,offset:r.offset,length:Array.from(r.text).length,truncated:r.truncated}:
  {location:result.location,conversation_id:r.conversation_id,title_hash:r.title_hash});
}
export class ConversationConnection {
 constructor(account){this.account=account;}
 check(store,context,id,name){
  const {run,epoch,isCurrent}=context;
  const localArchive=id===localHistory&&this.account.status==='local_archive'&&!store.data.owner;
  if(!localArchive&&(this.account.status!=='signed_in'||this.account.store!==store||!this.account.current(epoch,store))||this.account.epoch!==epoch||isCurrent?.()===false)throw blocked();
  const live=store.data.agents.find(a=>a.id===run.agentId)?.capabilities?.connections.find(c=>c.id===id);
  const frozen=run.profile?.capabilitySnapshot?.connections.find(c=>c.id===id);
  const catalog=store.data.capabilityLibrary.connections.find(item=>item.id===id);
  if(!live?.tools.includes(name)||!frozen?.tools.some(t=>t.name===name)||catalog?.status!=='connected'||catalog.generation!==frozen.generation)throw blocked();
 }
 localSources(store,refs){
  return unique(refs.flatMap(ref=>validateLocalReference(store,ref))).filter(s=>s.location==='account')
   .map(({record_id,version,coordinate,text_hash})=>({record_id,version,coordinate,text_hash}));
 }
 async checkCloudSources(coords,epoch){
  if(!coords.length)return;
  const answer=await this.account.signedInRequest('card-tools/validate',{method:'POST',body:{scope:{kind:'selected',refs:coords.map(({record_id,version})=>({record_id,version}))},refs:coords}},epoch);
  if(answer?.valid!==true)throw blocked();
 }
 async localPage(store,result,context,name){
  const refs=references(result);
  const coords=this.localSources(store,refs);
  try{await this.checkCloudSources(coords,context.epoch);}
  catch(error){
   const stale=e=>['not_found','source_version_missing','source_hash_mismatch','source_coordinate_missing'].includes(e?.code)&&[404,409].includes(e.status);
   this.check(store,context,localHistory,name);
   if(!stale(error)||this.account.configuration&&this.account.configuration.capabilities?.card_tools!==true)throw error;
   const bad=new Set();
   for(const coordinate of coords){
    try{await this.checkCloudSources([coordinate],context.epoch);}
    catch(e){if(!stale(e))throw e;bad.add(JSON.stringify(coordinate));}
    this.check(store,context,localHistory,name);
   }
   const field=result.matches?'matches':'messages';
   result[field]=result[field].flatMap(row=>{
    const current=references({location:'local',messages:[row]});
    if(!this.localSources(store,current).some(s=>bad.has(JSON.stringify(s))))return [row];
    return field==='matches'?[]:[{conversation_id:row.conversation_id,message_id:row.message_id,evidence_state:'ineligible'}];
   });
   // Confirm the retained remote dependencies together after per-source diagnosis.
   await this.checkCloudSources(this.localSources(store,references(result)),context.epoch);
  }
  for(const ref of references(result))validateLocalReference(store,ref);
 }
 async call(connection,input,store,{run,epoch}){
  const id=connection.id;
  if(![localHistory,accountHistory].includes(id))throw blocked();
  const revision=store.data.agents.find(a=>a.id===run.agentId)?.revision;
  const context={run,epoch,isCurrent:()=>input.isCurrent?.()!==false&&store.data.agents.find(a=>a.id===run.agentId)?.revision===revision};
  this.check(store,context,id,input.name);
  let result;
  if(id===localHistory){
   const thread=store.data.threads.find(t=>t.id===run.threadId);
   const count=thread?.messages.findIndex(m=>m.runId===run.id&&m.role==='assistant');
   result=readLocalConversationTool(store,input.name,input.arguments,{fence:{threadId:run.threadId,count:count>=0?count:0}});
   await this.localPage(store,result,context,input.name);
  }else{
   const answer=await this.account.signedInRequest('conversation-tools/call',{method:'POST',body:{name:input.name,arguments:input.arguments}},epoch);
   result=answer?.result;
   if(result?.location!=='account')throw blocked();
  }
  this.check(store,context,id,input.name);
  if(id===localHistory)for(const ref of references(result))validateLocalReference(store,ref);
  run.conversationSources=unique([...(run.conversationSources||[]),...references(result)]);
  return {content:[{type:'text',text:JSON.stringify({quoted_data:true,...result})}],structuredContent:{data:result}};
 }
 async validateTurn(store,context,onValid){
  const receipts=admittedEvidenceRuns(store,context.run).flatMap(r=>r.toolRequests||[])
   .filter(r=>[localHistory,accountHistory].includes(r.connectionId)&&r.status==='completed');
  const local=[],account=[];
  for(const req of receipts){
   this.check(store,context,req.connectionId,req.name);
   const result=req.result?.structuredContent?.data;
   if(!result||result.location!==(req.connectionId===localHistory?'local':'account'))throw blocked();
   (req.connectionId===localHistory?local:account).push(...references(result));
  }
  const coords=this.localSources(store,unique(local));
  if(account.length){
   const answer=await this.account.signedInRequest('conversation-tools/validate',{method:'POST',body:{conversation_sources:unique(account),...(coords.length?{record_sources:coords}:{})}},context.epoch);
   if(answer?.valid!==true)throw blocked();
  }else if(coords.length)await this.checkCloudSources(coords,context.epoch);
  for(const ref of unique(local))validateLocalReference(store,ref);
  for(const req of receipts)this.check(store,context,req.connectionId,req.name);
  if(context.isCurrent?.()===false)throw blocked();
  return onValid?.();
 }
}
