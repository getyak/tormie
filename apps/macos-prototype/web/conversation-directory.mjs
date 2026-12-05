const active=new Set(['queued','starting','running','cancel_requested','awaiting_approval']);
const attention=new Set(['interrupted','failed','awaiting_approval']);
export function rowKey(state,location,id){
 const account=state.account;
 return JSON.stringify([account.origin||'device',account.userId||state.workspaceKey,location,id]);
}
export function isNoteDiscussion(thread){return Boolean(thread.recordId&&!thread.direct);}
export function localRows(state,filter,query,scope){
 const rows=[];
 for(const thread of state.threads){
  if(thread.agentId==='tormie'||thread.remoteConversationId)continue;
  if(scope&&(scope==='notes')!==isNoteDiscussion(thread))continue;
  const human=thread.messages.find(m=>m.role==='user');
  const work=state.runs.filter(r=>r.threadId===thread.id);
  const selected=filter==='Needs attention'?work.slice(-1).filter(r=>attention.has(r.status)):filter==='Active'?work.filter(r=>active.has(r.status)):[];
  if(['Active','Needs attention'].includes(filter)){if(!selected.length)continue;}
  else if(!human||Boolean(thread.archived)!==(filter==='Archived'))continue;
  const title=(human?.text||thread.originalText||'Note work').slice(0,140);
  if(query&&![title,...thread.messages.map(m=>m.text)].some(t=>t?.toLowerCase().includes(query.toLowerCase())))continue;
  const recent=thread.messages.filter(m=>m.role==='user'||m.text?.trim()).at(-1);
  rows.push({id:thread.id,title,updatedAt:recent?.at||'',key:rowKey(state,'local',thread.id),work:selected.at(-1)?.status});
 }
 return rows.reverse();
}
