import {escapeHTML as esc} from './api.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

const list=value=>Array.isArray(value)?value:[];
const REPOSITORY=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const RESULT_LIMIT=4000;
/** A pasted repository may be owner/name or that repository's own GitHub
 * link. A link to anything else is not a repository, and the service is still
 * asked for owner/name only. */
function normalizeRepository(value){
 const text=String(value||'').trim();
 const link=text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)/i)||text.match(/^git@github\.com:([^/\s]+)\/([^/\s]+)$/i);
 const repository=link?link[1]+'/'+link[2].replace(/\.git$/i,''):text.replace(/\/+$/,'');
 return REPOSITORY.test(repository)?repository:'';
}

/** One row under the writer: paste a public repository, press Find references,
 * and Tormie reads it with a tool this Agent already has, then turns that
 * material and the current draft into a few writing leads. Every external call
 * keeps its own receipt. The results panel stays closed until a search runs. */
export function createWritingReferences({root,request,getDraft=()=>''}){
 let open=false,busy=false,disposed=false,result=null,receipt=null,sequence=0,dismissed=-1;
 if(!root)return {reset(){},dispose(){}};
 root.classList.add('writing-references-root');
 root.innerHTML=`<div class="writing-references-entry">
  <label class="writing-references-field">${say('wr.repository')}<input type="text" data-writing-references-repository placeholder="owner/repository" spellcheck="false" autocomplete="off"></label>
  <button type="button" class="writing-references-find" data-writing-references-find>${say('nav.references')}</button>
 </div>
 <p class="writing-references-hint">${say('wr.hint')}</p>
 <p class="writing-references-status" data-writing-references-status role="status" aria-live="polite"></p>
 <section class="writing-references" id="writing-references-panel" aria-label="${say('wr.references')}" hidden>
  <header class="writing-references-heading"><h2>${say('wr.references')}</h2><button type="button" class="writing-references-close" data-writing-references-close>${say('notes.close')}</button></header>
  <div class="writing-references-result" data-writing-references-result></div>
 </section>`;
 const at=name=>root.querySelector('[data-writing-references-'+name+']');
 const panel=root.querySelector('.writing-references');
 const statusNode=at('status'),resultNode=at('result'),repositoryNode=at('repository'),findNode=at('find');
 function message(text,{announceOnly=false}={}){statusNode.classList.toggle('sr-only',announceOnly);statusNode.textContent=text;}
 function hasContent(value){return !!value&&['leads','sources','receipts','skills','skills_unavailable','skills_not_read'].some(name=>list(value[name]).length);}
 function render(){
  resultNode.innerHTML=resultMarkup();
  panel.hidden=!open;
  root.dataset.open=String(open);
  findNode.disabled=busy;
  repositoryNode.disabled=busy;
 }
 function receiptMarkup(){
  const call=receipt?.call||{};
  const argumentsText=JSON.stringify(call.arguments??{},null,2);
  const resultText=JSON.stringify(receipt?.result??null,null,2);
  return `<section class="writing-references-receipt"><h3>${say('wr.receipt')}</h3><dl><dt>${say('ios.appsConnectionFallback')}</dt><dd>${esc(receipt?.connection||'')}</dd><dt>${say('wr.tool')}</dt><dd>${esc(call.name||'')}</dd><dt>${say('ios.taskStatus')}</dt><dd>${esc(call.status||'')}</dd></dl><p class="writing-references-label">${say('ios.toolArguments')}</p><pre>${esc(argumentsText)}</pre><p class="writing-references-label">${say('wr.resultLabel')}</p><pre>${esc(resultText.length>RESULT_LIMIT?resultText.slice(0,RESULT_LIMIT)+'…':resultText)}</pre></section>`;
 }
 function resultMarkup(){
  if(!result&&!receipt)return '';
  const leads=result?list(result.leads):[],sources=result?list(result.sources):[],receipts=result?list(result.receipts):[];
  const used=result?list(result.skills):[],withheld=result?list(result.skills_unavailable):[],unread=result?list(result.skills_not_read):[];
  return `${leads.length?`<section class="writing-references-leads"><h3>${say('wr.leads')}</h3>${leads.map(lead=>`<article class="writing-reference-lead"><h4>${esc(lead.title)}</h4><p>${esc(lead.why)}</p>${lead.source_url?`<a href="${esc(lead.source_url)}" target="_blank" rel="noopener noreferrer">${esc(lead.source_label||lead.source_url)}</a>`:''}</article>`).join('')}</section>`:''}
  ${sources.length?`<section class="writing-references-sources"><h3>${say('chat.sources')}</h3><ul>${sources.map(source=>`<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label||source.url)}</a></li>`).join('')}</ul></section>`:''}
  ${used.length?`<section class="writing-references-skills"><h3>${say('wr.skillsUsed')}</h3><ul>${used.map(skill=>`<li>${esc(skill.name||'')}${skill.version?' · '+esc(say('wr.version',{version:skill.version})):''}</li>`).join('')}</ul></section>`:''}
  ${withheld.length?`<section class="writing-references-withheld"><h3>${say('wr.skillsNotUsed')}</h3><ul>${withheld.map(skill=>`<li>${esc(skill.name||'')}${skill.version?' · '+esc(say('wr.version',{version:skill.version})):''}${list(skill.missing).length?' — '+esc(say('wr.missing',{names:list(skill.missing).join(', ')})):''}</li>`).join('')}</ul></section>`:''}
  ${unread.length?`<section class="writing-references-unread"><h3>${say('wr.skillsNotRead')}</h3><ul>${unread.map(skill=>`<li>${esc(skill.name||'')}${skill.version?' · '+esc(say('wr.version',{version:skill.version})):''} — ${say('wr.boundedSkills')}</li>`).join('')}</ul></section>`:''}
  ${receipts.length?`<section class="writing-references-receipts"><h3>${say('wr.receipts')}</h3><ul>${receipts.map(item=>`<li><button type="button" data-writing-references-receipt="${esc(item.call_id)}" data-writing-references-connection="${esc(item.connection_id)}">${say('wr.viewReceipt')}</button><span>${esc(item.connection||'')} · ${esc(item.tool||'')}</span></li>`).join('')}</ul></section>`:''}
  ${receipt?receiptMarkup():''}`;
 }
 function failure(error){
  const code=error?.code||'',status=error?.status||0;
  if(code==='reference_tool_unavailable')return say('wr.noTool');
  if(code==='invalid_reference_draft')return say('wr.tooLong');
  if(code==='invalid_reference_repository')return say('wr.repoUnreadable');
  if(code==='invalid_origin')return say('wr.insecureOrigin');
  // A read-only source reports its own reason, which is more useful than advice about tools.
  if(code==='sql_source_unavailable'||code==='sql_query_failed')return error?.message||say('wr.databaseFailed');
  if(status===503||code==='ai_unavailable')return say('wr.modelUnavailableLater');
  if(status===409)return say('wr.agentNoTool');
  if(status===400)return say('wr.badRequest');
  return error?.message||say('wr.notFound');
 }
 async function find(){
  if(busy||disposed)return;
  const repository=normalizeRepository(repositoryNode.value);
  if(!repository){message(say('wr.enterRepo'));return;}
  if(repositoryNode.value!==repository)repositoryNode.value=repository;
  const draft=String((typeof getDraft==='function'?getDraft():'')||'');
  if(!draft.trim()){message(say('wr.writeFirst'));return;}
  const serial=++sequence;
  busy=true;result=null;receipt=null;open=true;message(say('wr.reading'));render();
  try{
   const value=await request('/writing/references',{method:'POST',body:{repository,draft}});
   if(disposed||serial!==sequence)return;
   result=value||{};
   // A panel with nothing to show closes again; the status line carries the reason.
   // A panel closed while this search ran stays closed.
   open=hasContent(result)&&dismissed!==serial;
   if(result.reason==='reference_source_unavailable')message(say('wr.sourceUnreadable'));
   else if(result.available===false)message(result.reason==='ai_unavailable'?say('wr.modelUnavailable'):say('wr.agentUnavailable'));
   else if(list(result.leads).length)message(say('wr.ready'),{announceOnly:open});
   else message(say('wr.noLead'));
  }catch(error){
   if(disposed||serial!==sequence)return;
   result=null;receipt=null;open=false;message(failure(error));
  }finally{
   if(!disposed&&serial===sequence){busy=false;render();}
  }
 }
 async function showReceipt(button){
  if(busy||disposed)return;
  const callId=button.dataset.writingReferencesReceipt,connectionId=button.dataset.writingReferencesConnection;
  const agentId=result?.agent_id||'tormie';
  const name=list(result?.receipts).find(item=>item.call_id===callId)?.connection||'';
  const serial=++sequence;
  busy=true;message(say('wr.openingReceipt'));render();
  try{
   const value=await request('/agents/'+encodeURIComponent(agentId)+'/connections/'+encodeURIComponent(connectionId)+'/calls/'+encodeURIComponent(callId));
   if(disposed||serial!==sequence)return;
   receipt={call:value?.call||{},result:value?.result??null,connection:name};
   message(say('wr.receiptOpened'));
   render();
   root.querySelector('.writing-references-receipt')?.scrollIntoView({block:'nearest'});
  }catch(error){
   if(disposed||serial!==sequence)return;
   message(failure(error));
  }finally{
   if(!disposed&&serial===sequence){busy=false;render();}
  }
 }
 root.addEventListener('click',event=>{
  if(disposed)return;
  const button=event.target.closest('button');
  if(!button||!root.contains(button))return;
  if(button.hasAttribute('data-writing-references-close')){close();return;}
  if(button.hasAttribute('data-writing-references-find')){void find();return;}
  if(button.hasAttribute('data-writing-references-receipt'))void showReceipt(button);
 });
 repositoryNode.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void find();}});
 function close(){if(disposed)return;dismissed=sequence;open=false;render();findNode.focus();}
 function reset(){
  if(disposed)return;
  sequence++;open=false;busy=false;result=null;receipt=null;
  message('');render();
 }
 render();
 return {reset,dispose(){disposed=true;sequence++;open=false;root.replaceChildren();}};
}
