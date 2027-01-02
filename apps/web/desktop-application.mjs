import {installShareSelection} from './share-selection.mjs';
import {createNavigation} from './desktop-navigation.mjs';
import {mountLanguage,presentation,activeTranslator} from './interface-language.mjs';
const say=(key,args)=>activeTranslator()(key,args);
import {createCapturePreferences} from './capture-preferences.mjs';
import {renderAccountAvatar,readProfile} from './account-profile.mjs';
import {desktopMarkdown,desktopSidebar,desktopAccountContents,standaloneNoteURL} from './desktop-view.mjs';
import {createSidebarLayout} from './desktop-sidebar.mjs';
import {createTagNavigation} from './desktop-tags.mjs';
import {createDesktopWorkspace,loadWorkspaceStyles} from './desktop-workspace.mjs';
import {createWritingCompanion} from './writing-companion.mjs';
import {createDesktopCapture} from './desktop-capture-controller.mjs';
import {createDesktopCalendar} from './desktop-calendar.mjs';
import {createCalendarData} from './calendar-data.mjs';
import {createNoteMonth} from './desktop-month.mjs';
import {createDesktopNotes,escapeDesktop as esc} from './desktop-notes.mjs';
import {idlePollAge} from './desktop-feed.mjs';
import {createRecordTrash} from './record-trash.mjs';
import {icon} from './desktop-icons.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {spaceDirectory} from './desktop-spaces.mjs';
import {createDesktopLibrary,libraryRoute} from './desktop-library.mjs';
import {createWritingReferences} from './writing-references.mjs';
import {createDesktopPlaces} from './desktop-places.mjs';
import {workTarget} from './work-target.mjs';
import {agentPortrait,agentShortcuts} from './agent-identity.mjs';
import {openingScreen} from './opening-screen.mjs';
import {mountNotesRefresh} from './mac-notes-refresh.mjs';

// desktop-surface owns sidebar, discussion, writing, inline, tags and voice styles.
import {desktopStyles} from './shell-styles.mjs';
// One row under the writer; the results panel stays closed until a search runs.
const writingReferencesEntry='<div class="writing-references-root" data-desktop-references hidden></div>';
export function loadDesktopStyles(){return Promise.all([loadWorkspaceStyles(),loadWorkspaceStyles(desktopStyles,'desktopAsset')]);}

/** Keep the host's opening surface until the shared appearance is ready. */
export function createDesktopApplication(options){
 const {root,host}=options,bound=identityKey(workspaceIdentity(host.getIdentity()));
 let app=null,disposed=false,recoveryCount,quickNoteState,displayed,resolveMounted,resolveReady,rejectReady;
 const mounted=new Promise(resolve=>{resolveMounted=resolve;});
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});void ready.catch(()=>{});
 const branded=host.source==='web';
 const opening=document.createElement(branded?'div':'p');
 if(branded)opening.innerHTML=openingScreen(say('app.openingWorkspace'));
 else{opening.setAttribute('role','status');opening.textContent=say('app.openingWorkspace');}
 const current=()=>!disposed&&bound===identityKey(workspaceIdentity(host.getIdentity()));
 function start(){
  displayed=opening;root.replaceChildren(opening);
  void Promise.all([loadDesktopStyles(),host.loadSidebarPreferences?.()]).then(async([,sidebarPreferences])=>{
   if(!current()){resolveMounted();resolveReady();return;}
   app=mountDesktopApplication({...options,sidebarPreferences});resolveMounted();
   if(quickNoteState)app.setQuickNote(...quickNoteState);
   if(recoveryCount!==undefined)app.setRecoveryCount(recoveryCount);
   await app.ready;resolveReady();
  }).catch(error=>{
   if(!current()){resolveMounted();resolveReady();return;}if(app){rejectReady(error);host.onError?.(error);return;}
   const note=document.createElement(branded?'div':'p');let retry;
   if(branded){note.innerHTML=openingScreen(say('app.openFailed'),'<button type="button" class="solid-button">'+say('prefs.tryAgain')+'</button>',{failed:true});retry=note.querySelector('button');}
   else{note.setAttribute('role','alert');note.textContent=say('app.openFailed');retry=document.createElement('button');retry.type='button';retry.textContent=say('prefs.tryAgain');}
   retry.onclick=()=>{if(current())start();};displayed=note;root.replaceChildren(...(branded?[note]:[note,retry]));host.onError?.(error);
  });
 }
 start();
 return {ready,focusSearch:async options=>{await mounted;if(current())return app?.focusSearch(options);},reviewDuplicates:async()=>{await mounted;if(current())return app?.reviewDuplicates();},focusCapture:async()=>{await ready;if(current())return app?.focusCapture();},canOpenImportedDraft:()=>current()&&app?.canOpenImportedDraft(),openImportedDraft:draft=>app?.openImportedDraft(draft),setQuickNote(enabled,focus){if(current()){quickNoteState=[enabled,focus];app?.setQuickNote(enabled,focus);}},open:async(...args)=>{await mounted;if(current())return app?.open(...args);},reference:async(...args)=>{await mounted;if(current())return app?.reference(...args);},navigate:async(...args)=>{await ready;if(current())return app?.navigate(...args);},setRecoveryCount(count){recoveryCount=count;app?.setRecoveryCount(count);},refresh:async()=>{await ready;if(current())return app?.refresh();},hostChanged(){app?.hostChanged();},editFocusedNote(){app?.editFocusedNote();},canRestart:()=>app?.canRestart()===true,prepareForRestart:()=>app?.prepareForRestart()||Promise.resolve(false),prepareClose:()=>app?.prepareClose()||Promise.resolve(),dispose(){if(disposed)return;disposed=true;resolveMounted();resolveReady();if(app)app.dispose();else if(displayed&&root.contains(displayed))root.replaceChildren();}};
}

/** One signed-in shell owns navigation, including the Mac local conversation pane. */
function mountDesktopApplication({root,host,sidebarPreferences}){
 const previousClass=root.className,owner=identityKey(workspaceIdentity(host.getIdentity()));let disposed=false,page='notes',workspacePage=null,navigationSerial=0,workspace,agents=[],readSerial=0,tagComposing=false,tagMarkup='',contactMarkup='',hostTimer,shortcutCompositionTarget=null;const events=new AbortController(),recentConversation={};
 const initialPresentation=presentation(host.getIdentity());document.documentElement.lang=initialPresentation.lang;let shellT=initialPresentation.t;
 const eventOptions={signal:events.signal};
 const current=()=>!disposed&&owner===identityKey(workspaceIdentity(host.getIdentity()));
 let statusTimer;
 function showStatus(message){
  if(!current())return;
  const status=root.querySelector('[data-desktop-status]');
  status.textContent=message;
  clearTimeout(statusTimer);
  statusTimer=setTimeout(()=>{status.textContent='';},6500);
 }
 events.signal.addEventListener('abort',()=>clearTimeout(statusTimer),{once:true});
 const report=error=>{
  if(!current())return;
  if(error?.code==='connection_timeout'||error?.message==='The connection is taking longer than expected. Your saved records remain here.')return;
  // The Mac host already displays foreground errors in its own temporary notice.
  if(host.source!=='macos'||!host.onError)showStatus(error.message||String(error));
  host.onError?.(error);
 };

 const clearExcerpts=installShareSelection({root,host,current,signal:events.signal,records:()=>notes.snapshot().records,t:key=>shellT(key),notify:showStatus});
 const mac=host.source==='macos',hasNotesSync=mac&&typeof host.syncNotes==='function';
 const unifiedMacChat=()=>mac&&host.capabilities?.()?.shared_agent_conversation===true;
 // Chat already opens the account responder. Preserve direct access to other devices.
 const shortcuts=()=>unifiedMacChat()?[]:agentShortcuts(agents,host.localAgentShortcuts?.()).filter(agent=>agent.id!=='tormie');
 let quickNote=false,quickReturn,quickNoteRevision=0,chatNotesSearch,writingSession,writingTogglePending=false;
 const email=host.user?.email,name=email?.split('@')[0]||'Your account';
 const browserHost = host.source === 'web';
 const supportControl = host.source === 'web'
  ? `<button type="button" class="web-support-trigger" data-web-support aria-haspopup="dialog" aria-label="${esc(shellT('nav.support'))}" title="${esc(shellT('nav.support'))}">${icon('conversation',17)}<span>${esc(shellT('nav.support'))}</span></button>`
  : '';
 const initialAccountLabel=presentation(host.getIdentity()).t('prefs.signedIn');
 root.className='common-desktop-root';root.dataset.desktopApplication='';
 root.innerHTML=`<header class="topbar desktop-app-titlebar">${browserHost?'<span class="sidebar-wordmark">Tormie</span>':'<span class="native-window-space" aria-hidden="true"></span>'}<button type="button" class="icon-button" id="sidebar-toggle" data-desktop-route="sidebar" data-interface-label="desktop.toggleSidebar" aria-label="${esc(shellT('desktop.toggleSidebar'))}" aria-controls="workspace-sidebar">${icon('sidebar',18)}</button><span class="titlebar-drag"></span></header><main class="shell desktop-surface" data-capture-position="pinned">${desktopSidebar({navigation:'<div data-desktop-navigation></div>',contacts:'<div data-desktop-contacts></div>',footer:host.localArchive?.footer()??`${supportControl}<button type="button" id="accountButton" class="account-row" data-desktop-route="settings"${browserHost?'':' data-interface-label="nav.open" aria-label="'+esc(shellT('nav.open'))+'"'} title="${esc(email||name)}">${desktopAccountContents({email,name,status:mac?"":initialAccountLabel,statusKey:mac?undefined:'prefs.signedIn',chevron:"right"})}${browserHost?'<span class="sr-only">'+esc(shellT('nav.open'))+'</span>':''}</button>`})}<div id="sidebar-resize" class="sidebar-resize" data-sidebar-resize data-interface-label="desktop.resizeSidebar" role="separator" aria-label="${esc(shellT('desktop.resizeSidebar'))}" aria-orientation="vertical" tabindex="0"></div><button id="sidebar-scrim" class="sidebar-scrim" type="button" data-interface-label="desktop.closeNavigation" aria-label="${esc(shellT('desktop.closeNavigation'))}"></button><div class="workspace card-main-frame"><section class="records-pane" data-interface-label="nav.notes" aria-label="${esc(shellT('nav.notes'))}" data-mac-notes>
  <header class="pane-header feed-heading">
   <div data-desktop-note-heading></div>
   <div class="desktop-notes-tools">
    <div class="desktop-notes-search" role="search" data-interface-label="nav.notes" aria-label="${esc(shellT('nav.notes'))}"></div>
    <button type="button" class="icon-button desktop-writing-ai" data-writing-ai data-interface-label="notes.ask" hidden aria-label="${esc(shellT('notes.ask'))}" title="${esc(shellT('notes.ask'))}" aria-expanded="false" aria-controls="notes-companion-slot">${icon(mac?'conversation':'insight',17)}<span>${esc(shellT('notes.ask'))}</span></button>
    <div data-desktop-drafts></div>
    ${host.onLocalNoteScope?`<div data-local-notes-actions hidden><button type="button" class="text-button" data-use-local-notes>${say('app.useNotesInChat')}</button><button type="button" class="text-button" data-review-duplicates>${say('app.reviewDuplicates')}</button></div>`:''}
   </div>
  </header>
  ${mac?`<header class="desktop-quick-heading" data-quick-note-heading hidden><h1>${say('app.quickNote')}</h1>${host.onExpandQuickNote?`<button type="button" class="text-button" data-expand-quick-note>${say('app.expandWorkspace')}</button>`:''}</header>`:''}
  <div class="capture-dock" data-mac-notes-capture>
  <div id="mac-note-search-slot"></div>
  <div class="mac-capture-rest">
   <button type="button" data-capture-rest aria-label="${esc(shellT('nav.capture'))}" aria-expanded="false" aria-controls="mac-note-composer">
    ${icon('compose',19)}<span data-capture-rest-state hidden></span><span data-capture-rest-label>${esc(shellT('capture.write'))}</span>
   </button>
   <button type="button" data-capture-voice data-interface-label="capture.recordVoice" aria-label="${esc(shellT('capture.recordVoice'))}" title="${esc(shellT('capture.recordVoice'))}">${icon('mic',17)}</button>
  </div><section id="mac-note-composer" class="mac-note-composer" data-interface-label="notes.new" aria-label="${esc(shellT('notes.new'))}" inert>
   <div class="mac-composer-actions">
    ${mac?`<button type="button" class="mac-draft-chat icon-button" data-draft-chat hidden aria-label="${esc(shellT('writing.draft'))}" title="${esc(shellT('writing.draft'))}" aria-expanded="false" aria-controls="notes-companion-slot">${icon('insight',17)}</button>`:''}
    ${mac&&host.onFloatWriter?`<button type="button" class="mac-composer-float icon-button" data-interface-label="desktop.floatDraft" data-interface-title="desktop.floatDraftHint" aria-label="${esc(shellT('desktop.floatDraft'))}" title="${esc(shellT('desktop.floatDraftHint'))}">${icon('floating',17)}</button>`:''}
    <button type="button" class="mac-composer-close icon-button" data-interface-label="desktop.closeEditor" aria-label="${esc(shellT('desktop.closeEditor'))}" data-interface-title="app.keepDraftClose" title="${esc(shellT('app.keepDraftClose'))}">${icon('down',17)}</button>
   </div>
   <div data-desktop-capture></div>${writingReferencesEntry}
  </section><div data-mac-outbox></div>
 </div>
 <div data-mac-notes-scroll><div class="feed-column"><div data-desktop-notes></div></div></div></section><section class="desktop-account-page" data-desktop-page hidden></section><section class="desktop-library" aria-label="${esc(shellT('nav.library'))}" data-desktop-library hidden></section><section class="desktop-calendar" data-desktop-calendar hidden></section><section class="desktop-places" aria-label="${esc(shellT('nav.places'))}" data-desktop-places hidden></section>${mac?'<section class="desktop-local-pane" data-desktop-local-pane hidden></section><section class="desktop-workspace-page" data-desktop-workspace-page hidden></section>':''}<div id="notes-companion-slot" data-card-discussion-slot></div></div></main><p class="desktop-app-status" data-desktop-status role="status"></p>`;
 const shell=root.querySelector('.shell'),notesPane=root.querySelector('.records-pane'),pageRoot=root.querySelector('[data-desktop-page]'),libraryRoot=root.querySelector('[data-desktop-library]'),nav=root.querySelector('[data-desktop-navigation]'),contacts=root.querySelector('[data-desktop-contacts]');
 const localPane=root.querySelector('[data-desktop-local-pane]');
 const workspaceMount=root.querySelector('[data-desktop-workspace-page]');
 const pluginsAvailable=()=>mac&&host.capabilities?.()?.unified_capabilities===true;
 const writingButton=notesPane.querySelector('[data-writing-ai]');
 writingButton.toggleAttribute('data-chat-toggle',mac);
 const draftButton=notesPane.querySelector('[data-draft-chat]');
 const referencesRoot=root.querySelector('[data-desktop-references]');
 function renderWritingAvailability(){
  const capabilities=host.capabilities?.();
  if(draftButton)draftButton.hidden=quickNote||!!chatNotesSearch||capabilities?.writing_sessions!==true||capabilities?.conversation_context_management!==true;
  writingButton.hidden=quickNote||!!chatNotesSearch||capabilities?.conversation_context_management!==true;
  if(quickNote||capabilities?.writing_references!==true)referencesRoot.hidden=true;
 }
 const notesScroll=notesPane.querySelector('[data-mac-notes-scroll]');
 const layout=createSidebarLayout({
  getIdentity:()=>owner,defaultWidth:mac?220:252,sidebarPreferences,
  webHeader:browserHost?root.querySelector('.desktop-app-titlebar'):null
 });
 layout.attach(shell);
 const trash=createRecordTrash({request:host.request,getOwner:host.getIdentity,onDeleted:id=>notes.remove(id),onRestored:()=>notes.restored(),onError:report});
 const placeRecords=()=>notes.placeRecords();
 const notesHost={...host,trash,placeRecords,onNotesRead:result=>notesRefresh.read(result),correctPendingVoice:(...args)=>capture.correctPendingVoice(...args)};
 const calendarData=createCalendarData(host,current);
 let calendarRevision=host.calendarRevision?.();
 const month=createNoteMonth({root,data:calendarData,current,signal:events.signal,
  schedule:host.capabilities?.()?.agenda?async()=>{const {openAgenda}=await import('./agenda.mjs');if(current())await openAgenda({request:host.request,getIdentity:host.getIdentity,openCalendar:host.platformActions?.openCalendar});}:undefined,
  browse:date=>navigate('calendar-page',{date}).catch(report),
  jump:id=>navigate('notes',{monthRecord:id}),choose:day=>navigate('notes',{monthDay:day})});
 let collapsedForSearch=false;
 const notes=createDesktopNotes({onMonthChange:month.update,scrollPort:notesScroll,root:root.querySelector('[data-desktop-notes]'),titleRoot:root.querySelector('[data-desktop-note-heading]'),searchRoot:root.querySelector('.desktop-notes-search'),getDraftRoot:()=>root.querySelector('[data-inline-edit-drafts]'),host:notesHost,onSearchActive:active=>{
  if(active&&notesPane.hasAttribute('data-composer-open')){collapsedForSearch=true;void closeComposer({discardRecording:false}).catch(report);}
  else if(!active&&collapsedForSearch){collapsedForSearch=false;if(!notesPane.hasAttribute('data-composer-open')&&current()&&!notesPane.hidden)openComposer();}
 },onDiscuss:async(source,{explore=false,transcriptReview}={})=>{
  await open('conversation',{card:source,explore,transcriptReview,onDiscussionRead:()=>notes.markWritingUnread(source.record_id,false)});
 },onAskAI:query=>open('conversation',{askNotes:query}),onReference:source=>workspace.reference(source),onDismissSearch:()=>leaveChatNotesSearch(true),onOriginal:(source,opener)=>{
  if(!mac)return void open('records',{source});
  const id=CSS.escape(source.record_id);
  const detail={source,restoreOnClose:notes.rememberReadingPosition(),resolveOpener:()=>{
   if(opener?.isConnected&&opener.getClientRects().length)return opener;
   const card=notesPane.querySelector('[data-record="'+id+'"]');
   return (!opener&&card?.querySelector('[data-card-menu]'))||card||notesPane.querySelector('[data-desktop-feed]');
  }};
  if(!chatNotesSearch)return void open('records',detail);
  // Host reminders keep one scheduler and draft queue even while the reader is open.
  const reminders={...workspace.reminders,refresh:workspace.reminders.list};
  chatNotesSearch.reader??=createDesktopWorkspace({...workspaceOptions,reminders,onViewChange:undefined,onReferenceSource:(reference,identity)=>workspace.reference(reference,identity)});
  void chatNotesSearch.reader.open('records',detail).catch(report);
 },onRelated:detail=>open('related',{
  ...detail,restoreOnClose:notes.rememberReadingPosition(),resolveOpener:()=>notesPane.querySelector('[data-record="'+CSS.escape(detail.source.record_id)+'"] [data-card-menu]')||nav.querySelector('#sidebar-nav-records'),
 }),onShare:record=>host.shareNote(record,()=>notes.snapshot().records),onLibrary:record=>void navigate('library',{record}).catch(report),onEditPlaces:(record,opener)=>places.editNote(record,opener),onAnnotate:source=>void open('annotation',{source}),onReminder:source=>void open('records',{source,reminder:true}),onWork:async(work,note)=>{if(work.scope==='local'){await capture.prepareClose();if(current())await host.inspectLocalWork?.(work);}else {
  const destination=workTarget(work,!(work.kind==='conversation'&&work.conversation_id&&work.status==='complete'));
  if(host.source==='web'){
   destination.noteResult={preview:note?.quote?.trim().slice(0,320)||null};
   destination.restoreOnClose=notes.rememberReadingPosition();
   destination.resolveOpener=()=>{
    const card=notesPane.querySelector('[data-record="'+CSS.escape(work.record_id)+'"]');
    return card?.querySelector('[data-desktop-work]')||
      card?.querySelector('[data-card-menu]')||nav.querySelector('#sidebar-nav-records');
   };
  }
  await open('conversation',destination);
 }},onTagScope:tag=>{tags.state.scope=tag;renderNavigation();},onError:report});
 if(host.localArchive)notesPane.querySelector('[data-note-sync]').hidden=true;
 const notesRefresh=mountNotesRefresh({
  button:notesPane.querySelector('[data-note-sync]'),getAccount:host.notesSyncState,
  retryBackground:failed=>{
   if(failed.has('agents'))void refreshAgents();
   if(failed.has('delivery'))resumeDelivery();
  },
  scroller:notesScroll||notesPane.querySelector('[data-desktop-feed]'),gestureRegion:notesPane.querySelector('[data-desktop-feed]'),
  indicatorRoot:notesPane.querySelector('[data-mac-notes-capture]'),
  canRefresh:()=>current()&&!notesPane.hidden&&!quickNote&&!chatNotesSearch&&!document.querySelector(':modal,.desktop-note-filters:popover-open'),
  getScope:notes.scopeGeneration,sync:hasNotesSync?host.syncNotes:null,refresh:notes.refreshManually,keepTop:notes.keepRefreshAtTop,signal:events.signal,
 });
 const capturePreferences=createCapturePreferences({drafts:host.drafts,getIdentity:host.getIdentity,receivingRules:!!host.receivingRules,web:host.source==='web'});
 const onPending=records=>{notes.pending(records);notesRefresh.pending(records);};
 const onCaptureSaved=(record,receipt)=>{
  dismissWelcome();
  void notes.saved(record,receipt);
  if(receipt?.scope!=='device')host.onSaved?.({record});
 };
 let companion;
 const closeButton=notesPane.querySelector('.mac-composer-close');
 function onRecordingChange(recording){
  // This control discards a live recording. Completed attachments and text
  // survive collapsing the editor.
  const key=recording?'capture.cancelRecording':'app.keepDraftClose';
  closeButton.dataset.interfaceTitle=key;
  closeButton.title=shellT(key);
  closeButton.innerHTML=recording?icon('close',14):icon('down',17);
 }
 const capture=createDesktopCapture({onRecordingChange,onWritingEdit:event=>companion?.edit(event),onWritingSave:()=>companion?.saving(),capturePreferences,docked:true,dockActions:notesPane.querySelector('.mac-composer-actions'),root:root.querySelector('[data-desktop-capture]'),draftRoot:root.querySelector('[data-desktop-drafts]'),outboxRoot:root.querySelector('[data-mac-outbox]')||undefined,host:{...host,placeRecords},onEmptySave:()=>{if(!quickNote)return closeComposer();},onRecovered:()=>void focusCapture().catch(report),onPending,onSaved:onCaptureSaved,onDraftReplaced:(id,unread)=>{
  if(id&&unread)notes.markWritingUnread(id,true);
  companion?.reset();
  writingSession=null;
  if(writingButton.getAttribute('aria-expanded')==='true')void workspace.close().catch(report);
 },onCommitted:()=>{
  if(!capture.canCollapse())return;
  if(!quickNote)hideComposer();
  else references.reset();
 },onError:report});
 const references=createWritingReferences({root:referencesRoot,request:host.request,getDraft:()=>capture.draftSummary().text});
 {
  const dismiss=document.createElement('button');
  dismiss.type='button';
  dismiss.className='icon-button';
  dismiss.setAttribute('aria-label',say('app.hideRepositorySearch'));
  dismiss.innerHTML=icon('close',16);
  dismiss.onclick=()=>{referencesRoot.hidden=true;references.reset();capture.focus();};
  referencesRoot.querySelector('.writing-references-entry').append(dismiss);
 }
 const composePanel=notesPane.querySelector('.mac-note-composer');
 if(mac)companion=createWritingCompanion({
  host,current,draftButton,draftID:capture.writingID,unread:capture.writingUnread,setUnread:capture.setWritingUnread,
  attachmentCount:()=>capture.draftSummary().attachmentCount,editor:composePanel.querySelector('[data-capture-editor]'),entry:writingButton,
  foreground:()=>!quickNote&&!workspacePage&&!chatNotesSearch&&page==='notes'&&!composePanel.inert&&!capture.draftSummary().pending,
  read:()=>capture.writingText(),caret:()=>capture.writingCaret()
 });
 const restButton=notesPane.querySelector('[data-capture-rest]');
 const restState=restButton.querySelector('[data-capture-rest-state]');
 const restLabel=notesPane.querySelector('[data-capture-rest-label]');
 let writeHint=shellT('capture.write');
 function showRestDraft(){
  const {text,attachmentCount,hasLocation,pending}=capture.draftSummary();
  const hasDraft=!!(text||attachmentCount||hasLocation||pending);
  restButton.setAttribute('aria-label',hasDraft?shellT('desktop.resumeDraft'):shellT('nav.capture'));
  restButton.toggleAttribute('data-has-draft',hasDraft);
  const preview=text.split('\n',1)[0]||(attachmentCount?(attachmentCount===1?shellT('desktop.oneAttachment'):shellT('desktop.nAttachment',{count:attachmentCount})):hasLocation?shellT('desktop.locationDraft'):'');
  const status=pending?shellT('desktop.pendingSave'):shellT('desktop.draftKept');
  restState.hidden=!hasDraft||!preview;
  restState.textContent=restState.hidden?'':status;
  restLabel.textContent=hasDraft&&preview?'「'+preview+'」':(preview||(hasDraft?status:writeHint));
 }
 function setComposerOpen(open){
  if(!open)showRestDraft();
  notesPane.toggleAttribute('data-composer-open',open);
  composePanel.inert=!open;
  companion?.setOpen(open&&!quickNote&&!!host.capabilities?.()?.writing_companion);
  restButton.setAttribute('aria-expanded',String(open));
 }
 function hideComposer(){
  const restoreFocus=composePanel.contains(document.activeElement);
  references.reset();
  referencesRoot.hidden=true;
  setComposerOpen(false);
  if(restoreFocus)restButton.focus({preventScroll:true});
 }
 async function closeComposer({discardRecording=true}={}){
  await capture.prepareClose({discardRecording});
  if(!current()||!notesPane.hasAttribute('data-composer-open'))return;
  await capture.setCollapsed(true);
  if(current())hideComposer();
 }
 function openComposer(){
  if(!current()||notesPane.hidden||document.querySelector('dialog:modal'))return false;
  layout.dismiss();
  setComposerOpen(true);
  capture.focus();
  void capture.setCollapsed(false).catch(report);
  return true;
 }
 async function focusCapture(){
  if(document.querySelector('dialog:modal'))return;
  if(notesPane.hidden)await navigate('notes');
  await capture.ready;
  openComposer();
 }
 {
  restButton.addEventListener('click',()=>{collapsedForSearch=false;void focusCapture().catch(report);},eventOptions);
  // Keep the next note one thought away: typing on the focused compact
  // writer opens it and keeps every character typed while it expands.
  let typed='',openingTyped=false,captureReady=false;
  const composeTyped=async()=>{
   if(openingTyped)return;
   openingTyped=true;
   try{
    await focusCapture();
    const value=typed;typed='';
    if(value&&current()&&notesPane.hasAttribute('data-composer-open')&&!composePanel.inert)capture.insertText(value);
   }catch(error){typed='';report(error);}
   finally{openingTyped=false;if(typed)void composeTyped();}
  };
  const closedComposer=()=>notesPane.hidden||notesPane.hasAttribute('data-composer-open')||document.querySelector('dialog:modal');
  const beginTyped=text=>{
   if(captureReady&&openComposer()){capture.insertText(text);return;}
   typed+=text;
   void composeTyped();
  };
  restButton.addEventListener('keydown',event=>{
   if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||closedComposer())return;
   // Start IME composition in the editor, not on the compact button.
   if(event.isComposing||event.keyCode===229||event.key==='Process'){
    if(captureReady)openComposer();else void focusCapture().catch(report);
    return;
   }
   if(event.key.length!==1||event.key===' ')return;
   event.preventDefault();
   beginTyped(event.key);
  },eventOptions);
  restButton.addEventListener('beforeinput',event=>{
   if(typeof event.data!=='string'||!event.data||closedComposer())return;
   event.preventDefault();
   beginTyped(event.data);
  },eventOptions);
  const voice=notesPane.querySelector('[data-capture-voice]');
  voice.disabled=true;
  void capture.ready.then(()=>{
   captureReady=true;
   if(!current())return;
   voice.disabled=!capture.canRestart();
   const {text,attachmentCount,hasLocation,pending,collapsedByUser}=capture.draftSummary();
   if(!collapsedByUser&&(text||attachmentCount||hasLocation||pending))setComposerOpen(true);
   else showRestDraft();
  });
  voice.addEventListener('click',()=>{
   setComposerOpen(true);
   capture.focus();
   void capture.startVoice().catch(report);
  },eventOptions);
  closeButton.addEventListener('click',()=>void closeComposer().catch(report),eventOptions);
  const floatWriter=composePanel.querySelector('.mac-composer-float');
  floatWriter?.addEventListener('mousedown',event=>{if(event.button===0)event.preventDefault();},eventOptions);
  floatWriter?.addEventListener('click',async()=>{
   if(quickNote||!current()||floatWriter.disabled)return;
   floatWriter.disabled=true;
   try{await host.onFloatWriter();}
   catch(error){if(current())report(error);}
   finally{floatWriter.disabled=false;}
  },eventOptions);
  // The rich editor can consume Escape before it bubbles. A blank writer has
  // no writing suggestion to dismiss, so close it at the editor boundary.
  composePanel.addEventListener('keydown',event=>{
   if(quickNote||event.key!=='Escape'||event.isComposing||event.keyCode===229||event.defaultPrevented
    ||composePanel.querySelector(':popover-open')||!capture.canCollapse())return;
   event.preventDefault();
   event.stopPropagation();
   void closeComposer().catch(report);
  },{capture:true,...eventOptions});
  const collapseEmpty=target=>{
   // Moving a card on the first pointer click can swallow its double-click.
   if(target.closest?.('[data-desktop-feed],[data-writing-ai]')||writingButton.getAttribute('aria-expanded')==='true')return;
   if(!quickNote&&notesPane.hasAttribute('data-composer-open')&&!composePanel.contains(target)&&capture.canCollapse())hideComposer();
  };
  document.addEventListener('click',event=>{
   // Removing the last tile detaches the click target before the event reaches document.
   if(!event.composedPath().includes(composePanel)&&!event.target.closest?.('.mac-capture-rest'))collapseEmpty(event.target);
  },eventOptions);
  composePanel.addEventListener('focusout',event=>{
   if(event.relatedTarget)collapseEmpty(event.relatedTarget);
  },eventOptions);
 }
 let imported;
 function canOpenImportedDraft(){return mac&&current()&&!imported;}
 async function openImportedDraft(draft){
  if(!canOpenImportedDraft()||!(/^[0-9a-f-]{36}$/).test(draft?.id)||typeof draft.text!=='string')return false;
  const address=typeof draft.url==='string'&&standaloneNoteURL(draft.url)?.value;
  const text=address&&draft.text.trim()!==address
   ? (draft.text.trim()?draft.text+'\n\n':'')+address
   : draft.text;
  if(!text.trim())return false;
  const dialog=document.createElement('dialog');
  dialog.className='mac-imported-capture';
  dialog.setAttribute('aria-labelledby','mac-imported-capture-heading');
  dialog.innerHTML=`<header><h2 id="mac-imported-capture-heading">${say('app.quickNoteFromLink')}</h2>
   <button type="button" class="icon-button" aria-label="${say('app.keepDraftClose')}" title="${say('app.keepDraftClose')}">${icon('close',16)}</button></header>
   <div data-imported-writer></div><div data-imported-drafts hidden></div>`;
  const slot=dialog.querySelector('[data-imported-writer]');
  const close=dialog.querySelector('header button');
  const writer=createDesktopCapture({
   root:slot,draftRoot:dialog.querySelector('[data-imported-drafts]'),
   host:{...host,placeRecords,composerID:'incoming-'+draft.id,captureDraftKeys:[]},
   importedDraft:{id:draft.id,text},capturePreferences,onPending,
   onSaved:onCaptureSaved,
   onCommitted:()=>{if(writer.canCollapse())void closeDraft().catch(report);},
   onError:report,
  });
  imported={dialog,writer};
  writer.setAgents(host.captureAgents?.(agents)||[]);
  async function closeDraft(){
   if(imported?.writer!==writer||close.disabled||!writer.canRestart())return;
   close.disabled=true;
   try{
    await writer.prepareClose();
    if(!current()||imported?.writer!==writer)return;
    imported=null;
    dialog.close();
    writer.dispose();
    dialog.remove();
    void capture.flush();
    if(draft.returnToWorkspace&&quickNote)await expandQuickNote();
    host.onImportedDraftClosed?.();
   }finally{close.disabled=false;}
  }
  close.onclick=()=>void closeDraft().catch(report);
  dialog.addEventListener('cancel',event=>{event.preventDefault();void closeDraft().catch(report);});
  root.append(dialog);
  dialog.showModal();
  await writer.ready;
  if(!current()||imported?.writer!==writer)return false;
  if(!slot.hasAttribute('data-capture-ready')){
   imported=null;
   writer.dispose();
   dialog.remove();
   return false;
  }
  writer.focus();
  return true;
 }
 window.addEventListener('tormie-command-w',event=>{
  if(!imported?.dialog.open)return;
  event.preventDefault();
  imported.dialog.querySelector('header button').click();
 },eventOptions);

 capture.setAgents(host.captureAgents?.(agents)||[]);
 const tags=createTagNavigation({getOwner:()=>owner,getQuery:()=>notes.snapshot().query,icon,escape:esc,request:path=>{if(path!=='records/tags')throw Error(say('app.tagOperation'));return host.request('/tags');},onSelect:async path=>{await navigate('notes');await notes.selectTag(path);layout.dismiss();},onChange:()=>renderNavigation()});
 let profileRevision=0;
 function applyProfile(profile){
  if(!current())return;
  profileRevision++;
  const row=root.querySelector('#accountButton');
  const label=profile.name||name;
  renderAccountAvatar(row.querySelector('.account-avatar'),profile,label);
  row.querySelector('.account-row-copy strong').textContent=label;
 }
 async function refreshProfile(){
  if(host.localArchive||!current()||!host.drafts?.read)return;
  const identity=workspaceIdentity(host.getIdentity());
  if(!identity)return;
  const serial=++profileRevision;
  const storage=host.drafts.forIdentity?.(identity)||host.drafts;
  const profile=await readProfile(storage,path=>host.request(path,{identity}),identity.userId);
  if(serial===profileRevision)applyProfile(profile);
 }
 void refreshProfile();
 window.addEventListener('focus',refreshProfile,eventOptions);
 window.addEventListener('online',refreshProfile,eventOptions);
 const workspaceOptions={desktopMarkdown,onNoteAction:async(action,record,opener)=>{
   if(!current())return;
   if(action==='place')return places.editNote(record,opener);
   if(action==='library')return navigate('library',{record});
   if(action==='followup')return open('annotation',{source:record,followUp:true});
   if(action==='related')return open('related',{source:record,nearby:()=>notes.snapshot().records});
  },onTranscriptRecord:saved=>notes.replaceTranscript(saved),openCalendar:host.platformActions?.openCalendar,accountEmail:()=>current()?email:'',onProfileChange:applyProfile,agentBridge:host.agentBridge,capturePreferences,request:host.request,assetURL:host.assetURL,readLocalOriginal:host.readLocalOriginal,saveLocalEdit:host.saveLocalEdit,readLocalChat:host.readLocalChat,getIdentity:host.getIdentity,drafts:host.drafts,readPastedImage:host.readPastedImage,sharing:{shareNote:host.shareNote,shareMessages:host.shareMessages,copyText:host.copyText,exportFile:host.exportFile},onSaved:(receipt,item)=>{void notes.refresh();void host.onSaved?.(receipt,item);},onQueued:()=>{},onSignOut:host.onSignOut,onMoreSettings:host.onRecovery,onManageLocalAgents:mac&&host.onLocalWorkspace?()=>navigate('local'):undefined,onBrowseTags:path=>path?tags.select(path):tags.toggle(),onNotes:()=>navigate('notes'),onContinueInConversation:detail=>open('conversation',detail),openExternal:host.openExternal,deviceSettings:host.deviceSettings,linkProvider:host.linkProvider,scheduleReminder:host.platformActions?.scheduleReminder,cancelReminder:host.platformActions?.cancelReminder,getLocation:host.platformActions?.getLocation,liveCaptions:host.liveCaptions,capabilities:host.capabilities,source:host.source,presentation:'desktop',hostNavigation:true,
  onOpenSpace:pageID=>navigate('library',{showPages:true,pageID}).catch(report),
  onSpacesChanged:()=>directory?.refresh(true),
  discussionWindow:host.discussionWindow,holdSidebarDrawer:layout.holdDrawer,
  rememberNotesPosition:notes.rememberReadingPosition,getCardMount:()=>shell.querySelector('[data-card-discussion-slot]'),getPageMount:()=>workspaceMount,onPlugins:mac?detail=>navigate('plugins',detail):undefined,onDeviceTools:host.onDeviceTools,onPluginsChanged:host.onPluginsChanged,onViewChange:view=>{if(!current())return;writingButton.setAttribute('aria-expanded',String(view?.mode==='writing'));draftButton?.setAttribute('aria-expanded',String(view?.mode==='writing'&&!!writingSession?.draftID));companion?.show(view?.mode==='writing'&&(!capture.writingID()||!!writingSession?.draftID));workspacePage=view?.mode==='page'?view.kind:null;renderPage();renderNavigation();}};
 workspace=createDesktopWorkspace(workspaceOptions);
 draftButton?.addEventListener('pointerdown',event=>{if(event.button===0)event.preventDefault();},eventOptions);
 draftButton?.addEventListener('click',()=>writingButton.click(),eventOptions);
 writingButton.addEventListener('pointerdown',event=>{
  if(event.button===0&&notesPane.querySelector('[data-capture-editor]')?.contains(document.activeElement))event.preventDefault();
 },eventOptions);
 writingButton.addEventListener('click',async()=>{
  if(writingTogglePending||!current()||writingButton.hidden||(notes.searchScope().query&&(composePanel.inert||!capture.writingID())))return;
  writingTogglePending=true;
  try{
   if(writingButton.getAttribute('aria-expanded')==='true'&&
      (composePanel.inert||!capture.writingID()||writingSession?.draftID===capture.writingID())){
    await workspace.close();
   }else{
    const active=document.activeElement;
    const editor=notesPane.querySelector('[data-capture-editor]')?.contains(active)?active:null;
    const selection=editor&&window.getSelection();
    let range=selection?.rangeCount&&editor.contains(selection.getRangeAt(0).commonAncestorContainer)
     ?selection.getRangeAt(0).cloneRange():null;
    const draftID=!composePanel.inert?await capture.reserveWriting():null;
    if(!current())return;
    if(!writingSession||writingSession.draftID!==draftID)writingSession={draftID,companion:draftID||!capture.writingID()?companion:null};
    const session=writingSession;
    const resumeEditor=()=>{
     if(writingSession!==session||!editor?.isConnected||editor.closest('[inert]')||!editor.getClientRects().length)return writingButton;
     editor.focus({preventScroll:true});
     if(range&&editor.contains(range.commonAncestorContainer)){
      selection.removeAllRanges();
      selection.addRange(range);
      range=null;
     }
     return editor;
    };
    await open('conversation',{
     writingSession:session,
     readWritingDraft:()=>current()&&writingSession===session&&(!capture.writingID()||session.draftID===capture.writingID())?capture.writingText():'',
     resolveOpener:resumeEditor,
    });
    if(writingButton.getAttribute('aria-expanded')==='true'){
     if(writingSession!==session)await workspace.close();
     else if(editor)resumeEditor();
    }
   }
  }catch(error){report(error);}
  finally{writingTogglePending=false;}
 },eventOptions);
 const collectionsAvailable=()=>host.capabilities?.()?.shared_library===true;
 const pagesAvailable=()=>host.capabilities?.()?.library_pages===true;
 const wordsAvailable=()=>host.capabilities?.()?.note_words===true;
 const libraryAvailable=()=>collectionsAvailable()||pagesAvailable()||wordsAvailable();
 let directory,navigation;
 const wordPin={
  get pinned(){return wordsAvailable()&&!!navigation?.wordsPinned;},
  set(value){
   if(!current()||!wordsAvailable()||!navigation)return;
   navigation.setWordsPinned(value);
   renderNavigation();
   library.syncWordPin();
  }
 };
 const spaceStatus={active:false,id:''};
 function updateSpaceStatus(active,id,items){
  spaceStatus.active=active;
  spaceStatus.id=id;
  if(items)directory?.show(items);
  if(directory)renderNavigation();
 }
 const placesAvailable=()=>host.capabilities?.()?.note_places===true;
 const calendarRoot=root.querySelector('[data-desktop-calendar]');
 const calendar=createDesktopCalendar({root:calendarRoot,host,data:calendarData,current,signal:events.signal,sidebar:month,
  onOriginal:(record,opener)=>open('records',{record:record.id,resolveOpener:()=>opener.isConnected?opener:calendarRoot.querySelector('h1')}),
  onAsk:askNotes=>open('conversation',{askNotes}),onNotes:day=>navigate('notes',{monthDay:day}).catch(report),dismiss:layout.dismiss});
 const placesRoot=root.querySelector('[data-desktop-places]');
 const places=createDesktopPlaces({root:placesRoot,dialogRoot:root,request:host.request,getIdentity:host.getIdentity,openExternal:host.openExternal,
  onOriginal:(note,opener)=>void open('records',{record:note.id,resolveOpener:()=>opener.isConnected?opener:placesRoot.querySelector('.places-back')||placesRoot.querySelector('h1')}),
  onSaved:showStatus,
  onNotes:()=>void navigate('notes').catch(report),
 });
 const library=createDesktopLibrary({root:libraryRoot,memoryAvailable:()=>host.capabilities?.()?.personal_context_v1===true,assetURL:host.assetURL,customCollections:()=>host.capabilities?.()?.library_collections===true,collectionsAvailable,pagesAvailable,wordsAvailable,wordPin,onSpace:updateSpaceStatus,onSpaceChange:()=>directory?.refresh(true),request:host.request,readLocal:host.readLocalLibrary,getIdentity:host.getIdentity,share:host.shareNote,onOriginal:source=>void open('records',{source,highlightQuote:true}),onSettings:()=>void open('settings',{section:'library'}),onNotes:()=>void navigate('notes').catch(report),onChanged:()=>void notes.refresh()});
 nav.addEventListener('space-moved',e=>library.moved(e.detail),{signal:events.signal});
 nav.addEventListener('space-error',e=>report(e.detail),{signal:events.signal});
 let restoreNotesPosition;
 function renderPage(){
  const notesWereHidden=notesPane.hidden;
  const showNotes=quickNote||!!chatNotesSearch;
  const hideNotes=!showNotes&&(page!=='notes'||!!workspacePage);
  if(hideNotes&&!notesWereHidden)restoreNotesPosition=notes.rememberReadingPosition();
  libraryRoot.hidden=showNotes||page!=='library'||!!workspacePage;
  calendar.visible(!showNotes&&page==='calendar-page'&&!workspacePage);
  placesRoot.hidden=showNotes||page!=='places'||!!workspacePage;
  notesPane.hidden=hideNotes;
  if(hideNotes||quickNote)host.localArchive?.closeDiscussion();
  pageRoot.hidden=showNotes||page!=='trash'||!!workspacePage;
  if(localPane)localPane.hidden=showNotes||page!=='local-pane'||!!workspacePage;
  if(workspaceMount)workspaceMount.hidden=showNotes||!['agent','plugins'].includes(workspacePage);
  renderWritingAvailability();
  notesRefresh.updateVisibility(!notesPane.hidden&&!quickNote&&!chatNotesSearch);
  if(notesPane.hidden){notes.closeFilters();if(!notesWereHidden)notes.closeDrafts();}
  else if(notesWereHidden){
   restoreNotesPosition?.();
   restoreNotesPosition=null;
   if(!quickNote){refreshVisibleNotes();void notes.refreshWork({force:true});}
  }
 }
 let proactiveNotice,seenNotice;
 const noticeKey='tormie.proactive.seen.'+owner;
 try{seenNotice=localStorage.getItem(noticeKey);}catch{}

 function renderNavigation(){
  if(!current())return;
  navigation??=createNavigation({nav,host,mac,tags,identity:workspaceIdentity(host.getIdentity()),calendar:month,signal:events.signal,current,sidebarPreferences});
  directory??=spaceDirectory({nav,call:(path,options)=>host.request(path,{...options,identity:workspaceIdentity(host.getIdentity())}),current,available:pagesAvailable,wordPin,onSelection:renderNavigation,signal:events.signal,visit:detail=>void navigate('library',detail).catch(report)});
  const unifiedChat=unifiedMacChat();
  navigation.sync({dates:!workspacePage&&(page==='notes'||page==='calendar-page'),
   plugins:!!host.localArchive||mac&&pluginsAvailable(),library:!!host.localArchive||libraryAvailable(),places:placesAvailable(),
   'local-notes':!host.localArchive,
   references:!quickNote&&host.capabilities?.()?.writing_references===true,local:!unifiedChat&&!host.localArchive});
  const spacesActive=!workspacePage&&page==='library'&&spaceStatus.active;
  const pinnedActive=directory.sync(spacesActive,spaceStatus.id);
  const active=pinnedActive?'spaces':workspacePage||(page==='local-pane'?
   (host.localArchive?.route()||(localPane?.querySelector('.agent-chat')?'conversation':'local-notes')):page);
  if(active==='notes'&&proactiveNotice&&seenNotice!==proactiveNotice){
   seenNotice=proactiveNotice;
   try{localStorage.setItem(noticeKey,seenNotice);}catch{}
  }
  navigation.buttons.get('notes')?.toggleAttribute('data-proactive-notice',!!proactiveNotice&&seenNotice!==proactiveNotice);
  for(const [id,button] of navigation.buttons){
   button.classList.toggle('selected',active===id);
   button.setAttribute('aria-current',active===id?'page':'false');
  }
  navigation.buttons.get('tags').setAttribute('aria-expanded',String(tags.state.open));
  const markup=tags.markup(),holder=nav.querySelector('[data-desktop-tag-directory]');
  if(!tagComposing&&markup!==tagMarkup){
   const active=document.activeElement,focusID=holder.contains(active)?active.id:'';
   const input=holder.querySelector('#tag-query'),template=document.createElement('template');
   template.innerHTML=markup;
   const replacement=template.content.querySelector('#tag-query');
   const range=input&&input===active?[input.selectionStart,input.selectionEnd]:null;
   if(input&&replacement&&input.value===replacement.value)replacement.replaceWith(input);
   holder.replaceChildren(template.content);
   const restored=focusID?holder.querySelector('#'+CSS.escape(focusID)):null;
   restored?.focus({preventScroll:true});
   if(range&&restored===input)input.setSelectionRange(...range);
   tagMarkup=markup;
  }
  shell.toggleAttribute('data-unified-mac-chat', unifiedChat);
  const devices=shortcuts();
  contacts.closest('.agent-group').hidden=!devices.length;
  const next=devices.map(agent=>{
   const caption=agent.local?say('nav.local'):(agent.host_name||'Mac')+' · '+agent.status;
   const showCaption=!mac||(!agent.local&&agent.location==='mac'&&agent.status!=='online');
   const label=browserHost?' title="'+esc(agent.name)+'"':' aria-label="'+esc(agent.name)+'"';
   const tooltip=mac?' title="'+esc(agent.name+' · '+caption)+'"':'';
   return `<button type="button" class="agent-nav"${label}${tooltip} data-desktop-agent="${esc(agent.id)}"><span class="agent-nav-avatar" aria-hidden="true">${agentPortrait(agent)}</span><span class="agent-nav-copy"><span class="name">${esc(agent.name)}</span>${showCaption?'<span class="agent-nav-caption">'+esc(caption)+'</span>':''}</span></button>`;
  }).join('');
  if(next!==contactMarkup){const focused=document.activeElement?.dataset.desktopAgent;contacts.innerHTML=next;contactMarkup=next;if(focused)contacts.querySelector('[data-desktop-agent="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});}
 }
 let firstGuide;
 function dismissWelcome(){
   firstGuide?.dispose();
   firstGuide=null;
 }
 async function open(kind,detail={}){
  if(host.localArchive && (kind==='agent'||kind==='conversation'))return navigate(kind,detail);
  dismissWelcome();if(kind==='library'||kind==='places')return navigate(kind,detail);closeMore();if(kind!=='notes'&&kind!=='tags')tags.close();const serial=++navigationSerial;if(!current())return;try{if(chatNotesSearch&&!await prepareChatNotesSearch())return;if(!current()||serial!==navigationSerial)return;if(kind==='agent'||kind==='conversation'&&!detail.card&&!detail.askNotes&&!detail.writingSession)await capture.prepareClose();if(page==='local-pane')await host.prepareLocalPane?.();if(!current()||serial!==navigationSerial)return;const opened=await workspace.open(kind,detail);if(current()&&serial===navigationSerial){if(kind==='conversation'&&page==='local-pane'){page='notes';renderPage();renderNavigation();}layout.dismiss();return opened;}}catch(error){if(current()&&serial===navigationSerial)report(error);}}
 async function navigate(next,detail={}){
  clearExcerpts();
  dismissWelcome();
  if(host.localArchive && ['conversation','agent','plugins','library'].includes(next)){
   detail={...detail,localRoute:next};
   next='local';
  }
  if(next==='references'){
   await focusCapture();
   if(!current()||notesPane.hidden||composePanel.inert||quickNote||host.capabilities?.()?.writing_references!==true)return;
   referencesRoot.hidden=false;
   referencesRoot.querySelector('input').focus();
   return;
  }
  if(next==='drafts'){
   await navigate('notes');
   if(current()&&!notesPane.hidden)await capture.openDraftRecovery(()=>{
    const trigger=more()?.querySelector('summary');
    return trigger&&!trigger.closest('[inert]')?trigger:root.querySelector('#sidebar-toggle');
   });
   return;
  }
  if(next==='plugins'&&(!pluginsAvailable()||workspacePage==='plugins'&&!detail.agentId))return;
  if(page==='library'&&!library.canLeave())return;
  if(next==='library'&&!libraryAvailable()||next==='places'&&!placesAvailable())return;
  closeMore();
  const local=next==='local'||next==='local-notes';
  const serial=++navigationSerial;if(!current())return;try{
  if(chatNotesSearch){if(!await prepareChatNotesSearch(next==='conversation')||!current()||serial!==navigationSerial)return;if(next==='conversation')return;}
  if(next==='conversation'&&unifiedMacChat())return open(next,detail);
  // First-load Library navigation need not wait for the editor bundle.
  // Once capture has been enabled, always settle recordings and draft writes.
  const unopenedWriter=next==='library' && root.querySelector('[data-desktop-capture][inert]:not([data-capture-ready])');
  if(next!=='notes'&&next!=='tags'&&!unopenedWriter)await capture.prepareClose();
  if(!current()||serial!==navigationSerial)return;
  if(local)await notes.prepareClose();
  if(page==='local-pane')await host.prepareLocalPane?.();
  if(!current()||serial!==navigationSerial)return;
  const previousPage=page;
  const closed=await workspace.close();if(!closed||!current()||serial!==navigationSerial)return;trash.close();if(page==='local-pane'&&!local)page='notes';if(page==='library'&&next!=='library'){library.close();page='notes';}if(page==='places'&&next!=='places'){places.close();page='notes';}if(['notes','trash','library','places','calendar-page'].includes(next))page=next;
  if(next==='calendar-page'&&detail.date)calendar.selectMonth(detail.date);
  renderPage();
  if(next==='notes'){if(detail.gettingStarted)notes.clearScope();else if(detail.monthRecord)notes.jumpToRecord(detail.monthRecord);else if(detail.monthDay!==undefined)notes.applyDates(detail.monthDay,detail.monthDay);}else if(next==='calendar-page')calendar.focus();else if(next==='library')library.open(detail);else if(next==='places')places.open();else if(next==='trash')await trash.open({root:pageRoot});else if(local){await host.onLocalWorkspace?.({...detail,archive:next==='local-notes',isCurrent:()=>current()&&serial===navigationSerial,
   mount:()=>{page='local-pane';renderPage();layout.dismiss();return localPane;}});if(current()&&serial===navigationSerial)renderNavigation();return;}else if(next==='recovery')await host.onRecovery?.();else if(next==='tags'){
   const wasNotes=previousPage==='notes';
   page='notes';
   // A rail click should reveal a directory that was open before the rail collapsed.
   if(!tags.state.open||(wasNotes&&shell.dataset.sidebarState!=='rail'))tags.toggle();
   layout.revealRail();
  }else {await workspace.open(next,next==='conversation'&&host.source==='web'?{resumeRecent:recentConversation}:detail);if(!current()||serial!==navigationSerial)return;}
  if(current()&&serial===navigationSerial){
   if(next!=='notes'&&next!=='tags')tags.close();
   renderPage();renderNavigation();
   if(next!=='tags')layout.dismiss();
  }
  }catch(error){if(current()&&serial===navigationSerial)throw error;}
 }
 const more=()=>nav.querySelector('.desktop-more');
 function closeMore(restoreFocus=false){
  const menu=more();
  if(!menu?.open)return;
  menu.open=false;
  const trigger=menu.querySelector('summary');
  trigger.setAttribute('aria-expanded','false');
  if(restoreFocus)trigger.focus({preventScroll:true});
 }
 function positionMore(menu){
  const trigger=menu.querySelector('summary'),panel=menu.querySelector('[role=menu]');
  const bounds=trigger.getBoundingClientRect(),margin=8;
  const width=Math.min(254,innerWidth-2*margin);
  const beside=bounds.right+margin+width<=innerWidth-margin;
  const left=beside?bounds.right+margin:Math.min(bounds.left,innerWidth-width-margin);
  panel.style.width=width+'px';
  panel.style.maxHeight=(innerHeight-2*margin)+'px';
  const top=Math.max(margin,Math.min(beside?bounds.top:bounds.bottom+margin,innerHeight-panel.offsetHeight-margin));
  panel.style.left=Math.max(margin,left)+'px';
  panel.style.top=top+'px';
  panel.style.transformOrigin=`left ${Math.max(0,Math.min(panel.offsetHeight,bounds.top+bounds.height/2-top))}px`;
 }
 function menuItems(menu){
  return [...menu.querySelectorAll('[role=menu] button')].filter(button=>!button.closest('[hidden]'));
 }
 function setMorePage(menu,editing){
  menu.querySelector('[data-more-links]').hidden=editing;
  menu.querySelector('[data-more-settings]').hidden=!editing;
  const panel=menu.querySelector('[role=menu]');
  panel.setAttribute('aria-label',say(editing?'nav.customize':'nav.more'));
  panel.scrollTop=0;
  positionMore(menu);
 }
 function showMore(menu){
  if(shell.dataset.sidebarMode==='desktop')layout.dismiss();
  menu.open=true;
  menu.querySelector('summary').setAttribute('aria-expanded','true');
  setMorePage(menu,false);
 }
 function focusMorePage(menu,editing){
  setMorePage(menu,editing);
  const target=editing?menu.querySelector('[data-pin]:not([hidden])'):menu.querySelector('[data-customize-sidebar]');
  target.focus();
 }
 window.addEventListener('resize',()=>closeMore(true),eventOptions);
 window.addEventListener('blur',()=>closeMore(),eventOptions);
 document.addEventListener('pointerdown',event=>{
  if(more()?.open&&!more().contains(event.target))closeMore();
 },{capture:true,...eventOptions});
 root.addEventListener('keydown',event=>{
  const menu=more();
  if(!menu?.contains(event.target)||event.isComposing)return;
  const {key}=event;
  if(key==='Escape'){
   if(menu.open){event.preventDefault();event.stopPropagation();closeMore(true);}
   return;
  }
  if(key==='Tab'&&menu.open){closeMore(true);return;}
  if(menu.open&&((key==='ArrowRight'&&event.target.matches('[data-customize-sidebar]'))||
   (key==='ArrowLeft'&&event.target.closest('[data-more-settings]')))){
   event.preventDefault();event.stopPropagation();
   focusMorePage(menu,key==='ArrowRight');return;
  }
  if(!['ArrowDown','ArrowUp','Home','End'].includes(key))return;
  event.preventDefault();event.stopPropagation();
  if(!menu.open)showMore(menu);
  const items=menuItems(menu);
  const index=items.indexOf(document.activeElement);
  const next=key==='Home'?0:key==='End'||(key==='ArrowUp'&&index<=0)?items.length-1:(index+(key==='ArrowUp'?-1:1))%items.length;
  items[next]?.focus();
 },eventOptions);
 const click=event=>{
  const settings=event.target.closest('[data-customize-sidebar],[data-sidebar-back]');
  if(settings){
   event.preventDefault();event.stopPropagation();
   focusMorePage(more(),settings.hasAttribute('data-customize-sidebar'));return;
  }
  if(event.target.closest('#sidebar-more-toggle')){
   event.preventDefault();event.stopPropagation();
   const menu=more();
   if(menu.open)closeMore(true);
   else{
    showMore(menu);
    const target=event.detail===0?menuItems(menu)[0]:menu.querySelector('summary');
    target.focus({preventScroll:true});
   }
   return;
  }
  const route=event.target.closest('[data-desktop-route],[data-more-route]'),agent=event.target.closest('[data-desktop-agent]'),tag=event.target.closest('[data-action]');
  if(route){event.preventDefault();event.stopPropagation();closeMore(!!route.closest('.desktop-more'));const next=route.dataset.desktopRoute||route.dataset.moreRoute;if(next==='sidebar')layout.toggle();else if(next==='notes'&&page==='notes'&&!workspacePage&&!chatNotesSearch&&!quickNote&&notes.clearScope())layout.dismiss();else if(next==='settings'||next==='agent'||next==='capture')void open(next).catch(report);else if(next==='plugins'){if(pluginsAvailable()&&workspacePage!=='plugins')void open('plugins').catch(report);}else void navigate(next).catch(report);}
  else if(agent){
   event.preventDefault();event.stopPropagation();
   const contact=shortcuts().find(a=>a.id===agent.dataset.desktopAgent);
   if(contact?.local)void navigate('local',{agentID:contact.id,conversation:true}).catch(report);
   else if(contact)void open('conversation',{shortcutAgent:contact});
  }
  else if(tag&&tag.closest('[data-desktop-tag-directory]')){event.preventDefault();event.stopPropagation();if(tag.dataset.action==='select-tag')void tags.select(tag.dataset.tag);else if(tag.dataset.action==='tag-branch')tags.branch(tag.dataset.tag);else if(tag.dataset.action==='retry-tags')void tags.catalog();}
 };
 root.addEventListener('click',click,eventOptions);
 root.addEventListener('input',event=>{if(event.target.id==='tag-query'){event.stopPropagation();if(!tagComposing)tags.setFilter(event.target.value);}},{signal:events.signal});
 root.addEventListener('compositionstart',event=>{if(event.target.id==='tag-query')tagComposing=true;},{signal:events.signal});
 root.addEventListener('compositionend',event=>{if(event.target.id==='tag-query'){tagComposing=false;tags.setFilter(event.target.value);renderNavigation();}},{signal:events.signal});
 document.addEventListener('compositionstart',event=>shortcutCompositionTarget=event.target,{...eventOptions,capture:true});
 document.addEventListener('compositionend',event=>{if(shortcutCompositionTarget===event.target)shortcutCompositionTarget=null;},{...eventOptions,capture:true});
 const captureRoot=root.querySelector('[data-desktop-capture]');
 const quickHeading=root.querySelector('[data-quick-note-heading]');
 function focusQuickCapture(revision){
  const focus=()=>{if(current()&&quickNote&&revision===quickNoteRevision&&!notesPane.hidden)capture.focus();};
  if(captureRoot.dataset.captureReady)focus();
  else void capture.ready.then(focus);
 }
 function setQuickNote(enabled,focus){
  if(!mac||!current())return;
  if(quickNote!==enabled){
   const revision=++quickNoteRevision;
   if(enabled){
    const active=document.activeElement;
    const opener=active?.closest('[data-desktop-feed],[data-desktop-library],[data-desktop-calendar],[data-desktop-places],[data-desktop-page],.web-conversations-page[open],.card-discussion-pane[open]')?active:null;
    quickReturn={position:notesPane.hidden?null:notes.rememberReadingPosition(),opener,composerOpen:notesPane.hasAttribute("data-composer-open")};
    closeMore();notes.closeFilters();notes.closeDrafts();layout.dismiss();
   }
   quickNote=enabled;
   if(enabled)setComposerOpen(true);
   else if(quickReturn)setComposerOpen(quickReturn.composerOpen);
   shell.classList.toggle('quick-note',enabled);
   root.querySelector('#sidebar-toggle').hidden=enabled;
   quickHeading.hidden=!enabled;
   root.querySelector('[data-desktop-notes]').hidden=enabled;
   layout.attach(shell);
   renderPage();
   if(!enabled&&quickReturn){
    const {position,opener}=quickReturn,active=document.activeElement;
    quickReturn=null;
    requestAnimationFrame(()=>{
     if(!current()||revision!==quickNoteRevision)return;
     position?.();
     if(document.activeElement!==active&&document.activeElement!==document.body)return;
     if(opener?.isConnected&&opener.getClientRects().length)opener.focus({preventScroll:true});
     else if(document.activeElement===document.body&&!notesPane.hidden&&notesPane.hasAttribute("data-composer-open"))capture.focus();
    });
   }
  }
  if(!enabled||!focus)return;
  const revision=quickNoteRevision;
  if(document.querySelector('dialog:modal'))void navigate('notes').then(()=>focusQuickCapture(revision)).catch(report);
  else focusQuickCapture(revision);
 }
 async function expandQuickNote(){
  const revision=quickNoteRevision;
  await host.onExpandQuickNote?.();
  if(current()&&revision===quickNoteRevision)setQuickNote(false,false);
 }
 quickHeading?.querySelector('[data-expand-quick-note]')?.addEventListener('click',()=>void expandQuickNote().catch(report),eventOptions);
 function leaveChatNotesSearch(restoreFocus=false){
  if(!chatNotesSearch)return false;
  const {dialog,opener,reader,coveredNotes}=chatNotesSearch;
  chatNotesSearch=undefined;
  const localActions=root.querySelector('[data-local-notes-actions]');if(localActions)localActions.hidden=true;
  reader?.retire();
  delete dialog.dataset.desktopNotesSearch;
  dialog.inert=false;
  renderPage();
  if(coveredNotes&&dialog.isConnected&&dialog.matches('dialog.card-discussion-pane[data-workspace-kind="conversation"]')&&dialog.closest('[data-card-discussion-layout="drawer"]'))
   notesPane.inert=true;
  if(restoreFocus&&current()){
   const target=opener?.isConnected?opener:dialog.querySelector('textarea[name="message"],#reply')||dialog.querySelector('[data-workspace-close]');
   target?.focus({preventScroll:true});
  }
  return true;
 }
 async function prepareChatNotesSearch(restoreFocus=false){
  const search=chatNotesSearch;
  if(search?.reader&&!await search.reader.close())return false;
  return current()&&search===chatNotesSearch&&leaveChatNotesSearch(restoreFocus);
 }
 function canFocusNotesSearch(target){
  if(!current()||shortcutCompositionTarget===target||!(target instanceof Element))return false;
  const dialog=target.closest('dialog,[role=dialog]');
  const chatPage=workspacePage==='conversation'&&dialog?.matches('.web-conversations-page[data-workspace-navigation="host"]');
  const notesDiscussion=dialog?.matches('dialog.card-discussion-pane[open][data-workspace-kind="conversation"][data-workspace-navigation="host"]');
  return (root.contains(target)||target===document.body||chatPage||notesDiscussion)&&(!dialog||chatPage||notesDiscussion)&&
   !target.closest('[role=menu]')&&!document.querySelector('dialog:modal');
 }
 async function focusSearch({shortcut=false}={}){
  const opener=document.activeElement;
  if(shortcut&&!canFocusNotesSearch(opener))return;
  if(quickNote)await expandQuickNote();
  if(!current())return;
  closeMore();layout.dismiss();
  if(page==='local-pane'&&host.onLocalSearch?.())return;
  const activeDialog=opener instanceof Element?opener.closest('dialog[data-workspace-navigation="host"][open]'):null;
  let overlay=null;
  if(page==='local-pane'&&notesPane.hidden&&localPane?.querySelector('.agent-chat'))overlay=localPane;
  else if(notesPane.hidden&&(workspacePage==='conversation'||activeDialog?.matches('dialog.web-conversations-page[data-workspace-kind="conversation"]')))
   overlay=activeDialog?.matches('dialog.web-conversations-page')?activeDialog:document.querySelector('dialog.web-conversations-page[data-workspace-navigation="host"][open]');
  else if(notesPane.inert&&activeDialog?.matches('dialog.card-discussion-pane[data-workspace-kind="conversation"]'))overlay=activeDialog;
  if(overlay){
   chatNotesSearch={dialog:overlay,opener:overlay.contains(opener)?opener:null,coveredNotes:notesPane.inert};
   overlay.dataset.desktopNotesSearch='';
   overlay.inert=true;
   if(notesPane.inert)notesPane.inert=false;
   const localActions=root.querySelector('[data-local-notes-actions]');if(localActions)localActions.hidden=overlay!==localPane;
   renderPage();
  }
  if(notesPane.hidden)await navigate('notes');
  if(current()&&!notesPane.hidden)notes.focusSearch(opener);
 }
 const useNotesButton=root.querySelector('[data-use-local-notes]');
 useNotesButton?.addEventListener('click',async()=>{
  const search=chatNotesSearch;
  if(search?.dialog!==localPane||useNotesButton.disabled)return;
  useNotesButton.disabled=true;
  try{
   const scope=notes.searchScope();
   if(!scope.query&&!scope.tag&&!scope.from&&!scope.before)throw Error(say('app.searchBeforeAnalysis'));
   const result=await host.readNotes({...scope,signal:AbortSignal.timeout(20_000)});
   if(!current()||search!==chatNotesSearch)return;
   if(result.cached)throw Error(say('app.connectVerifyAnalysis'));
   const refs=(result.records||[]).filter(note=>Number.isSafeInteger(note.version)&&note.version>0).slice(0,24)
    .map(note=>({record_id:note.id,version:note.version}));
   if(!refs.length)throw Error(say('app.noMatchedNotes'));
   await host.onLocalNoteScope(refs);
   if(current()&&search===chatNotesSearch){await prepareChatNotesSearch(true);localPane.querySelector('#reply')?.focus();}
  }catch(error){if(current()&&search===chatNotesSearch)report(error);}
  finally{useNotesButton.disabled=false;}
 },eventOptions);
 root.querySelector('[data-review-duplicates]')?.addEventListener('click',()=>void reviewDuplicates().catch(report),eventOptions);
 const comparable=note=>note?.kind==='text'&&typeof note.text==='string'&&note.text.trim()&&Array.isArray(note.assets)&&!note.assets.length&&!note.pendingSync&&!note.deleted_at;
 const duplicateKey=note=>JSON.stringify([note.text,[...(note.tags||[])].sort()]);
 const captured=note=>note.captured_at||note.createdAt||note.created_at||'';
 async function reviewDuplicates(){
  if(!host.readNotes||!current()||root.querySelector('.desktop-cleanup'))return;
  const dialog=document.createElement('dialog');
  dialog.className='desktop-cleanup';dialog.setAttribute('aria-label',say('app.reviewDuplicatesTitle'));
  dialog.innerHTML=`<header><h2>${say('app.reviewDuplicatesTitle')}</h2><form method="dialog"><button>${say('notes.close')}</button></form></header><p role="status">${say('app.checkingNotes')}</p><div data-duplicate-results></div>`;
  const status=dialog.querySelector('[role=status]'),results=dialog.querySelector('[data-duplicate-results]'),groups=new Map();
  const controller=new AbortController();
  const activeReview=()=>current()&&dialog.isConnected&&!controller.signal.aborted;
  dialog.addEventListener('close',()=>{controller.abort();dialog.remove();},{once:true});
  root.append(dialog);dialog.showModal();
  try{
   const scope=notes.searchScope();let cursor=null,count=0;
   for(let pageNumber=0;pageNumber<3;pageNumber++){
    const page=await host.readNotes({...scope,cursor,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20_000)])});
    if(!activeReview())return;
    if(page.cached)throw Error(say('app.connectVerifyDuplicates'));
    count+=page.records.length;
    for(const note of page.records.filter(comparable)){
     const key=duplicateKey(note),group=groups.get(key)||new Map();
     group.set(note.id,note);groups.set(key,group);
    }
    cursor=page.next_cursor;
    if(!cursor)break;
   }
   const duplicates=[...groups.values()].filter(group=>group.size>1);
   status.textContent=duplicates.length?say('app.checkedNotes',{count}):say('app.noExactDuplicates',{count});
   if(cursor)status.textContent+=' '+say('app.additionalMatching');
   for(const group of duplicates){
    const [keep,...others]=[...group.values()].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||captured(a).localeCompare(captured(b)));
    for(const note of others){
     if(note.pinned)continue;
     const item=document.createElement('article');
     item.innerHTML=`<p></p><dl><dt>${say('app.keep')}</dt><dd></dd><dt>${say('library.moveToTrash')}</dt><dd></dd></dl><button type="button">${say('app.confirmMoveTrash')}</button>`;
     item.querySelector('p').textContent=note.text;
     const [kept,removed]=item.querySelectorAll('dd');
     kept.textContent=captured(keep)+' · v'+keep.version;removed.textContent=captured(note)+' · v'+note.version;
     const confirm=item.querySelector('button');
     confirm.addEventListener('click',async()=>{
      if(confirm.disabled||!activeReview())return;
      confirm.disabled=true;
      try{
       const pair=await Promise.all([keep,note].map(row=>host.request('/records/'+encodeURIComponent(row.id),{signal:controller.signal})));
       if(!activeReview())return;
       if(!pair.every(({record},i)=>comparable(record)&&record.id===[keep,note][i].id&&record.version===[keep,note][i].version&&duplicateKey(record)===duplicateKey(note)))
        throw Error(say('app.noteChanged'));
       await trash.remove(note);
       if(activeReview()){item.remove();status.textContent=say('app.duplicateMoved');}
      }catch(error){if(activeReview()){status.textContent=error.message;confirm.disabled=false;}}
     });
     results.append(item);
    }
   }
   if(duplicates.length&&!results.childElementCount)status.textContent=say('app.matchingPinned');
  }catch(error){if(activeReview())status.textContent=error.message;}
 }
 const notesKeydown=event=>{
  const target=event.target;
  if(event.defaultPrevented||event.isComposing||shortcutCompositionTarget===target||event.keyCode===229||!(target instanceof Element))return;
  if(mac&&!host.nativeShortcuts&&event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&!event.repeat&&event.key.toLowerCase()==='n'&&!target.closest('dialog,[role=dialog],[role=menu]')&&!root.querySelector('dialog:modal')){
   event.preventDefault();event.stopPropagation();void focusCapture().catch(report);return;
  }
  const key=event.key.toLowerCase();
  const searchesNotes=(event.metaKey||event.ctrlKey)&&key==='k'||mac&&event.metaKey&&key==='f';
  if(!host.nativeShortcuts&&searchesNotes){
   if(event.repeat||event.altKey||event.shiftKey||event.metaKey&&event.ctrlKey||!canFocusNotesSearch(target))return;
   event.preventDefault();event.stopPropagation();void focusSearch().catch(report);return;
  }
  if(!quickNote&&event.key==='Escape'&&composePanel.contains(target)){
   event.preventDefault();event.stopPropagation();void closeComposer().catch(report);return;
  }
  if(chatNotesSearch&&event.key==='Escape'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&(root.contains(target)||target===document.body)&&canFocusNotesSearch(target)){
   event.preventDefault();event.stopPropagation();notes.dismissSearch();return;
  }
  if(event.key!=='Enter'||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||tagComposing||target.id!=='tag-query'||!root.contains(target))return;
  const filter=event.target.value.trim().toLocaleLowerCase();
  const directory=event.target.closest('.tag-directory');
  const choices=Array.from(directory.querySelectorAll(filter?'.tag-list .tag-path':'.tag-recent button'));
  const match=choices.find(button=>button.dataset.tag.toLocaleLowerCase()===(filter.startsWith('#')?filter:'#'+filter))||choices[0];
  if(!match)return;
  event.preventDefault();event.stopPropagation();match.click();
 };
 // The account Chat page is mounted beside the workspace root.
 document.addEventListener('keydown',notesKeydown,eventOptions);
 async function refreshAgents(){
  if(host.localArchive){capture.setAgents(host.captureAgents());return;}
  const serial=++readSerial;
  let result;
  try{
   try{result=await host.request('/conversation-agents');}
   catch(error){
    if(![404,405].includes(error.status))throw error;
    result=await host.request('/agents');
   }
  }catch{
   if(!current()||serial!==readSerial)return;
   agents=agents.filter(agent=>agent.location!=='mac');
   renderNavigation();
   notesRefresh.background('agents',true);
   return;
  }
  if(!current()||serial!==readSerial)return;
  notesRefresh.background('agents',false);
  proactiveNotice=result.proactive_notice;
  agents=result.agents||[];
  capture.setAgents(host.captureAgents?.(agents)||agents.filter(agent=>agent.location!=='mac').map(agent=>({
   ...agent,enabled:host.capabilities()?.ai!==false,kind:agent.id==='tormie'?'tormie':'account',
  })));
  renderNavigation();
 }
 function dispose(){if(disposed)return;dismissWelcome();disposed=true;events.abort();clearTimeout(hostTimer);clearInterval(poll);clearInterval(agentPoll);clearInterval(monitor);window.removeEventListener('online',resume);window.removeEventListener('focus',refreshVisibleNotes);document.removeEventListener('visibilitychange',refreshVisibleNotes);readSerial++;tags.reset();imported?.writer.dispose();companion?.dispose();capture.dispose();references.dispose();capturePreferences.dispose();notes.dispose();library.dispose();places.dispose();trash.dispose?.();layout.dispose();chatNotesSearch?.reader?.retire();workspace.retire();if(root.querySelector('.shell')===shell){root.replaceChildren();root.className=previousClass;root.removeAttribute('data-desktop-application');}}
 let checkingDelivery=false;
 async function resumeDelivery(){
  if(!host.onResume||checkingDelivery)return;
  checkingDelivery=true;
  try{
   const checked=await host.onResume();
   if(checked!==false)notesRefresh.background('delivery',false);
  }catch{notesRefresh.background('delivery',true);}
  finally{checkingDelivery=false;}
 }
 const offlineNotice=say('api.cannotReach');
 const resume=()=>{if(current()){const status=root.querySelector('[data-desktop-status]');if(status?.textContent===offlineNotice)status.textContent='';void notes.refresh();library.refresh();calendar.reconnect();void refreshAgents();void capture.flush();resumeDelivery();}};
 function refreshVisibleNotes(){
  if(current()&&!notesPane.hidden&&!document.hidden)void notes.refresh({background:true,maxAge:1_500});
 }
 // A window nobody is using does not need a production read every second and a
 // half. Reading stays prompt while the person is here and backs off once they
 // are not, so an unattended desk costs a fraction of the requests it used to.
 let lastActivity=Date.now(),lastActivityMark=0,lastAgentsAt=0;
 const markActivity=()=>{const now=Date.now();if(now-lastActivityMark>=1000){lastActivityMark=now;lastActivity=now;}};
 const pollAge=()=>idlePollAge(Date.now()-lastActivity);
 for(const type of ['pointerdown','pointermove','keydown','wheel','scroll','touchstart'])window.addEventListener(type,markActivity,{passive:true,capture:true,signal:events.signal});
 window.addEventListener('online',resume);
 window.addEventListener('focus',refreshVisibleNotes);
 document.addEventListener('visibilitychange',refreshVisibleNotes);
 window.addEventListener('focus',markActivity,eventOptions);
 document.addEventListener('visibilitychange',markActivity,eventOptions);
 const monitor=setInterval(()=>{if(!current())dispose();},100);
 const poll=setInterval(()=>{if(current()&&!document.hidden){if(!notesPane.hidden)void notes.refresh({background:true,maxAge:pollAge()});resumeDelivery();}},1500);const agentPoll=setInterval(()=>{if(current()&&!document.hidden&&Date.now()-lastAgentsAt>=pollAge()){lastAgentsAt=Date.now();void refreshAgents();if(mac)library.refresh();}},15000);
 renderWritingAvailability();
 renderNavigation();
 function applyShellLanguage(t){
  shellT=t;
  const labeled=(selector,key)=>{const node=root.querySelector(selector);if(!node)return;node.setAttribute('aria-label',t(key));if(node.hasAttribute('title'))node.title=node.getAttribute('data-interface-title')?t(node.getAttribute('data-interface-title')):t(key);};
  labeled('#sidebar-toggle','desktop.toggleSidebar');labeled('#sidebar-resize','desktop.resizeSidebar');labeled('#sidebar-scrim','desktop.closeNavigation');
  labeled('.records-pane','nav.notes');labeled('.desktop-notes-search','nav.notes');labeled('[data-writing-ai]','notes.ask');
  labeled('[data-capture-voice]','capture.recordVoice');labeled('.mac-note-composer','notes.new');labeled('.mac-composer-close','desktop.closeEditor');
  labeled('[data-draft-chat]',draftButton?.hasAttribute('data-unread')?'writing.unread':'writing.draft');
  labeled('.mac-composer-float','desktop.floatDraft');
  const float=root.querySelector('.mac-composer-float');if(float)float.title=t('desktop.floatDraftHint');
  if(!browserHost){const account=root.querySelector('#accountButton');account?.setAttribute('aria-label',t('nav.open'));}
  const sidebar=root.querySelector('#workspace-sidebar');if(sidebar)sidebar.setAttribute('aria-label',t('desktop.workspaceSidebar'));
  const navScroll=root.querySelector('#sidebar-navigation');if(navScroll)navScroll.setAttribute('aria-label',t('windows.navigation'));
  const navList=root.querySelector('.nav');if(navList)navList.setAttribute('aria-label',t('desktop.mainNavigation'));
  showRestDraft();
 }
 mountLanguage(root,host,current,events.signal,t=>{writeHint=t('capture.write');applyShellLanguage(t);capture.setLanguage(t);notes.setLanguage(t);month.paint();calendar.setLanguage();notesRefresh.relabel?.();});
 const ready=Promise.all([notes.ready,capture.ready,refreshAgents()]);
 const params=new URLSearchParams(location.search),recordID=params.get('record'),version=Number(params.get('version'));
 const libraryLink=libraryRoute(location.search);
 // A slow initial load must not undo a sidebar selection made while data was loading.
 const initialSerial=navigationSerial;
 const initialLibrary=detail=>Promise.resolve().then(()=>current()&&navigationSerial===initialSerial?navigate('library',detail):undefined).catch(report);
 if(host.source==='web'&&params.get('settings')==='developer')void open('settings',{section:'developer'}).catch(report);
 else if(host.source==='web'&&params.get('settings')==='automations'){
   void ready.then(()=>current()&&initialSerial===navigationSerial?open('settings',{section:'capture'}):undefined).catch(report);
 }
 else if(libraryLink&&libraryAvailable())void initialLibrary(libraryLink);else if(recordID&&Number.isSafeInteger(version)&&version>0)void ready.then(()=>open('records',{source:{record_id:recordID,version}}));else if(['chat','conversation','agent'].includes(params.get('view')))void ready.then(()=>open(params.get('view')==='agent'?'agent':'conversation'));
 else if(!quickNote&&host.capabilities?.()?.proactive_mode){
   void ready.then(async()=>{
     if(!current()||initialSerial!==navigationSerial)return;
     const {onboarding}=await host.request('/onboarding');
     if(current()&&!quickNote&&initialSerial===navigationSerial&&onboarding?.status==='active'&&
        onboarding.proactive?.enabled&&!onboarding.proactive.configured&&!composePanel.contains(document.activeElement))
     {
       const [{createAccountOnboarding}]=await Promise.all([import('./account-onboarding.mjs'),loadWorkspaceStyles(['account-settings.css'])]);
       if(!current()||initialSerial!==navigationSerial)return;
       const welcome=document.createElement('section');
       notesScroll.querySelector('.feed-column').prepend(welcome);
       const guide=createAccountOnboarding({...workspaceOptions,root:welcome,onNavigate:open});
       firstGuide={dispose(){guide.dispose();welcome.remove();}};
       await guide.open();
     }
   }).catch(()=>{}); // Offline capture remains available.
 }
 return {ready,open,navigate,focusSearch,reviewDuplicates,focusCapture,canOpenImportedDraft,openImportedDraft,setQuickNote,editFocusedNote:notes.editFocusedNote,setRecoveryCount(count){if(current()){const t=presentation(host.getIdentity()).t;for(const button of nav.querySelectorAll('[data-sidebar-item="recovery"],[data-more-route="recovery"]')){button.dataset.recoveryCount=String(count||0);button.lastChild.textContent=count?t('nav.localWaiting',{count}):t('prefs.dataOnThisDevice');}}},refresh:()=>notes.refresh(),hostChanged(){if(!current())return;notesRefresh.paint();companion?.setOpen(!composePanel.inert&&!quickNote&&!!host.capabilities?.()?.writing_companion);if(hostTimer)return;hostTimer=setTimeout(()=>{hostTimer=null;if(current()){
   const revision=host.calendarRevision?.();
   if(calendarRevision!==revision){calendarRevision=revision;void month.refresh();calendar.refresh();if(host.localArchive)void notes.refresh().catch(report);}
   renderWritingAvailability();renderNavigation();if(mac)library.syncSections();notes.repaint();void notes.refreshWork({force:true});capture.setAgents(host.captureAgents?.(agents)||agents.filter(agent=>agent.location!=='mac'));}},250);},canRestart:()=>capture.canRestart()&&(!imported||imported.writer.canRestart()),async prepareForRestart(){
  if(!await capture.prepareForRestart()||(imported&&!await imported.writer.prepareForRestart()))return false;
  await notes.prepareClose();
  if(chatNotesSearch&&!await prepareChatNotesSearch())return false;
  return await workspace.close()&&capture.canRestart();
 },async prepareClose(){await capture.prepareClose();await imported?.writer.prepareClose();await notes.prepareClose();if(page==='local-pane')await host.prepareLocalPane?.();if(chatNotesSearch)await prepareChatNotesSearch();await workspace.close();},dispose};
}
