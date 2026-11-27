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

const photoLimit=6;
const heicPhoto=mime=>/^image\/hei[cf]$/i.test(mime||'');
const photoStateLabel={loading:'Loading photo…',ready:'',failed:'Preview unavailable',unsupported:'Preview unavailable for this format'};
function photoPreview(host,asset,original,size){
 const supported=supportsImagePreview(asset.mime_type)||host.source==='web'&&heicPhoto(asset.mime_type);
 return host.capabilities?.()?.image_previews&&supported?imagePreviewURL(original,size):null;
}
function notePhotos(note){
 const occurrences=new Map();
 return (note.assets||[]).filter(asset=>String(asset.mime_type||'').startsWith('image/')).map(asset=>{
  const occurrence=occurrences.get(asset.id)||0;
  occurrences.set(asset.id,occurrence+1);
  return {asset,key:asset.id+'/'+occurrence};
 });
}

function createPhotoViewer({root,host,current,onInspect,onPreviewReady}){
 const dialog=document.createElement('dialog');
 dialog.className='desktop-photo-viewer';
 dialog.setAttribute('aria-label','Note photos');
 dialog.innerHTML=`
  <header><div role="status"><strong data-photo-name></strong><span data-photo-position></span></div>
   <button type="button" data-photo-close aria-label="Close photos" title="Close photos" autofocus>${icon('close',18)}</button></header>
  <div class="desktop-photo-stage">
   <button type="button" data-photo-prev aria-label="Previous photo" title="Previous photo">${icon('left',20)}</button>
   <div data-photo-frame></div>
   <button type="button" data-photo-next aria-label="Next photo" title="Next photo">${icon('right',20)}</button>
  </div>
  <footer><button type="button" data-photo-inspect>Inspect original note</button></footer>`;
 const frame=dialog.querySelector('[data-photo-frame]'),name=dialog.querySelector('[data-photo-name]'),position=dialog.querySelector('[data-photo-position]');
 const previous=dialog.querySelector('[data-photo-prev]'),next=dialog.querySelector('[data-photo-next]'),close=dialog.querySelector('[data-photo-close]');
 let selection,attempt;
 function render(){
  attempt?.abort();
  const request=attempt=new AbortController();
  const {photos,index}=selection,asset=photos[index].asset,filename=asset.filename||'Original image';
  name.textContent=filename;
  position.textContent=photos.length>1?`${index+1} of ${photos.length}`:'';
  previous.hidden=next.hidden=photos.length===1;
  const original=host.assetURL(asset);
  const preview=photoPreview(host,asset,original,1600);
  const photo=document.createElement('img');
  photo.alt=filename;
  photo.hidden=true;
  const recovery=document.createElement('div');
  recovery.className='desktop-photo-recovery';
  const status=document.createElement('span');
  status.setAttribute('role','status');
  const retry=document.createElement('button');
  retry.type='button';
  retry.textContent='Retry preview';
  retry.hidden=true;
  retry.onclick=()=>{
   if(!current()||!selection)return;
   const hadFocus=document.activeElement===retry;
   render();
   if(hadFocus)close.focus({preventScroll:true});
  };
  const open=document.createElement('a');
  open.textContent=heicPhoto(asset.mime_type)?'Download original':'Open original';
  open.hidden=true;
  open.target='_blank';
  open.rel='noopener noreferrer';
  open.onclick=event=>{if(!current()||request.signal.aborted)event.preventDefault();};
  recovery.append(status,retry,open);
  const active=()=>current()&&!request.signal.aborted&&frame.contains(photo);
  function setState(state){
   frame.dataset.photoState=state;
   status.textContent=photoStateLabel[state];
   recovery.hidden=state==='ready';
   photo.hidden=state!=='ready';
  }
  async function unavailable(){
   if(!active())return;
   setState('failed');
   retry.hidden=false;
   if(host.source!=='web')return;
   try{
    const response=await fetch(new URL(original,location.href),{
     method:'HEAD',credentials:'same-origin',cache:'no-store',mode:'same-origin',redirect:'error',
     signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)]),
    });
    if(!active()||!response.ok)return;
    open.href=original;
    open.hidden=false;
    if(heicPhoto(asset.mime_type)&&globalThis.ImageDecoder?.isTypeSupported&&
      !await ImageDecoder.isTypeSupported(asset.mime_type)&&active())setState('unsupported');
   }catch{/* Keep recovery available if this original cannot currently be verified. */}
  }
  let usingPreview=!!preview;
  photo.onload=()=>{
   if(!active())return;
   setState('ready');
   if(selection.trigger?.dataset.asset===photos[index].key)onPreviewReady?.(selection.trigger);
  };
  photo.onerror=()=>{
   if(!active())return;
   if(usingPreview){usingPreview=false;photo.src=original;return;}
   void unavailable();
  };
  frame.replaceChildren(recovery,photo);
  setState('loading');
  photo.src=preview||original;
 }
 function step(delta){
  if(!current()||!selection||selection.photos.length<2)return;
  selection.index=(selection.index+delta+selection.photos.length)%selection.photos.length;
  render();
 }
 previous.onclick=()=>step(-1);
 next.onclick=()=>step(1);
 close.onclick=()=>dialog.close();
 dialog.querySelector('[data-photo-inspect]').onclick=()=>{
  if(!current()||!selection)return;
  const {note}=selection;
  selection.trigger=null;
  dialog.close();
  onInspect(note);
 };
 dialog.addEventListener('keydown',event=>{
  event.stopPropagation();
  if(event.key==='Escape'){
   event.preventDefault();
   dialog.close();
   return;
  }
  if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
  event.preventDefault();
  step(event.key==='ArrowLeft'?-1:1);
 });
 dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  const trigger=selection?.trigger;
  selection=null;
  attempt?.abort();
  frame.replaceChildren();
  dialog.remove();
  if(current()&&trigger?.isConnected)trigger.focus({preventScroll:true});
 });
 return {open(note,trigger){
  const photos=notePhotos(note),index=photos.findIndex(photo=>photo.key===trigger.dataset.asset);
  if(index<0||dialog.open||!current())return;
  selection={note,photos,index,trigger};
  render();
  root.append(dialog);
  dialog.showModal();
 }};
}

export function createDesktopNotes({root,titleRoot,searchRoot,host,onDiscuss=()=>{},onAskAI=()=>{},onReference=onDiscuss,onOriginal=()=>{},onShare=()=>{},onLibrary=()=>{},onAnnotate=()=>{},onReminder=()=>{},onWork=()=>{},onTagScope=()=>{},onError=()=>{}}){
 const owner=identityKey(workspaceIdentity(host.getIdentity())),identity=()=>identityKey(workspaceIdentity(host.getIdentity()));let disposed=false,composing=false,pendingRender=false,pins={},searchTimer,scopeReturn=null,searchReturn=null,filterSerial=0,workSerial=0,workFlight=false,localRecords=new Map(),work=[];
 const current=()=>!disposed&&identity()===owner;
 searchRoot.innerHTML=`
  <div class="desktop-search-field">
   ${icon('search',16)}<input type="search" aria-label="Search your records" aria-keyshortcuts="Meta+K Control+K" maxlength="500" placeholder="Search notes">
   <button type="button" data-clear-search aria-label="Clear search" title="Clear search" hidden>${icon('close',14)}</button>
  </div>`;
 root.innerHTML=`<section class="desktop-notes-content">
  <div class="desktop-filter-bar">
   <div class="desktop-search-context" hidden><strong role="status">Search results</strong><span></span></div>
   <button type="button" data-ask-note-search hidden>${icon('conversation',15)}Ask AI</button>
  </div>
  <p class="desktop-note-cache" data-note-cache role="status" hidden>On this Mac · cached notes only</p>
  <div data-desktop-feed id="saved-notes" class="record-scroll" role="region" aria-label="Saved notes" tabindex="0">
   <div class="records-list"></div><div data-continuation role="status"></div>
  </div>
 </section>`;
 const heading=titleRoot||document.createElement('div'),panelID='note-filters-'+crypto.randomUUID();
 heading.classList.add('desktop-note-heading');
 heading.innerHTML=`<h1><button type="button" class="desktop-feed-title" data-note-filter-toggle aria-label="Tormie, filter notes" aria-haspopup="dialog" aria-controls="${panelID}" aria-expanded="false"><span class="wordmark">Tormie</span>${icon('down',14)}</button></h1><span class="desktop-filter-status" data-note-filter-status hidden></span>
  <section id="${panelID}" class="desktop-note-filters" role="dialog" aria-label="Filter notes" hidden>
   <button type="button" class="desktop-all-notes" data-all-notes>All notes<span data-all-check aria-hidden="true">${icon('check',14)}</span></button>
   <div class="desktop-note-scope"><span data-note-scope role="status"></span><button data-clear-scope type="button" hidden>Clear tag filter</button></div>
   <p class="desktop-note-order">Newest first · Pinned notes first</p>
   <form class="desktop-date-panel">
    <fieldset><legend>Capture date</legend><label>From<input type="date" name="start"></label><label>Through<input type="date" name="end"></label></fieldset>
    <div><button type="button" data-clear-date>Clear dates</button><button type="submit">Apply</button></div>
    <p data-date-error role="alert" hidden></p>
   </form>
  </section>`;
 if(!titleRoot)root.prepend(heading);
 const scroller=root.querySelector('[data-desktop-feed]'),list=root.querySelector('.records-list'),continuation=root.querySelector('[data-continuation]'),clear=heading.querySelector('[data-clear-scope]'),scopeLabel=heading.querySelector('[data-note-scope]');
 const search=searchRoot.querySelector('input'),searchClear=searchRoot.querySelector('[data-clear-search]');
 const searchContext=root.querySelector('.desktop-search-context');
 const filters=heading.querySelector('.desktop-note-filters'),filterToggle=heading.querySelector('[data-note-filter-toggle]'),filterStatus=heading.querySelector('[data-note-filter-status]');
 const dateForm=filters.querySelector('form'),dateError=dateForm.querySelector('[data-date-error]'),allNotes=filters.querySelector('[data-all-notes]');
 const filterEvents=new AbortController();
 function closeFilters(restoreFocus=false){
  if(filters.hidden)return;
  filters.hidden=true;filterToggle.setAttribute('aria-expanded','false');
  if(restoreFocus&&current())filterToggle.focus({preventScroll:true});
 }
 function positionFilters(){
  if(filters.hidden)return;
  const anchor=filterToggle.getBoundingClientRect(),box=filters.getBoundingClientRect();
  filters.style.left=Math.max(12,Math.min(anchor.left,window.innerWidth-box.width-12))+'px';
  filters.style.top=Math.max(12,Math.min(anchor.bottom+8,window.innerHeight-box.height-12))+'px';
 }
 function openFilterMenu(focusFirst=false){
  if(!current())return;
  dateForm.elements.start.value=dates.start;dateForm.elements.end.value=dates.end;dateError.hidden=true;
  filters.hidden=false;filterToggle.setAttribute('aria-expanded','true');positionFilters();
  if(focusFirst)allNotes.focus({preventScroll:true});
 }
 filterToggle.onclick=event=>filters.hidden?openFilterMenu(event.detail===0):closeFilters();
 heading.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Escape'&&!filters.hidden){event.preventDefault();event.stopPropagation();closeFilters(true);}
  else if(event.target===filterToggle&&event.key==='ArrowDown'){event.preventDefault();openFilterMenu(true);}
 });
 document.addEventListener('click',event=>{if(!heading.contains(event.target))closeFilters();},{signal:filterEvents.signal});
 document.addEventListener('focusin',event=>{if(!heading.contains(event.target))closeFilters();},{signal:filterEvents.signal});
 window.addEventListener('resize',positionFilters,{signal:filterEvents.signal});
 const ask=root.querySelector('[data-ask-note-search]');
 const searchQuery=()=>search.value.trim();
 const localDate=(date,days=0)=>{
  if(!date)return '';
  const [year,month,day]=date.split('-').map(Number),local=new Date(0);
  local.setFullYear(year,month-1,day+days);local.setHours(0,0,0,0);
  return local.toISOString();
 };
 let dates={start:'',end:''};
 function captureRange(){return {from:localDate(dates.start),before:localDate(dates.end,1)};}
 function updateDates(){
  const tag=feed.snapshot().tag;
  let label=[...new Set([dates.start,dates.end].filter(Boolean))].join(' – ');
  if(dates.start&&!dates.end)label='From '+dates.start;
  if(!dates.start&&dates.end)label='Through '+dates.end;
  const active=[tag,label].filter(Boolean).join(' · ');
  filterStatus.textContent=active;filterStatus.title=active;filterStatus.hidden=!active;
  filterToggle.title=active?'Filter notes: '+active:'Filter notes';
  heading.toggleAttribute('data-filtered',!!active);
  allNotes.setAttribute('aria-pressed',String(!active));
  heading.querySelector('[data-all-check]').hidden=!!active;
 }
 function updateSearchContext({query,loading,error,pages}){
  if(!searchContext||!search)return;
  const value=searchQuery(),pending=value!==query;
  const searching=pending||!!value&&loading&&!pages;
  const heading=searchContext.querySelector('strong');
  const label=searching?'Searching notes…':error&&!pages?'Search unavailable':'Search results';
  searchContext.hidden=!value;
  ask.hidden=!value;
  root.querySelector('.desktop-filter-bar').hidden=!value;
  if(heading.textContent!==label)heading.textContent=label;
  const terms=searchContext.querySelector('span');
  if(terms.textContent!==value)terms.textContent=value;
  scroller.toggleAttribute('data-search-pending',pending);
  scroller.setAttribute('aria-busy',String(searching));
 }
 const storage=host.drafts.forIdentity?.(workspaceIdentity(host.getIdentity()))||host.drafts;
 const feed=new DesktopFeed({getIdentity:host.getIdentity,onChange:state=>{render();if(!state.loading)void refreshWork();},async read({query,tag,from,before,cursor,signal,identity}){
  if(host.readNotes)return host.readNotes({query,tag,from,before,cursor,signal,identity});
  const params=new URLSearchParams({limit:'50'});
  if(query){params.set('q',query);params.set('match','keywords');}
  if(from)params.set('captured_from',from);
  if(before)params.set('captured_before',before);
  if(tag)params.set('tag',tag);
  if(cursor)params.set('cursor',cursor);
  const deadline=new AbortController();
  const timer=setTimeout(()=>deadline.abort(),20_000);
  try{return await host.request('/records?'+params,{signal:AbortSignal.any([signal,deadline.signal]),identity});}
  catch(error){if(!signal.aborted&&deadline.signal.aborted)throw Error('Notes did not load in time.');throw error;}
  finally{clearTimeout(timer);}
 }});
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
 const thumbnailRecovery=new Map();
 const retryThumbnails=()=>thumbnailRecovery.clear();
 window.addEventListener('online',retryThumbnails);
 const photoViewer=createPhotoViewer({root,host,current,onInspect:note=>onOriginal(source(note)),onPreviewReady:tile=>{
  if(!tile?.isConnected||tile.dataset.photoState!=='failed')return;
  const photo=tile.querySelector('img'),source=photo.dataset.photoSrc;
  thumbnailRecovery.delete(source);
  tile.dataset.photoState='loading';
  tile.removeAttribute('aria-describedby');
  photo.hidden=false;
  photo.removeAttribute('src');
  photo.src=source;
 }});
 function readingMediaMarkup(note){
  const photos=notePhotos(note);
  if(!photos.length)return mediaMarkup(note);
  const visibleCount=Math.min(photoLimit,photos.length);
  const columns=visibleCount===1?1:visibleCount===2||visibleCount===4?2:3;
  const tiles=photos.slice(0,photoLimit).map(({asset,key},index)=>{
   const original=host.assetURL(asset),filename=asset.filename||'Original image';
   const preview=photoPreview(host,asset,original,columns===1?960:480);
   const source=preview||original,recovery=thumbnailRecovery.get(source);
   const responsive=preview&&columns===1&&!recovery?.src
    ?`srcset="${esc(imagePreviewURL(original,480))} 480w, ${esc(preview)} 960w" sizes="(max-width: 540px) 80vw, 460px"`:'';
   const remaining=index===visibleCount-1?photos.length-visibleCount:0;
   const label=remaining?`Open photo ${index+1} of ${photos.length}, ${remaining} more photos`
    :photos.length===1?`Open photo: ${filename}`:`Open photo ${index+1} of ${photos.length}: ${filename}`;
   const state=recovery?.unavailable?'failed':recovery?.ready?'ready':'loading',failureID='photo-unavailable-'+note.id+'-'+index;
   return `<button type="button" class="desktop-photo-tile" data-asset="${esc(key)}" data-note-photo data-photo-state="${state}" aria-haspopup="dialog" aria-label="${esc(label)}" ${recovery?.unavailable?`aria-describedby="${failureID}"`:''}>
    <span class="desktop-photo-placeholder">${icon('image',20)}<span class="desktop-photo-error" id="${failureID}">
      <strong>Preview unavailable</strong><span class="desktop-photo-filename" title="${esc(filename)}">${esc(filename)}</span>
    </span></span>
    <img loading="lazy" decoding="async" src="${esc(recovery?.src||source)}" ${responsive} data-photo-src="${esc(source)}" ${recovery?.unavailable?"hidden":""} ${preview?`data-original-src="${esc(original)}"`:''} alt="${esc(filename)}">
    ${remaining?`<span class="desktop-photo-more" aria-hidden="true">+${remaining}</span>`:''}
   </button>`;
  }).join('');
  return `<div class="desktop-note-photos" data-photo-columns="${columns}" role="group" aria-label="${photos.length===1?'Note photo':photos.length+' note photos'}">${tiles}</div>`+
   mediaMarkup({...note,assets:note.assets.filter(asset=>!String(asset.mime_type||'').startsWith('image/'))});
 }
 list.addEventListener('error',event=>{
  const photo=event.target;
  if(!current()||!photo.matches?.('.desktop-photo-tile img'))return;
  // Keep a failed source stable when the feed reconciles after polling.
  const source=photo.dataset.photoSrc,original=photo.dataset.originalSrc;
  const canFallback=original&&photo.getAttribute('src')!==original;
  if(thumbnailRecovery.size>=256&&!thumbnailRecovery.has(source)){
   thumbnailRecovery.delete(thumbnailRecovery.keys().next().value);
  }
  thumbnailRecovery.set(source,{src:original||source,unavailable:!canFallback});
  if(canFallback){
   photo.removeAttribute('srcset');
   photo.removeAttribute('sizes');
   photo.src=original;
  }else{
   photo.hidden=true;
   const tile=photo.closest('[data-note-photo]');
   tile.dataset.photoState='failed';
   tile.setAttribute('aria-describedby',tile.querySelector('.desktop-photo-error').id);
  }
 },true);
 list.addEventListener('load',event=>{
  const photo=event.target,tile=photo.closest?.('[data-note-photo]');
  if(!tile||!current())return;
  const source=photo.dataset.photoSrc,previous=thumbnailRecovery.get(source);
  if(thumbnailRecovery.size>=256&&!previous)thumbnailRecovery.delete(thumbnailRecovery.keys().next().value);
  thumbnailRecovery.set(source,{...previous,ready:true,unavailable:false});
  tile.dataset.photoState='ready';
  tile.removeAttribute('aria-describedby');
 },true);
 list.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-note-photo]');
  if(!trigger||!current())return;
  const note=record(trigger.closest('[data-record]')?.dataset.record);
  if(note){
   event.stopPropagation();
   photoViewer.open(note,trigger);
  }
 });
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
  inline.beforeRender();const records=[...(!state.query&&!state.tag&&!state.from&&!state.before?[...localRecords.values()]:[]),...state.records].sort((a,b)=>Number(!!pins[b.id])-Number(!!pins[a.id]));
  const emptyTag=state.tag&&!state.query?'No notes are tagged '+state.tag+'.':null;
  const recoveries=new Map([...retainedEdits,...inline.recoveries().map(note=>[note.id,note])]);
  const emptyMarkup=state.loading||state.error?'':state.query.trim()
   ?`<div class="no-records"><p role="status">No notes match “${esc(state.query.trim())}”.</p><p>Try another word or clear your search.</p><button type="button" data-empty-clear aria-label="Clear this search">Clear search</button></div>`
   :'<p class="no-records">'+esc(emptyTag||(state.tag||state.query||state.from||state.before?'No matching notes.':'A place for your first note.'))+'</p>';
  const recoveryMarkup=[...recoveries.values()].filter(note=>!records.some(r=>r.id===note.id)).map(note=>`<article class="record-card desktop-edit-recovery" data-edit-recovery="${esc(note.id)}"><p>Original outside this view or unavailable · edit kept.</p>${inline.isEditing(note.id)?inline.markup(note.id):'<pre>'+esc(note.text)+'</pre><button type="button" data-resume-edit="'+esc(note.id)+'">Resume edit</button>'}<button type="button" data-download-edit="${esc(note.id)}">Download edit</button></article>`).join('');
  reconcileVoiceDOM(list,records.map(note=>desktopCard({id:note.id,label:'Note from '+desktopTimestamp(note.captured_at||note.created_at),classes:inline.isEditing(note.id)?'is-editing':'',timestamp:note.captured_at||note.created_at,stampLabel:desktopTimestamp(note.captured_at||note.created_at),stampTitle:'Version '+note.version,badges:(pins[note.id]?'<span class="record-pinned">Pinned</span>':'')+(note.pendingSync?'<span class="record-sync">Saved on this Mac · syncing</span>':'')+placeMarkup(note),actions:`${desktopInsightButton(note.id)}${desktopShareButton(note.id)}<button type="button" class="icon-button" data-desktop-menu="${esc(note.id)}" data-card-menu="${esc(note.id)}" aria-label="Note actions" title="Note actions">${icon('more',16)}</button>`,content:inline.isEditing(note.id)?inline.markup(note.id)+`<div class="record-media desktop-edit-originals" aria-label="Saved attachments">${mediaMarkup(note,true)}</div>`:`<div class="record-body note-markdown">${derivedRecordBody(note)?'<small>Derived transcript</small>':''}${desktopMarkdown(note.text,{id:note.id,tags:note.tags||[]})}${voiceRecordMarkup(note)}<div class="record-media">${readingMediaMarkup(note)}</div></div>${libraryMarkup(note)}${workMarkup(note)}`})).join('')||emptyMarkup);
  if(recoveryMarkup)list.insertAdjacentHTML('beforeend',recoveryMarkup);
  voices.sync(list,state.records);inline.attach();
  const next=id?list.querySelector('[data-record="'+CSS.escape(id)+'"]'):null;if(next)scroller.scrollTop+=next.getBoundingClientRect().top-scroller.getBoundingClientRect().top-offset;else scroller.scrollTop=top;
  updateSearchContext(state);
  const clearEmpty=list.querySelector('[data-empty-clear]');if(clearEmpty)clearEmpty.onclick=clearSearch;
  let tagLabel=state.tag;
  if(state.tag){
   tagLabel='Notes tagged '+state.tag;
   if(Number.isSafeInteger(state.total)){
    tagLabel+=' · '+state.total.toLocaleString()+(state.query?' matching':'')+(state.total===1?' note':' notes');
   }
  }
  scopeLabel.textContent=tagLabel||'';
  clear.hidden=!state.tag;
  root.querySelector('[data-note-cache]').hidden=!state.cached;
  updateDates();
  positionFilters();
  continuation.replaceChildren();if(state.loading)continuation.textContent='Loading notes…';else if(state.error){continuation.append(document.createTextNode(state.error+' '));const retry=document.createElement('button');retry.textContent='Try again';retry.onclick=()=>state.failedAppend?feed.next({retry:true}):feed.refresh();continuation.append(retry);}
 }
 function autoPage(){if(!current()||root.hidden)return;if(scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<Math.max(600,scroller.clientHeight))void feed.next();}
 scroller.addEventListener('scroll',()=>{autoPage();void refreshWork();},{passive:true});
 async function openFilters(tag=feed.snapshot().tag){
  const previous=feed.snapshot(),query=searchQuery(),range=captureRange();
  if(query&&!previous.query)searchReturn={tag:previous.tag,from:previous.from||'',before:previous.before||'',top:scroller.scrollTop,count:previous.records.length};
  const restore=!query&&searchReturn?.tag===tag&&searchReturn.from===range.from&&searchReturn.before===range.before ? searchReturn : null;
  if(!query)searchReturn=null;
  const serial=++filterSerial;
  await feed.open({query,tag,...range},restore?.count);
  if(serial===filterSerial)scroller.scrollTop=restore?.top||0;
 }
 search.oninput=event=>{
  clearTimeout(searchTimer);searchClear.hidden=!search.value;
  updateSearchContext(feed.snapshot());
  if(!event.isComposing)searchTimer=setTimeout(()=>{
   if(searchQuery()!==feed.snapshot().query)void openFilters();
  },180);
 };
 search.oncompositionend=()=>search.oninput({isComposing:false});
 function clearSearch(){
  clearTimeout(searchTimer);
  search.value='';searchClear.hidden=true;search.focus({preventScroll:true});
  void openFilters();
 }
 searchClear.onclick=clearSearch;
 search.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Enter'){
   event.preventDefault();clearTimeout(searchTimer);
   if(searchQuery()!==feed.snapshot().query)void openFilters();
  }
  if(event.key==='Escape'&&search.value){
   event.preventDefault();event.stopPropagation();clearSearch();
  }
 });
 const focusSearch=()=>search.focus({preventScroll:true});
 function applyDates(start,end){
  if(start&&end&&start>end){dateError.textContent='Choose an end date on or after the start date.';dateError.hidden=false;dateForm.elements.end.focus();positionFilters();return;}
  closeFilters(true);
  if(dates.start===start&&dates.end===end)return;
  clearTimeout(searchTimer);dates={start,end};updateDates();void openFilters();
 }
 dateForm.onsubmit=event=>{
  event.preventDefault();applyDates(dateForm.elements.start.value,dateForm.elements.end.value);
 };
 dateForm.querySelector('[data-clear-date]').onclick=()=>applyDates('','');
 allNotes.onclick=()=>{
  closeFilters(true);
  if(!dates.start&&!dates.end&&!feed.snapshot().tag)return;
  clearTimeout(searchTimer);dates={start:'',end:''};scopeReturn=null;updateDates();onTagScope(null);void openFilters('');
 };
 ask.onclick=()=>{const query=searchQuery();if(query)onAskAI(query);};
 const selectTag=async tag=>{
  if(!current())return;
  clearTimeout(searchTimer);
  if(!feed.snapshot().tag)scopeReturn={query:searchQuery(),top:scroller.scrollTop};
  onTagScope(tag);
  await openFilters(tag);
 };
 clear.onclick=async()=>{
  const prior=scopeReturn;
  scopeReturn=null;
  clearTimeout(searchTimer);
  if(document.activeElement===clear)focusSearch();
  onTagScope(null);
  const serial=filterSerial+1;
  await openFilters('');
  if(filterSerial===serial&&searchQuery()===prior?.query)scroller.scrollTop=prior.top;
 };
 const click=event=>{const button=event.target.closest('[data-desktop-work],[data-desktop-library-note],[data-desktop-share],[data-desktop-menu],[data-desktop-discuss],[data-desktop-original],[data-record-tag]');if(!button||!current())return;event.preventDefault();event.stopPropagation();if(button.dataset.desktopWork){const selected=work.find(item=>item.run_id===button.dataset.desktopWork);if(selected){const note=record(selected.record_id),ref=note?.version===selected.version?source(note):null;onWork(structuredClone(selected),ref&&(!selected.coordinate||selected.coordinate===ref.coordinate)?ref:null);}return;}if(button.dataset.recordTag){void selectTag(button.dataset.recordTag);return;}const note=record(button.dataset.desktopShare||button.dataset.desktopMenu||button.dataset.desktopDiscuss||button.dataset.desktopOriginal||button.dataset.desktopLibraryNote);if(!note)return;if(button.hasAttribute('data-desktop-share'))return onShare(note);if(button.hasAttribute('data-desktop-library-note'))return onLibrary(note);if(button.hasAttribute('data-desktop-menu'))menu.open({anchor:button,record:{...note,pinned:!!pins[note.id],discussionEntry:true,legacyReference:host.capabilities?.()?.focused_card_discussions===true,canOpenLibrary:!note.pendingSync&&host.capabilities?.()?.shared_library===true,canDeleteFromAccount:host.capabilities()?.record_trash===true}});else if(button.hasAttribute('data-desktop-discuss'))onDiscuss(source(note));else onOriginal(source(note));};
 root.addEventListener('click',click);
 root.addEventListener('click',event=>{
  const button=event.target.closest('[data-remove-saved-image]');
  if(button&&current())inline.removeSavedImage(button.closest('[data-record]').dataset.record,button.dataset.removeSavedImage);
 });
 root.addEventListener('click',async event=>{const button=event.target.closest('[data-resume-edit],[data-download-edit]');if(!button||!current())return;const id=button.dataset.resumeEdit||button.dataset.downloadEdit,note=inline.recoveries().find(note=>note.id===id)||retainedEdits.get(id);if(!note)return;if(button.hasAttribute('data-download-edit'))return host.exportFile({blob:new Blob([note.text],{type:'text/plain;charset=utf-8'}),filename:'tormie-unsent-edit.txt',isCurrent:current});if(inline.isEditing(id))return inline.resume(id);try{const result=await host.request('/records/'+id);if(!current())return;if(result.record?.id===id)recoveredRecords.set(id,result.record);}catch{/* A missing original never discards or rebases the edit. */}if(current())void inline.start(recoveredRecords.get(id)||{id,text:'',version:note.expectedVersion||note.version||1});});
 root.addEventListener('dblclick',event=>{if(event.target.closest('button,a,input,textarea,code,pre,.voice-player'))return;const id=event.target.closest('[data-record]')?.dataset.record;if(id)inline.start(record(id));});
 root.addEventListener('compositionstart',()=>composing=true);root.addEventListener('compositionend',()=>{composing=false;if(pendingRender){pendingRender=false;render();}});
 const ready=(async()=>{pins=await storage.read('desktop-pins-v1')||host.initialPins||{};for(const key of await storage.keys('account-record-edit:')){if(key.endsWith(':media'))continue;const value=await storage.read(key);if(value&&typeof value.text==='string')retainedEdits.set(key.slice('account-record-edit:'.length),{...value,id:key.slice('account-record-edit:'.length)});}if(current())await feed.open();})().catch(onError);
 return {ready,selectTag,closeFilters,prepareClose:inline.prepareClose,refresh:options=>feed.refresh(options),focusSearch,saved:(note,receipt)=>{if(note&&receipt?.organization){libraryReceipts.set(note.id,{version:note.version,organization:receipt.organization});if(libraryReceipts.size>50)libraryReceipts.delete(libraryReceipts.keys().next().value);}if(note&&receipt?.scope==='device'){localRecords.set(note.id,note);render();}return feed.refresh();},refreshWork,remove:id=>feed.remove(id),restored:()=>feed.refresh(),snapshot:()=>feed.snapshot(),dispose(){closeFilters();disposed=true;filterEvents.abort();workSerial++;clearTimeout(searchTimer);window.removeEventListener('online',retryThumbnails);feed.dispose();voices.dispose?.();voices.reset?.();inline.reset();menu.dispose();searchRoot.replaceChildren();heading.replaceChildren();root.replaceChildren();}};
}
