import {digest,unique,validExcerpt} from '../packages/conversation-tools/contract.mjs';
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
// A legacy reference without a coordinate cannot disprove a removed layer.
export function contextAllows(context,sources=[],history=[]) {
 return !sources.some(ref=>context?.excluded_sources?.some(excluded=>ref.record_id===excluded.record_id&&
  ref.version===excluded.version&&(!ref.coordinate||ref.coordinate===excluded.coordinate))) &&
  !history.some(ref=>context?.excluded_conversations?.includes(ref.conversation_id));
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
 titleSources(user,id){
  const anchor=this.store.db.prepare("SELECT record_id,version,coordinate FROM conversation_contexts WHERE user_id=? AND conversation_id=? AND kind='card'").get(user,id);
  if(!anchor)return [];
  const refs=compactSources(this.store.validateSources(user,[{...anchor,quote:''}]));
  // A generated card title quotes the initial human turn. Its other selected
  // originals can be dependencies even after a later context replacement.
  const first=this.store.db.prepare(`SELECT m.text,m.sources,c.title FROM messages m
   JOIN conversations c ON c.id=m.conversation_id AND c.user_id=m.user_id
   WHERE m.user_id=? AND m.conversation_id=? AND m.role='user' ORDER BY m.rowid LIMIT 1`).get(user,id);
  if(first && first.title===first.text.trim().split('\n')[0].slice(0,80)){
   const selected=JSON.parse(first.sources);
   if(!this.sourcesAvailable(user,selected))fail(409,'conversation_evidence_changed','The original sources for this card title are unavailable.');
   return compactSources([...refs,...selected]);
  }
  return refs;
 }
 checkReferences(user,refs,scopes=historyScopes,context){
  return refs.every(ref=>{
   if(!ref||ref.location!=='account'||typeof ref.conversation_id!=='string'||(ref.message_id!=null&&typeof ref.message_id!=='string'))return false;
   if(!ref.message_id){
    const row=this.store.db.prepare('SELECT title FROM conversations WHERE user_id=? AND id=?').get(user,ref.conversation_id);
    if(!row||digest(row.title)!==ref.title_hash)return false;
    try{
     const sources=this.titleSources(user,ref.conversation_id);
     return (!sources.length||scopes.includes('records:read'))&&contextAllows(context,sources,[ref]);
    }catch{return false;}
   }
   const m=this.message(user,ref.message_id);
   return m?.status==='complete'&&m.conversation_id===ref.conversation_id&&digest(m.text)===ref.message_hash&&validExcerpt(m.text,ref);
  });
 }
 legacyEvidencePossible(user,message){
  // Older continuations may have inherited a previous answer even without
  // directly opting into Space. The old run has no exact admission manifest.
  return !!this.store.db.prepare(`SELECT 1 FROM runs r
    JOIN messages m ON m.user_id=r.user_id AND m.conversation_id=r.conversation_id AND m.id=r.message_id
    LEFT JOIN agent_module_space_versions v ON v.user_id=r.user_id AND v.agent_id=COALESCE(json_extract(r.input,'$.agent_id'),'tormie') AND v.version=json_extract(r.input,'$.space_version')
    WHERE r.user_id=? AND r.conversation_id=? AND r.status='complete' AND m.rowid<=(SELECT rowid FROM messages WHERE user_id=? AND id=?)
      AND (EXISTS(SELECT 1 FROM json_each(r.input,'$.tool_state.requests') request WHERE json_extract(request.value,'$.status')='complete')
       OR json_array_length(r.input,'$.memory_sources')>0 OR json_array_length(r.input,'$.space_references')>0
       OR json_array_length(r.input,'$.memory_manifest')>0 OR (json_extract(r.input,'$.space_version')>0
         AND (v.body IS NULL OR EXISTS(SELECT 1 FROM json_each(v.body,'$.memory') item WHERE json_extract(item.value,'$.enabled')=1)))) LIMIT 1`)
    .get(user,message.conversation_id,user,message.id);
 }
 reply(user,conversation,id,scopes,context){
  const message=this.message(user,id);
  if(message?.conversation_id!==conversation)fail(409,'reply_unavailable','Select an available message in this discussion.');
  const evidence=this.inspect(user,message,scopes,context);
  if(evidence.state==='scope_required')fail(403,'scope_denied','This reply requires access to its evidence.');
  if(evidence.state!=='eligible')fail(409,'reply_unavailable','The selected reply or its evidence is unavailable. Review the original message.');
  return {target_id:id,evidence};
 }
 inspect(user,message,scopes=historyScopes,context){
  const unavailable={state:'ineligible'};
  if(!scopes.includes('messages:read'))return {state:'scope_required'};
  if(!message||typeof message.id!=='string')return {state:'unavailable'};
  message=this.message(user,message.id);
  if(message?.status!=='complete')return {state:'unavailable'};
  if(context?.excluded_conversations?.includes(message.conversation_id))return unavailable;
  const inherited=this.agents.contexts.messageEvidence(user,message.id);
  const input=this.store.db.prepare("SELECT input FROM runs WHERE user_id=? AND conversation_id=? AND message_id=? AND status='complete' AND ?='assistant' ORDER BY rowid DESC LIMIT 1").get(user,message.conversation_id,message.id,message.role);
  const run=input?JSON.parse(input.input):{};
  const reply=message.role==='user'&&this.store.db.prepare('SELECT evidence FROM message_replies WHERE user_id=? AND message_id=?').get(user,message.id);
  const basis=reply?JSON.parse(reply.evidence):null;
  const mem=basis?.memory||run.memory_manifest||[],history=basis?.history||run.conversation_sources||[];
  const requiresSpace=!!(basis?.requiresSpace||mem.length||run.space_version>0||run.context_requires_space);
  // An old run cannot prove which curated items it used. Its original answer
  // stays visible, but do not reuse the text as fresh evidence.
  if(message.role==='assistant'&&!Array.isArray(run.memory_manifest)&&this.legacyEvidencePossible(user,message))return unavailable;
  const sources=compactSources(Object.values(inherited).flat());
  if(!contextAllows(context,sources,history))return unavailable;
  if(message.role==='assistant' && !Array.isArray(run.memory_manifest) && (context?.excluded_sources?.length || context?.excluded_conversations?.length))return unavailable;
  if(sources.length&&!scopes.includes('records:read')||((requiresSpace||inherited.memory_sources.length||inherited.space_references.length)&&!scopes.includes('space:read')))return {state:'scope_required'};
  // Historical external tool payloads have no owned source contract. Only the
  // canonical conversation adapter can bind external excerpts to messages.
  if(run.tool_state?.requests?.some(req=>req.status==='complete'&&req.connection_id!=='tormie_conversations'&&
    !(req.connection_id==='tormie_cards'&&Array.isArray(run.card_record_sources))))return unavailable;
  if(!this.sourcesAvailable(user,sources)||!memoryAvailable(this.agents.spaces,user,mem)||!this.checkReferences(user,history,scopes,context))return unavailable;
  return {state:'eligible',sources,memory:mem,history,requiresSpace};
 }
 validate(user,refs,scopes=historyScopes,context){
  if(!scopes.includes('messages:read'))fail(403,'scope_denied','Reading conversations requires history access.');
  if(!Array.isArray(refs)||refs.length>256||!contextAllows(context,[],refs)||!this.checkReferences(user,refs,scopes,context))fail(409,'conversation_evidence_changed','The conversation evidence changed. Review its original context.');
  for(const ref of refs)if(ref.message_id&&this.inspect(user,this.message(user,ref.message_id),scopes,context).state!=='eligible')
   fail(409,'conversation_evidence_changed','This message is no longer eligible for context.');
 }
}
