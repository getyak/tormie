import {existsSync} from 'node:fs';
import {digest,fault,historyQueryPlan,historyTextMatch,historyRangeBounds,historySearchScope,messagePreview,pageContext,preview,unique,validExcerpt,withinHistoryRange} from './conversation-contract.mjs';
// Packaged builds put shared desktop assets inside prototype/web.
const desktopRoot=existsSync(new URL('./web/desktop-assets.json',import.meta.url))?'./web/':'../web/';
const {conceptQuery,conceptTextMatches}=await import(new URL(desktopRoot+'retrieval-concepts.mjs',import.meta.url));

const localThread=t=>!t.remoteConversationId&&t.agentId!=='tormie'&&t.profile?.kind!=='tormie';
const titleOf=t=>t.title||'Local discussion';
const alias=(thread,m,index)=>m.id||'local-'+digest(JSON.stringify([thread.id,index,m.runId||null,m.role,m.at||null])).slice(0,40);
function entryAt(thread,index){
 const message=thread.messages[index];
 return {message,index,id:alias(thread,message,index)};
}
const failure=()=>fault(409,'local_history_changed','This local history or its original is no longer available.');
function atTurn(thread,run){
 if(!run?.recordVersion||run.recordVersion===thread.recordVersion)return thread;
 const saved=thread.priorAnchors?.[run.recordVersion];
 if(!saved)throw failure();
 return {...thread,...saved};
}
function anchor(store,thread){
 if(!thread.recordId)return [];
 const record=store.data.records.find(r=>r.id===thread.recordId);
 if(!record||record.remoteDeleted||record.deleted_at||record.syncState==='conflict')throw failure();
 const revision=record.version===thread.recordVersion?record:record.versions?.find(v=>v.version===thread.recordVersion);
 if(!revision||revision.text!==thread.originalText)throw failure();
 return [{record_id:thread.recordId,version:thread.recordVersion,coordinate:thread.sourceLayer||revision.sourceLayer||'original_text',text_hash:digest(revision.text),location:record.cloud?'account':'local'}];
}
export function snapshotIdentity(store,thread,run){
 thread=atTurn(thread,run);
 return {
  workspace_hash:digest(JSON.stringify([store.directory,store.data.owner?.origin,store.data.owner?.id])),
  conversation_id:thread.id,run_id:run.id,record_id:thread.recordId,version:thread.recordVersion,
  source_path:'.tormie-inputs/'+thread.recordId+'-v'+thread.recordVersion+'.json',
  text_hash:digest(thread.originalText)
 };
}
function sourcesFor(store,thread,entry,visited=new Set()){
 if(entry.message.status&&!['complete','completed'].includes(entry.message.status))throw failure();
 const run=store.data.runs.find(r=>r.id===entry.message.runId&&r.threadId===thread.id);
 const refs=anchor(store,atTurn(thread,run));
 if(entry.message.role==='user')return refs;
 if(run?.status!=='completed'||entry.message.text!==run.text)throw failure();
 // Pi sessions retain earlier tool results. Legacy non-history receipts cannot
 // prove the inputs to a later answer. Keep those messages visible in the UI.
 // Fresh contexts retire those inputs; validate the target answer's generation.
 const priorIDs=new Set(thread.messages.slice(0,entry.index+1).map(m=>m.runId));
 for(const prior of store.data.runs.filter(r=>r.threadId===thread.id&&(r.runtimeGeneration||0)===(run.runtimeGeneration||0)&&priorIDs.has(r.id))){
  if(prior.recordVersion!==run.recordVersion)refs.push(...anchor(store,atTurn(thread,prior)));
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
 let entry;
 for(let i=thread.messages.length-1;i>=0;i--){
  const candidate=entryAt(thread,i);
  if(candidate.id===ref.message_id){entry=candidate;break;}
 }
 if(!entry||digest(entry.message.text)!==ref.message_hash||!validExcerpt(entry.message.text,ref))throw failure();
 return sourcesFor(store,thread,entry,visited);
}
export function readLocalConversationTool(store,name,args={}, {fence}={}){
 const owner=JSON.stringify([store.directory||'',store.data.owner?.origin,store.data.owner?.id]);
 const searchScope=historySearchScope(args);
 const {op,after,append,result,resumeAfter}=pageContext(owner,name,args,'local',JSON.stringify(['thread-position-v1',fence||{},searchScope.query,searchScope.since??'',searchScope.until??'']));
 const plan=historyQueryPlan(searchScope.query),query=plan.literal,concept=query?conceptQuery(query):null;
 const bounds=historyRangeBounds(searchScope),dated=bounds.since!==null||bounds.until!==null,inRange=timestamp=>withinHistoryRange(timestamp,bounds);
 let remaining=128,last;
 function visit(position){
  if(remaining===0){resumeAfter(last);return false;}
  remaining--;last=position;return true;
 }
 // LocalStore appends threads and messages. The physical positions let a
 // continuation seek directly, including when every preceding row was rejected.
 const threads=store.data.threads;
 const startThread=after?Number(after[0]):0;
 if(!Number.isSafeInteger(startThread)||startThread<0||
    after&&after[1]!==''&&(!/^\d+$/.test(after[1])||!Number.isSafeInteger(Number(after[1]))))
  throw fault(400,'invalid_history_cursor','Use a continuation from this search and workspace.');
 let foundThread=false;
 for(let t=startThread;t<threads.length;t++){
  const pos=String(t),same=!!after&&t===startThread;
  if(!same&&!visit([pos,'']))return result;
  const thread=threads[t];
  if(!localThread(thread)||args.conversation_id&&args.conversation_id!==thread.id)continue;
  foundThread=true;
  if(!same&&op!=='read'){
   const title=titleOf(thread);
   if(!dated&&(!query||historyTextMatch(title,plan)||(concept&&conceptTextMatches(title,[],concept)))){
    const p=preview(title,120);
    if(!append([pos,''],{id:thread.id,conversation_id:thread.id,title:p.text,title_truncated:p.truncated,title_hash:digest(title)}))return result;
   }
  }
  if(op==='list')continue;
  let start=thread.messages.length-1;
  if(same && after[1]!=='')start=Math.min(start,Number(after[1])-1);
  if(fence?.threadId===thread.id)start=Math.min(start,fence.count-1);
  for(let index=start;index>=0;index--){
   const position=[pos,String(index)];
   if(!visit(position))return result;
   const entry=entryAt(thread,index),m=entry.message;
   if(args.message_id && args.message_id!==entry.id)continue;
   if(dated&&!inRange(m.at))continue;
   let match,text;
   if(query){
    if(m.status&&!['complete','completed'].includes(m.status))continue;
    text=m.text;
    match=historyTextMatch(text,plan);
    if(!match&&concept&&conceptTextMatches(text,[],concept))match={position:0,kind:'concept'};
    if(!match)continue;
   } else if(dated&&m.status&&!['complete','completed'].includes(m.status))continue;
   const sourceText=query?text:m.text;
   let row={conversation_id:thread.id,message_id:entry.id};
   try{
    const refs=sourcesFor(store,thread,entry);
    row=messagePreview({...row,location:'local',role:m.role,message_hash:digest(sourceText)},sourceText,refs,query?Math.max(0,match.position-64):args.offset||0);
   }catch(e){if(e.code==='invalid_excerpt_range')throw e;row.evidence_state=m.role==='assistant'&&!sourceText?'unavailable':'ineligible';}
   if((query||dated)&&row.evidence_state!=='eligible')continue;
   if(!append(position,row)||args.message_id)return result;
  }
  if(args.conversation_id)break;
 }
 if(args.conversation_id&&!foundThread)throw fault(404,'not_found','Local conversation not found.');
 if(args.message_id&&!result.messages.length)result.messages.push({conversation_id:args.conversation_id,message_id:args.message_id,evidence_state:'unavailable'});
 return result;
}
