import MarkdownIt from 'markdown-it';
import {citationHref} from '../apps/web/card-citation-core.mjs';
import {fail} from './store.mjs';
import {CARD_CONNECTION_ID} from './card-tool-routes.mjs';
import {LIBRARY_CONNECTION_ID} from '../packages/knowledge/library-tools.mjs';
import {sameNoteEditTarget} from './note-edit-proposal.mjs';
import {inspectedPassages,inlineNoteSearch,projectCitationSources} from './citation-sources.mjs';
import {scopedCitedSources} from './scoped-notes-analysis.mjs';
import {confirmedEmptyNotes,emptyNotesReply} from './note-search-outcome.mjs';
import {WEB_CONNECTION_ID} from './web-search.mjs';
import {replyLanguage,requestLanguage,localized} from './reply-language.mjs';

const key=ref=>`${ref.record_id}:${ref.version}:${ref.coordinate||'original_text'}`;
function questionText(store,user,input){
 return typeof input.message_id==='string'
  ? store.db.prepare("SELECT text FROM messages WHERE id=? AND user_id=? AND role='user'").get(input.message_id,user)?.text||''
  : '';
}
// Use the same Markdown link semantics as the client. IDs in code, images
// or escaped examples cannot promote an earlier note to a new source.
const markdown=new MarkdownIt({html:false});
function linkedNotes(text){
 const links=new Set();
 if(!text.includes('#tormie-source/'))return links;
 for(const block of markdown.parse(text,{})){
  for(const token of block.children||[]){
   if(token.type!=='link_open')continue;
   const href=token.attrGet('href');
   if(href?.startsWith('#tormie-source/'))links.add(href.toLowerCase());
  }
 }
 return links;
}
const reading=new Set(['tormie_notes_word_links','tormie_notes_word_cards','tormie_notes_search','tormie_notes_list','tormie_notes_read','tormie_notes_on_date','tormie_notes_related','tormie_notes_terms','tormie_context_build','tormie_eval','tormie_notes_compare_versions']);
const candidates=new Set(['tormie_notes_word_links','tormie_notes_word_cards','tormie_notes_search','tormie_notes_list','tormie_notes_on_date','tormie_notes_related']);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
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
 const mediaMatches=new Map();
 // Permission dependencies survive across turns, including candidates from old searches.
 // Validate them, but only re-use inspected history that this answer cites explicitly.
 const history=quotedRefs(input.context_sources||[]).concat(quotedRefs(input.history_sources||[]));
 refs.push(...quotedRefs(input.conversation_record_sources||[]));
 refs.push(...quotedRefs(input.tool_state?.memory_sources||[]).filter(ref=>ref.quote));
 let retrieved=false,metadataResults=0,currentSources=0,nonemptyMetadata=false;
 let ambiguity;
 if(input.scoped_analysis){
  const cited=scopedCitedSources(store,user,text,input.scoped_analysis.inspected,Object.values(input.answer_view?.refs??{}));
  refs.push(...cited);currentSources+=cited.length;retrieved=true;
 }
 for(const request of input.tool_state?.requests||[]){
  if(request.connection_id!==CARD_CONNECTION_ID||!['tormie_notes_words','tormie_notes_stats'].includes(request.tool)||request.status!=='complete')continue;
  if(!cardTools)fail(403,'card_tools_unavailable','The note metadata cannot be verified.');
  cardTools.toolPolicy(user,input.agent_id||'tormie',request.tool,input.card_tool_grant);
  const result=request.result;
  if(request.tool==='tormie_notes_words'){
    if(!Number.isSafeInteger(result?.coverage?.analyzed)||!['library','selected'].includes(result.scope)||!Number.isFinite(Date.parse(result.as_of)))fail(409,'invalid_note_evidence','Missing word statistics.');
    metadataResults++;
    nonemptyMetadata ||= result.coverage.analyzed>0;
    continue;
  }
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
  if(request.connection_id!==CARD_CONNECTION_ID||request.status!=='complete'||request.evidence_withheld||!reading.has(request.tool))continue;
  if(!cardTools)fail(403,'card_tools_unavailable','The note evidence cannot be verified.');
  cardTools.validateEvidence(user,input.agent_id||'tormie',input.card_tool_grant,{arguments:request.arguments,result:request.result});
  retrieved=true;
  const inline=inlineNoteSearch(request.tool);
  if(request.tool.startsWith('tormie_notes_word_') || input.note_research && candidates.has(request.tool) && !inline)continue;
  const current=request.tool==='tormie_notes_read'||inline
   ? inspectedPassages(request.tool,request.result).map(({ref,...passage})=>({...ref,...passage})) : quotedRefs(request.result);
  // A media filter proves attachment membership even if a long note was
  // truncated. It never proves its text was read or its pixels interpreted.
  const media=request.arguments?.filters?.media;
  if(!input.note_research && ['image','audio','video','file','attachment'].includes(media) &&
      ['tormie_notes_search','tormie_notes_list','tormie_notes_on_date'].includes(request.tool)){
   for(const {ref,metadata} of request.result?.items||[]){
    if(!ref?.source_hash || !metadata?.attachment_count)continue;
    mediaMatches.set(key(ref),{media,hash:ref.source_hash});
    if(inline)current.push({...ref,quote:''});
   }
  }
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
  if(!otherOutcomes.length || attemptedPublicResearch){
   const empty=emptyNotesReply(store,user,input,otherOutcomes);
   return input.note_research||attemptedPublicResearch?empty:{...empty,text};
  }
 }
 if(input.note_research&&!chosenEditSource&&!currentSources&&!metadataResults&&!ambiguity){
  const copy=localized(requestLanguage(questionText(store,user,input)),{
   en:{verify:"I couldn't verify supporting notes for this search. Try another date or wording.",lookup:"I couldn't look up notes for this search. Try again or check Tormie's note access."},
   'zh-Hans':{verify:'我无法验证这次搜索的支持笔记。请换个日期或说法再试。',lookup:'这次搜索无法查找笔记。请重试，或检查 Tormie 的笔记访问权限。'},
   'zh-Hant':{verify:'我無法驗證這次搜尋的支持筆記。請換個日期或說法再試。',lookup:'這次搜尋無法查找筆記。請重試，或檢查 Tormie 的筆記存取權限。'},
   ja:{verify:'この検索を裏づけるノートを確認できませんでした。日付や言い方を変えてお試しください。',lookup:'この検索でノートを照会できませんでした。再試行するか、Tormie のノートへのアクセス権を確認してください。'}
  });
  return {text:retrieved?copy.verify:copy.lookup,
    sources:[],receipt:{state:retrieved?'empty':'unavailable',checked_sources:0,included_sources:0,omitted_sources:0,truncated_quotes:0,retrieved}};
 }
 const cited=linkedNotes(text);
 const isLinked=ref=>cited.has(citationHref(ref));
 const inspected=cited.size ? projectCitationSources({sources:history,input:{sources:input.citation_context_sources||[]}})||[] : [];
 const selected=[...(input.quoted_note_refs||[]),...(input.selected_sources||[]),...(input.context_anchor?[input.context_anchor]:[])];
 const visible=new Set([...refs,...selected,...inspected.filter(isLinked)].map(key));
 const unique=new Map();
 for(const ref of [...refs,...history]){
  const old=unique.get(key(ref));
  const located=ref.range_codepoints!==undefined, oldLocated=old?.range_codepoints!==undefined;
  if(!old||(located&&!oldLocated)||(located===oldLocated&&ref.quote.length>old.quote.length))unique.set(key(ref),ref);
 }
 const validated=[];
 for(const ref of unique.values()){
  const checked=store.validateSources(user,[ref],{includeInspectedRange:true})[0];
  if(ref.source_hash&&checked.source_hash!==ref.source_hash)fail(409,'source_hash_mismatch','The inspected note version could not be verified.');
  const match=mediaMatches.get(key(ref));
  if(visible.has(key(ref)))validated.push({...checked,quote:ref.quote,
    ...(match?.hash===checked.source_hash && checked.assets?.length ? {matched_media:match.media} : {})});
 }
 // Prioritize prose, then visible passages, inside the existing source window.
 const shown=new Set(Object.values(input.answer_view?.refs??{}));
 const priority=ref=>sameNoteEditTarget(input.note_edit_target,ref)?3:isLinked(ref)?2:shown.has(key(ref))?1:0;
 validated.sort((a,b)=>priority(b)-priority(a));
 let quoteBudget=12000,truncatedQuotes=0;
 const sources=validated.slice(0,20).map(({range_codepoints:range,...ref})=>{
  const quote=prefix(ref.quote,Math.min(2000,quoteBudget));
  if(quote!==ref.quote)truncatedQuotes++;
  quoteBudget-=Buffer.byteLength(quote);
  return {...ref,quote,...(range&&quote?{range_codepoints:[range[0],range[0]+[...quote].length]}:{})};
 });
 const receipt={source_scope:'reply',state:sources.length?'verified_sources':metadataResults?'verified_metadata':retrieved?'empty':'unavailable',checked_sources:validated.length,included_sources:sources.length,omitted_sources:Math.max(0,validated.length-sources.length),truncated_quotes:truncatedQuotes,retrieved,...(metadataResults?{metadata_results:metadataResults}:{})};
 if(setupReceipts?.length){
  if(!connectionManagement)fail(409,'connection_metadata_unavailable','Connection metadata is unavailable.');
  const count=connectionManagement.metadataEvidence(user,input.agent_id||'tormie',input.tool_session_hash,input.capability_manifest,setupReceipts);
  if(!sources.length&&!metadataResults)return {text,sources,receipt:{...receipt,state:'connection_metadata',response_basis:'connection_setup',setup_metadata:count}};
 }
 if(!sources.length&&metadataResults)return {text,sources,receipt:{...receipt,response_basis:'scoped_metadata'}};
 if(!sources.length&&outcomes.length)return {text,sources,receipt:{...receipt,response_basis:'tool_outcome',tool_outcomes:outcomes}};
 if(!sources.length&&ambiguity){
  const label=ambiguity.match.name;
  const language=replyLanguage(ambiguity.question);
  const options=(ambiguity.match.candidates||[]).map(item=>item.qualifier).filter(Boolean).slice(0,3);
  const choices=options.length>1?options.join(language==='en'?', ':'、'):'';
  const copy=localized(language,{
   en:{named:name=>`I found more than one match for “${name}”. Which one did you mean?`,generic:'I found multiple matches. Which one did you mean?'},
   'zh-Hans':{named:name=>`有多个叫「${name}」的条目。你指的是哪一个？`,generic:'我找到了多个可能匹配的条目。你指的是哪一个？'},
   'zh-Hant':{named:name=>`有多個叫「${name}」的條目。你指的是哪一個？`,generic:'我找到了多個可能相符的條目。你指的是哪一個？'},
   ja:{named:name=>`「${name}」に一致する項目が複数あります。どれを指していますか？`,generic:'複数の候補が見つかりました。どれを指していますか？'}
  });
  const prompt=label?copy.named(label):copy.generic;
  return {text:prompt+(choices?' '+choices:''),sources,receipt:{...receipt,state:'clarification'}};
 }
 if(!sources.length&&!retrieved)return {text,sources,receipt:{...receipt,state:'not_required',response_basis:'conversation'}};
 return {text,sources,receipt};
}
