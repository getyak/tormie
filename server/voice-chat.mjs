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
        dshClient:{voiceCall:true,interactive:true,timeZone,schedule:true,answerView:true},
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

// An explicit request to look up a named topic can start with the ordinary
// Notes tool, without a planning round trip. Only quote an unambiguous clock
// time from one complete original. All other cases keep the search receipt
// for the chat agent, including approvals, multiple matches and corrections.
export async function voiceLookup(runtime,signal) {
  const {input,row,service,state}=runtime;
  if(!input.voice_call || !input.tools_authorized || input.agent_id!=='tormie' ||
      input.context_anchor || input.sources.length || input.selected_sources.length ||
      input.note_research_scope || input.note_edit_target || input.reference_day ||
      state.requests.length || state.turns.length || !input.card_tool_grant?.enabled)return;
  const question=service.store.db.prepare("SELECT text FROM messages WHERE user_id=? AND conversation_id=? AND id=? AND role='user'")
    .get(row.user_id,row.conversation_id,input.message_id)?.text;
  const match=question?.normalize('NFKC').replace(/[\s,。!?、]/gu,'')
    .match(/^(?:请)?(?:使用工具|调用工具)?(?:帮我)?(?:查一下|查查|查|找一下|搜一下|搜索|查看)(?:我的|我)?笔记(?:里|中)?(?:告诉我|看看)?([\p{Script=Han}\p{L}\d-]{2,32}?)(?:的)?(?:会议|会|活动|面试|预约|航班|火车|约会)?(?:时间)?(?:是|在)?(?:几点|什么时候)(?:开会|开始|出发|见面|起飞)?$/u);
  if(!match || /取消|改成|不要|别查|不查|删除|新建|帮我|提醒|发送/u.test(match[1]))return;
  const query=match[1];
  const catalog=service.cardTools.catalog(row.user_id,input.agent_id,input.card_tool_grant);
  const search=catalog.find(tool=>tool.name==='tormie_notes_search');
  if(!search || !catalog.some(tool=>tool.name==='tormie_notes_read' && runtime.cardToolGranted(tool)))return;
  const result=await runtime.prefetchCardRead(search,{query,mode:'literal',limit:3},6000,signal);
  if(!result?.coverage?.exhaustive || result.items.length!==1)return;
  const [item]=result.items;
  if(!item.exact_text || item.text_truncated || item.coordinate!=='original_text' ||
      item.preview.length>180 || !item.preview.includes(query) || /取消|待定|不是|改|推迟|延期|暂|不|[?？]|可能|原定|或者|预计|大约/u.test(item.preview))return;
  const field=question.includes('开会')?'会议':question.match(/会议|活动|面试|预约|航班|火车|约会/u)?.[0];
  const original=item.preview.normalize('NFKC');
  const start=original.indexOf(query);
  if(start<0 || /假如|比如|举例|如果|原来|旧|上周|昨天|去年|更正|作废|无效|取消|推迟|延后|提前/u.test(original))return;
  const clause=original.slice(start+query.length);
  const when=clause.match(/^(?:的)?(会议|开会|活动|面试|预约|航班|火车|约会)?(?:时间)?(?:是|在|定在|为|:)?\s*((?:凌晨|早上|上午|中午|下午|傍晚|晚上)?(?:[零一二三四五六七八九十两\d]{1,3}点(?:半|[零一二三四五六七八九十\d]{1,3}分)?|(?:[01]?\d|2[0-3]):[0-5]\d))(?=[。！\n(]|$)/u);
  if(!when || field && field!==when[1] && !(field==='会议' && when[1]==='开会'))return;
  const clocks=original.match(/[零一二三四五六七八九十两\d]点|\d:[0-5]\d/gu);
  if(clocks?.length!==1)return;
  return '笔记里写的是'+when[2]+'。';
}
