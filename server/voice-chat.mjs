import {RunTools} from './run-tools.mjs';

// One ordinary, durable chat turn. No provider-supplied tool arguments, user
// ids, record ids, permissions or approvals enter the chat runtime.
export function voiceChat({runs,store,agents,user,sessionHash,origin}) {
  return function start(scope,text,timeZone) {
    const run=store.transaction(()=>{
      const conversation=agents.contexts.get(user,scope.id);
      if(conversation.context_revision!==scope.revision || conversation.archived_at ||
          conversation.is_note_research || conversation.agent_id!=='tormie')throw new Error('Stale call');
      const sources=agents.contexts.sendSources(user,conversation,[]);
      const message=store.insertMessage(user,{conversation_id:scope.id,text,sources});
      return runs.insert(user,{
        kind:'conversation',agent_id:'tormie',conversation_id:scope.id,message_id:message.id,
        sources:message.sources,tools_authorized:true,tool_session_hash:sessionHash,tool_origin:origin,
        dshClient:{interactive:true,timeZone,schedule:true,answerView:true},
        note_create_review:true,note_edit_review:conversation.anchor?.coordinate==='original_text',
        include_onboarding:true,include_workspace:true,include_space:true,
        history_sources_authorized:true,history_space_authorized:true,space_sources_authorized:true
      });
    });
    runs.wake();
    // The server checks the exact run again before releasing a spoken extract.
    // Tool logs, raw documents and the rest of the conversation stay in chat.
    const progress=store.db.prepare('SELECT status,conversation_id,kind FROM runs WHERE user_id=? AND id=?');
    return () => {
      // Avoid reading multi-megabyte tool evidence on the audio clock.
      const row=progress.get(user,run.id);
      if(row.conversation_id!==scope.id || row.kind!=='conversation')throw new Error('Wrong thread');
      if(runs.interactions.waiting.has(run.id))return {status:'review'};
      if(row.status==='pending'||row.status==='running')return;
      if(row.status==='awaiting_approval'||row.status==='waiting_for_answer')return {status:'review'};
      if(row.status==='waiting_for_agent')return {status:'pending'};
      if(row.status!=='complete')return {status:'failed'};
      const completed=runs.owned(user,run.id);
      if(!completed.message_id)return {status:'failed'};
      const input=JSON.parse(completed.input);
      if(input.agent_id!=='tormie'||!input.tools_authorized || input.tool_session_hash!==sessionHash)
        throw new Error('Stale tool grant');
      store.privacy.requireRun(user,input);
      runs.authorizeEvidence(completed,input,new RunTools(runs,completed,input));
      const reply=store.db.prepare("SELECT text FROM messages WHERE user_id=? AND conversation_id=? AND id=? AND role='assistant' AND status='complete'")
        .get(user,scope.id,completed.message_id);
      if(!reply?.text.trim())return {status:'review'};
      const chars=Array.from(reply.text.trim());
      return {status:'complete',answer:chars.slice(0,800).join(''),truncated:chars.length>800};
    };
  };
}
