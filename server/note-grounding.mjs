import {fail} from './store.mjs';
import {CARD_CONNECTION_ID} from './card-tool-routes.mjs';
import {LIBRARY_CONNECTION_ID} from '../packages/knowledge/library-tools.mjs';
import {sameNoteEditTarget} from './note-edit-proposal.mjs';
import {inspectedNoteReads} from './citation-sources.mjs';
import {scopedCitedSources} from './scoped-notes-analysis.mjs';
import {confirmedEmptyNotes,emptyNotesReply} from './note-search-outcome.mjs';
import {WEB_CONNECTION_ID} from './web-search.mjs';

const key=ref=>`${ref.record_id}:${ref.version}:${ref.coordinate||'original_text'}`;
const reading=new Set(['tormie_notes_search','tormie_notes_list','tormie_notes_read','tormie_notes_on_date','tormie_notes_related','tormie_notes_terms','tormie_context_build','tormie_eval','tormie_notes_compare_versions']);
const candidates=new Set(['tormie_notes_search','tormie_notes_list','tormie_notes_on_date','tormie_notes_related']);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const acknowledgementKey=text=>text.trim().toLowerCase().replace(/[’‘]/gu,"'").replace(/\s+/gu,' ').replace(/[.!?。！？]+$/u,'');
// Only complete, source-independent phrases qualify. A greeting prefix, length
// limit or model-supplied classification cannot authorize arbitrary prose.
const acknowledgements=new Set([
 'Hi','Hello','Hey',"I'm here",'What’s on your mind?','How can I help?',
 ...['Hi','Hello','Hey'].flatMap(greeting=>[
  `${greeting}! I’m here.`,`${greeting}! What’s on your mind?`,
  `${greeting}! How can I help?`,`${greeting}! What would you like to talk about?`,
  `${greeting}! I’m here. What’s on your mind?`,
 ]),
 '你好','嗨','您好','我在','我在这里','想聊点什么？',
 '你好，我在。','你好！我在。','嗨，我在。',
 '你好！想聊点什么？','你好！我在。想聊点什么？',
].map(acknowledgementKey));
function briefAcknowledgement(text){return typeof text==='string'&&text.length<=180&&acknowledgements.has(acknowledgementKey(text));}
function quotedRefs(value,refs=[],depth=0){
 if(depth>40)fail(400,'invalid_note_evidence','The note evidence is too deeply nested.');
 if(Array.isArray(value)){for(const item of value)quotedRefs(item,refs,depth+1);return refs;}
 if(!object(value))return refs;
 const ref=object(value.ref)?value.ref:value;
 if(typeof ref.record_id==='string'&&Number.isSafeInteger(ref.version)){
  const quote=typeof value.quote==='string'?value.quote:typeof value.text==='string'?value.text:typeof value.preview==='string'?value.preview:'';
  refs.push({record_id:ref.record_id,version:ref.version,...(ref.source_hash?{source_hash:ref.source_hash}:{}),...(ref.coordinate?{coordinate:ref.coordinate}:{}),quote});
 }
 for(const [name,item]of Object.entries(value))if(name!=='ref'&&item&&typeof item==='object')quotedRefs(item,refs,depth+1);
 return refs;
}
function prefix(value,budget){let result='',used=0;for(const char of value){const size=Buffer.byteLength(char);if(used+size>budget)break;result+=char;used+=size;}return result;}

/** Quoted excerpts stay excerpts. No source projection expands an ID into an
 * uninspected body, or rewrites an original with the model's interpretation. */
export function prepareGroundedReply({store,user,input,text,cardTools,connectionManagement}){
 if(!input.note_grounding)return {text,sources:input.sources||[],receipt:{state:'not_required'}};
 const refs=quotedRefs(input.sources||[]);
 refs.push(...quotedRefs(input.context_sources||[]),...quotedRefs(input.history_sources||[]),...quotedRefs(input.conversation_record_sources||[]));
 refs.push(...quotedRefs(input.tool_state?.memory_sources||[]).filter(ref=>ref.quote));
 let retrieved=false,metadataResults=0,currentSources=0,nonemptyMetadata=false;
 let ambiguity;
 if(input.scoped_analysis){
  const cited=scopedCitedSources(store,user,text,input.scoped_analysis.inspected);
  refs.push(...cited);currentSources+=cited.length;retrieved=true;
 }
 for(const request of input.tool_state?.requests||[]){
  if(request.connection_id!==CARD_CONNECTION_ID||request.tool!=='tormie_notes_stats'||request.status!=='complete')continue;
  if(!cardTools)fail(403,'card_tools_unavailable','The note metadata cannot be verified.');
  cardTools.toolPolicy(user,input.agent_id||'tormie',request.tool,input.card_tool_grant);
  const result=request.result;
  if(!Number.isSafeInteger(result?.count)||result.count<0||!['library','selected'].includes(result.scope)||!Number.isFinite(Date.parse(result.as_of)))fail(409,'invalid_note_evidence','The note metadata receipt is incomplete.');
  metadataResults++;
  nonemptyMetadata ||= result.count>0;
 }
 for(const request of input.tool_state?.requests||[]){
  if(request.connection_id===LIBRARY_CONNECTION_ID&&request.status==='complete'){
   const current=quotedRefs(request.result);refs.push(...current);currentSources+=current.length;retrieved=true;
   if(!ambiguity&&request.result?.ambiguous?.length)ambiguity={match:request.result.ambiguous[0],question:request.arguments.question};
   continue;
  }
  if(request.connection_id!==CARD_CONNECTION_ID||request.status!=='complete'||!reading.has(request.tool))continue;
  if(!cardTools)fail(403,'card_tools_unavailable','The note evidence cannot be verified.');
  cardTools.validateEvidence(user,input.agent_id||'tormie',input.card_tool_grant,{arguments:request.arguments,result:request.result});
  retrieved=true;
  if(input.note_research && candidates.has(request.tool))continue;
  const current=request.tool==='tormie_notes_read'
   ? inspectedNoteReads(request.result).map(({ref,...passage})=>({...ref,...passage})) : quotedRefs(request.result);
  refs.push(...current);currentSources+=current.length;
 }
 const chosenEditSource = input.note_edit_target_admitted === true
  && refs.some(ref => sameNoteEditTarget(input.note_edit_target, ref) && ref.source_hash === input.note_edit_target.source_hash);
 // Completed or declined operations remain independent evidence even when a
 // separate Notes lookup finds nothing.
 const outcomes=input.tools_authorized===true?(input.tool_state?.requests||[]).filter(request=>
  request.id&&request.call_id&&request.connection_id&&request.tool&&![CARD_CONNECTION_ID,LIBRARY_CONNECTION_ID,'tormie_conversations'].includes(request.connection_id)&&
  (request.status==='denied'||(request.status==='complete'&&request.result!==undefined&&request.result?.isError!==true))
 ).map(request=>({request_id:request.id,connection_id:request.connection_id,tool:request.tool,status:request.status})):[];
 const setupReceipts=input.tools_authorized===true?input.tool_state?.setup_receipts:[];
 const emptyMetadata=metadataResults===0 || (input.scoped_notes_empty===true&&!nonemptyMetadata);
 const explicitEvidence=input.sources?.length || input.reply_note_evidence===true;
 if(!currentSources && !explicitEvidence && emptyMetadata && !ambiguity && !setupReceipts?.length && confirmedEmptyNotes(input)){
  const otherOutcomes=outcomes.filter(outcome=>outcome.connection_id!==WEB_CONNECTION_ID);
  const attemptedPublicResearch=input.tool_state?.requests?.some(request=>request.connection_id===WEB_CONNECTION_ID);
  if(!otherOutcomes.length || attemptedPublicResearch)return emptyNotesReply(store,user,input,otherOutcomes);
 }
 if(input.note_research&&!chosenEditSource&&!currentSources&&!metadataResults&&!ambiguity)
  return {text:retrieved?"I couldn't verify supporting notes for this search. Try another date or wording.":"I couldn't look up notes for this search. Try again or check Tormie's note access.",
    sources:[],receipt:{state:retrieved?'empty':'unavailable',checked_sources:0,included_sources:0,omitted_sources:0,truncated_quotes:0,retrieved}};
 const unique=new Map();
 for(const ref of refs){
  const old=unique.get(key(ref));
  const located=ref.range_codepoints!==undefined, oldLocated=old?.range_codepoints!==undefined;
  if(!old||(located&&!oldLocated)||(located===oldLocated&&ref.quote.length>old.quote.length))unique.set(key(ref),ref);
 }
 if(unique.size>100)fail(413,'note_evidence_limit','This answer reached its source budget. Narrow the question.');
 const validated=[];
 for(const ref of unique.values()){
  const checked=store.validateSources(user,[ref],{includeInspectedRange:true})[0];
  if(ref.source_hash&&checked.source_hash!==ref.source_hash)fail(409,'source_hash_mismatch','The inspected note version could not be verified.');
  validated.push({...checked,quote:ref.quote});
 }
 let quoteBudget=12000,truncatedQuotes=0;
 const sources=validated.slice(0,20).map(({range_codepoints:range,...ref})=>{
  const quote=prefix(ref.quote,Math.min(2000,quoteBudget));
  if(quote!==ref.quote)truncatedQuotes++;
  quoteBudget-=Buffer.byteLength(quote);
  return {...ref,quote,...(range&&quote?{range_codepoints:[range[0],range[0]+[...quote].length]}:{})};
 });
 const receipt={state:sources.length?'verified_sources':metadataResults?'verified_metadata':retrieved?'empty':'unavailable',checked_sources:validated.length,included_sources:sources.length,omitted_sources:Math.max(0,validated.length-sources.length),truncated_quotes:truncatedQuotes,retrieved,...(metadataResults?{metadata_results:metadataResults}:{})};
 if(setupReceipts?.length){
  if(!connectionManagement)fail(409,'connection_metadata_unavailable','Connection metadata is unavailable.');
  const count=connectionManagement.metadataEvidence(user,input.agent_id||'tormie',input.tool_session_hash,input.capability_manifest,setupReceipts);
  if(!sources.length&&!metadataResults)return {text,sources,receipt:{...receipt,state:'connection_metadata',response_basis:'connection_setup',setup_metadata:count}};
 }
 if(!sources.length&&metadataResults)return {text,sources,receipt:{...receipt,response_basis:'scoped_metadata'}};
 if(!sources.length&&outcomes.length)return {text,sources,receipt:{...receipt,response_basis:'tool_outcome',tool_outcomes:outcomes}};
 if(!sources.length&&ambiguity){
  const label=ambiguity.match.name;
  const chinese=/\p{Script=Han}/u.test(ambiguity.question);
  const options=(ambiguity.match.candidates||[]).map(item=>item.qualifier).filter(Boolean).slice(0,3);
  const choices=options.length>1?options.join(chinese?'、':', '):'';
  const prompt=chinese
   ? (label?`有多个叫「${label}」的条目。你指的是哪一个？`:'我找到了多个可能匹配的条目。你指的是哪一个？')
   : (label?`I found more than one match for “${label}”. Which one did you mean?`:'I found multiple matches. Which one did you mean?');
  return {text:prompt+(choices?' '+choices:''),sources,receipt:{...receipt,state:'clarification'}};
 }
 if(!sources.length&&!retrieved&&briefAcknowledgement(text))return {text,sources,receipt:{...receipt,response_basis:'brief_acknowledgement'}};
 if(!sources.length)return {text:retrieved?"I couldn't find supporting notes for this question. Try another date or wording, or select a note.":'Select a note or enable note access in Agent Space so I can answer from your notes.',sources,receipt};
 return {text,sources,receipt};
}
