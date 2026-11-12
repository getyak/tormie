import {digest,fault,messagePreview,pageContext,preview,unique,validExcerpt} from './conversation-contract.mjs';

const localThread=t=>!t.remoteConversationId&&t.agentId!=='tormie'&&t.profile?.kind!=='tormie';
const titleOf=t=>t.title||'Local discussion';
const alias=(thread,m,index)=>m.id||'local-'+digest(JSON.stringify([thread.id,index,m.runId||null,m.role,m.at||null])).slice(0,40);
const states=(thread)=>thread.messages.map((message,index)=>({message,index,id:alias(thread,message,index)}));
const failure=()=>fault(409,'local_history_changed','This local history or its original is no longer available.');
function anchor(store,thread){
 if(!thread.recordId)return [];
 const record=store.data.records.find(r=>r.id===thread.recordId);
 if(!record||record.remoteDeleted||record.deleted_at||record.syncState==='conflict')throw failure();
 const revision=record.version===thread.recordVersion?record:record.versions?.find(v=>v.version===thread.recordVersion);
 if(!revision||revision.text!==thread.originalText)throw failure();
 return [{record_id:thread.recordId,version:thread.recordVersion,coordinate:thread.sourceLayer||revision.sourceLayer||'original_text',text_hash:digest(revision.text),location:record.cloud?'account':'local'}];
}
export function snapshotIdentity(store,thread,run){
 return {
  workspace_hash:digest(JSON.stringify([store.directory,store.data.owner?.origin,store.data.owner?.id])),
  conversation_id:thread.id,run_id:run.id,record_id:thread.recordId,version:thread.recordVersion,
  source_path:'.tormie-inputs/'+thread.recordId+'-v'+thread.recordVersion+'.json',
  text_hash:digest(thread.originalText)
 };
}
function sourcesFor(store,thread,entry,visited=new Set()){
 if(entry.message.status&&!['complete','completed'].includes(entry.message.status))throw failure();
 const refs=anchor(store,thread);
 if(entry.message.role==='user')return refs;
 const run=store.data.runs.find(r=>r.id===entry.message.runId&&r.threadId===thread.id);
 if(run?.status!=='completed'||entry.message.text!==run.text)throw failure();
 // Pi sessions retain earlier tool results. Legacy non-history receipts cannot
 // prove the inputs to a later answer. Keep those messages visible in the UI.
 const priorIDs=new Set(thread.messages.slice(0,entry.index+1).map(m=>m.runId));
 for(const prior of store.data.runs.filter(r=>r.threadId===thread.id&&priorIDs.has(r.id))){
  if((prior.toolRequests||[]).some(req=>req.status==='completed'&&req.connectionId!=='local-conversations'))throw failure();
  for(const activity of prior.activity||[]){
   if(activity.label!=='Reading context')continue;
   const proof=activity.snapshot_read;
   if(activity.status!=='completed'||!proof||!Object.entries(snapshotIdentity(store,thread,prior)).every(([key,value])=>proof[key]===value))throw failure();
  }
  for(const ref of prior.conversationSources||[]){
   if(ref.location!=='local')throw failure();
   const key=JSON.stringify([ref.conversation_id,ref.message_id,ref.message_hash,ref.title_hash]);
   if(visited.has(key))continue;
   if(visited.size>=100)throw failure();
   visited.add(key);refs.push(...validateLocalReference(store,ref,visited));
  }
 }
 return unique(refs);
}
export function validateLocalReference(store,ref,visited){
 const thread=store.data.threads.find(t=>t.id===ref.conversation_id&&localThread(t));
 if(!thread||ref.location!=='local')throw failure();
 if(!ref.message_id){if(ref.title_hash!==digest(titleOf(thread)))throw failure();return [];}
 const entry=states(thread).find(m=>m.id===ref.message_id);
 if(!entry||digest(entry.message.text)!==ref.message_hash||!validExcerpt(entry.message.text,ref))throw failure();
 return sourcesFor(store,thread,entry,visited);
}
export function readLocalConversationTool(store,name,args={}, {fence}={}){
 const owner=JSON.stringify([store.directory||'',store.data.owner?.origin,store.data.owner?.id]);
 const {op,after,append,result}=pageContext(owner,name,args,'local',JSON.stringify(fence||{}));
 const query=args.query?.trim().toLowerCase();
 const threads=store.data.threads.filter(t=>localThread(t)&&(!args.conversation_id||t.id===args.conversation_id)).sort((a,b)=>a.id.localeCompare(b.id,'en'));
 if(args.conversation_id&&!threads.length)throw fault(404,'not_found','Local conversation not found.');
 const past=(thread,key)=>!after||thread.localeCompare(after[0],'en')>0||thread===after[0]&&key.localeCompare(after[1],'en')>0;
 for(const thread of threads){
  const title=titleOf(thread);
  if(op!=='read'&&past(thread.id,'')&&(!query||title.toLowerCase().includes(query))){
   const p=preview(title,120);
   if(!append([thread.id,''],{id:thread.id,conversation_id:thread.id,title:p.text,title_truncated:p.truncated,title_hash:digest(title)}))break;
  }
  if(op==='list')continue;
  const ordered=states(thread).filter(e=>!args.message_id||args.message_id===e.id)
   .map(e=>({...e,key:String(999999999-e.index).padStart(9,'0')+':'+e.id}));
  for(const entry of ordered.reverse()){
   if(!past(thread.id,entry.key)||fence?.threadId===thread.id&&entry.index>=fence.count)continue;
   const m=entry.message;
   if(query&&!m.text?.toLowerCase().includes(query))continue;
   let row={conversation_id:thread.id,message_id:entry.id};
   try{
    const refs=sourcesFor(store,thread,entry);
    row=messagePreview({...row,location:'local',role:m.role,message_hash:digest(m.text)},m.text,refs,query?Math.max(0,Array.from(m.text.slice(0,m.text.toLowerCase().indexOf(query))).length-64):args.offset||0);
   }catch(e){if(e.code==='invalid_excerpt_range')throw e;row.evidence_state=m.role==='assistant'&&!m.text?'unavailable':'ineligible';}
   if(query&&row.evidence_state!=='eligible')continue;
   if(!append([thread.id,entry.key],row))return result;
  }
 }
 if(args.message_id&&!result.messages.length)result.messages.push({conversation_id:args.conversation_id,message_id:args.message_id,evidence_state:'unavailable'});
 return result;
}
