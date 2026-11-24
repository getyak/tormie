import {noteLocation} from './note-location.mjs';
import {imagePreviewURL,supportsImagePreview} from './api.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';
import {DesktopFeed} from './desktop-feed.mjs';
import {desktopCard,desktopMarkdown,desktopInsightButton,desktopShareButton,desktopTimestamp} from './desktop-view.mjs';
import {createCardMenu} from './desktop-card-menu.mjs';
import {createInlineCardEditor} from './desktop-inline-editor.mjs';
import {createVoiceRecords,voiceRecordMarkup,reconcileVoiceDOM} from './voice-player.mjs';
import {icon} from './desktop-icons.mjs';
import {organizationLabel} from './library-status.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
export const escapeDesktop=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=escapeDesktop;
function workPreview(item){
 const text=String(item.text),truncated=!!item.truncated||text.length>4096;
 let input=text.slice(0,4096);
 if(truncated)input=input.replace(/\[([^\]\n]+)\]\((#[^\s)]*)$/u,(match,label,href)=>'#tormie-source/'.startsWith(href)||href.startsWith('#tormie-source/')?label:match);
 const template=document.createElement('template');template.innerHTML=desktopMarkdown(input);
 // Preview words only. The full result owns interactive, verified citations.
 for(const node of template.content.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,tr,td,th,br'))node.append(' ');
 const words=template.content.textContent.replace(/\s+/g,' ').trim();
 return words.slice(0,400)+(truncated||words.length>400?'…':'');
}

export function createDesktopNotes({root,searchRoot,host,onDiscuss=()=>{},onReference=onDiscuss,onOriginal=()=>{},onShare=()=>{},onLibrary=()=>{},onAnnotate=()=>{},onReminder=()=>{},onWork=()=>{},onError=()=>{}}){
 const owner=identityKey(workspaceIdentity(host.getIdentity())),identity=()=>identityKey(workspaceIdentity(host.getIdentity()));let disposed=false,composing=false,pendingRender=false,pins={},searchTimer,scopeReturn=null,workSerial=0,workFlight=false,localRecords=new Map(),work=[];
 const current=()=>!disposed&&identity()===owner;
 const macSearch=host.noteSearch;
 searchRoot.innerHTML=macSearch ? macSearch.button() : `
  <div class="desktop-search-field">
   ${icon('search',16)}<input type="search" aria-label="Search your records" aria-keyshortcuts="Meta+K Control+K" placeholder="Search notes">
   <button type="button" data-clear-search aria-label="Clear search" title="Clear search" hidden>${icon('close',14)}</button>
  </div>`;
 root.innerHTML=`<section class="desktop-notes-content">
  <div class="desktop-note-scope"><span data-note-scope role="status"></span><button data-clear-scope type="button" hidden>Clear tag filter</button></div>
  <div data-desktop-feed id="saved-notes" class="record-scroll" role="region" aria-label="Saved notes" tabindex="0">
   <div class="records-list"></div><div data-continuation role="status"></div>
  </div>
 </section>`;
 const scroller=root.querySelector('[data-desktop-feed]'),list=root.querySelector('.records-list'),continuation=root.querySelector('[data-continuation]'),clear=root.querySelector('[data-clear-scope]'),scopeLabel=root.querySelector('[data-note-scope]');
 const search=searchRoot.querySelector('input'),searchClear=searchRoot.querySelector('[data-clear-search]');
 const storage=host.drafts.forIdentity?.(workspaceIdentity(host.getIdentity()))||host.drafts;
 const feed=new DesktopFeed({getIdentity:host.getIdentity,onChange:state=>{render();if(!state.loading)void refreshWork();},read:({query,tag,cursor,signal,identity})=>{const params=new URLSearchParams({limit:'50'});if(query)params.set('q',query);if(tag)params.set('tag',tag);if(cursor)params.set('cursor',cursor);return host.readNotes?host.readNotes({query,tag,cursor,signal,identity}):host.request('/records?'+params,{signal,identity});}});
 const retainedEdits=new Map(),recoveredRecords=new Map(),libraryReceipts=new Map();
 const record=id=>feed.snapshot().records.find(r=>r.id===id)||localRecords.get(id)||recoveredRecords.get(id);
 async function refreshWork(){if(!current()||workFlight)return;const ids=[...list.querySelectorAll('[data-record]')].filter(node=>node.getBoundingClientRect().bottom>=scroller.getBoundingClientRect().top-200&&node.getBoundingClientRect().top<=scroller.getBoundingClientRect().bottom+200).map(node=>node.dataset.record).slice(0,50);if(!ids.length)return;const serial=++workSerial;workFlight=true;try{const result=await (host.workForNotes?host.workForNotes(ids):host.request('/record-work?record_ids='+ids.join(',')));if(!current()||serial!==workSerial)return;work=[...work.filter(item=>!ids.includes(item.record_id)),...(result.work||[])];render();}catch{/* Work reads never block original reading. */}finally{workFlight=false;}}
 const editIntents=new Map();
 const inline=createInlineCardEditor({getIdentity:identity,getRecord:record,storage:()=>storage,editMedia:()=>host.editMedia,icon,escape:esc,onChange:()=>render(),onDiscard:id=>{retainedEdits.delete(id);},onSaved:saved=>{retainedEdits.delete(saved.id);recoveredRecords.delete(saved.id);feed.replace(saved);void feed.refresh();},saveRecord:async(id,{text,expectedVersion})=>{
  const signature=JSON.stringify([id,text,expectedVersion]);if(!editIntents.has(signature))editIntents.set(signature,crypto.randomUUID());
  const value=await host.request('/records/'+id,{method:'PATCH',body:{text,expected_version:expectedVersion},idempotencyKey:editIntents.get(signature)});
  if(value.record?.id!==id||value.record.text!==text||value.record.version!==expectedVersion+1)throw Error('The saved version was not confirmed. Your edit is kept.');editIntents.delete(signature);return value.record;
 }});
 const voices=createVoiceRecords({request:host.request,getIdentity:host.getIdentity,capabilities:host.capabilities,drafts:host.drafts,loadAudio:host.assetURL,onRecord:saved=>feed.replace(saved)});
 const source=note=>({record_id:note.id,version:note.version,quote:note.text,coordinate:derivedRecordBody(note)?'derived_transcript':'original_text'});
 const menu=createCardMenu({getIdentity:identity,icon,unavailable:(action,note)=>note.pendingSync&&!['pin','share','copy-text','copy-link','export-markdown'].includes(action)?'Finish syncing this original before using this account action.':action==='floating'&&!host.platformActions?.openRecordWindow?'Floating windows require a native window host.':null,onAction:async(action,note,context)=>{
  if(!current()||!context.isCurrent())return;
  try{
   if(action==='edit')return inline.start(note);
   if(action==='reference')return onReference(source(note));
   if(action==='discuss'||action==='ask')return onDiscuss(source(note));
   if(action==='share')return onShare(note);
   if(action==='library')return onLibrary(note);
   if(action==='original')return onOriginal(source(note));
   if(action==='annotate')return onAnnotate(source(note));
   if(action==='reminder')return onReminder(source(note));
   if(action==='delete'){if(inline.isEditing(note.id))throw Error('Save or discard this edit before deleting it.');return host.trash.remove(note);}
   if(action==='pin'){const next={...pins};if(next[note.id])delete next[note.id];else next[note.id]=true;await storage.save('desktop-pins-v1',next);if(current()){pins=next;render();}return;}
   if(action==='copy-text')return host.copyText(note.text);
   if(action==='copy-link')return host.copyText(host.recordURL(note));
   if(action==='export-markdown')return host.exportFile({blob:new Blob([note.text],{type:'text/markdown;charset=utf-8'}),filename:'tormie-note-v'+note.version+'.md',isCurrent:current});
   if(action==='open-window'||action==='floating')return host.platformActions?.openRecordWindow?host.platformActions.openRecordWindow(note,action==='floating'):window.open(host.recordURL(note),'_blank','noopener,noreferrer');
   if(action==='related'){
    const terms=new Set((note.text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).slice(0,30)),tags=new Set(note.tags||[]);
    const matches=feed.snapshot().records.filter(r=>r.id!==note.id).map(r=>({record:r,score:(r.tags||[]).filter(t=>tags.has(t)).length*5+(r.text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>terms.has(w)).length})).filter(r=>r.score).sort((a,b)=>b.score-a.score).slice(0,8);
    const dialog=document.createElement('dialog');dialog.className='desktop-related';const heading=document.createElement('h2');heading.textContent='Related notes';const explanation=document.createElement('p');explanation.textContent='Matching tags and words in the notes loaded on this device.';dialog.append(heading,explanation);
    for(const match of matches){const button=document.createElement('button');button.textContent=match.record.text.slice(0,180);button.onclick=()=>{if(current())onOriginal(source(match.record));dialog.close();};dialog.append(button);}
    if(!matches.length)dialog.append(document.createTextNode('No matching notes in this view.'));const close=document.createElement('button');close.textContent='Close';close.onclick=()=>dialog.close();dialog.append(close);dialog.addEventListener('close',()=>dialog.remove());root.append(dialog);dialog.showModal();
   }
  }catch(error){if(current())onError(error);}
 }});
 function mediaMarkup(note,editing=false){
  const assets=editing?inline.visibleAssets(note):note.assets||[];
  const canRemove=editing&&!note.pendingSync&&host.editMedia?.canRemoveImages?.();
  return assets.filter(asset=>!String(asset.mime_type||'').startsWith('audio/')).map(asset=>{
   const original=host.assetURL(asset),preview=host.capabilities?.()?.image_previews&&supportsImagePreview(asset.mime_type)?imagePreviewURL(original):null,url=esc(preview||original);
   if(!String(asset.mime_type||'').startsWith('image/'))return `<button type="button" data-desktop-original="${esc(note.id)}" class="original-file">${icon('file',16)}${esc(asset.filename||'Original attachment')}</button>`;
   const name=esc(asset.filename||'Original image');
   const image=`<button type="button" data-desktop-original="${esc(note.id)}" class="desktop-original-image"><img loading="lazy" decoding="async" ${preview?`srcset="${esc(imagePreviewURL(original,480))} 480w, ${url} 960w" sizes="(max-width: 760px) 90vw, 600px"`:""} src="${url}" alt="${name}"></button>`;
   if(!canRemove||!asset.id)return image;
   return `<div class="desktop-edit-image" data-asset="${esc(asset.id)}">${image}<button type="button" class="desktop-remove-image" data-remove-saved-image="${esc(asset.id)}" aria-label="Remove ${name}" title="Remove ${name}">×</button></div>`;
  }).join('');
 }
 function placeMarkup(note){
  const place=noteLocation(note.meta?.capture_context);
  if(!place)return '';
  const label=icon('pin',14)+esc(place.label);
  return place.url
   ? `<a class="desktop-record-place" href="${esc(place.url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
   : `<span class="desktop-record-place">${label}</span>`;
 }
 function workMarkup(note){return work.filter(item=>item.record_id===note.id).map(item=>`<section class="record-work" aria-label="Agent work on this note"><button type="button" data-desktop-work="${esc(item.run_id)}"><small>${esc(item.agent_name||item.agent_id||'Tormie')} · ${esc(item.status==='complete'?'Completed':item.status)} · v${Number(item.version)}${item.scope==='local'?' · On this Mac':''}</small>${item.text?'<p>'+esc(workPreview(item))+'</p>':''}<span>${item.status==='complete'?'Read result':'Inspect work'}</span></button></section>`).join('');}
 function libraryMarkup(note){
  if(host.capabilities?.()?.shared_library!==true||note.pendingSync)return '';
  const receipt=libraryReceipts.get(note.id);
  const organization=note.library_organization||(receipt?.version===note.version?receipt.organization:null);
  if(note.library_organization||receipt?.version!==note.version)libraryReceipts.delete(note.id);
  if(organization?.status==='ready'&&organization.entry_count===0)return '';
  const label=organizationLabel(organization);
  return label?`<button type="button" class="record-library-status" data-desktop-library-note="${esc(note.id)}">${icon('library',14)}${esc(label)}</button>`:'';
 }
 function render(){
  if(!current())return;if(composing){pendingRender=true;return;}
  const state=feed.snapshot(),anchor=[...list.querySelectorAll('[data-record]')].find(n=>n.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top),offset=anchor?anchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top:0,id=anchor?.dataset.record,top=scroller.scrollTop;
  for(const note of host.pendingRecords?.()||[])localRecords.set(note.id,note);for(const note of state.records)localRecords.delete(note.id);
  inline.beforeRender();const records=[...(!state.query&&!state.tag?[...localRecords.values()]:[]),...state.records].sort((a,b)=>Number(!!pins[b.id])-Number(!!pins[a.id]));
  const recoveries=new Map([...retainedEdits,...inline.recoveries().map(note=>[note.id,note])]);
  const recoveryMarkup=[...recoveries.values()].filter(note=>!records.some(r=>r.id===note.id)).map(note=>`<article class="record-card desktop-edit-recovery" data-edit-recovery="${esc(note.id)}"><p>Original outside this view or unavailable · edit kept.</p>${inline.isEditing(note.id)?inline.markup(note.id):'<pre>'+esc(note.text)+'</pre><button type="button" data-resume-edit="'+esc(note.id)+'">Resume edit</button>'}<button type="button" data-download-edit="${esc(note.id)}">Download edit</button></article>`).join('');
  reconcileVoiceDOM(list,records.map(note=>desktopCard({id:note.id,label:'Note from '+desktopTimestamp(note.captured_at||note.created_at),classes:inline.isEditing(note.id)?'is-editing':'',timestamp:note.captured_at||note.created_at,stampLabel:desktopTimestamp(note.captured_at||note.created_at),stampTitle:'Version '+note.version,badges:(pins[note.id]?'<span class="record-pinned">Pinned</span>':'')+(note.pendingSync?'<span class="record-sync">Saved on this Mac · syncing</span>':'')+placeMarkup(note),actions:`${desktopInsightButton(note.id)}${desktopShareButton(note.id)}<button type="button" class="icon-button" data-desktop-menu="${esc(note.id)}" data-card-menu="${esc(note.id)}" aria-label="Note actions" title="Note actions">${icon('more',16)}</button>`,content:inline.isEditing(note.id)?inline.markup(note.id)+`<div class="record-media desktop-edit-originals" aria-label="Saved attachments">${mediaMarkup(note,true)}</div>`:`<div class="record-body note-markdown">${derivedRecordBody(note)?'<small>Derived transcript</small>':''}${desktopMarkdown(note.text,{id:note.id,tags:note.tags||[]})}${voiceRecordMarkup(note)}<div class="record-media">${mediaMarkup(note)}</div></div>${libraryMarkup(note)}${workMarkup(note)}`})).join('')||(!state.loading?'<p class="no-records">'+(state.query||state.tag?'No matching notes.':'A place for your first note.')+'</p>':''));
  if(recoveryMarkup)list.insertAdjacentHTML('beforeend',recoveryMarkup);
  voices.sync(list,state.records);inline.attach();
  const next=id?list.querySelector('[data-record="'+CSS.escape(id)+'"]'):null;if(next)scroller.scrollTop+=next.getBoundingClientRect().top-scroller.getBoundingClientRect().top-offset;else scroller.scrollTop=top;
  scopeLabel.textContent=[state.tag,state.cached?'On this Mac · cached notes only':''].filter(Boolean).join(' · ');clear.hidden=!state.tag;
  continuation.replaceChildren();if(state.loading)continuation.textContent='Loading notes…';else if(state.error){continuation.append(document.createTextNode(state.error+' '));const retry=document.createElement('button');retry.textContent='Try again';retry.onclick=()=>state.failedAppend?feed.next({retry:true}):feed.refresh();continuation.append(retry);}
 }
 function autoPage(){if(!current()||root.hidden)return;if(scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<Math.max(600,scroller.clientHeight))void feed.next();}
 scroller.addEventListener('scroll',()=>{autoPage();void refreshWork();},{passive:true});
 if(macSearch) searchRoot.querySelector('button').onclick=()=>focusSearch();
 else search.oninput=event=>{
  clearTimeout(searchTimer);searchClear.hidden=!search.value;
  if(!event.isComposing)searchTimer=setTimeout(()=>void feed.open({query:search.value,tag:feed.snapshot().tag}),180);
 };
 if(search)search.oncompositionend=()=>search.oninput({isComposing:false});
 if(searchClear)searchClear.onclick=()=>{
  clearTimeout(searchTimer);
  search.value='';searchClear.hidden=true;search.focus({preventScroll:true});
  void feed.open({tag:feed.snapshot().tag});
 };
 const focusSearch=()=>macSearch?macSearch.open({tag:feed.snapshot().tag,onReference,getTrigger:()=>searchRoot.querySelector('button')}):search.focus();
 const selectTag=async tag=>{if(!current())return;clearTimeout(searchTimer);if(!feed.snapshot().tag)scopeReturn={query:search?.value||'',top:scroller.scrollTop};await feed.open({tag,query:search?.value});scroller.scrollTop=0;};
 clear.onclick=async()=>{const prior=scopeReturn;scopeReturn=null;clearTimeout(searchTimer);if(search){search.value=prior?.query||'';searchClear.hidden=!search.value;}await feed.open({query:search?.value});scroller.scrollTop=prior?.top||0;};
 const click=event=>{const button=event.target.closest('[data-desktop-work],[data-desktop-library-note],[data-desktop-share],[data-desktop-menu],[data-desktop-discuss],[data-desktop-original],[data-record-tag]');if(!button||!current())return;event.preventDefault();event.stopPropagation();if(button.dataset.desktopWork){const selected=work.find(item=>item.run_id===button.dataset.desktopWork);if(selected)onWork(structuredClone(selected));return;}if(button.dataset.recordTag){void selectTag(button.dataset.recordTag);return;}const note=record(button.dataset.desktopShare||button.dataset.desktopMenu||button.dataset.desktopDiscuss||button.dataset.desktopOriginal||button.dataset.desktopLibraryNote);if(!note)return;if(button.hasAttribute('data-desktop-share'))return onShare(note);if(button.hasAttribute('data-desktop-library-note'))return onLibrary(note);if(button.hasAttribute('data-desktop-menu'))menu.open({anchor:button,record:{...note,pinned:!!pins[note.id],discussionEntry:true,legacyReference:host.capabilities?.()?.focused_card_discussions===true,canOpenLibrary:!note.pendingSync&&host.capabilities?.()?.shared_library===true,canDeleteFromAccount:host.capabilities()?.record_trash===true}});else if(button.hasAttribute('data-desktop-discuss'))onDiscuss(source(note));else onOriginal(source(note));};
 root.addEventListener('click',click);
 root.addEventListener('click',event=>{
  const button=event.target.closest('[data-remove-saved-image]');
  if(button&&current())inline.removeSavedImage(button.closest('[data-record]').dataset.record,button.dataset.removeSavedImage);
 });
 root.addEventListener('click',async event=>{const button=event.target.closest('[data-resume-edit],[data-download-edit]');if(!button||!current())return;const id=button.dataset.resumeEdit||button.dataset.downloadEdit,note=inline.recoveries().find(note=>note.id===id)||retainedEdits.get(id);if(!note)return;if(button.hasAttribute('data-download-edit'))return host.exportFile({blob:new Blob([note.text],{type:'text/plain;charset=utf-8'}),filename:'tormie-unsent-edit.txt',isCurrent:current});if(inline.isEditing(id))return inline.resume(id);try{const result=await host.request('/records/'+id);if(!current())return;if(result.record?.id===id)recoveredRecords.set(id,result.record);}catch{/* A missing original never discards or rebases the edit. */}if(current())void inline.start(recoveredRecords.get(id)||{id,text:'',version:note.expectedVersion||note.version||1});});
 root.addEventListener('dblclick',event=>{if(event.target.closest('button,a,input,textarea,code,pre,.voice-player'))return;const id=event.target.closest('[data-record]')?.dataset.record;if(id)inline.start(record(id));});
 root.addEventListener('compositionstart',()=>composing=true);root.addEventListener('compositionend',()=>{composing=false;if(pendingRender){pendingRender=false;render();}});
 const ready=(async()=>{pins=await storage.read('desktop-pins-v1')||host.initialPins||{};for(const key of await storage.keys('account-record-edit:')){if(key.endsWith(':media'))continue;const value=await storage.read(key);if(value&&typeof value.text==='string')retainedEdits.set(key.slice('account-record-edit:'.length),{...value,id:key.slice('account-record-edit:'.length)});}if(current())await feed.open();})().catch(onError);
 return {ready,selectTag,prepareClose:inline.prepareClose,refresh:()=>feed.refresh(),focusSearch,saved:(note,receipt)=>{if(note&&receipt?.organization){libraryReceipts.set(note.id,{version:note.version,organization:receipt.organization});if(libraryReceipts.size>50)libraryReceipts.delete(libraryReceipts.keys().next().value);}if(note&&receipt?.scope==='device'){localRecords.set(note.id,note);render();}return feed.refresh();},refreshWork,remove:id=>feed.remove(id),restored:()=>feed.refresh(),snapshot:()=>feed.snapshot(),dispose(){disposed=true;workSerial++;clearTimeout(searchTimer);macSearch?.close(false);feed.dispose();voices.dispose?.();voices.reset?.();inline.reset();menu.dispose();searchRoot.replaceChildren();root.replaceChildren();}};
}
