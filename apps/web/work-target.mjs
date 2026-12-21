export function workTarget(row,inspect=true) {
  const target={card:exact(row)};
  if(row.kind==='conversation'&&row.conversation_id)target.conversationID=row.conversation_id;
  return {...target,agentID:row.agent_id,...(inspect?{work:row}:{})};
}
export function exact(source) {
  return {record_id:source.record_id,version:source.version,...(source.coordinate?{coordinate:source.coordinate}:{})};
}
