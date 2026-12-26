// Only advertise rows retained by this view. Runs (including live approvals)
// are never restored from the on-disk message cache.
const validTag = value => typeof value === 'string' && /^[\w-]{22}$/.test(value);
export function timelineInventory(messages, runs) {
  return [...messages.slice(-50), ...runs].map(row=>row.sync_tag).filter(validTag).slice(0,100).join('.') || '0';
}

// A window can move even if no rows changed. Apply the authoritative order,
// never a timestamp from the device. Disk can hold a shorter contiguous tail.
export function resolveRows(order, changes, prior, conversation, {tailOnly=false}={}) {
  if (!Array.isArray(order) || !Array.isArray(changes) || new Set(order).size !== order.length) return null;
  const rows = new Map();
  for (const row of [...prior,...changes]) {
    if (row?.conversation_id === conversation && validTag(row.sync_tag)) rows.set(row.sync_tag,row);
  }
  const result = [];
  const ids = new Set();
  for (let i=order.length-1; i>=0; i--) {
    const row = rows.get(order[i]);
    if (!row) {
      if (tailOnly && result.length) break;
      return null;
    }
    if (!row.id || ids.has(row.id)) return null;
    result.push(row);
    ids.add(row.id);
  }
  return result.reverse();
}

export function resolveTimeline(page, messages, runs, conversation) {
  if (!page?.timeline) return page; // older service or a cursor read
  if (page.conversation_id !== conversation) return null;
  const next = resolveRows(page.timeline.messages,page.messages,messages,conversation);
  const activity = resolveRows(page.timeline.runs,page.runs,runs,conversation);
  return next && activity ? {...page,messages:next,runs:activity} : null;
}

export function committedReply({run,message}, id, owner, conversation) {
  return Boolean(message?.id && message.user_id === owner && message.conversation_id === conversation &&
    message.status === 'complete' && message.role === 'assistant' && typeof message.text === 'string' &&
    run?.id === id && run.status === 'complete' && run.conversation_id === conversation &&
    run.message_id === message.id && (run.trigger_message_id || null) === (message.trigger_message_id || null));
}

// A receipt can arrive after a newer poll or a retry. Keep the position and
// newer reactions of an already visible message, even on legacy untimed pages.
export function mergeMessageReceipt(messages, receipt) {
  const existing = messages.findIndex(message => message.id === receipt.id);
  if (existing >= 0) {
    const current = messages[existing];
    if ((current.reaction_version ?? 0) > (receipt.reaction_version ?? 0)) return messages;
    return messages.with(existing, {...current, ...receipt});
  }
  const time = Date.parse(receipt.created_at);
  const next = messages.findIndex(message => {
    const saved = Date.parse(message.created_at);
    return saved > time || (saved === time && message.id > receipt.id);
  });
  return next < 0 ? [...messages, receipt] : messages.toSpliced(next, 0, receipt);
}

// The service sends one JSON data line per event, or a comment heartbeat.
// Decode bytes incrementally so a network boundary cannot split a character.
export function runEventDecoder(id) {
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let buffer='',run;
  const invalid=()=>{throw new Error('Invalid reply stream.');};
  return function* decode(chunk){
    buffer+=decoder.decode(chunk,{stream:true});
    let end;
    while((end=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,end).replace(/\r$/,'');
      buffer=buffer.slice(end+1);
      if(!line)continue;
      if(line.startsWith(':')){yield {frame:null};continue;}
      if(!line.startsWith('data:'))invalid();
      const frame=JSON.parse(line.slice(5));
      if(!frame || typeof frame!=='object' || 'token' in frame || 'access_token' in frame)invalid();
      if(frame.run?.id===id && typeof frame.run.status==='string'){
        run=frame.run;
        yield {frame,result:frame};
      }else{
        if(!run || frame.id!==id || typeof frame.append!=='string' ||
           frame.from!==(run.partial_text||'').length || run.status!=='running')invalid();
        run={...run,partial_text:(run.partial_text||'')+frame.append,updated_at:frame.updated_at};
        yield {frame,result:{run}};
      }
    }
    // Match the native JSON response limit for an unterminated data line.
    if(buffer.length>16*1024*1024)invalid();
  };
}

// Only keep the routing data needed to open a previously verified discussion.
// The live context still owns source controls, permissions and tool decisions.
export function cardHead(path,result,user) {
  const query=new URL(path,'https://local.invalid').searchParams;
  const anchor=result?.anchor, row=result?.conversation, context=result?.context;
  const matches=ref=>ref?.record_id===query.get('record_id') && ref.version===Number(query.get('version')) &&
    ref.coordinate===query.get('coordinate');
  if(!matches(anchor))return null;
  const source={record_id:anchor.record_id,version:anchor.version,coordinate:anchor.coordinate};
  if(row===null && Number.isSafeInteger(result.latest_space_version) && result.latest_configuration_key){
    return {anchor:source,conversation:null,context:null,latest_space_version:result.latest_space_version,
      latest_configuration_key:result.latest_configuration_key,cached:true};
  }
  if(!row?.id||row.kind!=='card'||row.archived_at||row.is_primary||
    (row.user_id && row.user_id!==user)||!matches(context?.anchor)||!Number.isSafeInteger(context.revision)||
    (row.agent_id!==query.get('agent_id') && query.get('reuse_across_agents')!=='true'))return null;
  return {anchor:source,conversation:{id:row.id,kind:'card',agent_id:row.agent_id,title:row.title,anchor:source},
    context:{anchor:source,revision:context.revision,saved_configuration_key:context.saved_configuration_key,
      space_version:context.space_version},latest_space_version:result.latest_space_version,cached:true};
}

export function recentChatRows(rows,id,user) {
  if(!Array.isArray(rows))return null;
  const messages=[], encoder=new TextEncoder();
  let remaining=256*1024-256;
  for(const row of rows.slice(-50).reverse()){
    if(!row?.id || row.conversation_id!==id || (row.user_id && row.user_id!==user))return null;
    const {answer_view,sync_tag,...text}=row;
    const safe=answer_view?text:row;
    remaining-=encoder.encode(JSON.stringify(safe)).length+1;
    if(remaining<0)break;
    messages.unshift(safe);
  }
  return {conversation_id:id,messages,cached:true};
}
