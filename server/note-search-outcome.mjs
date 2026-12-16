import { CARD_CONNECTION_ID } from './card-tool-routes.mjs';
import { publicURL, WEB_CONNECTION_ID } from './web-search.mjs';

export function confirmedEmptyNotes(input) {
  if(input.note_research_scope?.mode==='question'){
    if(input.tool_state?.requests?.some(r=>r.status!=='complete'||r.result?.error))return false;
  }else if(input.note_research_scope)return input.scoped_notes_empty===true;
  const searches=(input.tool_state?.requests||[]).filter(request=>request.connection_id===CARD_CONNECTION_ID &&
    ['tormie_notes_search','tormie_notes_list'].includes(request.tool) && request.status==='complete' && !request.result?.error);
  return searches.length>0 && searches.every(({result})=>result?.coverage?.exhaustive===true &&
    result.coverage.matched_revisions===0 && Array.isArray(result.items) && result.items.length===0);
}

function plainMarkdown(value, length) {
  const clean=String(value??'').replace(/[\p{Cc}\s]+/gu,' ').trim();
  return [...clean].slice(0,length).join('').replace(/[\\`*_{}\[\]<>]/gu,'\\$&');
}

export function emptyNotesReply(store, user, input, otherOutcomes) {
  const question=typeof input.message_id==='string'
    ?store.db.prepare("SELECT text FROM messages WHERE id=? AND user_id=? AND role='user'").get(input.message_id,user)?.text||''
    :'';
  const chinese=/\p{Script=Han}/u.test(question);
  const intro=chinese?'这次搜索没有找到相关的个人笔记。':'This search found no matching personal notes.';
  const links=new Map();
  for(const request of input.tool_state?.requests||[]){
    if(request.connection_id!==WEB_CONNECTION_ID || request.status!=='complete')continue;
    const result=request.result;
    if(result?.external_data!==true)continue;
    const entries=result.kind==='web_search'&&Array.isArray(result.sources)?result.sources
      :result.kind==='web_fetch'?[{url:result.url,title:result.title,summary:result.content}]:[];
    for(const source of entries){
      if(links.size>=3)break;
      let href;
      try {href=new URL(publicURL(source.url)).href;} catch {continue;}
      const summary=plainMarkdown(source.summary||source.snippet,320);
      if(!summary||links.has(href))continue;
      links.set(href,{title:plainMarkdown(source.title,100)||new URL(href).hostname,summary});
    }
  }
  const sections=[intro];
  if(links.size){
    sections.push(chinese?'**公开资料**':'**Public sources**',
      [...links].map(([href,source])=>'- ['+source.title+'](<'+href+'>) — '+source.summary).join('\n'));
  }
  if(otherOutcomes.some(outcome=>outcome.status==='complete'))
    sections.push(chinese?'另有操作已完成，可在工具活动中查看结果。':'Additional operations completed. See tool activity for their results.');
  if(otherOutcomes.some(outcome=>outcome.status==='denied'))
    sections.push(chinese?'另有请求的操作已被拒绝。':'Other requested operations were declined.');
  return {text:sections.join('\n\n'),sources:[],receipt:{state:'empty',response_basis:links.size?'public_web':'empty_notes',
    checked_sources:0,included_sources:0,omitted_sources:0,truncated_quotes:0,retrieved:true,
    ...(links.size?{public_sources:[...links.keys()]}:{}),...(otherOutcomes.length?{tool_outcomes:otherOutcomes}:{})}};
}
