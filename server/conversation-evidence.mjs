import {historyInputs} from './history-reads.mjs';
import {digest,unique,validExcerpt} from '../packages/conversation-tools/contract.mjs';
import {fail} from './store.mjs';
import {connectionManagementNames} from '../packages/capabilities/connection-management.mjs';
import {LIBRARY_CONNECTION_ID} from '../packages/knowledge/library-tools.mjs';

export const memoryRevision=item=>digest(JSON.stringify([item.id,item.title,item.text,item.sources||[]]));
export const historyScopes=['messages:read','records:read','space:read','workspace:history'];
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
export function mergeCapabilityEvidence(input,addition={}){
 const previous=input.capability_evidence||{},result={};
 for(const kind of ['skills','tools','sources']){result[kind]=unique([...(previous[kind]||[]),...(addition?.[kind]||[])]);if(kind==='sources'&&result[kind].length>256)fail(413,'capability_evidence_limit','This reply reached its capability provenance budget. Start a fresh bounded request.');}
 input.capability_evidence=result;return result;
}
export function libraryRequests(input) {
 return (input.tool_state?.requests||[]).filter(request=>request.status==='complete'&&request.connection_id===LIBRARY_CONNECTION_ID);
}
export const messageReference=(m)=>({location:'account',conversation_id:m.conversation_id,message_id:m.id,message_hash:digest(m.text)});

// A proof lives for one synchronous traversal. Never keep it on a run, across
// an await, or across polls. An edit or revocation must affect the next read.
export function newConversationProof(parsed){
 return {parsed,hashes:new Map(),visiting:new Set(),cache:new Map(),remaining:256,messages:new Map(),originals:new Set(),
  authorities:new Map(),workspaces:new Map()};
}

export class ConversationEvidence {
 constructor(store,agents){this.store=store;this.agents=agents;}
 message(user,id){return this.store.db.prepare('SELECT id,conversation_id,text,role,status FROM messages WHERE user_id=? AND id=?').get(user,id);}
 proofMessage(user,id,proof){
  if(!proof?.messages)return this.message(user,id);
  if(!proof.messages.has(id))proof.messages.set(id,this.message(user,id));
  return proof.messages.get(id);
 }
 libraryEvidenceAvailable(user,requests,context) {
  if(!requests.length)return true;
  if(!this.store.library?.settings(user).agent_read_enabled)return false;
  try {
   const mode=context?.capability_manifest?.mode??(context?.agent_id&&this.capabilities?.rawAgent(user,context.agent_id).mode);
   return mode!=='none'&&requests.every(request=>this.store.library.validateEvidence(user,request.result?.evidence));
  } catch {return false;}
 }
 sourcesAvailable(user,refs,proof){
  try{return refs.every(ref=>{
   // inspectOwned passes compact sources only. Never reuse this check for
   // validation of a quote, an attachment or a different transcript layer.
   const key=proof?.originals && JSON.stringify([ref.record_id,ref.version,ref.coordinate,ref.source_hash]);
   if(key && proof.originals.has(key))return true;
   const [actual]=this.store.validateSources(user,[{...ref,quote:''}]);
   if(actual.source_hash!==ref.source_hash || (ref.coordinate && actual.coordinate!==ref.coordinate))return false;
   if(key)proof.originals.add(key);
   return true;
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
  if(message?.conversation_id!==conversation && !this.agents.contexts.hiddenFeedback(user,id))
   fail(409,'reply_unavailable','Select a message in this discussion or a saved note feedback result.');
  const evidence=this.inspect(user,message,scopes,context);
  if(evidence.state==='scope_required')fail(403,'scope_denied','This reply requires access to its evidence.');
  if(evidence.state!=='eligible')fail(409,'reply_unavailable','The selected reply or its evidence is unavailable. Review the original message.');
  return {target_id:id,evidence};
 }
 cardHandoff(user,destination,id,scopes,context){
  const message=this.message(user,id);
  if(!message || message.role!=='assistant' ||
    (!this.store.conversation(user,destination).is_primary && !this.agents.isSharedConversation(user,destination)))
   fail(409,'reply_unavailable','Choose a saved card reply to continue in Main.');
  const anchor=this.store.db.prepare("SELECT record_id,version,coordinate FROM conversation_contexts WHERE user_id=? AND conversation_id=? AND kind='card'").get(user,message.conversation_id);
  if(!anchor)fail(409,'reply_unavailable','Choose a saved card reply to continue in Main.');
  const reference=messageReference(message);
  const evidence=this.inspect(user,message,scopes,context);
  if(evidence.state==='scope_required')fail(403,'scope_denied','This reply requires access to its evidence.');
  let source;
  try{[source]=this.store.validateSources(user,[anchor]);}catch{fail(409,'reply_unavailable','The card source is unavailable.');}
  if(evidence.state!=='eligible'||!contextAllows(context,[source],[reference]))
   fail(409,'reply_unavailable','The selected card reply or its evidence is unavailable.');
  return {message,source,target_id:id,evidence:{...evidence,card_handoff:true,recipient_agent_id:context?.agent_id||'tormie',
   sources:compactSources([...evidence.sources,source]),history:unique([...evidence.history,reference])}};
 }
 capabilityManifest(run){return run.capability_manifest||run.remote_tool_grant?.capability_manifest;}
 directCapabilityUse(user,run){
  if(run.capability_evidence?.skills?.length||run.capability_evidence?.tools?.length)return true;
  if(run.tool_state?.turns?.some(turn=>turn.tool_calls?.some(call=>['tormie_skill_read','tormie_skills_list','search_tools','tormie_reference_links_list','load_tool_namespace'].includes(call.function?.name))))return true;
  const manifest=this.capabilityManifest(run);
  if(run.tool_state?.requests?.some(req=>req.status==='complete'&&req.connection_id!==LIBRARY_CONNECTION_ID&&(manifest||req.connection_id!=='tormie_conversations'&&!(req.connection_id==='tormie_cards'&&Array.isArray(run.card_record_sources)))))return true;
  if(run.remote_task_id&&this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='remote_agent_tool_calls'").get()){
   const calls=this.store.db.prepare("SELECT name FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND status='complete'").all(user,run.remote_task_id);
   if(calls.some(call=>manifest||['tormie_skill_read','tormie_skills_list'].includes(call.name)))return true;
  }
  return false;
 }
 currentAuthority(user,agent,manifest,proof){
  if(!proof?.authorities)return this.capabilities.assertCurrent(user,agent,manifest);
  // Only an identical frozen authority can share a live resolution. The
  // individual skill/tool checks below still apply to each historical run.
  const key=JSON.stringify([user,agent,manifest]);
  if(!proof.authorities.has(key))proof.authorities.set(key,this.capabilities.assertCurrent(user,agent,manifest));
  return proof.authorities.get(key);
 }
 capabilityAuthorityAllows(user,run,context,proof){
  const manifest=this.capabilityManifest(run),recipient=context?.agent_id||context?.capability_manifest?.agent_id;
  if(!manifest||!this.capabilities||!recipient||recipient!==manifest.agent_id)return false;
  try{
   const live=this.currentAuthority(user,manifest.agent_id,manifest,proof);
   if(context.capability_manifest)this.currentAuthority(user,recipient,context.capability_manifest,proof);
   const used=run.capability_evidence?.skills?.length?run.capability_evidence.skills:run.tool_state?.turns?.some(turn=>turn.tool_calls?.some(call=>['tormie_skill_read','tormie_skills_list'].includes(call.function?.name)))?manifest.skills||[]:[];
   if(used.some(skill=>!live.skills.some(current=>current.id===skill.id&&current.version===skill.version&&current.hash===skill.hash&&current.ready!==false)))return false;
   for(const tool of run.capability_evidence?.tools||[]){const id=tool.connection_id==='tormie_cards'?'tormie-cards':tool.connection_id==='tormie_conversations'?'account-conversations':tool.connection_id;if(['tormie-agents','tormie-web'].includes(id))continue;const connection=live.connections.find(c=>c.id===id&&c.status==='connected');if(!connection?.tools.some(current=>current.name===tool.name&&(!tool.schema_hash||current.schemaHash===tool.schema_hash)))return false;}
   return true;
  }catch{return false;}
 }
 validateCapabilitySources(user,refs=[],scopes=historyScopes,context,proof,parsed){
  if(!Array.isArray(refs)||refs.length>256)fail(409,'conversation_evidence_changed','Capability provenance exceeds its supported boundary.');
  // Sibling references frequently contain the same entire prefix of history.
  // Share the traversal, while still authenticating every incoming edge.
  let batch=proof??newConversationProof(parsed);
  for(const ref of refs){
   const message=ref?.location==='account'&&typeof ref.message_id==='string'?this.proofMessage(user,ref.message_id,batch):null;
   if(message && !batch.hashes.has(message))batch.hashes.set(message,digest(message.text));
   const valid=message && message.conversation_id===ref.conversation_id && batch.hashes.get(message)===ref.message_hash;
   let eligible=valid && this.inspect(user,message,scopes,context,batch).state==='eligible';
   // Independent roots used to have separate traversal budgets. Only a new
   // root may start over; never reset the cycle guard inside a dependency.
   if(valid && !eligible && !proof && batch.remaining<0){
    batch=newConversationProof(parsed);
    eligible=this.inspect(user,message,scopes,context,batch).state==='eligible';
   }
   if(!eligible)fail(409,'conversation_evidence_changed','The selected Skill/tool-derived conversation evidence is no longer authorized.');
  }
  return true;
 }
 legacyCapabilitySources(user,message,scopes,context,proof){
  const candidates=this.store.db.prepare(`SELECT r.input,m.id FROM runs r JOIN messages m ON m.user_id=r.user_id AND m.id=r.message_id AND m.conversation_id=r.conversation_id
   WHERE r.user_id=? AND r.conversation_id=? AND r.status='complete' AND m.rowid<(SELECT rowid FROM messages WHERE user_id=? AND id=?)
   AND (json_array_length(r.input,'$.capability_evidence.skills')>0 OR json_array_length(r.input,'$.capability_evidence.tools')>0 OR json_array_length(r.input,'$.capability_evidence.sources')>0 OR json_array_length(r.input,'$.tool_state.turns')>0 OR json_array_length(r.input,'$.tool_state.requests')>0 OR json_extract(r.input,'$.remote_task_id') IS NOT NULL)
   ORDER BY m.rowid DESC LIMIT 129`).all(user,message.conversation_id,user,message.id);
  if(candidates.length>128)return null;
  const sources=[];
  for(const candidate of candidates){const prior=JSON.parse(candidate.input);if(!this.directCapabilityUse(user,prior)&&!prior.capability_evidence?.sources?.length&&!libraryRequests(prior).length)continue;const evidence=this.inspect(user,this.message(user,candidate.id),scopes,context,proof);if(evidence.state!=='eligible')return null;sources.push(...(evidence.capability_evidence?.sources||[]));}
  return unique(sources);
 }
 inspect(user,message,scopes=historyScopes,context,proof){
  proof ||= newConversationProof();
  if(!message?.id||proof.visiting.has(message.id))return {state:'ineligible'};
  // Nested workspace reads can inspect this same message with a different
  // recipient or narrower scope. Never reuse eligibility across contexts.
  if(!proof.cache.has(context))proof.cache.set(context,new Map());
  const cache=proof.cache.get(context);
  const key=JSON.stringify([user,scopes,message.id]);
  if(cache.has(key))return cache.get(key);
  if(proof.remaining--<=0)return {state:'ineligible'};
  proof.visiting.add(message.id);
  try{const result=this.inspectOwned(user,message,scopes,context,proof);cache.set(key,result);return result;}
  finally{proof.visiting.delete(message.id);}
 }
 // Read the current row on every check. Reuse only JSON decoding of
 // byte-identical ancestors within a page or active execution. Never retain an
 // eligibility decision, live permission or revision proof.
 historyInput(user,message,parsed){
  const row=this.store.db.prepare(`SELECT m.sources,r.input,reply.evidence,vc.message_id voice_call
    FROM messages m LEFT JOIN message_voice_calls vc ON vc.user_id=m.user_id AND vc.message_id=m.id
    LEFT JOIN message_replies reply ON reply.user_id=m.user_id AND reply.message_id=m.id
    LEFT JOIN runs r ON m.role='assistant' AND r.status='complete' AND r.message_id=m.id
      AND r.user_id=m.user_id AND r.conversation_id=m.conversation_id
    WHERE m.user_id=? AND m.id=? ORDER BY r.rowid DESC LIMIT 1`).get(user,message.id);
  if(!row)fail(404,'not_found','Message not found.');
  const page=parsed?undefined:historyInputs(this.store,user);
  const prior=(parsed??page?.inputs)?.get(message.id);
  if(prior && prior.user===user && prior.row.input===row.input && prior.row.sources===row.sources &&
    prior.row.evidence===row.evidence && prior.row.voice_call===row.voice_call)return prior.decoded;
  // Call captions are a mixed-speaker document. The user can explicitly
  // quote the document, but it must never be replayed as an assistant turn.
  const run=row.input?JSON.parse(row.input):row.voice_call?
    {voice_call:true, memory_manifest:[], capability_provenance_version:1}:{};
  const reply=row.evidence?JSON.parse(row.evidence):null;
  const sources=compactSources([JSON.parse(row.sources||'[]'),run.sources,run.context_sources,
    reply?.sources,run.conversation_record_sources,run.card_record_sources,run.memory_sources,
    run.space_references].filter(Boolean).flat());
  const decoded={sources,run,basis:message.role==='user'?reply:null,
    hasSpaceSources:!!(run.memory_sources?.length||run.space_references?.length)};
  if(parsed)parsed.set(message.id,{user,row,decoded});
  else if(page && page.inputs.size<128){
   const bytes=Buffer.byteLength(row.input||'')+Buffer.byteLength(row.sources||'')+Buffer.byteLength(row.evidence||'');
   if(bytes<=page.remaining){
    page.remaining-=bytes;
    page.inputs.set(message.id,{user,row,decoded});
   }
  }
  return decoded;
 }
 inspectOwned(user,message,scopes=historyScopes,context,proof){
  const unavailable={state:'ineligible'};
  if(!scopes.includes('messages:read'))return {state:'scope_required'};
  if(!message||typeof message.id!=='string')return {state:'unavailable'};
  message=this.proofMessage(user,message.id,proof);
  if(message?.status!=='complete')return {state:'unavailable'};
  if(context?.excluded_conversations?.includes(message.conversation_id))return unavailable;
  const {sources,run,basis,hasSpaceSources}=this.historyInput(user,message,proof.parsed);
  if(run.voice_call && context?.reply_to_message_id!==message.id)return unavailable;
  // Same-day excerpts were admitted for one reviewed draft. A later model
  // turn may reuse that answer only when the person explicitly quotes it.
  if(context && context.reply_to_message_id!==message.id && run.tool_state?.requests?.some(request=>
    request.reference_day_read && request.status==='complete' && request.result?.items?.length))return unavailable;
  // Setup links and account connection metadata remain visible originals, but
  // cannot become fresh note/history evidence after their authority changes.
  if(run.tool_state?.setup_receipts?.length||run.tool_state?.turns?.some(turn=>turn.tool_calls?.some(call=>connectionManagementNames.has(call.function?.name))))return unavailable;
  if(run.remote_task_id&&this.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='remote_agent_tool_calls'").get()&&this.store.db.prepare("SELECT name FROM remote_agent_tool_calls WHERE user_id=? AND task_id=? AND status='complete'").all(user,run.remote_task_id).some(call=>connectionManagementNames.has(call.name)))return unavailable;
  const mem=basis?.memory||run.memory_manifest||[],history=basis?.history||run.conversation_sources||[];
  const capabilitySources=[...(basis?.capability_evidence?.sources||run.capability_evidence?.sources||[])];
  const direct=message.role==='assistant'&&this.directCapabilityUse(user,run);
  if(direct&&!this.capabilityAuthorityAllows(user,run,context,proof))return unavailable;
  try{this.validateCapabilitySources(user,capabilitySources,scopes,context,proof);}catch{return unavailable;}
  if(message.role==='assistant'&&run.capability_provenance_version!==1){const legacy=this.legacyCapabilitySources(user,message,scopes,context,proof);if(legacy===null)return unavailable;capabilitySources.push(...legacy);}
  const requiresSpace=!!(basis?.requiresSpace||mem.length||run.space_version>0||run.context_requires_space);
  // An old run cannot prove which curated items it used. Its original answer
  // stays visible, but do not reuse the text as fresh evidence.
  if(message.role==='assistant'&&!Array.isArray(run.memory_manifest)&&this.legacyEvidencePossible(user,message))return unavailable;
  if(!contextAllows(context,sources,history))return unavailable;
  if(message.role==='assistant' && !Array.isArray(run.memory_manifest) && (context?.excluded_sources?.length || context?.excluded_conversations?.length))return unavailable;
  if(sources.length&&!scopes.includes('records:read')||((requiresSpace||hasSpaceSources)&&!scopes.includes('space:read')))return {state:'scope_required'};
  const workspaceUse=!!(run.workspace_manifest||run.workspace_tool_reads?.length);
  if(workspaceUse&&(!scopes.includes('workspace:history')||context?.workspace_history_authorized===false))return {state:'scope_required'};
  if(workspaceUse&&!this.workspaceEvidenceAllows?.(user,message,run,context,proof))return unavailable;
  // A delivery card identifies the saved revision. A response that read a
  // private Space may re-enter context only with current read access.
  const pages=run.tool_state?.page_actions||[];
  if(pages.length){
   const agent=context?.agent_id;
   // Historical delivery cards remain usable when a new turn gains read
   // access. The originating turn itself remains bound to its grant generation.
   const mode=agent&&this.store.library?.pages?.access(user,undefined,agent);
   if(!mode||mode==='off'||agent!==run.agent_id||
     (mode==='create'&&pages.some(a=>a.name!=='tormie_page_create')))return unavailable;
  }
  // Historical external tool payloads have no owned source contract. Only the
  // canonical conversation adapter can bind external excerpts to messages.
  if(run.tool_state?.requests?.some(req=>req.status==='complete'&&req.connection_id!==LIBRARY_CONNECTION_ID&&req.connection_id!=='tormie_conversations'&&
    !(req.connection_id==='library-spaces'&&pages.some(a=>a.name===req.tool))&&
    !(req.connection_id==='tormie_cards'&&Array.isArray(run.card_record_sources))))return unavailable;
  const recalled=libraryRequests(run);
  if(!this.libraryEvidenceAvailable(user,recalled,context))return unavailable;
  if(!this.sourcesAvailable(user,sources,proof)||!memoryAvailable(this.agents.spaces,user,mem)||!this.checkReferences(user,history,scopes,context))return unavailable;
  for(const ref of history)if(ref.message_id&&this.inspect(user,this.message(user,ref.message_id),scopes,context,proof).state!=='eligible')return unavailable;
  const capability_evidence=direct||workspaceUse||recalled.length||capabilitySources.length?{sources:unique([...capabilitySources,messageReference(message)])}:null;
  return {state:'eligible',sources,memory:mem,history,requiresSpace,...(capability_evidence?{capability_evidence}:{})};
 }
 validate(user,refs,scopes=historyScopes,context){
  if(!scopes.includes('messages:read'))fail(403,'scope_denied','Reading conversations requires history access.');
  if(!Array.isArray(refs)||refs.length>256||!contextAllows(context,[],refs)||!this.checkReferences(user,refs,scopes,context))fail(409,'conversation_evidence_changed','The conversation evidence changed. Review its original context.');
  for(const ref of refs)if(ref.message_id&&this.inspect(user,this.message(user,ref.message_id),scopes,context).state!=='eligible')
   fail(409,'conversation_evidence_changed','This message is no longer eligible for context.');
 }
}
