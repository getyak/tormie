import { validateMentionEnvelope } from './web/mentions.mjs';
const fail=message=>{throw Object.assign(new Error(message),{status:409});};
/** Selection metadata is admission authority; note bodies are never parsed. */
export function authoredRecipients(text,input,agents,{piConnected=true,accountConnected=true,harnesses=[]}={}){
 const envelope=validateMentionEnvelope(text,input,agents);
 const recipients=envelope.recipient_agent_ids.map(id=>agents.find(item=>item.id===id));
 for(const agent of recipients){
  if(!agent?.enabled)fail('This Agent is paused. Your draft is kept.');
  if(agent.kind==='tormie'?!accountConnected:agent.kind==='pi'?!piConnected:!harnesses.find(item=>item.kind===agent.kind)?.connected)fail(agent.name+' is unavailable. Your draft is kept; choose another recipient or save only.');
 }
 return {envelope,recipients};
}
