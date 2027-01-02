import {desktopTimestamp} from './desktop-view.mjs';
import {coarsePointer,presentation} from './interface-language.mjs';
import {compareRecordOrder} from './record-order.mjs';
import {noteLocation} from './note-location.mjs';
import {imagePreviewURL,supportsImagePreview} from './api.mjs';
import {writingAnchor} from './writing-editor.mjs';
import {derivedRecordBody,noteCopyLength,readableNoteText,spokenParagraphs} from './record-text-layer.mjs';
import {DesktopFeed,desktopScopeKey,isUnfilteredDesktopScope} from './desktop-feed.mjs';
import {desktopCard,desktopMarkdown,desktopInsightButton,desktopShareButton,standaloneNoteURL,desktopNoteLink} from './desktop-view.mjs';
import {createCardMenu} from './desktop-card-menu.mjs';
import {createInlineCardEditor} from './desktop-inline-editor.mjs';
import {createVoiceRecords,voiceRecordMarkup,reconcileVoiceDOM,reconcileVoiceNode} from './voice-player.mjs';
import {icon} from './desktop-icons.mjs';
import {agentPortrait} from './agent-identity.mjs';
import {organizationLabel} from './library-status.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {noteFilterTerms,searchSnippet,searchResultTitle,searchHitExcerpt} from './note-filter-terms.mjs';
import {isInternalSourceTag} from './record-tags.mjs';
export const escapeDesktop=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=escapeDesktop;
function snippetHTML(text,query,currentOffset=-1){
 const terms=noteFilterTerms(query).filter(Boolean).sort((a,b)=>b.length-a.length);
 const raw=String(text||'');
 if(!terms.length)return esc(raw);
 const pattern=new RegExp(terms.map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'giu');
 const matches=[...raw.matchAll(pattern)].filter(match=>match[0].length);
 let active=-1;
 if(matches.length&&currentOffset>=0){
  let best=Infinity;
  matches.forEach((match,index)=>{const distance=Math.abs(match.index-currentOffset);if(distance<best){best=distance;active=index;}});
 }
 let markup='',offset=0;
 matches.forEach((match,index)=>{
  const current=index===active;
  markup+=esc(raw.slice(offset,match.index))+(current?'<mark class="search-hit search-hit-current" aria-current="true">':'<mark class="search-hit">')+esc(match[0])+'</mark>';
  offset=match.index+match[0].length;
 });
 return markup+esc(raw.slice(offset));
}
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
const photoStateLabel={loading:'notes.loadingPhoto',ready:'',failed:'notes.previewUnavailable',unsupported:'notes.previewUnavailableFormat'};
const noteWorkStates=new Map([
 ['pending',{label:'notes.workQueued',icon:'clock'}],
 ['running',{label:'notes.workRunning'}],
 ['waiting_for_agent',{label:'notes.workWaiting',icon:'clock'}],
 ['awaiting_approval',{label:'notes.workApproval',icon:'warning',attention:true}],
 ['failed',{label:'notes.workFailed',icon:'warning',attention:true}],
 ['uncertain',{label:'notes.workUncertain',icon:'warning',attention:true}],
 ['cancelled',{label:'notes.workCancelled',icon:'stop'}],
 ['complete',{label:'notes.workComplete'}],
]);
// The service derives a WebP preview for HEIC too, so every host that offers
// image previews can show one. Reading a multi-megabyte original for a list
// thumbnail both stalls the feed and fails to decode outside WebKit.
function photoPreview(host,asset,original,size){
 const supported=supportsImagePreview(asset.mime_type)||heicPhoto(asset.mime_type);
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

function createPhotoViewer({root,host,current,onInspect,onPreviewReady,t}){
 const dialog=document.createElement('dialog');
 dialog.className='desktop-photo-viewer';
 dialog.setAttribute('aria-label',t('notes.notePhotos'));
 dialog.innerHTML=`
  <header>
   <div class="sr-only" role="status"><span data-photo-name></span> <span data-photo-position></span></div>
   <div class="desktop-photo-pager" aria-hidden="true"></div>
   <div class="desktop-photo-tools">
    <button type="button" data-photo-inspect aria-label="${esc(t('notes.inspectOriginal'))}" title="${esc(t('notes.inspectOriginal'))}">${icon('records',18)}</button>
    <button type="button" data-photo-close aria-label="${esc(t('notes.closePhotos'))}" title="${esc(t('notes.closePhotos'))}" autofocus>${icon('close',18)}</button>
   </div>
  </header>
  <div class="desktop-photo-stage">
   <button type="button" data-photo-prev aria-label="${esc(t('notes.previousPhoto'))}" title="${esc(t('notes.previousPhoto'))}">${icon('left',20)}</button>
   <div data-photo-frame></div>
   <button type="button" data-photo-next aria-label="${esc(t('notes.nextPhoto'))}" title="${esc(t('notes.nextPhoto'))}">${icon('right',20)}</button>
  </div>`;
 const frame=dialog.querySelector('[data-photo-frame]'),name=dialog.querySelector('[data-photo-name]'),position=dialog.querySelector('[data-photo-position]');
 const pager=dialog.querySelector('.desktop-photo-pager');
 const previous=dialog.querySelector('[data-photo-prev]'),next=dialog.querySelector('[data-photo-next]'),close=dialog.querySelector('[data-photo-close]');
 let selection,attempt;
 function render(){
  attempt?.abort();
  const request=attempt=new AbortController();
  const {photos,index}=selection,asset=photos[index].asset,filename=asset.filename||t('notes.originalImage');
  name.textContent=filename;
  position.textContent=photos.length>1?t('notes.photoPosition',{index:index+1,total:photos.length}):'';
  previous.hidden=next.hidden=photos.length===1;
  pager.replaceChildren();
  if(photos.length>1){
   for(let offset=0;offset<photos.length;offset++){
    const segment=document.createElement('span');
    segment.toggleAttribute('data-current',offset===index);
    pager.append(segment);
   }
  }
  const original=host.assetURL(asset,selection.note);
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
  retry.textContent=t('notes.retryPreview');
  retry.hidden=true;
  retry.onclick=()=>{
   if(!current()||!selection)return;
   const hadFocus=document.activeElement===retry;
   render();
   if(hadFocus)close.focus({preventScroll:true});
  };
  const open=document.createElement('a');
  open.textContent=t(heicPhoto(asset.mime_type)?'notes.downloadOriginal':'notes.openOriginal');
  open.hidden=true;
  open.target='_blank';
  open.rel='noopener noreferrer';
  open.onclick=event=>{if(!current()||request.signal.aborted)event.preventDefault();};
  recovery.append(status,retry,open);
  const active=()=>current()&&!request.signal.aborted&&frame.contains(photo);
  function setState(state){
   frame.dataset.photoState=state;
   status.textContent=photoStateLabel[state]?t(photoStateLabel[state]):'';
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

export function createDesktopNotes({root,titleRoot,searchRoot,scrollPort,getDraftRoot=()=>null,host,onDiscuss=()=>{},onAskAI=()=>{},onReference=onDiscuss,onOriginal=()=>{},onDismissSearch=()=>false,onRelated=()=>{},onShare=()=>{},onLibrary=()=>{},onEditPlaces=()=>{},onAnnotate=()=>{},onReminder=()=>{},onWork=()=>{},onMonthChange=()=>{},onTagScope=()=>{},onSearchActive=()=>{},onError=()=>{}}){
 let {t}=presentation(host.getIdentity());
 const voicePreviews = new Map();
 function rememberVoicePreview(id,text){
  if(!text)return;
  voicePreviews.set(id,text);
  if(voicePreviews.size>50)voicePreviews.delete(voicePreviews.keys().next().value);
 }
 const owner=identityKey(workspaceIdentity(host.getIdentity())),identity=()=>identityKey(workspaceIdentity(host.getIdentity()));let disposed=false,composing=false,pendingRender=false,pins={},searchTimer,localRecords=new Map(),work=[];
 let workSerial=0,workFlight=false,workRefreshQueued=false,workRange='';
 const current=()=>!disposed&&identity()===owner;
 const mac=host.source==='macos';
 const agentMark='<svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true" fill="none"><circle cx="8.2" cy="11.4" r="5.8" stroke="currentColor" stroke-width="1.6"/><path d="M12.4 15.5 16 19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path fill="currentColor" d="M14 0q.7 5 5.8 5.6Q14.7 6 14 11q-.5-5-5.7-5.4Q13.5 5 14 0Z"/></svg>';
 const askShortcut=mac||/Mac|iPhone|iPad/.test(navigator.platform)?'⌘↩':'Ctrl ↵';
 const touch=coarsePointer();
 searchRoot.innerHTML=`
  <div class="desktop-search-field">
   ${icon('search',16)}<input type="search" aria-label="Search Notes" aria-keyshortcuts="${mac?'Meta+K Meta+F Control+K':'Meta+K Control+K'}" maxlength="500" placeholder="${mac||touch?'Search':'⌘K'}" title="Search Notes${touch?'':mac?' (⌘K or ⌘F)':' (⌘K)'}">
   ${mac&&!touch&&!host.nativeShortcuts?'<kbd class="notes-search-key" aria-hidden="true">⌘K</kbd>':''}
   <button type="button" data-clear-search aria-label="Clear search" title="Clear search" hidden>${icon('close',14)}</button>
   <div class="notes-ask-actions" hidden>
    <button type="button" data-ask-note-search aria-keyshortcuts="Meta+Enter Control+Enter">
     ${agentMark}<span></span><kbd aria-hidden="true">${askShortcut}</kbd>
    </button>
    <button type="button" data-ask-options popovertarget="notes-ask-options">${icon('down',13)}</button>
   </div>
  </div>
  <div popover="auto" id="notes-ask-options">
   <button type="button" data-ask-related>${agentMark}<span></span></button>
   <button type="button" data-ask-matches>${icon('search',17)}<span></span></button>
  </div>`;
 root.innerHTML=`<section class="desktop-notes-content">
  <div class="desktop-filter-bar">
   <div class="desktop-search-context" hidden>
    <strong role="status"></strong>
    <div class="search-refine" role="group" aria-label="${esc(t('notes.refineLabel'))}">
     <button type="button" data-search-media="" aria-pressed="true">${esc(t('notes.refineAll'))}</button>
     <button type="button" data-search-media="audio" aria-pressed="false">${esc(t('notes.refineAudio'))}</button>
     <button type="button" data-search-media="image" aria-pressed="false">${esc(t('notes.refineImage'))}</button>
    </div>
    <div class="notes-result-keys" aria-hidden="true" hidden>
     <kbd><span class="result-selected">↑</span>↓</kbd><span data-interface="mention.navigate"></span>
     <kbd class="result-selected">↵</kbd><span class="result-selected" data-interface="settings.open"></span>
     <kbd>Esc</kbd><span data-interface="library.back"></span>
    </div>
   </div>
  </div>
  <p class="desktop-note-cache" data-note-cache role="status" hidden>${esc(t(host.source==='web'?'notes.cacheWeb':'notes.cacheMac'))}</p>
  <div class="desktop-note-scope desktop-save-context"><span data-note-saved-status role="status" hidden></span><button data-view-new-note class="text-button" type="button" hidden>View note</button></div>
  ${host.source==='macos'&&host.syncNotes?'<div class="mac-notes-scroll-frame">':''}
  <div class="record-scroll">
   ${host.nativeShortcuts?'<div data-mac-notes-guide></div>':''}
   <div class="records-list" data-note-card-list></div><div class="notes-search-skeleton" aria-hidden="true"><div class="search-skeleton-card"><i></i><i></i><i></i><i></i></div><div class="search-skeleton-card"><i></i><i></i><i></i><i></i></div><div class="search-skeleton-card"><i></i><i></i><i></i><i></i></div></div><div data-continuation role="status"></div>
  </div>
  ${host.source==='macos'&&host.syncNotes?'</div>':''}
 </section>`;
 const heading=titleRoot||document.createElement('div'),panelID='note-filters-'+crypto.randomUUID();
 heading.classList.add('desktop-note-heading');
 heading.innerHTML=`<h1><button type="button" class="desktop-feed-title" data-note-filter-toggle aria-label="Notes, filter notes" aria-haspopup="dialog" aria-controls="${panelID}" aria-describedby="${panelID}-scope" aria-expanded="false"><span class="wordmark">Notes</span>${icon('down',14)}</button></h1>
  <button type="button" class="desktop-note-sync" data-note-sync aria-label="Sync notes" title="Sync notes">${icon('refresh',16)}</button>
  <span class="desktop-filter-status" data-note-filter-status hidden></span>
  <span id="${panelID}-scope" hidden></span>
  <section id="${panelID}" class="desktop-note-filters" popover="manual" role="dialog" aria-label="Filter notes" hidden>
   <button type="button" class="desktop-all-notes" data-all-notes>All notes<span data-all-check aria-hidden="true">${icon('check',14)}</span></button>
   <div class="desktop-note-scope"><span data-note-scope role="status"></span><button data-clear-scope type="button" hidden>Clear tag filter</button></div>
   <label class="desktop-note-order">Sort<select aria-label="Note order"><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label><p class="desktop-note-order-hint">Pinned notes first</p>
   <label class="desktop-reply-setting">Show Agent replies<input type="checkbox" data-note-replies disabled></label>
   <form class="desktop-date-panel">
    <fieldset><legend>Capture date</legend><label>From<input type="date" name="start"></label><label>Through<input type="date" name="end"></label></fieldset>
    <div><button type="button" data-clear-date>Clear dates</button><button type="submit">Apply</button></div>
    <p data-date-error role="alert" hidden></p>
   </form>
  </section>`;
 if(!titleRoot)root.prepend(heading);
 const feedRegion=scrollPort||root.querySelector('.record-scroll');
 feedRegion.id='saved-notes';
 feedRegion.dataset.desktopFeed='';
 feedRegion.setAttribute('role','region');
 feedRegion.setAttribute('aria-label',t('notes.savedNotes'));
 feedRegion.tabIndex=0;
 const scroller=feedRegion,list=root.querySelector('.records-list'),continuation=root.querySelector('[data-continuation]'),clear=heading.querySelector('[data-clear-scope]'),scopeLabel=heading.querySelector('[data-note-scope]');
continuation.addEventListener('click',event=>{const more=event.target.closest('[data-search-more]');if(!more||!current()||more.disabled)return;more.disabled=true;void feed.next();});
 const search=searchRoot.querySelector('input'),searchClear=searchRoot.querySelector('[data-clear-search]');
 let searchOpener;
 searchRoot.querySelector('.desktop-search-field').onclick=event=>{if(!event.target.closest('button'))search.focus({preventScroll:true});};
 searchRoot.addEventListener('pointerdown',()=>rememberSearchOpener(document.activeElement));
 search.addEventListener('focus',event=>rememberSearchOpener(event.relatedTarget));
 const searchContext=root.querySelector('.desktop-search-context');
 const filters=heading.querySelector('.desktop-note-filters'),filterToggle=heading.querySelector('[data-note-filter-toggle]'),filterStatus=heading.querySelector('[data-note-filter-status]');
 const filterDescription=heading.querySelector('#'+panelID+'-scope');
 const order=filters.querySelector('select');
 const replies=filters.querySelector('[data-note-replies]');
 const replyKey='desktop-note-replies-v1';
 // Preserve keyboard focus while the device confirms the preference.
 replies.onclick=event=>{if(replies.getAttribute('aria-disabled')==='true')event.preventDefault();};
 replies.onchange=async()=>{
  if(!current())return;
  replies.setAttribute('aria-disabled','true');
  render();
  try{await storage.save(replyKey,{show:replies.checked});}
  catch{
   if(current()){
    replies.checked=!replies.checked;
    render();
    onError(Error(t('notes.replyPrefFailed')));
   }
  }finally{if(current())replies.removeAttribute('aria-disabled');}
 };
 function filterButton(kind,symbol,onClear){
  const button=document.createElement('button');
  button.type='button';
  button.className='desktop-filter-chip';
  button.setAttribute('data-clear-active-'+kind,'');
  button.innerHTML=`<span class="filter-symbol" aria-hidden="true">${symbol}</span><span data-filter-${kind}></span><span class="filter-remove" aria-hidden="true">${icon('close',14)}</span>`;
  const text=button.querySelector('[data-filter-'+kind+']'),mark=button.querySelector('.filter-symbol');
  button.onclick=()=>{
   closeFilters();
   filterToggle.focus({preventScroll:true});
   onClear();
  };
  filterStatus.append(button);
  return (value,action)=>{
   button.hidden=!value;
   if(kind==='tag'&&mark.textContent!==value.slice(0,1))mark.textContent=value.slice(0,1);
   const label=kind==='tag'?value.slice(1):value;
   if(text.textContent!==label)text.textContent=label;
   button.title=action;
   button.setAttribute('aria-label',button.title);
  };
 }
 const showTag=filterButton('tag','',()=>selectTag(null));
 const showDate=filterButton('date',icon('calendar',14),()=>applyDates('',''));
 const showOrder=filterButton('order',icon('upArrow',14),()=>applyOrder('newest'));
 const dateForm=filters.querySelector('form'),dateError=dateForm.querySelector('[data-date-error]'),allNotes=filters.querySelector('[data-all-notes]');
 const filterEvents=new AbortController();
 function closeFilters(restoreFocus=false){
  if(filters.hidden)return;
  if(filters.matches(':popover-open'))filters.hidePopover();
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
  filters.hidden=false;filters.showPopover();filterToggle.setAttribute('aria-expanded','true');positionFilters();
  if(focusFirst)allNotes.focus({preventScroll:true});
 }
 filterToggle.onclick=()=>filters.hidden?openFilterMenu(true):closeFilters(true);
 heading.querySelector('[data-note-sync]').onclick=()=>closeFilters();
 heading.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Escape'&&!filters.hidden){event.preventDefault();event.stopPropagation();closeFilters(true);}
  else if(event.target===filterToggle&&event.key==='ArrowDown'){event.preventDefault();openFilterMenu(true);}
 });
 document.addEventListener('click',event=>{if(!heading.contains(event.target))closeFilters();},{capture:true,signal:filterEvents.signal});
 const sidebar=root.closest('.common-desktop-root')?.querySelector('.sidebar');
 document.addEventListener('pointerover',event=>{if(sidebar?.contains(event.target))closeFilters();},{signal:filterEvents.signal});
 document.addEventListener('focusin',event=>{if(!heading.contains(event.target))closeFilters();},{signal:filterEvents.signal});
 window.addEventListener('resize',positionFilters,{signal:filterEvents.signal});
 const askActions=searchRoot.querySelector('.notes-ask-actions'),ask=searchRoot.querySelector('[data-ask-note-search]');
 const optionsButton=searchRoot.querySelector('[data-ask-options]'),askMenu=searchRoot.querySelector('#notes-ask-options');
 const askRelated=askMenu.querySelector('[data-ask-related]'),askMatches=askMenu.querySelector('[data-ask-matches]');
 function updateAskLabels(){
  const agent=ask.dataset.agent==='true',label=t(agent?'notes.askAgent':'notes.askAI');
  ask.querySelector('span').textContent=label;
  ask.setAttribute('aria-label',label);
  ask.title=(agent?t('notes.agentHint'):t('notes.matchesOnly'))+' ('+askShortcut+')';
  optionsButton.title=t('notes.inquiry')+' · '+t('nav.more');
  optionsButton.setAttribute('aria-label',optionsButton.title);
  askRelated.querySelector('span').textContent=t('notes.agentHint');
  askMatches.querySelector('span').textContent=t('notes.matchesOnly');
 }
 optionsButton.onclick=()=>{
  const rect=searchRoot.getBoundingClientRect();
  askMenu.style.top=rect.bottom+6+'px';
  askMenu.style.right=Math.max(8,document.documentElement.clientWidth-rect.right)+'px';
 };
 const guide=root.querySelector('[data-mac-notes-guide]');
 let searchQuery='',searchComposing=false,reportedSearchActive=false,refineMedia='';
 const mediaSearchTerm=kind=>{
  const lang=(globalThis.document?.documentElement?.lang||'en').toLowerCase();
  const zhHans=lang==='zh-cn'||lang.startsWith('zh-hans')||lang.startsWith('zh-cn');
  return kind==='audio'?(zhHans?'录音':'recording'):(zhHans?'图片':'image');
 };
 const effectiveQuery=(raw=searchQuery)=>raw&&refineMedia?raw+' '+mediaSearchTerm(refineMedia):raw;
 const expandedSearch=new Set();
 const searchHits=new Map();
 const localDate=(date,days=0)=>{
  if(!date)return '';
  const [year,month,day]=date.split('-').map(Number),local=new Date(0);
  local.setFullYear(year,month-1,day+days);local.setHours(0,0,0,0);
  return local.toISOString();
 };
 let dates={start:'',end:''},noteSort='newest';
 function captureRange(){return {from:localDate(dates.start),before:localDate(dates.end,1),sort:noteSort};}
 function updateGuideVisibility(){
  if(guide)guide.hidden=Boolean(searchQuery||dates.start||dates.end||feed.summary().tag);
 }
 function updateFilterStatus(){
  updateGuideVisibility();
  const tag=feed.summary().tag||'';
  let label=[...new Set([dates.start,dates.end].filter(Boolean))].join(' – ');
  if(dates.start&&!dates.end)label=t('notes.from')+' '+dates.start;
  if(!dates.start&&dates.end)label=t('notes.to')+' '+dates.end;
  const filtered=!!(tag||label);
  const sortLabel=noteSort==='oldest'?t('notes.oldest'):'';
  showTag(tag,t('notes.clearTag')+' '+tag);
  showDate(label,t('notes.clearDate')+' · '+label);
  showOrder(sortLabel,sortLabel+' → '+t('notes.newest'));
  const active=[tag,label,sortLabel].filter(Boolean).join(' · ');
  filterDescription.textContent=active;filterStatus.hidden=!active;
  filterToggle.title=active?t('notes.filter')+': '+active:t('notes.filter');
  heading.toggleAttribute('data-filtered',!!active);
  allNotes.setAttribute('aria-pressed',String(!filtered));
  heading.querySelector('[data-all-check]').hidden=filtered;
 }
 function updateSearchContext({query,loading,error,pages,total,searchStage,nextSearchStage,records,loadedCount,hasMore,cached}){
  updateGuideVisibility();
  if(!searchContext||!search)return;
  const value=searchQuery,pending=effectiveQuery(value)!==query;
  searchRoot.toggleAttribute('data-search-active',!!value);
  if(!!value!==reportedSearchActive){reportedSearchActive=!!value;onSearchActive(!!value);}
  const checkingSpelling=!error&&searchStage==='exact'&&nextSearchStage==='spelling'&&total===0;
  const searching=pending||!!value&&loading&&!pages||checkingSpelling;
  const heading=searchContext.querySelector('strong');
  const loaded=loadedCount??records?.length??0;
  // A first-stage total excludes later spelling matches. Keep cached and
  // unfinished results distinct from a verified final count.
  let label=t('notes.results');
  if(checkingSpelling&&!pending)label=t('notes.checking');
  else if(searching)label=t('notes.searching');
  else if(error&&!pages)label=t('notes.unavailable');
  else if(value&&pages&&!error&&!cached&&loaded){
   const knownTotal=Number.isSafeInteger(total)&&total>=loaded?total:null;
   if(hasMore){
    label=knownTotal&&knownTotal>loaded?t('notes.searchResultProgress',{query:value,loaded:loaded.toLocaleString(),total:knownTotal.toLocaleString()}):t('notes.searchResultMore',{query:value,count:loaded.toLocaleString()});
    heading.title=knownTotal&&knownTotal>loaded?t('notes.searchResultMoreFull',{query:value,loaded:loaded.toLocaleString(),total:knownTotal.toLocaleString()}):'';
   }else{
    const count=knownTotal??loaded;
    label=t(count===1?'notes.searchResultOne':'notes.searchResultCount',{query:value,count:count.toLocaleString()});
    heading.title='';
   }
  }
  searchContext.hidden=!value;
  searchContext.querySelectorAll('[data-search-media]').forEach(button=>button.setAttribute('aria-pressed',String((button.dataset.searchMedia||'')===refineMedia)));
  const agentSearch=host.capabilities?.()?.agent_note_search===true;
  if(ask.dataset.agent!==String(agentSearch)){
   ask.dataset.agent=String(agentSearch);
   updateAskLabels();
  }
  askActions.hidden=!value;
  optionsButton.hidden=!value||!agentSearch;
  if(optionsButton.hidden&&askMenu.matches(':popover-open'))askMenu.hidePopover();
  root.querySelector('.desktop-filter-bar').hidden=!value;
  if(heading.textContent!==label)heading.textContent=label;
  searchContext.querySelector('.notes-result-keys').hidden=touch||!loaded||searching||!!error;
  scroller.toggleAttribute('data-search-pending',pending);
  scroller.setAttribute('aria-busy',String(searching));
 }
 const unreadWriting=new Set();
 function markWritingUnread(id,value){
  if(!current()||!id||unreadWriting.has(id)===value)return;
  if(value)unreadWriting.add(id);else unreadWriting.delete(id);
  render();
  void storage.save('desktop-writing-unread-v1',[...unreadWriting]).catch(onError);
 }
 const storage=host.drafts.forIdentity?.(workspaceIdentity(host.getIdentity()))||host.drafts;
 let pendingPageScope=null,manualRevealGeneration=null;
 let measureOpening=host.source==='web'&&!performance.getEntriesByName('tormie:notes-frame').length;
 const feed=new DesktopFeed({onRead:host.onNotesRead,getIdentity:host.getIdentity,readLocal:host.readLocalNotes,prefetch:host.prefetchNotes===true,onChange:state=>{render(state);resumeScrollPage(state);if(!state.loading)void refreshWork();},onRefreshUnchanged:()=>{resumeScrollPage(feed.summary());void refreshWork();},async read({query,tag,from,before,sort,cursor,signal,identity,knownRevision}){
  if(host.readNotes)return host.readNotes({query,tag,from,before,sort,cursor,signal,identity,knownRevision});
  const size=host.openingPageSize && !query && !tag && !from && !before && sort==='newest' ? host.openingPageSize : 50;
  const params=new URLSearchParams({limit:String(size),sort});
  if(query){params.set('q',query);params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');params.set('search_order','exact_first');}
  if(from)params.set('captured_from',from);
  if(before)params.set('captured_before',before);
  if(tag)params.set('tag',tag);
  if(cursor)params.set('cursor',cursor);
  if(knownRevision)params.set('if_revision',knownRevision);
  const deadline=new AbortController();
  const timer=setTimeout(()=>deadline.abort(),20_000);
  try{return await host.request('/records?'+params,{signal:AbortSignal.any([signal,deadline.signal]),identity});}
  catch(error){if(!signal.aborted&&deadline.signal.aborted)throw Error(t('notes.loadTimeout'));throw error;}
  finally{clearTimeout(timer);}
 }});
 const retainedEdits=new Map(),recoveredRecords=new Map(),libraryReceipts=new Map();
 const draftStatus=new Map();
 let draftLookup=null,recoveryOpen=null,draftMarkup='';
 const positions=new Map();
 let outboxRecords=new Map(),newNoteID=null,viewNewNoteID=null,newCapture=null;
 const checkingSync=new Set();
 const saveStatus=root.querySelector('[data-note-saved-status]');
 const viewNewNote=root.querySelector('[data-view-new-note]');
 let renderedScope=null,searchOrigin=null,loadingTimer,showInitialLoading=false;
 const edits=()=>new Map([...retainedEdits,...inline.retained().map(edit=>[edit.id,edit])]);
 function forgetEdit(id){
  retainedEdits.delete(id);
  recoveredRecords.delete(id);
  draftStatus.delete(id);
  if(recoveryOpen===id)recoveryOpen=null;
 }
 const record=id=>{
  const note=feed.record(id)||localRecords.get(id)||outboxRecords.get(id)||recoveredRecords.get(id);
  const pending=host.pendingEdit?.(id);
  return note&&pending?{...note,pendingEdit:pending}:note;
 };
 // Cards occupy a vertical stack. Find the viewport without measuring the entire feed.
 function firstCardAfter(top){
  let start=0,end=list.children.length;
  while(start<end){
   const middle=Math.floor((start+end)/2);
   if(list.children[middle].getBoundingClientRect().bottom<=top)start=middle+1;
   else end=middle;
  }
  return start;
 }
 let workCheckedAt=0,workForceQueued=false;
 async function refreshWork({reuseRange=false,force=false}={}){
  if(!current()||(!force&&workTimer)||!scroller.clientHeight||list.inert)return;
  if(workFlight){
   workRefreshQueued=true;
   workForceQueued||=force;
   return;
  }

  const bounds=scroller.getBoundingClientRect();
  const ids=[];
  for(let index=firstCardAfter(bounds.top-200);index<list.children.length&&ids.length<50;index++){
   const card=list.children[index];
   if(card.getBoundingClientRect().top>bounds.bottom+200)break;
   if(card.dataset.record&&!card.hasAttribute('data-local-pending'))ids.push(card.dataset.record);
  }
  if(!ids.length)return;
  const range=ids.join(',');
  if(!force&&reuseRange&&range===workRange)return;
  const active=work.some(item=>ids.includes(item.record_id)&&['pending','running','awaiting_approval','waiting_for_agent'].includes(item.status));
  if(!force&&!active&&range===workRange&&Date.now()-workCheckedAt<5_000)return;
  const serial=++workSerial, visible=new Set(ids);workFlight=true;
  try{
   const result=await (host.workForNotes?host.workForNotes(ids):host.request('/record-work?record_ids='+range));
   if(!current()||serial!==workSerial)return;
   workRange=range;
   const incoming=result.work||[];
   if(JSON.stringify(work.filter(item=>visible.has(item.record_id)))===JSON.stringify(incoming))return;
   work=[...work.filter(item=>!visible.has(item.record_id)),...incoming];render();
  }catch{/* Work reads never block original reading. */}
  finally{
   workFlight=false;
   workCheckedAt=Date.now();
   if(workRefreshQueued){
    workRefreshQueued=false;
    const force=workForceQueued;workForceQueued=false;
    void refreshWork({reuseRange:!force,force});
   }
  }
 }
 const editIntents=new Map();
 const inline=createInlineCardEditor({getIdentity:identity,getRecord:record,storage:()=>storage,editMedia:()=>host.editMedia,noteToolsHost:host.editMedia?host:null,liveFormatting:true,sourceToggle:!mac,iconSave:true,multiple:true,icon,escape:esc,onChange:()=>render(),onDiscard:forgetEdit,onSaved:applyEdit,saveRecord:async(id,{text,expectedVersion,baseline,voiceCorrection})=>{
  if(expectedVersion===0)return host.correctPendingVoice(id,baseline,text);
  const signature=JSON.stringify([id,text,expectedVersion,voiceCorrection]);if(!editIntents.has(signature))editIntents.set(signature,crypto.randomUUID());
  if(host.saveLocalEdit){
   const value=await host.saveLocalEdit(id,{text,expectedVersion,voiceCorrection,receipt:editIntents.get(signature),record:record(id)});
   if(value.record?.id!==id||value.queued&&value.record.pendingEdit?.text!==text)throw Error(t('notes.localEditUnconfirmed'));
   editIntents.delete(signature);return value.record;
  }
  const value=await host.request('/records/'+id,{method:'PATCH',body:{text,expected_version:expectedVersion,...(voiceCorrection?{voice_correction_asset_id:voiceCorrection}:{})},idempotencyKey:editIntents.get(signature)});
  if(value.record?.id!==id||value.record.text!==text||value.record.version!==expectedVersion+1)throw Error(t('notes.savedVersionUnconfirmed'));editIntents.delete(signature);return value.record;
 }});
 function applyEdit(saved){
  if(saved.version===0){
   forgetEdit(saved.id);
   if(!feed.record(saved.id)){
    localRecords.set(saved.id,saved);
    outboxRecords.set(saved.id,saved);
    voicePreviews.delete(saved.id);
    if(newCapture?.id===saved.id)newCapture=saved;
   }
   render();
   return;
  }
  const card=list.querySelector('[data-record="'+CSS.escape(saved.id)+'"]');
  const {tag}=feed.summary();
  const leaving=card&&tag&&Array.isArray(saved.tags)&&!saved.tags.some(path=>path===tag||path.startsWith(tag+'/'));
  if(inline.isEditing(saved.id)){
   retainedEdits.delete(saved.id);
   if(recoveryOpen===saved.id)recoveredRecords.set(saved.id,saved);
  }else forgetEdit(saved.id);
  if(newCapture?.id===saved.id)newCapture=saved;
  feed.replace(saved);
  saveStatus.hidden=!leaving;
  saveStatus.textContent=leaving?t('notes.editMovedOutsideTag'):'';
  void feed.refresh({background:true,afterCurrent:true});
 }
 const voices=createVoiceRecords({request:host.request,getIdentity:host.getIdentity,capabilities:host.capabilities,drafts:host.drafts,loadAudio:host.assetURL,onRecord:saved=>feed.replace(saved),
  onTranscriptReview:(note,transcriptReview)=>onDiscuss(source(note),{transcriptReview})});
 const canExplore=note=>host.capabilities?.()?.card_reflection===true && host.capabilities()?.ai!==false &&
  !note.pendingSync && !note.pendingEdit && (!!note.text?.trim() || (host.capabilities()?.image_tools && note.assets?.some(a=>a.mime_type?.startsWith('image/'))));
 const source=note=>({record_id:note.id,version:note.version,quote:note.text,coordinate:derivedRecordBody(note)?'derived_transcript':'original_text'});
 let map, mapRequest=0;
 async function openLinked(next,opener) {
  if(!current())return;
  const {id,version,coordinate}=next;
  if(!host.localArchive)return onOriginal({record_id:id,version,coordinate,quote:''},opener);
  try {
   const saved=await host.readLocalOriginal({id,version,identity:host.getIdentity()});
   if(!current())return;
   const exact=[saved?.record,...(saved?.versions||[])].find(item=>item?.id===id&&item.version===version);
   if(!exact)throw Error(t('related.loadFailed'));
   await host.localArchive.openCard('original',exact,opener);
  }catch(error){if(current())onError(error);}
 }
 async function explore(note,opener) {
  if(!current()||!note||note.pendingSync||note.library_organization?.excluded||!note.version)return;
  const token=++mapRequest;
  try {
   const [{openNoteMap},{noteMapSource}]=await Promise.all([import('./note-map.mjs'),import('./note-map-source.mjs')]);
   if(!current()||token!==mapRequest)return;
   map?.close();
   const api=noteMapSource(host,()=>feed.snapshot().records);
   map=openNoteMap({api,current,opener,note:api.node(note),onOriginal:next=>openLinked(next,opener)});
  }catch(error){if(current())onError(error);}
 }
 const menu=createCardMenu({getIdentity:identity,icon,available:host.localArchive?.cardAction,canFloat:!!host.platformActions?.openRecordWindow,unavailable:(action,note)=>!['send','later'].includes(action)&&note.pendingSync&&!['pin','share','copy-text','copy-link','export-markdown'].includes(action)?t('notes.finishSyncing'):null,onAction:async(action,note,context)=>{
  if(!current()||!context.isCurrent())return;
  try{
   if(action==='edit')return editAtSelection(note);
   if(action==='reference')return onReference(source(note));
   if(host.localArchive&&['discuss','original','related'].includes(action))return host.localArchive.openCard(action,note,context.opener);
   if(action==='discuss'||action==='ask')return onDiscuss(source(note));
   if(action==='share')return onShare(note);
   if(action==='library')return onLibrary(note);
   if(action==='place')return onEditPlaces(note,context.opener);
   if(action==='original')return onOriginal(source(note));
   if(action==='related')return onRelated({source:source(note),nearby:()=>feed.snapshot().records,explore:button=>explore(note,button)});
   if(action==='explore')return explore(note,context.opener);
   if(action==='annotate')return onAnnotate(source(note));
   if(action==='agenda')return (await import('./agenda.mjs')).openAgenda({request:host.request,getIdentity:host.getIdentity,record:note.id,openCalendar:host.platformActions?.openCalendar});
   if(action==='reminder')return onReminder(source(note),context.opener);
   if(action==='delete'){if(inline.isEditing(note.id))throw Error(t('notes.saveOrDiscardEdit'));return host.trash.remove(note);}
   if(action==='pin'){const next={...pins};if(next[note.id])delete next[note.id];else next[note.id]=true;await storage.save('desktop-pins-v1',next);if(current()){pins=next;render();}return;}
   if(action==='copy-text')return host.copyText(note.text);
   if(action==='copy-link')return host.copyText(host.recordURL(note));
   if(action==='export-markdown')return host.exportFile({blob:new Blob([note.text],{type:'text/markdown;charset=utf-8'}),filename:'tormie-note-v'+note.version+'.md',isCurrent:current});
   if(action==='open-window'||action==='floating')return host.platformActions?.openRecordWindow?host.platformActions.openRecordWindow(note,action==='floating'):window.open(host.recordURL(note),'_blank','noopener,noreferrer');
  }catch(error){if(current())onError(error);}
 }});
 function mediaMarkup(note,editing=false){
  const assets=editing?inline.visibleAssets(note):note.assets||[];
  const canRemove=editing&&!note.pendingSync&&host.editMedia?.canRemoveImages?.();
  return assets.filter(asset=>!String(asset.mime_type||'').startsWith('audio/')).map(asset=>{
   const original=host.assetURL(asset,note),preview=photoPreview(host,asset,original,960),url=esc(preview||original);
   if(!String(asset.mime_type||'').startsWith('image/'))return `<button type="button" data-desktop-original="${esc(note.id)}" class="original-file">${icon('file',16)}${esc(asset.filename||t('notes.originalAttachment'))}</button>`;
   const name=esc(asset.filename||t('notes.originalImage'));
   const image=`<button type="button" data-desktop-original="${esc(note.id)}" class="desktop-original-image"><img loading="lazy" decoding="async" ${preview?`srcset="${esc(imagePreviewURL(original,480))} 480w, ${url} 960w" sizes="(max-width: 760px) 90vw, 600px"`:""} src="${url}" alt="${name}"></button>`;
   if(!canRemove||!asset.id)return image;
   return `<div class="desktop-edit-image" data-asset="${esc(asset.id)}">${image}<button type="button" class="desktop-remove-image" data-remove-saved-image="${esc(asset.id)}" aria-label="${esc(t('notes.removeSavedImage',{name:asset.filename||t('notes.originalImage')}))}" title="${esc(t('notes.removeSavedImage',{name:asset.filename||t('notes.originalImage')}))}">×</button></div>`;
  }).join('');
 }
 const thumbnailRecovery=new Map();
 const retryThumbnails=()=>thumbnailRecovery.clear();
 window.addEventListener('online',retryThumbnails);
 const photoViewer=createPhotoViewer({root,host,current,t,onInspect:note=>onOriginal(source(note)),onPreviewReady:tile=>{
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
  let portrait=false;
  const tiles=photos.slice(0,photoLimit).map(({asset,key},index)=>{
   const original=host.assetURL(asset,note),filename=asset.filename||t('notes.originalImage');
   const preview=photoPreview(host,asset,original,columns===1?960:480);
   const source=preview||original,recovery=thumbnailRecovery.get(source);
   if(photos.length===1)portrait=recovery?.portrait===true;
   const responsive=preview&&columns===1&&!recovery?.src
    ?`srcset="${esc(imagePreviewURL(original,480))} 480w, ${esc(preview)} 960w" sizes="(max-width: 760px) 92vw, 650px"`:'';
   const dimensions=columns===1&&recovery?.width&&recovery?.height?`width="${recovery.width}" height="${recovery.height}"`:'';
   const remaining=index===visibleCount-1?photos.length-visibleCount:0;
   const label=remaining?t('notes.openPhotoMore',{index:index+1,total:photos.length,remaining})
    :photos.length===1?t('notes.openPhotoOne',{name:filename}):t('notes.openPhoto',{index:index+1,total:photos.length,name:filename});
   const state=recovery?.unavailable?'failed':recovery?.ready?'ready':'loading',failureID='photo-unavailable-'+note.id+'-'+index;
   return `<button type="button" class="desktop-photo-tile" data-asset="${esc(key)}" data-note-photo data-photo-state="${state}" aria-haspopup="dialog" aria-label="${esc(label)}" ${recovery?.unavailable?`aria-describedby="${failureID}"`:''}>
    <span class="desktop-photo-placeholder">${icon('image',20)}<span class="desktop-photo-error" id="${failureID}">
      <strong>${esc(t('notes.previewUnavailable'))}</strong><span class="desktop-photo-filename" title="${esc(filename)}">${esc(filename)}</span>
    </span></span>
    <img loading="lazy" decoding="async" ${dimensions} src="${esc(recovery?.src||source)}" ${responsive} data-photo-src="${esc(source)}" ${recovery?.unavailable?"hidden":""} ${preview?`data-original-src="${esc(original)}"`:''} alt="${esc(filename)}">
    <span class="desktop-photo-expand" aria-hidden="true">${icon('expand',14)}</span>
    ${remaining?`<span class="desktop-photo-more" aria-hidden="true">+${remaining}</span>`:''}
   </button>`;
  }).join('');
  return `<div class="desktop-note-photos" data-photo-columns="${columns}" ${portrait?'data-photo-portrait':''} role="group" aria-label="${esc(photos.length===1?t('notes.notePhoto'):t('notes.notePhotoCount',{count:photos.length}))}">${tiles}</div>`+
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
  // Single images gain their final aspect ratio when decoded. An image
  // completing above the viewport must not push the current paragraph away.
  const single=tile.closest('[data-photo-columns="1"]');
  const above=single&&tile.getBoundingClientRect().bottom<=scroller.getBoundingClientRect().top;
  const restore=above?rememberReadingPosition():null;
  const source=photo.dataset.photoSrc,previous=thumbnailRecovery.get(source);
  if(thumbnailRecovery.size>=256&&!previous)thumbnailRecovery.delete(thumbnailRecovery.keys().next().value);
  const portrait=photo.naturalHeight>photo.naturalWidth;
  thumbnailRecovery.set(source,{...previous,ready:true,unavailable:false,portrait,width:photo.naturalWidth,height:photo.naturalHeight});
  single?.toggleAttribute('data-photo-portrait',portrait);
  tile.dataset.photoState='ready';
  tile.removeAttribute('aria-describedby');
  restore?.();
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
  const place=noteLocation(Object.hasOwn(note.pendingEdit||{},'capturePlace')?note.pendingEdit.capturePlace:note.meta?.capture_context);
  if(!place)return '';
  const label=icon('location',14)+esc(place.label);
  return place.url
   ? `<a class="desktop-record-place" href="${esc(place.url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
   : `<span class="desktop-record-place">${label}</span>`;
 }
 // Keep requests for a decision reachable even with reply previews hidden.
 const visibleWork=item=>replies.checked||item.status==='awaiting_approval';
 function workMarkup(note){
  const item=work.find(item=>item.record_id===note.id&&visibleWork(item));
  if(!item)return '';
  const name=item.agent_name||(item.agent_id==='tormie'?'Tormie':'Agent');
  const state=noteWorkStates.get(item.status)||{label:'notes.statusUnavailable'}; const stateLabel=t(state.label);
  const action=t(item.status==='complete'?'notes.readResult':'notes.inspectWork');
  const version=Number(item.source_version??item.version);
  const earlier=Number.isSafeInteger(version)&&version>0&&version<Number(note.version);
  const label=[t('notes.workFrom',{action,name}),stateLabel,earlier?t('notes.basedOnVersion',{version}):'',item.scope==='local'?t('notes.onThisMac'):''].filter(Boolean).join(' · ');
  const preview=replies.checked&&item.text?workPreview(item):'';
  const previewID='note-work-preview-'+esc(item.run_id);
  return `<div class="record-work note-work">
   <button type="button" id="record-work-${esc(item.run_id)}" data-desktop-work="${esc(item.run_id)}" data-work-status="${esc(item.status)}"
     aria-label="${esc(label)}" title="${esc(label)}" ${preview?`aria-describedby="${previewID}"`:''}>
    <span class="note-work-avatar" aria-hidden="true">${agentPortrait({id:item.agent_id,kind:item.agent_kind,name},28)}</span>
    <span class="note-work-content">
     ${state.attention?`<span class="note-work-attention">${stateLabel}</span>`:''}
     ${preview?`<span class="note-work-excerpt" id="${previewID}">${esc(preview)}</span>`:''}
    </span>
    <span class="note-work-indicators" aria-hidden="true">
     ${state.icon?icon(state.icon,14):''}
     ${earlier?`<span title="${esc(t('notes.basedOnVersion',{version}))}">${icon('history',14)}</span>`:''}
     <span class="note-work-arrow">${icon('right',14)}</span>
    </span>
   </button>
  </div>`;
 }
 function libraryMarkup(note){
  if(host.capabilities?.()?.shared_library!==true||note.pendingSync)return '';
  const receipt=libraryReceipts.get(note.id);
  const organization=note.library_organization||(receipt?.version===note.version?receipt.organization:null);
  if(note.library_organization||receipt?.version!==note.version)libraryReceipts.delete(note.id);
  if(organization?.status==='ready'&&organization.entry_count===0)return '';
  const label=organizationLabel(organization);
  return label?`<button type="button" class="record-library-status" data-desktop-library-note="${esc(note.id)}">${icon('library',14)}${esc(label)}</button>`:'';
 }
 function renderDrafts(drafts){
  const panel=getDraftRoot();
  if(!panel)return;
  const markup=drafts.size?'<h2>'+esc(t('notes.unfinishedEdits'))+'</h2>'+[...drafts.values()].map(edit=>{
   const id=esc(edit.id),open=recoveryOpen===edit.id&&inline.isEditing(edit.id);
   const preview=edit.text.trim().replace(/\s+/g,' ').slice(0,100);
   const status=draftLookup?.id===edit.id?t('notes.checkingSavedNote'):draftStatus.get(edit.id)||'';
   const original=recoveredRecords.get(edit.id);
   return `<article data-edit-draft="${id}"><p>${esc(preview||t('notes.attachmentEdit'))}</p>
    <button type="button" data-resume-edit="${id}" ${draftLookup?.id===edit.id?'disabled':''}>${esc(t('notes.resumeEdit'))}</button>
    <button type="button" data-download-edit="${id}">${esc(t('notes.downloadEdit'))}</button>
    ${status?'<p role="status">'+esc(status)+'</p>':''}${open?inline.markup(edit.id)+(original?mediaMarkup(original,true):''):''}</article>`;
  }).join(''):'';
  panel.hidden=!drafts.size;
  if(markup===draftMarkup)return;
  const focus=document.activeElement;
  const resume=panel.contains(focus)&&focus.dataset.resumeEdit;
  reconcileVoiceDOM(panel,markup);draftMarkup=markup;
  if(resume)panel.querySelector('[data-resume-edit="'+CSS.escape(resume)+'"]')?.focus({preventScroll:true});
 }
 function retireDraftLookup(){
  if(!draftLookup)return;
  const {controller}=draftLookup;
  draftLookup=null;
  controller.abort();
 }
 async function resumeEdit(id,fromCard=false){
  const edit=edits().get(id);
  if(!edit||draftLookup?.id===id||!current())return;
  const listed=feed.record(id);
  if(listed){
   retireDraftLookup();
   recoveryOpen=null;
   const details=getDraftRoot()?.closest('details');
   if(details)details.open=false;
   if(!cardNodes.has(id)){revealId=id;render();}
   await inline.start(listed);
   return;
  }
  if(fromCard)return;
  retireDraftLookup();
  const details=getDraftRoot()?.closest('details'),controller=new AbortController();
  const lookup=draftLookup={id,controller};
  const valid=()=>current()&&draftLookup===lookup&&details?.open&&!root.closest('.records-pane')?.hidden;
  draftStatus.delete(id);
  render();
  try{
   const {record:original}=await host.request('/records/'+encodeURIComponent(id),{signal:controller.signal});
   if(!valid())return;
   if(original?.id!==id||!Number.isInteger(original.version))throw Error(t('notes.noteNotVerified'));
   recoveredRecords.set(id,original);
   draftStatus.delete(id);
   recoveryOpen=id;
   await inline.start(original);
  }catch(error){
   if(!valid())return;
   recoveredRecords.delete(id);
   if([403,404,410].includes(error.status)){
    draftStatus.set(id,t('notes.originalUnavailableEdit'));
    recoveryOpen=id;
    await inline.start({id,text:'',version:edit.expectedVersion||1});
   }else draftStatus.set(id,t('notes.couldNotCheckNote'));
  }finally{
   if(draftLookup===lookup){
    draftLookup=null;
    if(current())render();
   }
  }
 }
 function handleDraftAction(event){
  const button=event.target.closest('[data-resume-edit],[data-download-edit],[data-resume-inline-edit]');
  if(!button||!current())return;
  const id=button.dataset.resumeEdit||button.dataset.downloadEdit||button.dataset.resumeInlineEdit;
  if(!button.hasAttribute('data-download-edit'))return void resumeEdit(id,button.hasAttribute('data-resume-inline-edit'));
  const edit=edits().get(id);
  if(edit)void host.exportFile({blob:new Blob([edit.text],{type:'text/plain;charset=utf-8'}),filename:'tormie-unsent-edit.txt',isCurrent:current});
 }
 const draftClick=event=>{
  if(!getDraftRoot()?.contains(event.target)||!current())return;
  handleDraftAction(event);
  if(event.target.closest('[data-desktop-original]'))click(event);
  const removal=event.target.closest('[data-remove-saved-image]');
  if(removal)inline.removeSavedImage(removal.closest('[data-edit-draft]').dataset.editDraft,removal.dataset.removeSavedImage);
 };
 const draftToggle=event=>{
  if(event.target!==getDraftRoot()?.closest('details'))return;
  if(!event.target.open)retireDraftLookup();
  render();
 };
 document.addEventListener('click',draftClick);
 document.addEventListener('toggle',draftToggle,true);

 const followUps=new Map();
 function followUpMarkup(note){
  if(!mac||note.pendingSync)return '';
  const parent=note.meta?.annotation_source;
  const replies=followUps.get(note.id)||[];
  const origin=parent?.record_id&&parent.version>0?'<button type="button" data-followup-origin>'+esc(t('notes.viewOriginalNote'))+'</button>':'';
  if(!origin&&!replies.length)return '';
  return '<div class="note-followups">'+origin+replies.map(item=>
   '<button type="button" data-followup-id="'+esc(item.id)+'"><time>'+esc(desktopTimestamp(item.captured_at||item.created_at))+'</time>'+esc(item.text?.slice(0,120)||t('notes.followUpDefault'))+'</button>'
  ).join('')+'</div>';
 }
 list.addEventListener('click',event=>{
  const button=event.target.closest('[data-followup-id],[data-followup-origin]');
  if(!button||!current())return;
  const note=record(button.closest('[data-record]').dataset.record),parent=note?.meta?.annotation_source;
  const child=followUps.get(note?.id)?.find(item=>item.id===button.dataset.followupId);
  if(child)onOriginal(source(child),button);
  else if(parent&&button.hasAttribute('data-followup-origin'))onOriginal({record_id:parent.record_id,version:parent.version,quote:''},button);
 });
 list.addEventListener('click',event=>{
  const hitButton=event.target.closest('[data-search-hit]');
  if(hitButton&&current()){
   const id=hitButton.dataset.recordId,query=feed.summary().query||'',key=id+'|'+query;
   const index=searchHits.get(key)||0,total=Math.max(1,Number(hitButton.dataset.hitTotal)||1);
   const step=hitButton.dataset.searchHit==='next'?1:-1;
   searchHits.set(key,(index+step+total)%total);
   if(searchHits.size>80)searchHits.delete(searchHits.keys().next().value);
   render();
   list.querySelector('[data-record="'+CSS.escape(id)+'"] [data-search-hit="'+hitButton.dataset.searchHit+'"]')?.focus({preventScroll:true});
   requestAnimationFrame(()=>{
    const card=list.querySelector('[data-record="'+CSS.escape(id)+'"]');
    if(!card)return;
    const frame=scroller.getBoundingClientRect(),box=card.getBoundingClientRect();
    const header=card.querySelector('.card-record-header'),inset=header&&getComputedStyle(header).position==='sticky'?header.offsetHeight:0;
    const hit=firstHit?.get(card.querySelector('.record-body'))?.getBoundingClientRect();
    const anchor=hit?.height?hit:{top:box.top};
    const shift=anchor.top-frame.top-inset-24;
    if(Math.abs(shift)>4)scroller.scrollTop+=shift;
   });
   return;
  }
  const toggle=event.target.closest('[data-search-expand]');
  if(!toggle||!current())return;
  const id=toggle.dataset.searchExpand,query=feed.summary().query||'',key=id+'|'+query;
  if(expandedSearch.has(key))expandedSearch.delete(key);
  else{
   expandedSearch.add(key);
   if(expandedSearch.size>40)expandedSearch.delete(expandedSearch.values().next().value);
  }
  render();
  list.querySelector('[data-record="'+CSS.escape(id)+'"] [data-search-expand]')?.focus({preventScroll:true});
 });
 function noteMarkup(note,editing,hasDraft){
  const stamp=note.captured_at||note.created_at,id=esc(note.id),outbox=note.version===0;
  const pending=host.pendingEdit?.(note.id)||note.pendingEdit;
  const localEdit=pending?.status==='pending'&&pending.expectedVersion===note.version?pending:null;
  const preview=localEdit?{...note,text:localEdit.text,assets:[
   ...(note.assets||[]).filter(asset=>!localEdit.removed?.includes(asset.id)),
   ...(localEdit.uploads||[]).map(file=>({id:file.localID,sha256:file.sha256,filename:file.filename,mime_type:file.type,size_bytes:file.size})),
  ]}:note;
  const syncLabel=t(note.pendingFailure||pending?.status==='conflict'?'notes.syncNeedsAttention':'notes.onThisDevice');
  const pinnedLabel=esc(t('notes.pinned'));
  const badges=(pins[note.id]?'<span class="record-pinned" role="img" aria-label="'+pinnedLabel+'" title="'+pinnedLabel+'">'+icon('pin',13)+'</span>':'')+
   (note.pendingSync||pending?'<span class="record-sync">'+esc(syncLabel)+'</span>':'')+placeMarkup(note);
  const pendingEditAction=note.canCorrectVoice&&note.captureVoicePreview&&host.correctPendingVoice?
   '<button type="button" class="text-button" data-edit-pending-voice>'+esc(t('card.edit'))+'</button>':'';
  // The sparkle is the card's one discussion action. It requests an Insight
  // only where exploration is available; otherwise it opens the discussion.
  // Only an unread suggestion keeps it visible before the card is hovered.
  const unread=unreadWriting.has(note.id),explore=canExplore(note);
  const insight=desktopInsightButton(note.id,{unread,hint:unread?t('writing.unread'):explore?t('reflection.open'):undefined});
  const connections=note.pendingSync||note.library_organization?.excluded?'':`<button type="button" data-note-map="${id}" tabindex="-1" aria-label="${esc(t('map.explore'))}" title="${esc(t('map.explore'))}" aria-haspopup="dialog">${icon('network',17)}</button>`;
  const actions=outbox?pendingEditAction:insight+connections+desktopShareButton(note.id,{tabIndex:-1})+
   `<button type="button" class="icon-button" data-desktop-menu="${id}" data-card-menu="${id}" aria-label="${esc(t('card.actions'))}" title="${esc(t('card.actions'))}">${icon('more',16)}</button>`;
  const pendingMedia=note.pendingAttachments?`<p>${esc(t(note.pendingAttachments===1?'notes.pendingAttachmentOne':'notes.pendingAttachmentOther',{count:note.pendingAttachments}))}</p>`:'';
  const appliedQuery=editing?'':(feed.summary().query||'').replace(/\s+(?:录音|图片|recording|image)$/i,'');
  const searchableText=readableNoteText(preview);
  const hitKey=note.id+'|'+appliedQuery;
  const hitIndex=appliedQuery?searchHits.get(hitKey)||0:0;
  const snippet=appliedQuery?searchSnippet(searchableText,appliedQuery,{hitIndex}):null;
  const hasSearchMedia=!!appliedQuery&&(note.assets||[]).some(asset=>/^(?:audio|video|image)\//i.test(asset.mime_type||''));
  const searchCompact=!editing&&!!snippet;
  const expanded=searchCompact&&expandedSearch.has(note.id+'|'+appliedQuery);
  const collapsed=searchCompact&&!expanded;
  const attachments=editing?mediaMarkup(note,true)+voiceRecordMarkup(note,{matchLocalOriginals:true}):collapsed?'':readingMediaMarkup(preview);
  const photoCopyLength=!editing&&!collapsed&&notePhotos(preview).length?noteCopyLength(preview.text):'';
  const photoFirst=photoCopyLength==='short'||photoCopyLength==='none';
  const finalTranscript=derivedRecordBody(note)||note.meta?.transcript?.text;
  if(finalTranscript)voicePreviews.delete(note.id);
  const provisional=!finalTranscript&&!note.pendingEdit&&(!note.text||note.version<=1)&&(note.captureVoicePreview||voicePreviews.get(note.id));
  const caption=provisional?`<section class="voice-transcript capture-voice-preview" aria-label="${esc(t('notes.liveTranscriptPreview'))}"><div>${esc(note.voicePreviewEdited?provisional:spokenParagraphs(provisional))}</div></section>`:'';
  const link=!editing&&!derivedRecordBody(note)&&standaloneNoteURL(preview.text||'');
  const excerpt=collapsed?searchHitExcerpt(searchableText,snippet.hitStart):null;
  const identityTitle=collapsed?searchResultTitle(searchableText):'';
  const identityPlain=identityTitle.replace(/…$/,'');
  const hitInTitle=!!(excerpt&&excerpt.start===0&&excerpt.hitOffset<identityPlain.length);
  const searchTitle=identityTitle;
  const hitBadge=collapsed&&snippet.count>1?`<span class="search-hit-badge" aria-label="${esc(t('notes.searchHits',{count:snippet.count}))}" title="${esc(t('notes.searchHits',{count:snippet.count}))}">${esc(t('notes.hitCountShort',{count:snippet.count}))}</span>`:'';
  const titleMarkup=searchTitle?`<div class="search-result-headline"><strong class="search-result-title">${snippetHTML(searchTitle,appliedQuery,hitInTitle&&excerpt?excerpt.hitOffset:-1)}</strong>${hitBadge}</div>`:'';
  const hitLine=collapsed&&excerpt&&!hitInTitle?searchSnippet(searchableText,appliedQuery,{hitIndex,before:Math.min(30,Math.max(0,snippet.hitStart-excerpt.start)),after:60}):null;
  let continuationMarkup='';
  if(collapsed&&excerpt){
    if(hitInTitle){
      if(excerpt.continuation)continuationMarkup=`<p class="search-snippet-more">…${esc(excerpt.continuation)}</p>`;
    }else{
      const line=hitLine||snippet;
      continuationMarkup=`<p class="search-snippet-more">${snippetHTML(line.text,appliedQuery,line.currentOffset)}</p>`;
    }
  }
  const fallbackSnippet=collapsed&&snippet&&!excerpt?`<p class="search-snippet-text">${snippetHTML(snippet.text,appliedQuery,snippet.currentOffset)}</p>`:'';
  const bodyMarkup=collapsed?`${titleMarkup}${continuationMarkup}${fallbackSnippet}`:(!link||editing)?desktopMarkdown(searchableText,{id:note.id,tags:note.tags||[],noteLinks:!derivedRecordBody(preview)}):desktopNoteLink(link);
  const writing=editing?'':`${bodyMarkup}${caption}${collapsed?'':voiceRecordMarkup(note,{matchLocalOriginals:true})}${pendingMedia}`;
  const mediaHint=hasSearchMedia?' · '+t('notes.originalRecording'):'';
  const hitLabel=!searchCompact?'':snippet.count>1?t('notes.hitPosition',{index:snippet.index+1,count:snippet.count}):t('notes.searchHitOne');
  const hitNav=searchCompact&&snippet.count>1?`<span class="search-hit-nav"><button type="button" class="text-button" data-search-hit="prev" data-record-id="${id}" data-hit-total="${snippet.count}" aria-label="${esc(t('notes.previousHit'))}" title="${esc(t('notes.previousHit'))}">‹</button><button type="button" class="text-button" data-search-hit="next" data-record-id="${id}" data-hit-total="${snippet.count}" aria-label="${esc(t('notes.nextHit'))}" title="${esc(t('notes.nextHit'))}">›</button></span>`:'';
  const canExpand=searchCompact&&(snippet.truncated||hasSearchMedia||excerpt?.full===false||(excerpt?.start||0)>0||searchTitle.endsWith('…'));
  const searchControls=searchCompact?`<div class="search-result-meta"><span>${esc(hitLabel+mediaHint)}</span><span class="search-result-actions">${hitNav}${canExpand?`<button type="button" class="text-button" data-search-expand="${id}" aria-expanded="${String(expanded)}">${esc(t(expanded?'notes.collapseOriginal':'notes.expandOriginal'))}</button>`:''}</span></div>`:'';
  // A folded snippet no longer shows inline tags at the end of a long note.
  // Keep the note's own personal tags reachable without expanding the original.
  const resultTags=collapsed?[...new Set((note.tags||[]).filter(tag=>typeof tag==='string'&&tag.startsWith('#')&&!isInternalSourceTag(tag)))].map(tag=>`<button type="button" class="record-tag" data-action="record-tag" data-record-tag="${esc(tag)}" data-tag-record="${id}">${esc(tag)}</button>`).join(''):'';
  const searchTagRow=resultTags?`<div class="search-result-tags">${resultTags}</div>`:'';
  const details=editing?'':`${searchControls}${searchTagRow}${hasDraft&&!appliedQuery?'<button type="button" class="text-button" data-resume-inline-edit="'+id+'">'+esc(t('notes.resumeEdit'))+'</button>':''}${appliedQuery?'':followUpMarkup(note)+libraryMarkup(note)+workMarkup(note)}`;
  const canSwipe = !editing && !note.pendingSync && Number.isSafeInteger(note.version) && note.version > 0
   && host.capabilities?.()?.focused_card_discussions === true;
  const attributes = outbox ? 'data-local-pending' : canSwipe ? 'data-note-reference-swipe="' + note.version + '"' : '';
  return desktopCard({id:note.id,attributes,timestamp:stamp,
   stampTitle:outbox?t('notes.waitingSync'):t('notes.versionLabel',{version:note.version}),badges,actions,
   writing,attachments,photoFirst,photoCopyLength,editor:editing?inline.markup(note.id):null,details});
 }
 // The scrollbar covers all loaded records. Only the viewport, a buffer in
 // both directions and active cards have live editors, players and Markdown.
 const cardNodes=new Map(),cardHeights=new Map();
 const OVERSCAN=6,SHIFT=2;
 let windowStart=0,windowEnd=0,windowRecords=[],revealId=null,rowGap=12;
 function windowRange(length,anchor){
  // Allow even a screen full of the shortest cards. Move a few at a time
  // so ordinary scrolling does not rebuild the window for every new row.
  const size=Math.max(20,Math.ceil(scroller.clientHeight/64)+2*OVERSCAN);
  const start=Math.max(0,Math.min(length-size,Math.floor((anchor-OVERSCAN)/SHIFT)*SHIFT));
  return {start,end:Math.min(length,start+size)};
 }
 function estimatedHeight(note){
  const known=cardHeights.get(note.id);
  if(known?.version===note.version)return known.height;
  // Estimates are only used for notes the reader hasn't visited yet.
  return 88+Math.floor((note.text?.length||0)/50)*26+(note.assets?.length?140:0);
 }
 function gapBefore(start,end,cursor){
  if(start>=end)return;
  let height=-rowGap;
  for(let i=start;i<end;i++)height+=estimatedHeight(windowRecords[i])+rowGap;
  const gap=list.ownerDocument.createElement('div');
  gap.setAttribute('aria-hidden','true');
  gap.dataset.noteGap=start;
  gap.dataset.end=end;
  gap.style.height=height+'px';
  list.insertBefore(gap,cursor);
 }
 function cardSignature(note,flags){
  const assets=note.assets||[];
  return JSON.stringify([
   note.version,note.updated_at||'',note.captured_at||'',note.created_at||'',
   note.text,assets,host.pendingEdit?.(note.id)||note.pendingEdit,
   note.tags,note.pendingSync?1:0,note.pendingFailure?1:0,note.pendingAttachments||0,
   derivedRecordBody(note)?1:0,note.derivedTranscript?1:0,note.meta?.text_layer||'',
   note.meta?.transcript,note.captureVoicePreview||voicePreviews.get(note.id),
   note.meta?.capture_context?JSON.stringify(note.meta.capture_context):'',
   note.library_organization?JSON.stringify(note.library_organization):'',
   note.meta?.annotation_source?.record_id,followUps.get(note.id)?.map(item=>[item.id,item.version]),flags
  ]);
 }
 // Cards that must stay in the document whatever the window is: an open editor,
 // a playing original and the card that currently holds focus.
 function pinnedRecordIds(records,editing){
  const pinned=new Set();
  const focused=document.activeElement?.closest?.('[data-record]');
  if(focused&&list.contains(focused))pinned.add(focused.dataset.record);
  for(const audio of list.querySelectorAll('audio')){if(audio.paused)continue;const card=audio.closest('[data-record]');if(card)pinned.add(card.dataset.record);}
  for(const note of records)if(editing(note.id))pinned.add(note.id);
  return pinned;
 }
 function reconcileCards(records,emptyMarkup,drafts,editing,anchorId,moving=false){
  if(!records.length){
   cardNodes.clear();windowRecords=[];windowStart=windowEnd=0;
   reconcileVoiceDOM(list,emptyMarkup);return [];
  }
  const anchor=anchorId?records.findIndex(note=>note.id===anchorId):0;
  const {start,end}=windowRange(records.length,Math.max(0,anchor));
  const pinned=pinnedRecordIds(records,editing);
  const mounted=[];
  for(let index=0;index<records.length;index++){
   if(index>=start&&index<end||pinned.has(records[index].id))mounted.push(index);
  }
  const kept=new Set(mounted.map(index=>records[index].id));
  // Batch layout reads before any writes. Only measure a card as it leaves
  // the window. Its old height then replaces it in the gap at the same spot.
  if(records.length>end||start)rowGap=parseFloat(getComputedStyle(list).rowGap)||0;
  for(const [id,entry] of cardNodes){
   if(kept.has(id)||entry.node.classList.contains('is-editing'))continue;
   const height=entry.node.getBoundingClientRect().height;
   if(height)cardHeights.set(id,{version:entry.version,height});
  }
  windowRecords=records;windowStart=start;windowEnd=end;
  for(const [id,entry] of cardNodes){
   if(!kept.has(id)){entry.node.remove();cardNodes.delete(id);}
  }
  for(const gap of list.querySelectorAll(':scope > [data-note-gap]'))gap.remove();
  const capabilityStamp=host.source+'|'+JSON.stringify(host.capabilities?.()||null);
  const workStamps=new Map();
  for(const item of work){
   if(!visibleWork(item))continue;
   workStamps.set(item.record_id,(workStamps.get(item.record_id)||'')+JSON.stringify([replies.checked,item.run_id,item.version,item.source_version,item.status,item.scope,item.agent_name,item.agent_id,item.text,item.truncated?1:0]));
  }
  let cursor=list.firstChild,previous=0;
  for(const index of mounted){
   gapBefore(previous,index,cursor);
   previous=index+1;
   const note=records[index];
   if(moving&&cardNodes.has(note.id)){
    // Scrolling alone changes no card inputs. Leave retained DOM untouched.
    cursor=cardNodes.get(note.id).node.nextSibling;
    continue;
   }
   const id=note.id,isEditing=editing(id),hasDraft=drafts.has(id),receipt=libraryReceipts.get(id);
   const signature=cardSignature(note,[isEditing?1:0,hasDraft?1:0,pins[id]?1:0,unreadWriting.has(id)?1:0,workStamps.get(id)||'',receipt?receipt.version+':'+JSON.stringify(receipt.organization||null):'',capabilityStamp,expandedSearch.has(id+'|'+(feed.summary().query||''))?1:0,'q:'+(feed.summary().query||''),searchHits.get(id+'|'+(feed.summary().query||''))||0].join('|'));
   let entry=cardNodes.get(id);
   if(!entry||isEditing||entry.signature!==signature){
    const markup=noteMarkup(note,isEditing,hasDraft);
    let node=entry?.node;
    if(node?.isConnected){
     const patched=reconcileVoiceNode(node,markup);
     if(patched.node!==node){node.remove();node=patched.node;}
    }else{
     const template=list.ownerDocument.createElement('template');template.innerHTML=markup;
     node=template.content.firstElementChild;
    }
    if(!node){cardNodes.delete(id);continue;}
    entry={node,signature,version:note.version};cardNodes.set(id,entry);
   }
   entry.index=index;
   if(entry.node!==cursor)list.insertBefore(entry.node,cursor);
   cursor=entry.node.nextSibling;
  }
  while(cursor){const next=cursor.nextSibling;cursor.remove();cursor=next;}
  gapBefore(previous,records.length,null);
  return mounted.map(index=>records[index]);
 }
 function readingPosition(){
  if(scrollPort&&scroller.scrollTop<=1)return {top:0};
  const top=scroller.getBoundingClientRect().top;
  const card=list.children[firstCardAfter(top)];
  let offset=card?card.getBoundingClientRect().top-top:0;
  if(card?.hasAttribute('data-note-gap')){
   // A scrollbar drag can land beyond the buffer. Locate the corresponding
   // record inside this gap, including gaps on either side of a pinned edit.
   const end=Number(card.dataset.end);
   let index=Number(card.dataset.noteGap);
   while(index<end-1){
    const span=estimatedHeight(windowRecords[index])+rowGap;
    if(offset+span>0)break;
    offset+=span;index++;
   }
   return {id:windowRecords[index].id,index,offset,top:scroller.scrollTop,estimated:true};
  }
  return {id:card?.dataset.record,offset,top:scroller.scrollTop};
 }
 function restoreReadingPosition({id,offset,top,estimated}){
  const anchor=cardNodes.get(id)?.node;
  if(anchor){
   const box=anchor.getBoundingClientRect();
   const delta=box.top-scroller.getBoundingClientRect().top-(estimated?Math.max(offset,1-box.height):offset);
   if(Math.abs(delta)>=1)scroller.scrollTop+=delta;
  }else if(scroller.scrollTop!==top)scroller.scrollTop=top;
 }
 function rememberReadingPosition(){
  const scope=desktopScopeKey(feed.summary()),position=readingPosition();
  return ()=>{
   if(current()&&scroller.clientHeight&&desktopScopeKey(feed.summary())===scope)restoreReadingPosition(position);
  };
 }
 // Search matches are painted as CSS highlights, so the reading stream keeps its
 // exact text nodes: selection, inline editing and card reconciliation are untouched.
 const SEARCH_HIGHLIGHT='tormie-notes-search';
 let firstHit;
 const searchHighlightPattern=terms=>{const source=[...new Set(terms)].filter(Boolean).map(term=>term.replace(/[.*+?^${}()|[\]\\$]/g,'\\$&')).join('|');return source?new RegExp(source,'giu'):null;};
 function paintSearchMatches(query){
  firstHit=new WeakMap();
  if(!globalThis.CSS?.highlights||!globalThis.Highlight)return;
  const question=/[？?]$|哪些|什么|什麼|如何|哪位|为什么/u.test(query);
  const pattern=query?searchHighlightPattern(noteFilterTerms(query).filter(term=>
   !question||!/^(?:人|我|过|過|谁|誰|哪些|什么|什麼|的|了|是|在|哪|些)$/u.test(term))):null;
  if(!pattern){CSS.highlights.delete(SEARCH_HIGHLIGHT);return;}
  const ranges=new Highlight();
  for(const body of list.querySelectorAll('.record-body')){
   const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(node.parentElement?.closest('textarea,input,svg,script,style,mark.search-hit'))continue;
    pattern.lastIndex=0;
    for(let match=pattern.exec(node.data);match;match=pattern.exec(node.data)){
     if(!match[0].length){pattern.lastIndex++;continue;}
     const range=document.createRange();
     range.setStart(node,match.index);range.setEnd(node,match.index+match[0].length);
     if(!firstHit.has(body))firstHit.set(body,range);
     ranges.add(range);
    }
   }
  }
  CSS.highlights.set(SEARCH_HIGHLIGHT,ranges);
 }
 function render(snapshot){
  if(!current())return;if(composing){pendingRender=true;return;}
  const state=snapshot ?? feed.view();
  onMonthChange(state,dates);
  const scope=desktopScopeKey(state),position=readingPosition();
  const changed=renderedScope!==scope;
  if(changed&&renderedScope!==null){
   list.querySelector('[data-deep-result]')?.removeAttribute('data-deep-result');
   saveStatus.hidden=true;saveStatus.textContent='';
   positions.delete(renderedScope);
   positions.set(renderedScope,position);
   if(positions.size>7)positions.delete([...positions.keys()].find(key=>key!==searchOrigin));
  }
  // A new scope keeps the notes already on screen until its own first page arrives.
  const wasAwaiting=list.hasAttribute('data-pending-scope');
  const awaiting=changed&&renderedScope!==null&&state.loading&&state.requestKind==='initial'&&!state.records.length&&!state.error&&!!list.querySelector(':scope > [data-record]');
  if(awaiting){
   if(!wasAwaiting)menu.close();
   list.inert=true;
   list.setAttribute('data-pending-scope','');
   list.toggleAttribute('data-search-awaiting',!!state.query);
   updateSearchContext(state);
   scopeLabel.textContent=state.tag?t('notes.tagged',{tag:state.tag}):'';
   root.querySelector('[data-note-cache]').textContent=t(host.source==='web'?'notes.cacheWeb':'notes.cacheMac');root.querySelector('[data-note-cache]').hidden=!state.cached;
   updateFilterStatus();
   clear.hidden=!state.tag;
   if(!wasAwaiting){clearTimeout(loadingTimer);loadingTimer=null;showInitialLoading=false;}
   if(!showInitialLoading&&!loadingTimer)loadingTimer=setTimeout(()=>{loadingTimer=null;showInitialLoading=true;render();},180);
   const label=showInitialLoading?t('notes.loading'):'';
   if(continuation.textContent!==label)continuation.textContent=label;
   return;
  }
  list.inert=false;
  list.removeAttribute('data-pending-scope');
  list.removeAttribute('data-search-awaiting');
  const restore=changed?(positions.get(scope)||{top:0}):position;
  const showAtTop=state.sort==='newest'&&!changed&&position.top<10&&isUnfilteredDesktopScope(state)&&newNoteID&&list.firstElementChild?.dataset.record!==newNoteID;
  renderedScope=scope;
  for(const note of host.pendingRecords?.()||[])localRecords.set(note.id,note);for(const note of state.records)localRecords.delete(note.id);
  inline.beforeRender();
  const local=new Map([...localRecords,...outboxRecords]);
  for(const saved of state.records){
   local.delete(saved.id);
   outboxRecords.delete(saved.id);
  }
  const showPending=isUnfilteredDesktopScope(state)&&(state.sort==='newest'||state.pages&&!state.hasMore);
  const pending=showPending?[...local.values()]:[];
  const records=[...pending,...state.records].sort((a,b)=>
   (state.sort==='newest'?Number(b.id===newNoteID)-Number(a.id===newNoteID):0)||Number(a.search_match==='spelling')-Number(b.search_match==='spelling')||Number(!!pins[b.id])-Number(!!pins[a.id])||compareRecordOrder(a,b,state.sort));

  const emptyTag=state.tag&&!state.query&&!state.from&&!state.before?t('notes.noTag',{tag:state.tag}):null;
  const drafts=edits(),editing=id=>recoveryOpen!==id&&inline.isEditing(id);
  const emptyMarkup=state.loading||state.error||state.nextSearchStage==='spelling'?'':state.query.trim()
   ?`<div class="no-records"><span class="no-records-mark" aria-hidden="true">${icon('search',24)}</span><p role="status">${esc(t('notes.noMatch',{query:state.query.trim()}))}</p><p>${esc(t('notes.retry'))}</p><button type="button" data-empty-clear aria-label="${esc(t('notes.clearThis'))}">${esc(t('notes.clear'))}</button></div>`
   :'<p class="no-records">'+esc(emptyTag||(!isUnfilteredDesktopScope(state)?t('notes.empty'):t('notes.first')))+'</p>';
  // A reveal request wins, then a new note that belongs at the very top, then the
  // position this scope had before its cards were rebuilt.
  const anchorId=revealId||(showAtTop?records[0]?.id:restore.id);
  revealId=null;
  if(mac){
   followUps.clear();
   for(const item of records){
    const parent=item.meta?.annotation_source;
    if(!parent?.record_id||item.pendingSync||parent.record_id===item.id||!Number.isSafeInteger(parent.version))continue;
    if(!followUps.has(parent.record_id))followUps.set(parent.record_id,[]);
    followUps.get(parent.record_id).push(item);
   }
  }
  const mounted=reconcileCards(records,emptyMarkup,drafts,editing,anchorId);
  // Browser-local timing only. Do not record note IDs, text or account details.
  if(measureOpening&&state.records.length){
   measureOpening=false;
   requestAnimationFrame(()=>{
    if(current()&&list.querySelector('[data-record]')?.getClientRects().length)
     performance.mark('tormie:notes-frame');
    else measureOpening=true;
   });
  }
  paintSearchMatches(state.query);
  renderDrafts(drafts);
  voices.sync(list,mounted);inline.attach(root.closest('.records-pane')||root);
  if(showAtTop||!changed&&manualRevealGeneration===feed.scopeGeneration&&position.top<=1)scroller.scrollTop=0;
  else restoreReadingPosition(restore);
  updateSearchContext(state);
  const clearEmpty=list.querySelector('[data-empty-clear]');if(clearEmpty)clearEmpty.onclick=clearSearch;
  let tagLabel=state.tag;
  if(state.tag){
   tagLabel=t('notes.tagged',{tag:state.tag});
   if(Number.isSafeInteger(state.total)){
    const key=(state.query?'notes.taggedCountMatching':'notes.taggedCount')+(state.total===1?'One':'');
    tagLabel=t(key,{label:tagLabel,count:state.total.toLocaleString()});
   }
  }
  scopeLabel.textContent=tagLabel||'';
  root.querySelector('[data-note-cache]').textContent=t(host.source==='web'?'notes.cacheWeb':'notes.cacheMac');root.querySelector('[data-note-cache]').hidden=!state.cached;
  updateFilterStatus();
  positionFilters();
  clear.hidden=!state.tag;
  viewNewNote.hidden=!viewNewNoteID;
  if(changed||state.requestKind!=='initial'){
   clearTimeout(loadingTimer);loadingTimer=null;showInitialLoading=false;
  }
  if(state.requestKind==='initial'&&!loadingTimer&&!showInitialLoading){
   loadingTimer=setTimeout(()=>{loadingTimer=null;showInitialLoading=true;render();},180);
  }
  if(state.error){
   const text=document.createTextNode(state.error+' ');
   const retry=document.createElement('button');
   retry.textContent=t('notes.tryAgain');
   retry.onclick=()=>state.failedAppend?feed.next({retry:true}):feed.refresh();
   continuation._moreMarkup='';
   if(continuation.firstChild?.textContent!==text.textContent||!continuation.querySelector('button'))continuation.replaceChildren(text,retry);
  }else if(state.query&&state.pages&&state.hasMore&&!state.loading){
   const loaded=state.loadedCount??state.records?.length??0;
   const total=Number.isSafeInteger(state.total)&&state.total>=loaded?state.total:null;
   const markup=`<span>${esc(total?t('notes.searchShownMoreTotal',{loaded:loaded.toLocaleString(),total:total.toLocaleString()}):t('notes.searchShownMore',{count:loaded.toLocaleString()}))}</span> <button type="button" class="text-button" data-search-more>${esc(t('notes.loadMore'))}</button>`;
   if(continuation._moreMarkup!==markup){continuation._moreMarkup=markup;continuation.innerHTML=markup;}
  }else{
   continuation._moreMarkup='';
   const label=state.requestKind==='initial'&&showInitialLoading?t('notes.loading'):state.requestKind==='append'?t('notes.loadingMore'):'';
   if(continuation.textContent!==label)continuation.textContent=label;
  }
 }
 // Twelve short notes may fit entirely on a large display. In that case the
 // usual scroll event cannot fire. Recheck after layout, including a resize.
 function fillViewport(){
  if(!current()||root.hidden||!scroller.clientHeight||scroller.scrollHeight>scroller.clientHeight)return;
  const state=feed.summary();
  if(state.pages&&!state.loading&&!state.error&&!state.query&&!state.tag&&!state.from&&!state.before&&state.sort==='newest')void feed.next();
 }
 const viewportObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(entries=>{
  if(!current()||list.inert)return;
  if(entries.some(entry=>entry.target===scroller))moveWindow();
  if(host.openingPageSize)fillViewport();
 }):null;
 viewportObserver?.observe(scroller);
 if(host.openingPageSize)viewportObserver?.observe(list);
 function autoPage(){
  const height=scroller.clientHeight;
  if(!current()||root.hidden||!height||scroller.scrollHeight-scroller.scrollTop-height>=Math.max(600,(mac?6:2)*height)){
   pendingPageScope=null;
   return;
  }
  const state=feed.summary();
  // A reader who reaches the end while a read is still in flight must get the next
  // page once it finishes, whatever kind of read it was. Waiting only for a refresh
  // left an appended or first page that did not fill the viewport looking finished.
  pendingPageScope=state.loading?desktopScopeKey(state):null;
  if(!state.loading)void feed.next();
 }
 function resumeScrollPage(state){
  if(!pendingPageScope)return;
  const scope=desktopScopeKey(state);
  if(pendingPageScope!==scope){pendingPageScope=null;return;}
  if(state.loading)return;
  pendingPageScope=null;
  if(!state.error)queueMicrotask(()=>{if(desktopScopeKey(feed.summary())===scope)autoPage();});
 }
 function moveWindow(){
  if(!current()||!windowRecords.length||!scroller.clientHeight)return;
  const position=readingPosition();
  const index=position.index??cardNodes.get(position.id)?.index??0;
  const {start,end}=windowRange(windowRecords.length,index);
  if(start===windowStart&&end===windowEnd)return;
  const bottom=position.estimated&&scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<=1;
  const editing=id=>recoveryOpen!==id&&inline.isEditing(id);
  const players=list.querySelectorAll('[data-voice-slot]');
  const mounted=reconcileCards(windowRecords,'',edits(),editing,position.id,true);
  if(feed.summary().query)paintSearchMatches(feed.summary().query);
  const slots=list.querySelectorAll('[data-voice-slot]');
  if(players.length!==slots.length||Array.from(slots).some((slot,i)=>slot!==players[i]))voices.sync(list,mounted);
  if(bottom)scroller.scrollTop=scroller.scrollHeight;
  else restoreReadingPosition(position);
 }
 // Bring one record into the document when the window no longer holds it.
 function reveal(id){
  if(!id||!current()||list.querySelector('[data-record="'+CSS.escape(id)+'"]'))return;
  if(!windowRecords.some(note=>note.id===id))return;
  revealId=id;render();
 }
 // Let WebKit paint a normal scroll from the buffer before creating the
 // next cards. A scrollbar jump can cross the entire buffer in one event.
 let windowTimer,workTimer,lastWindowTop=0;
 function updateWindow(){
  windowTimer=null;
  if(list.inert||!current())return;
  moveWindow();
  lastWindowTop=scroller.scrollTop;
  autoPage();
 }
 scroller.addEventListener('scroll',()=>{
  if(list.inert||!current())return;
  clearTimeout(workTimer);
  workTimer=setTimeout(()=>{workTimer=null;void refreshWork({reuseRange:true});},100);
  if(Math.abs(scroller.scrollTop-lastWindowTop)>=scroller.clientHeight/2){
   clearTimeout(windowTimer);
   updateWindow();
  }else if(!windowTimer)windowTimer=setTimeout(updateWindow,0);
 },{passive:true});
 // Use the logical order, including unmounted cards. Focusing a tall result
 // normally scrolls to its top and can leave the matching sentence offscreen.
 function focusResult(index){
  const note=windowRecords[index];
  if(!note)return;
  list.querySelector('[data-deep-result]')?.removeAttribute('data-deep-result');
  reveal(note.id);
  const card=cardNodes.get(note.id)?.node;
  if(!card||list.inert)return;
  card.focus({preventScroll:true});
  const frame=scroller.getBoundingClientRect();
  const box=card.getBoundingClientRect();
  if(box.height<=frame.height){
   card.scrollIntoView({block:'nearest'});
   return;
  }
  const hit=searchQuery&&firstHit?.get(card.querySelector('.record-body'))?.getBoundingClientRect();
  // Pointer down transfers focus before click. Keep the header under the
  // pointer while the reader operates its menu, even in unfocused WebKit.
  card.toggleAttribute('data-deep-result',!!hit?.height&&frame.height>=180);
  const header=card.querySelector('.card-record-header');
  const inset=header&&getComputedStyle(header).position==='sticky'?header.offsetHeight:0;
  const context=inset+Math.floor(Math.max(0,frame.height-inset)/3);
  const top=hit?.height?Math.max(box.top,hit.top-context):box.top;
  scroller.scrollTop+=top-frame.top;
 }
 async function focusAfterPage(target){
  const generation=feed.scopeGeneration;
  await feed.next();
  if(!current()||generation!==feed.scopeGeneration||target!==document.activeElement||
     searchQuery&&feed.summary().query!==effectiveQuery()||list.inert)return;
  const index=windowRecords.findIndex(note=>note.id===target.dataset.record);
  if(index>=0)focusResult(index+1);
 }
 feedRegion.addEventListener('keydown',event=>{
  const contextTarget=event.target;
  if(current()&&!event.defaultPrevented&&!event.isComposing&&event.keyCode!==229&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&
     (event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)&&!list.inert&&
     contextTarget.matches?.('[data-record]:not(.is-editing)')){
   const note=record(contextTarget.dataset.record),button=contextTarget.querySelector('[data-desktop-menu]');
   if(note&&button){event.preventDefault();event.stopPropagation();openCardMenu(note,button);}
   return;
  }
  if(current()&&!event.defaultPrevented&&!event.isComposing&&event.keyCode!==229&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey){
   const target=event.target;
   const arrows=event.key==='ArrowDown'||event.key==='ArrowUp';
   const scopeReady=!searchQuery||feed.summary().query===searchQuery;
   if(arrows&&target.matches('[data-record]:not(.is-editing)')&&!list.inert&&scopeReady){
    const index=windowRecords.findIndex(note=>note.id===target.dataset.record);
    if(index<0)return;
    const next=index+(event.key==='ArrowDown'?1:-1);
    if(next<0){
     event.preventDefault();
     if(!searchQuery)return;
     const opener=searchOpener;
     search.focus({preventScroll:true});
     searchOpener=opener;
    }else if(next<windowRecords.length){
     event.preventDefault();
     focusResult(next);
    }else{
     event.preventDefault();
     void focusAfterPage(target);
    }
    return;
   }
   if(event.key==='Escape'&&(search.value||searchOpener)&&!target.closest('input,textarea,select,[contenteditable]')){
    event.preventDefault();event.stopPropagation();dismissSearch();return;
   }
   if(event.key==='Enter'&&!event.repeat&&target.matches('[data-record]:not(.is-editing)')){
    const note=record(target.dataset.record);
    if(note?.version>0&&!note.pendingSync){event.preventDefault();event.stopPropagation();onOriginal(source(note),target);return;}
   }
  }
  if(event.target!==feedRegion||event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!current()||list.inert)return;
  if(event.key==='ArrowDown'&&(!searchQuery||feed.summary().query===searchQuery)){
   event.preventDefault();
   if(windowRecords.length)focusResult(0);
   return;
  }
  if(event.key!=='PageDown'&&event.key!=='PageUp')return;
  event.preventDefault();
  const page=Math.max(1,scroller.clientHeight-32);
  scroller.scrollTop+=event.key==='PageDown'?page:-page;
 });
 function openFilters(tag=feed.summary().tag){
  if(!searchQuery)refineMedia='';
  const query=effectiveQuery(),previous=feed.summary();
  if(query&&!previous.query)searchOrigin=desktopScopeKey(previous);
  const opening=feed.open({query,tag,...captureRange()},{retainScope:searchOrigin});
  if(!query)searchOrigin=null;
  return opening;
 }
 function commitSearchInput(){
  clearTimeout(searchTimer);
  searchQuery=search.value.trim();
  searchClear.hidden=!search.value;
  const state=feed.summary();
  updateSearchContext(state);
  if(effectiveQuery()!==state.query)searchTimer=setTimeout(()=>{
   if(effectiveQuery()!==feed.summary().query)void openFilters();
  },180);
 }
 searchContext.addEventListener('click',event=>{
  const button=event.target.closest('[data-search-media]');
  if(!button||!current())return;
  const kind=button.dataset.searchMedia||'';
  if(kind===refineMedia)return;
  refineMedia=kind;expandedSearch.clear();searchHits.clear();
  if(!search.value.trim()){updateSearchContext(feed.summary());return;}
  commitSearchInput();clearTimeout(searchTimer);
  updateSearchContext(feed.summary());
  if(effectiveQuery()!==feed.summary().query)void openFilters();
 });
 search.oninput=event=>{if(!searchComposing&&!event.isComposing)commitSearchInput();};
 search.addEventListener('compositionstart',()=>{searchComposing=true;clearTimeout(searchTimer);});
 search.addEventListener('compositionend',()=>{searchComposing=false;commitSearchInput();});
 function clearSearchInput(){
  clearTimeout(searchTimer);
  searchComposing=false;
  refineMedia='';
  search.value=searchQuery='';
  searchClear.hidden=true;
 }
 function clearSearch({focus=true}={}){
  clearSearchInput();
  if(focus)search.focus({preventScroll:true});
  return openFilters();
 }
 function rememberSearchOpener(node){
  if(!(node instanceof HTMLElement)||node===document.body||searchRoot.contains(node))return;
  // Pointer down and shortcuts arrive before focus moves. The subsequent
  // focus event can already have replaced the rich editor's selection.
  if(node===searchOpener?.node&&node!==document.activeElement)return;
  const selection=node.isContentEditable&&window.getSelection();
  const range=selection?.rangeCount&&node.contains(selection.getRangeAt(0).commonAncestorContainer)
   ?selection.getRangeAt(0).cloneRange():null;
  const backward=range&&!range.collapsed&&selection.anchorNode===range.endContainer&&selection.anchorOffset===range.endOffset;
  searchOpener={node,recordID:node.closest('[data-record]')?.dataset.record,range,backward};
 }
 function dismissSearch(){
  const opener=searchOpener;
  searchOpener=undefined;
  const opening=search.value?clearSearch({focus:false}):null;
  if(onDismissSearch())return;
  const restore=()=>{
   if(opener?.recordID)reveal(opener.recordID);
   const original=opener?.node,card=opener?.recordID&&list.querySelector('[data-record="'+CSS.escape(opener.recordID)+'"]');
   const target=original?.isConnected&&original.getClientRects().length&&!original.closest('[inert]')?original:card;
   (target||feedRegion).focus({preventScroll:true});
   const range=opener?.range;
   if(range&&target===original&&target===document.activeElement&&target.contains(range.commonAncestorContainer)){
    const start=[range.startContainer,range.startOffset],end=[range.endContainer,range.endOffset];
    if(opener.backward)window.getSelection()?.setBaseAndExtent(...end,...start);
    else window.getSelection()?.setBaseAndExtent(...start,...end);
   }
   return !!target;
  };
  if(!restore()&&opening)void opening.then(()=>{if(current()&&document.activeElement===feedRegion)restore();});
 }
 searchClear.onclick=clearSearch;
 search.addEventListener('keydown',event=>{
  if(searchComposing||event.isComposing||event.keyCode===229)return;
  if(event.key==='Enter'&&!event.defaultPrevented){
   if(event.metaKey||event.ctrlKey){
    if(event.metaKey===event.ctrlKey||event.altKey||event.shiftKey)return;
    event.preventDefault();event.stopPropagation();
    if(!event.repeat)ask.click();
    return;
   }
   event.preventDefault();clearTimeout(searchTimer);
   if(effectiveQuery()!==feed.summary().query)void openFilters();
  }
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();
   dismissSearch();
  }
  if(event.key==='ArrowDown'&&!list.inert&&!event.defaultPrevented&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&feed.summary().query===searchQuery){
   if(windowRecords.length){event.preventDefault();focusResult(0);}
  }
 });
 const focusSearch=opener=>{
  rememberSearchOpener(opener);
  search.focus({preventScroll:true});
  if(mac&&document.activeElement!==search)search.focus();
 };
 function applyOrder(value){
  clearTimeout(searchTimer);
  order.value=noteSort=value;
  updateFilterStatus();closeFilters(true);void openFilters();
 }
 order.onchange=()=>applyOrder(order.value);
 function applyDates(start,end){
  if(start&&end&&start>end){dateError.textContent=t('notes.endDateInvalid');dateError.hidden=false;dateForm.elements.end.focus();positionFilters();return;}
  closeFilters(true);
  if(dates.start===start&&dates.end===end)return;
  clearTimeout(searchTimer);dates={start,end};updateFilterStatus();void openFilters();
 }
 dateForm.onsubmit=event=>{
  event.preventDefault();applyDates(dateForm.elements.start.value,dateForm.elements.end.value);
 };
 dateForm.querySelector('[data-clear-date]').onclick=()=>applyDates('','');
 allNotes.onclick=()=>{
  closeFilters(true);
  if(!dates.start&&!dates.end&&!feed.summary().tag)return;
  clearTimeout(searchTimer);dates={start:'',end:''};updateFilterStatus();onTagScope(null);void openFilters('');
 };
 ask.onclick=()=>askSearch(ask.dataset.agent==='true');
 askRelated.onclick=()=>{askMenu.hidePopover();return askSearch(true);};
 askMatches.onclick=()=>{askMenu.hidePopover();return askSearch(false);};
 async function askSearch(deep){
  const q=searchQuery;
  if(!current()||!q||searchComposing||ask.disabled)return;
  const {tag}=feed.summary(),{from,before,sort}=captureRange();
  ask.disabled=optionsButton.disabled=true;
  try { await onAskAI({q,sort,...(deep?{mode:'question'}:{}),...(tag?{tag}:{}),...(from?{captured_from:from}:{}),...(before?{captured_before:before}:{})}); }
  finally { ask.disabled=optionsButton.disabled=false; }
 }
 const selectTag=async tag=>{
  if(!current())return;
  clearTimeout(searchTimer);
  onTagScope(tag);
  await openFilters(tag||'');
 };
 clear.onclick=()=>{
  closeFilters(true);
  void selectTag(null);
 };
 /** The Notes item means every note, so it returns from any tag, date or keyword scope. */
 const clearScope=()=>{
  if(!current())return false;
  closeFilters();
  const {tag,query}=feed.summary();
  if(!tag&&!query&&!search.value&&!dates.start&&!dates.end)return false;
  clearSearchInput();searchOrigin=null;
  dates={start:'',end:''};updateFilterStatus();
  onTagScope(null);
  void openFilters('');
  return true;
 };
 list.addEventListener('click',event=>{
  const link=event.target.closest('[data-saved-link]');
  if(link){
   event.stopPropagation();
   void openLinked({id:link.dataset.savedLink,version:Number(link.dataset.version)},link);
   return;
  }
  const button=event.target.closest('[data-note-map]');
  if(!button)return;
  event.stopPropagation();void explore(record(button.dataset.noteMap),button);
 });
 function openCardMenu(note,button,point){
  if(!current()||!note||!button)return;
  menu.open({anchor:button,point,record:{...note,macSheet:mac&&!!host.platformActions?.openRecordWindow,referenceDraft:host.capabilities?.()?.focused_card_discussions===true&&!!root.ownerDocument.querySelector('[data-chat-page] textarea[name=message]')?.value.trim(),pinned:!!pins[note.id],discussionEntry:true,legacyReference:host.capabilities?.()?.focused_card_discussions===true,canOpenLibrary:!note.pendingSync&&host.capabilities?.()?.shared_library===true,canEditPlaces:!note.pendingSync&&!note.pendingEdit&&host.capabilities?.()?.note_places===true,canDeleteFromAccount:host.capabilities()?.record_trash===true,exploreConnections:!note.pendingSync&&!note.library_organization?.excluded&&note.version>0}});
 }
 const click=event=>{const button=event.target.closest('[data-desktop-work],[data-desktop-library-note],[data-desktop-share],[data-desktop-menu],[data-desktop-discuss],[data-desktop-original],[data-record-tag]');if(!button||!current())return;event.preventDefault();event.stopPropagation();if(button.dataset.desktopWork){const selected=work.find(item=>item.run_id===button.dataset.desktopWork);if(selected){const note=record(selected.record_id),ref=note?.version===selected.version?source(note):null;onWork(structuredClone(selected),ref&&(!selected.coordinate||selected.coordinate===ref.coordinate)?ref:null);}return;}if(button.dataset.recordTag){void selectTag(button.dataset.recordTag);return;}const note=record(button.dataset.desktopShare||button.dataset.desktopMenu||button.dataset.desktopDiscuss||button.dataset.desktopOriginal||button.dataset.desktopLibraryNote);if(!note)return;if(button.hasAttribute('data-desktop-share'))return onShare(note);if(button.hasAttribute('data-desktop-library-note'))return onLibrary(note);if(button.hasAttribute('data-desktop-menu'))return openCardMenu(note,button);else if(button.hasAttribute('data-desktop-discuss'))onDiscuss(source(note),{explore:canExplore(note)});else onOriginal(source(note),button);};

 const referenceSwipeStart = '.card-record-header,.note-markdown > :is(p,h1,h2,h3,h4,h5,h6)';
 const swipeEvents = new AbortController();
 let swipe;
 function clearReferenceSwipe() {
  swipe?.hint?.remove();
  swipe = null;
 }
 function referenceSwipeDistance(event, gesture) {
  return { horizontal: (event.clientX - gesture.x) * gesture.direction, vertical: Math.abs(event.clientY - gesture.y) };
 }
 document.addEventListener('pointerdown', event => {
  if (swipe && event.pointerType === 'touch' && event.pointerId !== swipe.id) clearReferenceSwipe();
 }, { capture: true, signal: swipeEvents.signal });
 list.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch') return;
  if (swipe) clearReferenceSwipe();
  if (!event.isPrimary || !current() || getSelection()?.isCollapsed === false) return;
  const target = event.target;
  if (!target.closest(referenceSwipeStart) || target.closest('a,button,input,textarea,[contenteditable],summary')) return;
  const card = target.closest('[data-note-reference-swipe]');
  const note = card && record(card.dataset.record);
  const version = Number(card?.dataset.noteReferenceSwipe);
  if (!note || note.version !== version) return;
  swipe = {
   id: event.pointerId, card, recordID: note.id, version, x: event.clientX, y: event.clientY,
   direction: getComputedStyle(card).direction === 'rtl' ? -1 : 1, startedAt: performance.now(), hint: null,
  };
 });
 list.addEventListener('pointermove', event => {
  if (event.pointerId !== swipe?.id) return;
  const { horizontal, vertical } = referenceSwipeDistance(event, swipe);
  if (!current() || !swipe.card.isConnected || getSelection()?.isCollapsed === false || horizontal < -12 || (vertical > 12 && horizontal <= vertical)
    || (!swipe.hint?.isConnected && performance.now() - swipe.startedAt > 500)) return clearReferenceSwipe();
  if (horizontal < 18 || horizontal < vertical * 1.5) {
   swipe.hint?.remove();
   swipe.hint = null;
   return;
  }
  if (!swipe.hint?.isConnected) {
   const hint = document.createElement('span');
   hint.className = 'desktop-note-swipe-hint';
   hint.setAttribute('aria-hidden', 'true');
   hint.textContent = 'Reference';
   swipe.card.append(hint);
   swipe.hint = hint;
  }
  swipe.hint.toggleAttribute('data-armed', horizontal >= 80 && horizontal >= vertical * 2);
 });
 list.addEventListener('pointerup', event => {
  if (event.pointerId !== swipe?.id) return;
  const gesture = swipe;
  const { horizontal, vertical } = referenceSwipeDistance(event, gesture);
  const armed = gesture.hint?.isConnected && gesture.hint.hasAttribute('data-armed');
  clearReferenceSwipe();
  if (!current() || !armed || horizontal < 80 || horizontal < vertical * 2 || getSelection()?.isCollapsed === false) return;
  if (!gesture.card.isConnected || Number(gesture.card.dataset.noteReferenceSwipe) !== gesture.version) return;
  const note = record(gesture.recordID);
  if (note?.version !== gesture.version || note.pendingSync) return;
  Promise.resolve().then(() => current() && onReference(source(note))).catch(error => { if (current()) onError(error); });
 });
 const cancelReferencePointer = event => { if (event.pointerId === swipe?.id) clearReferenceSwipe(); };
 list.addEventListener('pointercancel', cancelReferencePointer);
 list.addEventListener('lostpointercapture', cancelReferencePointer);
 list.addEventListener('contextmenu', clearReferenceSwipe);
 list.addEventListener('contextmenu',event=>{
  if(!current()||event.defaultPrevented||!event.target.closest)return;
  const card=event.target.closest('[data-record]');
  if(!card||!list.contains(card)||card.classList.contains('is-editing'))return;
  if(event.target.closest('a[href],input,textarea,select,[contenteditable],audio,video,dialog'))return;
  if(globalThis.getSelection?.()?.isCollapsed===false)return;
  const note=record(card.dataset.record),button=card.querySelector('[data-desktop-menu]');
  if(!note||!button)return;
  event.preventDefault();
  openCardMenu(note,button,{x:event.clientX,y:event.clientY});
 });
 root.addEventListener('click',click);
 root.addEventListener('click',event=>{
  const button=event.target.closest('[data-remove-saved-image]');
  if(button&&current())inline.removeSavedImage(button.closest('[data-record]').dataset.record,button.dataset.removeSavedImage);
 });
 root.addEventListener('click',handleDraftAction);
 function editAtSelection(note,point){
  const body=list.querySelector('[data-record="'+CSS.escape(note.id)+'"] .record-body');
  let anchor;
  if(body){
   const selection=document.getSelection();
   if(point){
    const range=document.caretRangeFromPoint?.(point.clientX,point.clientY);
    anchor=writingAnchor(body,range);
   }else if(selection?.rangeCount){
    anchor=writingAnchor(body,selection.getRangeAt(0));
   }
  }
  const preview=note.captureVoicePreview||voicePreviews.get(note.id);
  const canCorrect=preview&&!note.text&&!note.pendingEdit&&!derivedRecordBody(note)&&
   !note.meta?.transcript&&note.assets?.filter(a=>a.mime_type?.startsWith('audio/')).length===1;
  return inline.start(canCorrect?{...note,captureVoicePreview:preview}:note,0,anchor);
 }
 root.addEventListener('click',event=>{
  const button=event.target.closest('[data-edit-pending-voice]');
  const note=button&&record(button.closest('[data-record]').dataset.record);
  if(current()&&note?.canCorrectVoice&&note.captureVoicePreview)void editAtSelection(note);
 });
 root.addEventListener('dblclick',event=>{
  if(!current()||event.target.closest('button,a,input,textarea,[contenteditable],audio,video,.voice-player'))return;
  const id=event.target.closest('[data-record]')?.dataset.record,note=id&&record(id);
  if(!note||!(note.version>0||note.canCorrectVoice&&note.captureVoicePreview&&host.correctPendingVoice))return;
  // Rendered code is note text. Keep this accepted gesture in the shared
  // editor rather than bubbling into the Mac host's legacy local editor.
  event.preventDefault();event.stopPropagation();
  recoveryOpen=null;void editAtSelection(note,event);
 });
 root.addEventListener('compositionstart',()=>composing=true);root.addEventListener('compositionend',()=>{composing=false;if(pendingRender){pendingRender=false;render();}});
 viewNewNote.onclick=async()=>{
  const id=viewNewNoteID,note=id&&(record(id)||(newCapture?.id===id?newCapture:null));
  if(!note||!current())return;
  const card=list.querySelector('[data-record="'+CSS.escape(id)+'"]');
  if(note.pendingSync&&noteSort==='oldest'&&!card){
   const dialog=document.createElement('dialog');dialog.className='desktop-related desktop-pending-receipt';dialog.setAttribute('aria-label',t('notes.savedOnDevice'));
   const title=document.createElement('h2');title.textContent=t('notes.savedOnDevice');
   const detail=document.createElement('p');detail.textContent=t(note.pendingFailure?'notes.savedHereNeedRetry':'notes.waitingForSync')+' '+t('notes.filtersKept');
   const text=document.createElement('pre');text.textContent=note.text;
   const close=document.createElement('button');close.type='button';close.textContent=t('notes.close');close.onclick=()=>dialog.close();
   dialog.append(title,detail,text);
   const attachmentCount=note.pendingAttachments||note.assets?.length||0;
   if(attachmentCount){const attachments=document.createElement('p');attachments.textContent=t(attachmentCount===1?'notes.originalAttachmentSavedOne':'notes.originalAttachmentSavedOther',{count:attachmentCount});dialog.append(attachments);}
   dialog.append(close);dialog.addEventListener('close',()=>{dialog.remove();if(current())viewNewNote.focus({preventScroll:true});});root.append(dialog);dialog.showModal();return;
  }
  viewNewNoteID=null;
  if(card){card.scrollIntoView({block:'nearest'});card.focus({preventScroll:true});render();return;}
  if(!note.pendingSync){onOriginal(source(note));render();return;}
  clearSearchInput();
  dates={start:'',end:''};updateFilterStatus();
  onTagScope(null);
  const opening=openFilters('');
  list.querySelector('[data-record="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});
  await opening;
  if(current()){reveal(id);list.querySelector('[data-record="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});}
 };
 async function saved(note,receipt){
  if(!current()||!note)return;
  rememberVoicePreview(note.id,note.captureVoicePreview||receipt?.captureVoicePreview);
  if(receipt?.organization){
   libraryReceipts.set(note.id,{version:note.version,organization:receipt.organization});
   if(libraryReceipts.size>50)libraryReceipts.delete(libraryReceipts.keys().next().value);
  }
  if(receipt?.capture&&newNoteID!==note.id){
   const state=feed.view();
   newNoteID=note.id;
   viewNewNoteID=state.sort==='oldest'||!isUnfilteredDesktopScope(state)||scroller.scrollTop>10?note.id:null;
  }
  if(note.id===newNoteID)newCapture=note;
  if(receipt?.scope==='device'){
   localRecords.set(note.id,note);
   render();
   if(note.pendingSync)return;
  }else{
   const matchesPending=localRecords.has(note.id)||outboxRecords.has(note.id);
   localRecords.delete(note.id);
   outboxRecords.delete(note.id);
   feed.replace(note,{insert:matchesPending||receipt?.confirmedCapture||note.id===newNoteID});
  }
  await feed.refresh({background:true,afterCurrent:true});
 }
 async function confirmDeviceAudio(note){
  if(checkingSync.has(note.id))return;
  checkingSync.add(note.id);
  const stillPending=()=>current()&&outboxRecords.get(note.id)===note;
  try{
   const {record}=await host.request('/records/'+encodeURIComponent(note.id));
   if(stillPending()&&record?.id===note.id&&Number.isInteger(record.version)&&record.version>0)await saved(record);
  }catch(error){
   if(stillPending()&&[404,410].includes(error.status)){
    outboxRecords.delete(note.id);
    localRecords.delete(note.id);
    if(newCapture?.id===note.id){newCapture=null;newNoteID=null;viewNewNoteID=null;}
    render();
   }
  }finally{checkingSync.delete(note.id);}
 }
 const ready=Promise.all([
  feed.open(),
  (async()=>{
   const preference=await storage.read(replyKey).catch(()=>null);
   if(!current())return;
   replies.checked=preference?.show===true;
   replies.disabled=false;
   if(replies.checked)render();
  })(),
  (async()=>{
   if(host.source==='macos'){
    for(const id of await storage.read('desktop-writing-unread-v1')||[])unreadWriting.add(id);
    if(unreadWriting.size&&current())render();
   }
   pins=await storage.read('desktop-pins-v1')||host.initialPins||{};
   for(const key of await storage.keys('account-record-edit:')){
    if(key.endsWith(':media'))continue;
    const value=await storage.read(key),id=key.slice('account-record-edit:'.length);
    if(value&&typeof value.text==='string')retainedEdits.set(id,{...value,id});
   }
   if(current())render();
  })(),
 ]).catch(onError);
 return {
  replaceTranscript:saved=>{if(current())feed.replace(saved);},
  placeRecords:()=>current()?feed.snapshot().records:[],
  setLanguage(translate){
   t=translate;
   inline.relabel();
   updateAskLabels();
   updateFilterStatus();
   updateSearchContext(feed.summary());
   if(list.querySelector('.no-records'))render();
  },
  ready,selectTag,clearScope,closeFilters,prepareClose:inline.prepareClose,focusSearch,dismissSearch,saved,rememberReadingPosition,
  refresh:options=>options?.background&&options.maxAge&&workTimer?undefined:feed.refresh(options),
  editFocusedNote(){
   const card=document.activeElement?.closest('[data-record]');
   const note=card&&root.contains(card)?record(card.dataset.record):null;
   if(current()&&note?.version>0){recoveryOpen=null;void editAtSelection(note);}
  },
  scopeGeneration:()=>feed.scopeGeneration,repaint:()=>render(),
  markWritingUnread,
  refreshManually:()=>feed.refresh({manual:true}),
  keepRefreshAtTop(){
   manualRevealGeneration=feed.scopeGeneration;
   return ()=>{manualRevealGeneration=null;};
  },
  closeDrafts(){
   retireDraftLookup();
   const details=getDraftRoot()?.closest('details');
   if(details)details.open=false;
  },
  pending(records){
   if(!current())return;
   const next=new Map(records.map(note=>[note.id,note]));
   for(const note of records)rememberVoicePreview(note.id,note.captureVoicePreview);
   // Keep playback attached while resolving a save drained by another window.
   const confirming=[];
   for(const [id,note] of new Map([...localRecords,...outboxRecords])){
    if(!next.has(id)&&!feed.record(id)&&note.assets?.some(asset=>asset.localAudio)){
     next.set(id,note);
     confirming.push(note);
    }
   }
   for(const [id,note] of localRecords)if(note.version===0&&(!next.has(id)||next.get(id).pendingFailure))localRecords.delete(id);
   outboxRecords=next;
   render();
   for(const note of confirming)void confirmDeviceAudio(note);
  },
  refreshWork,remove(id){
   localRecords.delete(id);outboxRecords.delete(id);
   if(newCapture?.id===id){newCapture=null;newNoteID=null;viewNewNoteID=null;}
   recoveredRecords.delete(id);voicePreviews.delete(id);feed.remove(id);
  },restored:()=>feed.refresh(),snapshot:()=>feed.snapshot(),
  jumpToRecord(id){
   reveal(id);
   const card=list.querySelector('[data-record="'+CSS.escape(id)+'"]');
   card?.scrollIntoView({block:'center'});
   card?.focus({preventScroll:true});
  },
  applyDates,searchScope:()=>({query:effectiveQuery(),tag:feed.summary().tag,...captureRange()}),
  dispose(){
   mapRequest++;map?.close();
   globalThis.CSS?.highlights?.delete(SEARCH_HIGHLIGHT);
   clearReferenceSwipe();swipeEvents.abort();
   closeFilters();filterEvents.abort();heading.replaceChildren();root.querySelector('.desktop-pending-receipt')?.remove();
   viewportObserver?.disconnect();clearTimeout(workTimer);clearTimeout(windowTimer);
   disposed=true;workSerial++;clearTimeout(searchTimer);clearTimeout(loadingTimer);
   document.removeEventListener('click',draftClick);document.removeEventListener('toggle',draftToggle,true);
   retireDraftLookup();
   window.removeEventListener('online',retryThumbnails);
   cardNodes.clear();cardHeights.clear();windowRecords=[];windowStart=windowEnd=0;revealId=null;feed.dispose();voices.dispose?.();voices.reset?.();inline.reset();menu.dispose();searchRoot.replaceChildren();root.replaceChildren();
  },
 };

}
