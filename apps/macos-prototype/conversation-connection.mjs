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
  else {if(JSON.stringify(tools)!==JSON.stringify(existing.tools)){existing.tools=tools;existing.generation++;}existing.status=status;}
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
  const demo=id===localHistory&&this.account.status==='demo'&&!store.data.owner;
  if(!demo&&(this.account.status!=='signed_in'||this.account.store!==store||!this.account.current(epoch,store))||this.account.epoch!==epoch||isCurrent?.()===false)throw blocked();
  const live=store.data.agents.find(a=>a.id===run.agentId)?.capabilities?.connections.find(c=>c.id===id);
  const frozen=run.profile?.capabilitySnapshot?.connections.find(c=>c.id===id);
  const catalog=store.data.capabilityLibrary.connections.find(item=>item.id===id);
  if(!live?.tools.includes(name)||!frozen?.tools.some(t=>t.name===name)||catalog?.status!=='connected'||catalog.generation!==frozen.generation)throw blocked();
 }
 async validateLocal(store,refs,epoch){
  const sources=unique(refs.flatMap(ref=>validateLocalReference(store,ref))).filter(s=>s.location==='account');
  if(!sources.length)return;
  const coords=sources.map(({record_id,version,coordinate,text_hash})=>({record_id,version,coordinate,text_hash}));
  const answer=await this.account.signedInRequest('card-tools/validate',{method:'POST',body:{scope:{kind:'selected',refs:coords.map(({record_id,version})=>({record_id,version}))},refs:coords}},epoch);
  if(answer?.valid!==true)throw blocked();
  for(const ref of refs)validateLocalReference(store,ref);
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
   await this.validateLocal(store,references(result),epoch);
  }else{
   const answer=await this.account.signedInRequest('conversation-tools/call',{method:'POST',body:{name:input.name,arguments:input.arguments}},epoch);
   result=answer?.result;
   if(result?.location!=='account')throw blocked();
  }
  this.check(store,context,id,input.name);
  run.conversationSources=unique([...(run.conversationSources||[]),...references(result)]);
  return {content:[{type:'text',text:JSON.stringify({quoted_data:true,...result})}],structuredContent:{data:result}};
 }
 async validateTurn(store,context){
  const receipts=(store.data.runs||[]).filter(r=>r.threadId===context.run.threadId).flatMap(r=>r.toolRequests||[])
   .filter(r=>[localHistory,accountHistory].includes(r.connectionId)&&r.status==='completed');
  for(const req of receipts){
   this.check(store,context,req.connectionId,req.name);
   const result=req.result?.structuredContent?.data;
   if(!result)throw blocked();
   const refs=references(result);
   if(req.connectionId===localHistory)await this.validateLocal(store,refs,context.epoch);
   else if(refs.length){
    const answer=await this.account.signedInRequest('conversation-tools/validate',{method:'POST',body:{conversation_sources:refs}},context.epoch);
    if(answer?.valid!==true)throw blocked();
   }
  }
  for(const req of receipts)this.check(store,context,req.connectionId,req.name);
 }
}
