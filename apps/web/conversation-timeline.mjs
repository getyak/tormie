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
