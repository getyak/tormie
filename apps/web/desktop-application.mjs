import {mountLanguage} from './interface-language.mjs';
import {createCapturePreferences} from './capture-preferences.mjs';
import {desktopSidebar,desktopNavItem,desktopAccountContents,desktopMoreMenu,standaloneNoteURL} from './desktop-view.mjs';
import {createSidebarLayout} from './desktop-sidebar.mjs';
import {createTagNavigation} from './desktop-tags.mjs';
import {createDesktopWorkspace,loadWorkspaceStyles} from './desktop-workspace.mjs';
import {createDesktopCapture} from './desktop-capture-controller.mjs';
import {createNoteMonth} from './desktop-month.mjs';
import {createDesktopNotes,escapeDesktop as esc} from './desktop-notes.mjs';
import {idlePollAge} from './desktop-feed.mjs';
import {createRecordTrash} from './record-trash.mjs';
import {icon} from './desktop-icons.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {createDesktopLibrary,libraryRoute} from './desktop-library.mjs';
import {createDesktopPanels} from './desktop-panels.mjs';
import {createWritingReferences} from './writing-references.mjs';
import {createDesktopPlaces} from './desktop-places.mjs';
import {workTarget} from './workspace-conversations.mjs';
import {agentPortrait,agentShortcuts} from './agent-identity.mjs';
import {openingScreen} from './opening-screen.mjs';
import {mountMacNotesRefresh} from './mac-notes-refresh.mjs';

const desktopStyles=['desktop-application.css','desktop-card-menu.css','desktop-inline.css','voice-player.css','record-trash.css','desktop-library.css','desktop-panels.css','desktop-places.css','writing-references.css'];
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
 if(branded)opening.innerHTML=openingScreen('Opening workspace…');
 else{opening.setAttribute('role','status');opening.textContent='Opening workspace…';}
 const current=()=>!disposed&&bound===identityKey(workspaceIdentity(host.getIdentity()));
 function start(){
  displayed=opening;root.replaceChildren(opening);
  void loadDesktopStyles().then(async()=>{if(!current()){resolveMounted();resolveReady();return;}app=mountDesktopApplication(options);resolveMounted();if(quickNoteState)app.setQuickNote(...quickNoteState);if(recoveryCount!==undefined)app.setRecoveryCount(recoveryCount);await app.ready;resolveReady();}).catch(error=>{
   if(!current()){resolveMounted();resolveReady();return;}if(app){rejectReady(error);host.onError?.(error);return;}
   const note=document.createElement(branded?'div':'p');let retry;
   if(branded){note.innerHTML=openingScreen('The workspace could not open. Try again.','<button type="button" class="solid-button">Try again</button>',{failed:true});retry=note.querySelector('button');}
   else{note.setAttribute('role','alert');note.textContent='The workspace could not open. Try again.';retry=document.createElement('button');retry.type='button';retry.textContent='Try again';}
   retry.onclick=()=>{if(current())start();};displayed=note;root.replaceChildren(...(branded?[note]:[note,retry]));host.onError?.(error);
  });
 }
 start();
 return {ready,focusSearch:async options=>{await mounted;if(current())return app?.focusSearch(options);},reviewDuplicates:async()=>{await mounted;if(current())return app?.reviewDuplicates();},focusCapture:async()=>{await ready;if(current())return app?.focusCapture();},canOpenImportedDraft:()=>current()&&app?.canOpenImportedDraft(),openImportedDraft:draft=>app?.openImportedDraft(draft),setQuickNote(enabled,focus){if(current()){quickNoteState=[enabled,focus];app?.setQuickNote(enabled,focus);}},open:async(...args)=>{await mounted;if(current())return app?.open(...args);},reference:async(...args)=>{await mounted;if(current())return app?.reference(...args);},navigate:async(...args)=>{await ready;if(current())return app?.navigate(...args);},setRecoveryCount(count){recoveryCount=count;app?.setRecoveryCount(count);},refresh:async()=>{await ready;if(current())return app?.refresh();},hostChanged(){app?.hostChanged();},editFocusedNote(){app?.editFocusedNote();},canRestart:()=>app?.canRestart()===true,prepareForRestart:()=>app?.prepareForRestart()||Promise.resolve(false),prepareClose:()=>app?.prepareClose()||Promise.resolve(),dispose(){if(disposed)return;disposed=true;resolveMounted();resolveReady();if(app)app.dispose();else if(displayed&&root.contains(displayed))root.replaceChildren();}};
}

/** One signed-in shell owns navigation, including the Mac local conversation pane. */
function mountDesktopApplication({root,host}){
 const previousClass=root.className,owner=identityKey(workspaceIdentity(host.getIdentity()));let disposed=false,page='notes',workspacePage=null,navigationSerial=0,workspace,agents=[],readSerial=0,tagComposing=false,tagMarkup='',contactMarkup='',hostTimer,shortcutCompositionTarget=null;const events=new AbortController(),recentConversation={};
 const eventOptions={signal:events.signal};
 const current=()=>!disposed&&owner===identityKey(workspaceIdentity(host.getIdentity()));
 const report=error=>{
  if(!current())return;
  if(error?.code==='connection_timeout'||error?.message==='The connection is taking longer than expected. Your saved records remain here.')return;
  if(host.source!=='macos'||error?.message!=='This action could not finish. Your original records are still saved.')
   root.querySelector('[data-desktop-status]').textContent=error.message||String(error);
  host.onError?.(error);
 };

 const mac=host.source==='macos',hasNotesSync=mac&&typeof host.syncNotes==='function';
 const unifiedMacChat=()=>mac&&host.capabilities?.()?.shared_agent_conversation===true;
 const shortcuts=()=>unifiedMacChat()?[]:agentShortcuts(agents,host.localAgentShortcuts?.());
 let quickNote=false,quickReturn,quickNoteRevision=0,chatNotesSearch,writingSession,writingTogglePending=false;
 const email=host.user?.email,name=email?.split('@')[0]||'Your account';
 const browserHost = host.source === 'web';
 const supportControl = host.source === 'web'
  ? `<button type="button" class="web-support-trigger" data-web-support aria-haspopup="dialog" aria-label="Help & support" title="Help & support">${icon('conversation',17)}<span>Help &amp; support</span></button>`
  : '';
 root.className='common-desktop-root';root.dataset.desktopApplication='';
 root.innerHTML=`<header class="topbar desktop-app-titlebar"><span class="native-window-space" aria-hidden="true"></span><button type="button" class="icon-button" id="sidebar-toggle" data-desktop-route="sidebar" aria-label="Toggle sidebar" aria-controls="workspace-sidebar">${icon('sidebar',18)}</button><span class="titlebar-drag"></span></header><main class="shell desktop-surface" data-capture-position="pinned">${desktopSidebar({navigation:'<div data-desktop-navigation></div>',contacts:'<div data-desktop-contacts></div>',footer:`${supportControl}<button type="button" id="accountButton" class="account-row" data-desktop-route="settings"${browserHost?'':' aria-label="Open Settings"'} title="${esc(email||name)}">${desktopAccountContents({email,name,status:mac?"":"Signed in",chevron:"right"})}${browserHost?'<span class="sr-only">Open Settings</span>':''}</button>`})}<div id="sidebar-resize" class="sidebar-resize" data-sidebar-resize role="separator" aria-label="Resize sidebar" aria-orientation="vertical" tabindex="0"></div><button id="sidebar-scrim" class="sidebar-scrim" type="button" aria-label="Close navigation"></button><div class="workspace card-main-frame"><section class="records-pane" aria-label="Notes" ${mac?'data-mac-notes':''}>${mac?'':'<div class="feed-column"><div class="capture-dock">'}
  <header class="pane-header feed-heading">
   <div data-desktop-note-heading></div>
   <div class="desktop-notes-tools">
    <div class="desktop-notes-search" role="search" aria-label="Notes"></div>
    <button type="button" class="icon-button desktop-writing-ai" data-writing-ai hidden aria-label="Ask Tormie" title="Ask Tormie" aria-expanded="false" aria-controls="notes-companion-slot">${icon('insight',17)}<span>Ask Tormie</span></button>
    <div data-desktop-drafts></div>
    ${host.onLocalNoteScope?'<div data-local-notes-actions hidden><button type="button" class="text-button" data-use-local-notes>Use notes in chat</button><button type="button" class="text-button" data-review-duplicates>Review duplicates</button></div>':''}
    ${mac?`<button type="button" class="mac-compose" data-mac-compose aria-label="New note" title="New Note (⌘N)" aria-expanded="false" aria-controls="mac-note-composer">${icon('compose',17)}<span>New note</span></button>`:''}
   </div>
  </header>
  ${mac?`<header class="desktop-quick-heading" data-quick-note-heading hidden><h1>Quick note</h1>${host.onExpandQuickNote?'<button type="button" class="text-button" data-expand-quick-note>Expand workspace</button>':''}</header>`:''}
  ${mac?'<div class="capture-dock" data-mac-notes-capture>':''}
  <div id="mac-note-search-slot"></div>
  ${mac?`<div class="mac-capture-rest">
   <button type="button" data-capture-rest aria-label="Write a note" aria-expanded="false" aria-controls="mac-note-composer"><span data-capture-rest-label>Write a note…</span></button>
   <button type="button" data-capture-voice aria-label="Record voice" title="Record voice">${icon('mic',17)}</button>
  </div><section id="mac-note-composer" class="mac-note-composer" aria-label="New note" inert>
   <button type="button" class="mac-composer-close icon-button" aria-label="Close editor" title="Close editor">${icon('close',14)}</button>
   <div data-desktop-capture></div>${writingReferencesEntry}
  </section><div data-mac-outbox></div>`:'<div data-desktop-capture></div>'+writingReferencesEntry}
 </div>${mac?'<div data-mac-notes-scroll><div class="feed-column">':''}<div data-desktop-notes></div></div>${mac?'</div>':''}</section><section class="desktop-account-page" data-desktop-page hidden></section><section class="desktop-library" aria-label="Library" data-desktop-library hidden></section><section class="desktop-places" aria-label="Places" data-desktop-places hidden></section>${mac?'<section class="desktop-local-pane" data-desktop-local-pane hidden></section><section class="desktop-workspace-page" data-desktop-workspace-page hidden></section>':''}<div id="notes-companion-slot" data-card-discussion-slot></div></div></main><p class="desktop-app-status" data-desktop-status role="status"></p>`;
 const shell=root.querySelector('.shell'),notesPane=root.querySelector('.records-pane'),pageRoot=root.querySelector('[data-desktop-page]'),libraryRoot=root.querySelector('[data-desktop-library]'),nav=root.querySelector('[data-desktop-navigation]'),contacts=root.querySelector('[data-desktop-contacts]');
 const localPane=root.querySelector('[data-desktop-local-pane]');
 const workspaceMount=root.querySelector('[data-desktop-workspace-page]');
 const pluginsAvailable=()=>mac&&host.capabilities?.()?.unified_capabilities===true;
 const writingButton=notesPane.querySelector('[data-writing-ai]');
 const referencesRoot=root.querySelector('[data-desktop-references]');
 function renderWritingAvailability(){
  const capabilities=host.capabilities?.();
  writingButton.hidden=quickNote||!!chatNotesSearch||capabilities?.conversation_context_management!==true;
  if(!mac)referencesRoot.hidden=capabilities?.writing_references!==true;
  else if(quickNote||capabilities?.writing_references!==true)referencesRoot.hidden=true;
 }
 const notesScroll=notesPane.querySelector('[data-mac-notes-scroll]');
 const layout=createSidebarLayout({getIdentity:()=>owner,defaultWidth:mac?220:252});layout.attach(shell);
 const trash=createRecordTrash({request:host.request,getOwner:host.getIdentity,onDeleted:id=>notes.remove(id),onRestored:()=>notes.restored(),onError:report});
 const placeRecords=()=>notes.placeRecords();
 const notesHost={...host,trash,placeRecords};
 const month=createNoteMonth({root,request:host.request,current,signal:events.signal,
  jump:id=>navigate('notes',{monthRecord:id}),choose:day=>navigate('notes',{monthDay:day})});
 const notes=createDesktopNotes({onMonthChange:month.update,scrollPort:notesScroll,root:root.querySelector('[data-desktop-notes]'),titleRoot:root.querySelector('[data-desktop-note-heading]'),searchRoot:root.querySelector('.desktop-notes-search'),getDraftRoot:()=>root.querySelector('[data-inline-edit-drafts]'),host:notesHost,onDiscuss:source=>void open('conversation',{card:source}),onAskAI:query=>open('conversation',{askNotes:query}),onReference:source=>workspace.reference(source),onDismissSearch:()=>leaveChatNotesSearch(true),onOriginal:(source,opener)=>{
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
 }),onShare:record=>host.shareNote(record),onLibrary:record=>void navigate('library',{record}).catch(report),onEditPlaces:(record,opener)=>places.editNote(record,opener),onAnnotate:source=>void open('annotation',{source}),onReminder:source=>void open('records',{source,reminder:true}),onWork:async(work,note)=>{if(work.scope==='local'){await capture.prepareClose();if(current())await host.inspectLocalWork?.(work);}else {
  const destination=workTarget(work);
  if(host.source==='web'){
   destination.noteResult={preview:note?.quote?.trim().slice(0,320)||null};
   destination.restoreOnClose=notes.rememberReadingPosition();
   destination.resolveOpener=()=>{
    const card=notesPane.querySelector('[data-record="'+CSS.escape(work.record_id)+'"]');
    return card?.querySelector('[data-desktop-work="'+CSS.escape(work.run_id)+'"]')||
      card?.querySelector('[data-card-menu]')||nav.querySelector('#sidebar-nav-records');
   };
  }
  await open('conversation',destination);
 }},onTagScope:tag=>{tags.state.scope=tag;renderNavigation();},onError:report});
 const notesRefresh=hasNotesSync?mountMacNotesRefresh({
  scroller:notesScroll||notesPane.querySelector('[data-desktop-feed]'),gestureRegion:notesPane.querySelector('[data-desktop-feed]'),
  indicatorRoot:notesPane.querySelector('[data-mac-notes-capture]'),
  canRefresh:()=>current()&&!notesPane.hidden&&!quickNote&&!chatNotesSearch&&!document.querySelector(':modal,.desktop-note-filters:popover-open'),
  getScope:notes.scopeGeneration,sync:host.syncNotes,refresh:notes.refreshManually,keepTop:notes.keepRefreshAtTop,signal:events.signal,
 }):null;
 const capturePreferences=createCapturePreferences({drafts:host.drafts,getIdentity:host.getIdentity,receivingRules:!!host.receivingRules,web:host.source==='web'});
 const onCaptureSaved=(record,receipt)=>{
  void notes.saved(record,receipt);
  if(receipt?.scope!=='device')host.onSaved?.({record});
 };
 const capture=createDesktopCapture({capturePreferences,docked:mac,root:root.querySelector('[data-desktop-capture]'),draftRoot:root.querySelector('[data-desktop-drafts]'),outboxRoot:root.querySelector('[data-mac-outbox]')||undefined,host:{...host,placeRecords},onEmptySave:mac?()=>{if(!quickNote)return closeComposer();}:undefined,onRecovered:mac?()=>void focusCapture().catch(report):undefined,onPending:records=>notes.pending(records),onSaved:onCaptureSaved,onDraftReplaced:()=>{
  writingSession=null;
  if(writingButton.getAttribute('aria-expanded')==='true')void workspace.close().catch(report);
 },onCommitted:()=>{
  if(!capture.canCollapse())return;
  if(mac&&!quickNote)hideComposer();
  else references.reset();
 },onError:report});
 const references=createWritingReferences({root:referencesRoot,request:host.request,getDraft:()=>capture.draftSummary().text});
 if(mac){
  const dismiss=document.createElement('button');
  dismiss.type='button';
  dismiss.className='icon-button';
  dismiss.setAttribute('aria-label','Hide repository search');
  dismiss.innerHTML=icon('close',16);
  dismiss.onclick=()=>{referencesRoot.hidden=true;references.reset();capture.focus();};
  referencesRoot.querySelector('.writing-references-entry').append(dismiss);
 }
 const composeButton=notesPane.querySelector('[data-mac-compose]'),composePanel=notesPane.querySelector('.mac-note-composer');
 const restButton=notesPane.querySelector('[data-capture-rest]');
 const restLabel=notesPane.querySelector('[data-capture-rest-label]');
 function showRestDraft(){
  const {text,attachmentCount,hasLocation,pending}=capture.draftSummary();
  const hasDraft=!!(text||attachmentCount||hasLocation||pending);
  restButton.setAttribute('aria-label',hasDraft?'Resume note draft':'Write a note');
  restButton.toggleAttribute('data-has-draft',hasDraft);
  restLabel.textContent=text.split('\n')[0]||(attachmentCount?(attachmentCount===1?'1 attachment':attachmentCount+' attachments'):pending?'Pending save':hasLocation?'Location draft':'Write a note…');
 }
 function setComposerOpen(open){
  if(!composePanel)return;
  if(!open)showRestDraft();
  notesPane.toggleAttribute('data-composer-open',open);
  composePanel.inert=!open;
  composeButton.setAttribute('aria-expanded',String(open));
  restButton.setAttribute('aria-expanded',String(open));
 }
 function hideComposer(){
  const restoreFocus=composePanel.contains(document.activeElement);
  references.reset();
  referencesRoot.hidden=true;
  setComposerOpen(false);
  if(restoreFocus)restButton.focus({preventScroll:true});
 }
 async function closeComposer(){
  await capture.prepareClose({discardRecording:true});
  if(!current()||!notesPane.hasAttribute('data-composer-open'))return;
  await capture.setCollapsed(true);
  if(current())hideComposer();
 }
 async function focusCapture(){
  if(document.querySelector('dialog:modal'))return;
  if(notesPane.hidden)await navigate('notes');
  await capture.ready;
  if(!current()||notesPane.hidden||document.querySelector('dialog:modal'))return;
  layout.dismiss();
  setComposerOpen(true);
  capture.focus();
  void capture.setCollapsed(false).catch(report);
 }
 if(composeButton){
  for(const button of [composeButton,restButton])button.addEventListener('click',()=>void focusCapture().catch(report),eventOptions);
  const voice=notesPane.querySelector('[data-capture-voice]');
  voice.disabled=true;
  void capture.ready.then(()=>{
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
  composePanel.querySelector('.mac-composer-close').addEventListener('click',()=>void closeComposer().catch(report),eventOptions);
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
   if(target.closest?.('[data-desktop-feed]'))return;
   if(!quickNote&&notesPane.hasAttribute('data-composer-open')&&!composePanel.contains(target)&&capture.canCollapse())setComposerOpen(false);
  };
  document.addEventListener('click',event=>{
   if(!composeButton.contains(event.target)&&!event.target.closest?.('.mac-capture-rest'))collapseEmpty(event.target);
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
  dialog.innerHTML=`<header><h2 id="mac-imported-capture-heading">Quick note from a link</h2>
   <button type="button" class="icon-button" aria-label="Keep draft and close" title="Keep draft and close">${icon('close',16)}</button></header>
   <div data-imported-writer></div><div data-imported-drafts hidden></div>`;
  const slot=dialog.querySelector('[data-imported-writer]');
  const close=dialog.querySelector('header button');
  const writer=createDesktopCapture({
   root:slot,draftRoot:dialog.querySelector('[data-imported-drafts]'),
   host:{...host,placeRecords,composerID:'incoming-'+draft.id,captureDraftKeys:[]},
   importedDraft:{id:draft.id,text},capturePreferences,onPending:records=>notes.pending(records),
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
 const tags=createTagNavigation({getOwner:()=>owner,getQuery:()=>notes.snapshot().query,icon,escape:esc,request:path=>{if(path!=='records/tags')throw Error('Choose a tag operation.');return host.request('/tags');},onSelect:async path=>{await navigate('notes');await notes.selectTag(path);layout.dismiss();},onChange:()=>renderNavigation()});
 const workspaceOptions={agentBridge:host.agentBridge,capturePreferences,request:host.request,assetURL:host.assetURL,readLocalOriginal:host.readLocalOriginal,saveLocalEdit:host.saveLocalEdit,readLocalChat:host.readLocalChat,getIdentity:host.getIdentity,drafts:host.drafts,readPastedImage:host.readPastedImage,sharing:{shareNote:host.shareNote,shareMessages:host.shareMessages,copyText:host.copyText,exportFile:host.exportFile},onSaved:(receipt,item)=>{void notes.refresh();void host.onSaved?.(receipt,item);},onQueued:()=>{},onSignOut:host.onSignOut,onMoreSettings:host.onRecovery,onManageLocalAgents:mac&&host.onLocalWorkspace?()=>navigate('local'):undefined,onBrowseTags:path=>path?tags.select(path):tags.toggle(),onNotes:()=>navigate('notes'),onContinueInConversation:detail=>open('conversation',detail),openExternal:host.openExternal,deviceSettings:host.deviceSettings,linkProvider:host.linkProvider,scheduleReminder:host.platformActions?.scheduleReminder,cancelReminder:host.platformActions?.cancelReminder,getLocation:host.platformActions?.getLocation,liveCaptions:host.liveCaptions,capabilities:host.capabilities,source:host.source,presentation:'desktop',hostNavigation:true,
  discussionWindow:host.discussionWindow,holdSidebarDrawer:layout.holdDrawer,
  rememberNotesPosition:notes.rememberReadingPosition,getCardMount:()=>shell.querySelector('[data-card-discussion-slot]'),getPageMount:()=>workspaceMount,onPlugins:mac?detail=>navigate('plugins',detail):undefined,onDeviceTools:host.onDeviceTools,onPluginsChanged:host.onPluginsChanged,onViewChange:view=>{if(!current())return;writingButton.setAttribute('aria-expanded',String(view?.mode==='writing'));workspacePage=view?.mode==='page'?view.kind:null;renderPage();renderNavigation();}};
 workspace=createDesktopWorkspace(workspaceOptions);
 writingButton.addEventListener('pointerdown',event=>{
  if(event.button===0&&notesPane.querySelector('[data-capture-editor]')?.contains(document.activeElement))event.preventDefault();
 },eventOptions);
 writingButton.addEventListener('click',async()=>{
  if(writingTogglePending||!current()||writingButton.hidden||notes.searchScope().query)return;
  writingTogglePending=true;
  try{
   if(writingButton.getAttribute('aria-expanded')==='true'){
    await workspace.close();
   }else{
    const active=document.activeElement;
    const editor=notesPane.querySelector('[data-capture-editor]')?.contains(active)?active:null;
    const selection=editor&&window.getSelection();
    let range=selection?.rangeCount&&editor.contains(selection.getRangeAt(0).commonAncestorContainer)
     ?selection.getRangeAt(0).cloneRange():null;
    const session=writingSession??={id:crypto.randomUUID()};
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
     readWritingDraft:()=>current()&&writingSession===session?capture.writingText():'',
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
 const panelsRoot=document.createElement('section');
 panelsRoot.className='desktop-panels';
 const panelsAvailable=()=>host.capabilities?.()?.spaces_panel===true;
 const panels=createDesktopPanels({root:panelsRoot,request:host.request,getIdentity:host.getIdentity,onOriginal:source=>void open('records',{source,highlightQuote:true}),onSaved:()=>void notes.refresh(),onPrivacy:()=>void open('settings',{section:'privacy'})});
 const collectionsAvailable=()=>host.capabilities?.()?.shared_library===true;
 const libraryAvailable=()=>collectionsAvailable()||panelsAvailable();
 const placesAvailable=()=>host.capabilities?.()?.note_places===true;
 const placesRoot=root.querySelector('[data-desktop-places]');
 const places=createDesktopPlaces({root:placesRoot,dialogRoot:root,request:host.request,getIdentity:host.getIdentity,openExternal:host.openExternal,
  onOriginal:(note,opener)=>void open('records',{record:note.id,resolveOpener:()=>opener.isConnected?opener:placesRoot.querySelector('.places-back')||placesRoot.querySelector('h1')}),
  onSaved:message=>{root.querySelector('[data-desktop-status]').textContent=message;},
  onNotes:()=>void navigate('notes').catch(report),
 });
 const library=createDesktopLibrary({root:libraryRoot,collectionsAvailable,projects:{root:panelsRoot,available:panelsAvailable,...panels},request:host.request,readLocal:host.readLocalLibrary,getIdentity:host.getIdentity,share:host.shareNote,onOriginal:source=>void open('records',{source,highlightQuote:true}),onSettings:()=>void open('settings',{section:'library'}),onNotes:()=>void navigate('notes').catch(report),onChanged:()=>void notes.refresh()});
 let restoreNotesPosition;
 function renderPage(){
  const notesWereHidden=notesPane.hidden;
  const showNotes=quickNote||!!chatNotesSearch;
  const hideNotes=!showNotes&&(page!=='notes'||!!workspacePage);
  if(hideNotes&&!notesWereHidden)restoreNotesPosition=notes.rememberReadingPosition();
  libraryRoot.hidden=showNotes||page!=='library'||!!workspacePage;
  placesRoot.hidden=showNotes||page!=='places'||!!workspacePage;
  notesPane.hidden=hideNotes;
  pageRoot.hidden=showNotes||page!=='trash'||!!workspacePage;
  if(localPane)localPane.hidden=showNotes||page!=='local-pane'||!!workspacePage;
  if(workspaceMount)workspaceMount.hidden=showNotes||!['agent','plugins'].includes(workspacePage);
  renderWritingAvailability();
  notesRefresh?.updateVisibility(!notesPane.hidden&&!quickNote&&!chatNotesSearch);
  if(notesPane.hidden){notes.closeFilters();if(!notesWereHidden)notes.closeDrafts();}
  else if(notesWereHidden){
   restoreNotesPosition?.();
   restoreNotesPosition=null;
   if(!quickNote){refreshVisibleNotes();void notes.refreshWork({force:true});}
  }
 }
 function renderNavigation(){
  if(!current())return;
  if(!nav.children.length){
   const destinations=[
    ['capture','Write a note','edit'],
    ['drafts','Other drafts','drafts'],
    ...(mac?[['references','Find references','search']]:[]),
    ['agent','Agents','agents'],
    ['places','Places','place'],
    ...(!mac?[['settings','Settings','settings']]:[]),
    ['trash','Trash','trash'],
    ...(host.onRecovery?[['recovery','Data on this device','records']]:[]),
    ...(host.onLocalWorkspace?[['local','On this Mac','laptop'],['local-notes','Local notes','records']]:[]),
   ];
   nav.innerHTML=desktopNavItem({id:'sidebar-nav-records',label:'Notes',symbol:icon('records',18),attributes:'data-desktop-route="notes" data-card-nav="records"'})+
    desktopNavItem({id:'sidebar-nav-conversation',label:'Chat',symbol:icon('conversation',18),attributes:'data-desktop-route="conversation" data-card-nav="conversation"'})+
    desktopNavItem({id:'sidebar-nav-library',label:'Library',symbol:icon('library',18),attributes:'data-desktop-route="library"'})+
    desktopNavItem({id:'sidebar-nav-tags',label:'Tags',symbol:icon('hash',18),attributes:'data-desktop-route="tags"'})+
    (mac?desktopNavItem({id:'sidebar-nav-plugins',label:'Plugins',symbol:icon('plugins',18),attributes:'data-desktop-route="plugins"'}):'')+
    '<div data-desktop-tag-directory></div>'+desktopMoreMenu(destinations);
  }
  if(!month.element.parentElement)nav.querySelector('[data-desktop-tag-directory]').before(month.element);
  const noteButton=nav.querySelector('#sidebar-nav-records');noteButton.classList.toggle('selected',page==='notes'&&!workspacePage);noteButton.setAttribute('aria-current',page==='notes'&&!workspacePage?'page':'false');const conversationButton=nav.querySelector('#sidebar-nav-conversation'),chatSelected=workspacePage==='conversation'||page==='local-pane'&&!workspacePage&&!!localPane?.querySelector('.agent-chat');conversationButton.classList.toggle('selected',chatSelected);conversationButton.setAttribute('aria-current',chatSelected?'page':'false');nav.querySelector('#sidebar-nav-tags').setAttribute('aria-expanded',String(tags.state.open));
  if(mac)nav.querySelector('[data-desktop-route="references"]').hidden=quickNote||host.capabilities?.()?.writing_references!==true;
  const pluginsButton=nav.querySelector('#sidebar-nav-plugins');
  if(pluginsButton){
   pluginsButton.hidden=!pluginsAvailable();
   pluginsButton.classList.toggle('selected',workspacePage==='plugins');
   pluginsButton.setAttribute('aria-current',workspacePage==='plugins'?'page':'false');
  }
  const libraryButton=nav.querySelector('#sidebar-nav-library'),librarySelected=page==='library'&&!workspacePage;
  libraryButton.hidden=!libraryAvailable();
  libraryButton.classList.toggle('selected',librarySelected);
  libraryButton.setAttribute('aria-current',librarySelected?'page':'false');
  const placesButton=nav.querySelector('[data-desktop-route="places"]'),placesSelected=page==='places'&&!workspacePage;
  placesButton.hidden=!placesAvailable();
  placesButton.classList.toggle('selected',placesSelected);
  placesButton.setAttribute('aria-current',placesSelected?'page':'false');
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
  const unifiedChat=unifiedMacChat();
  shell.toggleAttribute('data-unified-mac-chat', unifiedChat);
  contacts.closest('.agent-group').hidden=unifiedChat;
  const localAgents=nav.querySelector('.desktop-more [data-desktop-route="local"]');
  if(localAgents)localAgents.hidden=unifiedChat;
  const next=shortcuts().map(agent=>{
   const caption=agent.local?'On this Mac':agent.location==='mac'?(agent.host_name||'Mac')+' · '+agent.status:'Your account';
   const showCaption=!mac||(!agent.local&&agent.location==='mac'&&agent.status!=='online');
   const label=browserHost?' title="'+esc(agent.name)+'"':' aria-label="'+esc(agent.name)+'"';
   const tooltip=mac?' title="'+esc(agent.name+' · '+caption)+'"':'';
   return `<button type="button" class="agent-nav"${label}${tooltip} data-desktop-agent="${esc(agent.id)}"><span class="agent-nav-avatar" aria-hidden="true">${agentPortrait(agent)}</span><span class="agent-nav-copy"><span class="name">${esc(agent.name)}</span>${showCaption?'<span class="agent-nav-caption">'+esc(caption)+'</span>':''}</span></button>`;
  }).join('');
  if(next!==contactMarkup){const focused=document.activeElement?.dataset.desktopAgent;contacts.innerHTML=next;contactMarkup=next;if(focused)contacts.querySelector('[data-desktop-agent="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});}
 }
 async function open(kind,detail={}){if(kind==='library'||kind==='places')return navigate(kind,detail);closeMore();const serial=++navigationSerial;if(!current())return;try{if(chatNotesSearch&&!await prepareChatNotesSearch())return;if(!current()||serial!==navigationSerial)return;if(kind==='agent'||kind==='conversation'&&!detail.card&&!detail.askNotes&&!detail.writingSession)await capture.prepareClose();if(page==='local-pane')await host.prepareLocalPane?.();if(!current()||serial!==navigationSerial)return;const opened=await workspace.open(kind,detail);if(current()&&serial===navigationSerial){if(kind==='conversation'&&page==='local-pane'){page='notes';renderPage();renderNavigation();}layout.dismiss();return opened;}}catch(error){if(current()&&serial===navigationSerial)report(error);}}
 async function navigate(next,detail={}){
  if(next==='references'&&mac){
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
  if(next==='library'&&!libraryAvailable()||next==='places'&&!placesAvailable())return;
  closeMore();
  const local=next==='local'||next==='local-notes';
  const serial=++navigationSerial;if(!current())return;try{
  if(chatNotesSearch){if(!await prepareChatNotesSearch(next==='conversation')||!current()||serial!==navigationSerial)return;if(next==='conversation')return;}
  if(next==='conversation'&&unifiedMacChat())return open(next,detail);
  if(next!=='notes'&&next!=='tags')await capture.prepareClose();if(!current()||serial!==navigationSerial)return;
  if(local)await notes.prepareClose();
  if(page==='local-pane')await host.prepareLocalPane?.();
  if(!current()||serial!==navigationSerial)return;
  const closed=await workspace.close();if(!closed||!current()||serial!==navigationSerial)return;trash.close();if(page==='local-pane'&&!local)page='notes';if(page==='library'&&next!=='library'){library.close();page='notes';}if(page==='places'&&next!=='places'){places.close();page='notes';}if(['notes','trash','library','places'].includes(next))page=next;
  renderPage();
  if(next==='notes'){if(detail.gettingStarted)notes.clearScope();else if(detail.monthRecord)notes.jumpToRecord(detail.monthRecord);else if(detail.monthDay!==undefined)notes.applyDates(detail.monthDay,detail.monthDay);}else if(next==='library')library.open(detail);else if(next==='places')places.open();else if(next==='trash')await trash.open({root:pageRoot});else if(local){await host.onLocalWorkspace?.({...detail,archive:next==='local-notes',isCurrent:()=>current()&&serial===navigationSerial,
   mount:()=>{page='local-pane';renderPage();layout.dismiss();return localPane;}});if(current()&&serial===navigationSerial)renderNavigation();return;}else if(next==='recovery')await host.onRecovery?.();else if(next==='tags'){page='notes';tags.toggle();}else {await workspace.open(next,next==='conversation'&&host.source==='web'?{resumeRecent:recentConversation}:detail);if(!current()||serial!==navigationSerial)return;}
  if(current()&&serial===navigationSerial){renderPage();renderNavigation();layout.dismiss();}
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
  const width=Math.min(232,innerWidth-2*margin);
  const beside=bounds.right+margin+width<=innerWidth-margin;
  const left=beside?bounds.right+margin:Math.min(bounds.left,innerWidth-width-margin);
  panel.style.width=width+'px';
  panel.style.maxHeight=(innerHeight-2*margin)+'px';
  const top=Math.max(margin,Math.min(beside?bounds.top:bounds.bottom+margin,innerHeight-panel.offsetHeight-margin));
  panel.style.left=Math.max(margin,left)+'px';
  panel.style.top=top+'px';
  panel.style.transformOrigin=`left ${Math.max(0,Math.min(panel.offsetHeight,bounds.top+bounds.height/2-top))}px`;
 }
 function showMore(menu){
  if(shell.dataset.sidebarMode==='desktop')layout.dismiss();
  menu.open=true;
  menu.querySelector('summary').setAttribute('aria-expanded','true');
  positionMore(menu);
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
  if(!['ArrowDown','ArrowUp','Home','End'].includes(key))return;
  event.preventDefault();event.stopPropagation();
  if(!menu.open)showMore(menu);
  const items=[...menu.querySelectorAll('[role=menuitem]:not([hidden])')];
  const index=items.indexOf(document.activeElement);
  const next=key==='Home'?0:key==='End'||(key==='ArrowUp'&&index<=0)?items.length-1:(index+(key==='ArrowUp'?-1:1))%items.length;
  items[next]?.focus();
 },eventOptions);
 const click=event=>{
  if(event.target.closest('#sidebar-more-toggle')){
   event.preventDefault();event.stopPropagation();
   const menu=more();
   if(menu.open)closeMore(true);
   else{
    showMore(menu);
    const target=event.detail===0?menu.querySelector('[role=menuitem]:not([hidden])'):menu.querySelector('summary');
    target.focus({preventScroll:true});
   }
   return;
  }
  const route=event.target.closest('[data-desktop-route]'),agent=event.target.closest('[data-desktop-agent]'),tag=event.target.closest('[data-action]');
  if(route){event.preventDefault();event.stopPropagation();closeMore(!!route.closest('.desktop-more'));const next=route.dataset.desktopRoute;if(next==='sidebar')layout.toggle();else if(next==='notes'&&page==='notes'&&!workspacePage&&!chatNotesSearch&&!quickNote&&notes.clearScope())layout.dismiss();else void navigate(next).catch(report);}
  else if(agent){
   event.preventDefault();event.stopPropagation();
   const contact=shortcuts().find(a=>a.id===agent.dataset.desktopAgent);
   if(contact?.local)void navigate('local',{agentID:contact.id,conversation:true}).catch(report);
   else if(contact)void open('conversation',{shortcutAgent:contact});
  }
  else if(tag&&tag.closest('.sidebar')){event.preventDefault();event.stopPropagation();if(tag.dataset.action==='select-tag')void tags.select(tag.dataset.tag);else if(tag.dataset.action==='tag-branch')tags.branch(tag.dataset.tag);else if(tag.dataset.action==='retry-tags')void tags.catalog();}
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
    const opener=active?.closest('[data-desktop-feed],[data-desktop-library],[data-desktop-places],[data-desktop-page],.web-conversations-page[open],.card-discussion-pane[open]')?active:null;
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
  const {dialog,opener,reader}=chatNotesSearch;
  chatNotesSearch=undefined;
  const localActions=root.querySelector('[data-local-notes-actions]');if(localActions)localActions.hidden=true;
  reader?.retire();
  delete dialog.dataset.desktopNotesSearch;
  dialog.inert=false;
  renderPage();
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
  const notesDiscussion=mac&&dialog?.matches('dialog.card-discussion-pane[open][data-workspace-kind="conversation"][data-workspace-navigation="host"]');
  return (root.contains(target)||target===document.body||chatPage||notesDiscussion)&&(!dialog||chatPage||notesDiscussion)&&
   !target.closest('[role=menu]')&&!document.querySelector('dialog:modal');
 }
 async function focusSearch({shortcut=false}={}){
  const opener=document.activeElement;
  if(shortcut&&!canFocusNotesSearch(opener))return;
  if(quickNote)await expandQuickNote();
  if(!current())return;
  if(mac){closeMore();layout.dismiss();}
  if(page==='local-pane'&&host.onLocalSearch?.())return;
  if(mac&&notesPane.hidden&&(workspacePage==='conversation'||page==='local-pane'&&localPane?.querySelector('.agent-chat'))){
   const dialog=page==='local-pane'?localPane:document.querySelector('dialog.web-conversations-page[data-workspace-navigation="host"][open]');
   if(dialog){
    chatNotesSearch={dialog,opener:dialog.contains(opener)?opener:null};
    dialog.dataset.desktopNotesSearch='';
    dialog.inert=true;
    const localActions=root.querySelector('[data-local-notes-actions]');if(localActions)localActions.hidden=dialog!==localPane;
    renderPage();
   }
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
   if(!scope.query&&!scope.tag&&!scope.from&&!scope.before)throw Error('Search or filter Notes before selecting sources for analysis.');
   const result=await host.readNotes({...scope,signal:AbortSignal.timeout(20_000)});
   if(!current()||search!==chatNotesSearch)return;
   if(result.cached)throw Error('Connect to verify the saved note versions for analysis.');
   const refs=(result.records||[]).filter(note=>Number.isSafeInteger(note.version)&&note.version>0).slice(0,24)
    .map(note=>({record_id:note.id,version:note.version}));
   if(!refs.length)throw Error('No saved notes matched this search.');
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
  dialog.className='desktop-cleanup';dialog.setAttribute('aria-label','Review duplicate notes');
  dialog.innerHTML='<header><h2>Review duplicate notes</h2><form method="dialog"><button>Close</button></form></header><p role="status">Checking saved notes…</p><div data-duplicate-results></div>';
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
    if(page.cached)throw Error('Connect to check current note versions before reviewing duplicates.');
    count+=page.records.length;
    for(const note of page.records.filter(comparable)){
     const key=duplicateKey(note),group=groups.get(key)||new Map();
     group.set(note.id,note);groups.set(key,group);
    }
    cursor=page.next_cursor;
    if(!cursor)break;
   }
   const duplicates=[...groups.values()].filter(group=>group.size>1);
   status.textContent=duplicates.length?`Checked \${count} saved notes. Review each proposed move to Trash.`:`No exact duplicates among the \${count} notes checked.`;
   if(cursor)status.textContent+=' Additional matching notes were outside this review.';
   for(const group of duplicates){
    const [keep,...others]=[...group.values()].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||captured(a).localeCompare(captured(b)));
    for(const note of others){
     if(note.pinned)continue;
     const item=document.createElement('article');
     item.innerHTML='<p></p><dl><dt>Keep</dt><dd></dd><dt>Move to Trash</dt><dd></dd></dl><button type="button">Confirm move to Trash</button>';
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
        throw Error('A note changed. Close this review and check the latest versions.');
       await trash.remove(note);
       if(activeReview()){item.remove();status.textContent='Duplicate moved to Trash.';}
      }catch(error){if(activeReview()){status.textContent=error.message;confirm.disabled=false;}}
     });
     results.append(item);
    }
   }
   if(duplicates.length&&!results.childElementCount)status.textContent='Matching notes are pinned. No moves suggested.';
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
  if(mac&&!quickNote&&event.key==='Escape'&&composePanel.contains(target)){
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
 async function refreshAgents(){const serial=++readSerial;try{let result;try{result=await host.request('/conversation-agents');}catch(error){if(![404,405].includes(error.status))throw error;result=await host.request('/agents');}if(!current()||serial!==readSerial)return;agents=result.agents||[];capture.setAgents(host.captureAgents?.(agents)||agents.filter(agent=>agent.location!=='mac').map(agent=>({...agent,enabled:host.capabilities()?.ai!==false,kind:agent.id==='tormie'?'tormie':'account'})));renderNavigation();}catch(error){if(!current()||serial!==readSerial)return;agents=agents.filter(agent=>agent.location!=='mac');renderNavigation();report(error);}}
 function dispose(){if(disposed)return;disposed=true;events.abort();clearTimeout(hostTimer);clearInterval(poll);clearInterval(agentPoll);clearInterval(monitor);window.removeEventListener('online',resume);window.removeEventListener('focus',refreshVisibleNotes);document.removeEventListener('visibilitychange',refreshVisibleNotes);readSerial++;tags.reset();imported?.writer.dispose();capture.dispose();references.dispose();capturePreferences.dispose();notes.dispose();library.dispose();places.dispose();trash.dispose?.();layout.dispose();chatNotesSearch?.reader?.retire();workspace.retire();if(root.querySelector('.shell')===shell){root.replaceChildren();root.className=previousClass;root.removeAttribute('data-desktop-application');}}
 const resume=()=>{if(current()){void notes.refresh();library.refresh();void refreshAgents();void capture.flush();void host.onResume?.().catch(report);}};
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
 const poll=setInterval(()=>{if(current()&&!document.hidden){if(!notesPane.hidden)void notes.refresh({background:true,maxAge:pollAge()});void host.onResume?.().catch(report);}},1500);const agentPoll=setInterval(()=>{if(current()&&!document.hidden&&Date.now()-lastAgentsAt>=pollAge()){lastAgentsAt=Date.now();void refreshAgents();if(mac)library.refresh();}},15000);
 renderWritingAvailability();
 renderNavigation();
 mountLanguage(root,host,current,events.signal,t=>{capture.setLanguage(t);notes.setLanguage(t);month.paint();});
 const ready=Promise.all([notes.ready,capture.ready,refreshAgents()]);
 const params=new URLSearchParams(location.search),recordID=params.get('record'),version=Number(params.get('version'));
 const libraryLink=libraryRoute(location.search);
 if(host.source==='web'&&params.get('settings')==='developer')void open('settings',{section:'developer'}).catch(report);
 else if(params.get('view')==='spaces'&&panelsAvailable())void ready.then(()=>navigate('library',{showProjects:true})).catch(report);
 else if(libraryLink&&libraryAvailable())void ready.then(()=>navigate('library',libraryLink)).catch(report);else if(recordID&&Number.isSafeInteger(version)&&version>0)void ready.then(()=>open('records',{source:{record_id:recordID,version}}));else if(['chat','conversation','agent'].includes(params.get('view')))void ready.then(()=>open(params.get('view')==='agent'?'agent':'conversation'));
 return {ready,open,navigate,focusSearch,reviewDuplicates,focusCapture,canOpenImportedDraft,openImportedDraft,setQuickNote,editFocusedNote:notes.editFocusedNote,setRecoveryCount(count){if(current()){const button=nav.querySelector('[data-desktop-route="recovery"]');if(button)button.lastChild.textContent='Data on this device'+(count?' · '+count+' waiting':'');}},refresh:()=>notes.refresh(),hostChanged(){if(hostTimer||!current())return;hostTimer=setTimeout(()=>{hostTimer=null;if(current()){renderWritingAvailability();renderNavigation();notes.repaint();void notes.refreshWork({force:true});capture.setAgents(host.captureAgents?.(agents)||agents.filter(agent=>agent.location!=='mac'));}},250);},canRestart:()=>capture.canRestart()&&(!imported||imported.writer.canRestart()),async prepareForRestart(){
  if(!await capture.prepareForRestart()||(imported&&!await imported.writer.prepareForRestart()))return false;
  await notes.prepareClose();
  if(chatNotesSearch&&!await prepareChatNotesSearch())return false;
  return await workspace.close()&&capture.canRestart();
 },async prepareClose(){await capture.prepareClose();await imported?.writer.prepareClose();await notes.prepareClose();if(page==='local-pane')await host.prepareLocalPane?.();if(chatNotesSearch)await prepareChatNotesSearch();await workspace.close();},dispose};
}
