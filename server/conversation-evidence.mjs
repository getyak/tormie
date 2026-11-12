import {digest,unique} from '../packages/conversation-tools/contract.mjs';
import {fail} from './store.mjs';

export const memoryRevision=item=>digest(JSON.stringify([item.id,item.title,item.text,item.sources||[]]));
export const historyScopes=['messages:read','records:read','space:read'];
export function memoryAvailable(spaces,user,manifest){
 const cache=new Map();
 return manifest.every(ref=>{
  if(!cache.has(ref.agent_id))cache.set(ref.agent_id,spaces.get(user,ref.agent_id).memory);
  return cache.get(ref.agent_id).some(item=>item.enabled&&item.id===ref.item_id&&memoryRevision(item)===ref.revision&&spaces.sourcesAvailable(user,item));
 });
}
export function compactSources(sources){
 return unique(sources.map(({record_id,version,source_hash,coordinate})=>({record_id,version,source_hash,...(coordinate?{coordinate}:{})})));
}
export const messageReference=(m)=>({location:'account',conversation_id:m.conversation_id,message_id:m.id,message_hash:digest(m.text)});
export class ConversationEvidence {
 constructor(store,agents){this.store=store;this.agents=agents;}
 message(user,id){return this.store.db.prepare('SELECT id,conversation_id,text,role,status FROM messages WHERE user_id=? AND id=?').get(user,id);}
 sourcesAvailable(user,refs){
  try{return refs.every(ref=>{
   const [actual]=this.store.validateSources(user,[{...ref,quote:''}]);return actual.source_hash===ref.source_hash&&(!ref.coordinate||actual.coordinate===ref.coordinate);
  });}catch{return false;}
 }
 checkReferences(user,refs){
  return refs.every(ref=>{
   if(ref.location!=='account')return false;
   if(!ref.message_id){
    const row=this.store.db.prepare('SELECT title FROM conversations WHERE user_id=? AND id=?').get(user,ref.conversation_id);
    return !!row&&digest(row.title)===ref.title_hash;
   }
   const m=this.message(user,ref.message_id);
   return m?.status==='complete'&&m.conversation_id===ref.conversation_id&&digest(m.text)===ref.message_hash;
  });
 }
 inspect(user,message,scopes=historyScopes){
  const unavailable={state:'ineligible'};
  if(message.status!=='complete')return {state:'unavailable'};
  const inherited=this.agents.contexts.messageEvidence(user,message.id);
  const input=this.store.db.prepare("SELECT input FROM runs WHERE user_id=? AND conversation_id=? AND message_id=? AND status='complete' AND ?='assistant' ORDER BY rowid DESC LIMIT 1").get(user,message.conversation_id,message.id,message.role);
  const run=input?JSON.parse(input.input):{};
  const mem=run.memory_manifest||[],history=run.conversation_sources||[];
  // An old run cannot prove which curated items it used. Its original answer
  // stays visible, but do not reuse the text as fresh evidence.
  if(!Array.isArray(run.memory_manifest)&&(run.memory_sources?.length||run.space_references?.length||
    (run.space_version>0&&this.agents.spaces.version(user,run.space_version,run.agent_id||'tormie').memory.some(m=>m.enabled))))return unavailable;
  const sources=compactSources([...Object.values(inherited).flat(),...(run.conversation_record_sources||[])]);
  if(sources.length&&!scopes.includes('records:read')||((mem.length||run.space_version>0||inherited.memory_sources.length||inherited.space_references.length||run.context_requires_space)&&!scopes.includes('space:read')))return {state:'scope_required'};
  // Historical external tool payloads have no owned source contract. Only the
  // canonical conversation adapter can bind external excerpts to messages.
  if(run.tool_state?.requests?.some(req=>req.status==='complete'&&req.connection_id!=='tormie_conversations'))return unavailable;
  if(!this.sourcesAvailable(user,sources)||!memoryAvailable(this.agents.spaces,user,mem)||!this.checkReferences(user,history))return unavailable;
  return {state:'eligible',sources,memory:mem,history,requiresSpace:!!(mem.length||run.space_version>0||run.context_requires_space)};
 }
 validate(user,refs,scopes=historyScopes){
  if(!Array.isArray(refs)||refs.length>256||!this.checkReferences(user,refs))fail(409,'conversation_evidence_changed','The conversation evidence changed. Review its original context.');
  for(const ref of refs)if(ref.message_id&&this.inspect(user,this.message(user,ref.message_id),scopes).state!=='eligible')
   fail(409,'conversation_evidence_changed','This message is no longer eligible for context.');
 }
}
