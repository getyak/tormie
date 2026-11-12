import {fail} from './store.mjs';

// Only explicitly selected sources in this client's existing conversation count.
// Curated Memory and historical context are stored separately from m.sources.
export function recordReplySummaries(store,user,records) {
  if(!records.length)return [];
  const conversation=store.primaryConversation(user);
  const ids=records.map(record=>record.id);
  return store.db.prepare(`SELECT json_extract(s.value,'$.record_id') AS record_id,
    COUNT(DISTINCT m.id) AS count,MAX(m.created_at||'|'||m.id) AS latest
    FROM messages m,json_each(m.sources) s
    WHERE m.user_id=? AND m.conversation_id=? AND m.role='assistant' AND m.status='complete'
      AND json_extract(s.value,'$.record_id') IN (${ids.map(()=>'?').join(',')})
    GROUP BY json_extract(s.value,'$.record_id')`).all(user,conversation.id,...ids)
    .map(({record_id,count,latest})=>({record_id,count,latest_message_id:latest.slice(-36),latest_created_at:latest.slice(0,-37)}));
}

export function recordReplies(store,user,id,{limit=60,cursor=null}={}) {
  store.getRecord(user,id);
  const conversation=store.primaryConversation(user);
  limit=Math.min(100,Math.max(1,Math.floor(Number(limit))||60));
  const where=["m.user_id=?","m.conversation_id=?","m.role='assistant'","m.status='complete'",
    "EXISTS(SELECT 1 FROM json_each(m.sources) s WHERE json_extract(s.value,'$.record_id')=?)"];
  const args=[user,conversation.id,id];
  if(cursor) {
    let position;
    try {position=JSON.parse(Buffer.from(cursor,'base64url').toString());}catch{fail(400,'invalid_cursor','Invalid reply cursor.');}
    if(!Array.isArray(position)||position.length!==2||position.some(value=>typeof value!=='string'))fail(400,'invalid_cursor','Invalid reply cursor.');
    where.push('(m.created_at<? OR (m.created_at=? AND m.id<?))');args.push(position[0],position[0],position[1]);
  }
  const rows=store.db.prepare(`SELECT m.* FROM messages m WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC,m.id DESC LIMIT ?`).all(...args,limit+1);
  const selected=rows.slice(0,limit),last=selected.at(-1);
  return {conversation_id:conversation.id,messages:selected.map(row=>store.message(row)),
    next_cursor:rows.length>limit?Buffer.from(JSON.stringify([last.created_at,last.id])).toString('base64url'):null};
}
