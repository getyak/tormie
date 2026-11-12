import { createWorkspaceReminders } from './workspace-reminders.mjs';
const fingerprint = value => value ? JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]) : '';
const labels = {records:'Notes',conversation:'Conversations'};
const cssFiles = ['desktop-workspace.css','capture-workspace.css','writing-editor.css','agent-workspace.css','account-conversation.css','account-records.css','account-settings.css','capture-media.css'];
export function loadWorkspaceStyles() {
  for (const file of cssFiles) {
    if (document.querySelector('link[data-workspace-style="'+file+'"]')) continue;
    const link=document.createElement('link');link.rel='stylesheet';link.href='/'+file;link.dataset.workspaceStyle=file;document.head.append(link);
  }
}

/** A common account workspace; Mac-only local execution remains in its host. */
export function createDesktopWorkspace(options) {
  const {request,getIdentity,drafts,sharing,onSaved,onQueued,onSignOut,onMoreSettings,onBrowseTags,linkProvider,scheduleReminder,cancelReminder,openExternal,getLocation,liveCaptions,source,deviceSettings}=options;
  let dialog=null,content=null,controller=null,controllerKey=null,generation=0,closed=false,monitor=null,owner='',opener=null,frameObserver=null;
  const reminders=createWorkspaceReminders({getIdentity,drafts,scheduleReminder,cancelReminder,onOpenSource:source=>open('records',{source}).catch(showError),onError:error=>options.onError?options.onError(error):showError(error)});
  void reminders.refresh().catch(error=>options.onError?options.onError(error):showError(error));
  loadWorkspaceStyles();
  function disposeController(){const previous=controller;controller=null;content?.replaceChildren();return previous?.dispose();}
  async function close(){const token=++generation,closingOwner=owner,restore=opener,restoreID=opener?.id;try{await controller?.prepareClose?.();}catch(error){if(token===generation)showError(error);throw error;}if(token!==generation)return;const pending=disposeController();clearInterval(monitor);monitor=null;frameObserver?.disconnect();frameObserver=null;dialog?.remove();dialog=null;content=null;controllerKey=null;owner='';await pending;if(token===generation&&!dialog&&closingOwner===fingerprint(getIdentity()))(restore?.isConnected?restore:restoreID?document.getElementById(restoreID):null)?.focus({preventScroll:true});}
  async function open(next,detail={}) {
    if(closed)return;
    const identity=getIdentity();if(!identity)throw new Error('Sign in to open your shared workspace.');
    const expected=fingerprint(identity);
    if(next==='records'&&!detail.source&&!detail.record&&typeof onBrowseTags==='function'){await close();if(expected===fingerprint(getIdentity()))await onBrowseTags(detail.tag??null);return;}
    let annotationSource=null;
    if(next==='annotation'){
      const selected=detail.source;
      if(!selected || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selected.record_id) || !Number.isSafeInteger(selected.version) || selected.version<1 || typeof selected.quote!=='string')throw new Error('Choose an exact saved source for this annotation.');
      annotationSource=Object.freeze({record_id:selected.record_id,version:selected.version,quote:selected.quote,purpose:'annotation'});
    }
    const nextKey=annotationSource?'note-annotation:'+annotationSource.record_id+':'+annotationSource.version:next;
    if(!dialog){
      opener=detail.card?document.querySelector('[data-card-menu="'+CSS.escape(detail.card.record_id)+'"]')||document.activeElement:document.activeElement;owner=expected;
      dialog=document.createElement('dialog');dialog.className='desktop-workspace-dialog';
      dialog.innerHTML='<header class="desktop-workspace-heading"><strong data-workspace-title>Tormie</strong><nav aria-label="Account workspace"></nav><button type="button" data-workspace-more hidden>More settings</button><button type="button" data-workspace-signout hidden>Sign out</button><button type="button" data-workspace-close aria-label="Close workspace">Close</button></header><main class="desktop-workspace-content"></main>';
      content=dialog.querySelector('main');
      const nav=dialog.querySelector('nav');
      for(const [value,label] of Object.entries(labels)){const button=document.createElement('button');button.type='button';button.dataset.workspacePage=value;button.textContent=label;button.addEventListener('click',()=>{if(value==='records' && options.onNotes)void close().then(()=>options.onNotes()).catch(showError);else void open(value).catch(showError);});nav.append(button);}
      dialog.querySelector('[data-workspace-close]').addEventListener('click',()=>void close().catch(()=>{}));
      dialog.querySelector('[data-workspace-more]').addEventListener('click',async()=>{await close();await onMoreSettings?.();});
      dialog.querySelector('[data-workspace-signout]').addEventListener('click',async()=>{await close();try{await onSignOut?.();}catch(error){await open('settings');showError(error);}});
      dialog.addEventListener('cancel',event=>{event.preventDefault();void close().catch(()=>{});});
      document.body.append(dialog);dialog.show();
      const frame=source==='web' && document.querySelector('.card-main-frame');
      if(frame){const align=()=>dialog?.style.setProperty('--workspace-start',frame.getBoundingClientRect().left+'px');frameObserver=new ResizeObserver(align);frameObserver.observe(frame);align();}
      dialog.addEventListener('keydown',event=>{if(event.key==='Escape' && !event.defaultPrevented && !dialog.matches(':modal')){event.preventDefault();void close().catch(()=>{});}});
      monitor=setInterval(()=>{if(owner!==fingerprint(getIdentity()))void close().catch(()=>{});},100);
    }
    const side=next==='conversation' && !!detail.card;dialog.classList.toggle('card-discussion-pane',side);
    const available=typeof options.capabilities==='function'?options.capabilities():options.capabilities;
    const workspacePage=next==='conversation' && !side && source==='web' && available?.conversation_context_management;dialog.classList.toggle('web-conversations-page',!!workspacePage);
    dialog.querySelector('[data-workspace-close]').hidden=!!workspacePage;
    const macDetail=next==='conversation'&&!side&&options.hasConversationDirectory?.()&&innerWidth>=1000;
    dialog.classList.toggle('mac-conversation-detail',!!macDetail);
    const outside=macDetail || side || workspacePage && innerWidth>=700;
    if(outside && dialog.matches(':modal')){dialog.close();dialog.show();}else if(!outside && !dialog.matches(':modal')){dialog.close();dialog.showModal();}
    dialog.querySelector('[data-workspace-close]').textContent=side?'Back to note':'Close';dialog.querySelector('[data-workspace-close]').setAttribute('aria-label',side?'Back to note':'Close workspace');
    if(owner!==expected){close();throw new Error('The account changed. Reopen your workspace.');}
    const token=++generation;dialog.dataset.workspaceKind=next;dialog.setAttribute('aria-label',next==='settings'?'Settings':'Tormie workspace');dialog.querySelector('[data-workspace-title]').textContent=next==='settings'?'Settings':'Tormie';dialog.querySelector('nav').hidden=options.hostNavigation===true||next==='settings'||side||workspacePage&&innerWidth>=700;
    if(controllerKey!==nextKey){await controller?.prepareClose?.();if(token!==generation||owner!==fingerprint(getIdentity()))return;disposeController();controllerKey=nextKey;content.innerHTML='<p role="status">Opening…</p>';}
    dialog.querySelectorAll('[data-workspace-page]').forEach(button=>button.setAttribute('aria-current',button.dataset.workspacePage===next?'page':'false'));
    dialog.querySelector('[data-workspace-signout]').hidden=true;
    dialog.querySelector('[data-workspace-more]').hidden=true;
      const common={hasConversationDirectory:options.hasConversationDirectory,embedded:true,deviceSettings,onDeviceTools:typeof onMoreSettings==='function'?async()=>{const expected=fingerprint(getIdentity());await close();if(expected===fingerprint(getIdentity()))await onMoreSettings();}:undefined,onSignOut:typeof onSignOut==='function'?async()=>{const expected=fingerprint(getIdentity());await close();if(expected!==fingerprint(getIdentity()))return;try{await onSignOut();}catch(error){await open('settings');showError(error);}}:undefined,request,getIdentity,drafts,sharing,onSaved,onQueued,onChanged:onSaved,openExternal,getLocation,liveCaptions:typeof liveCaptions==='function'?liveCaptions():liveCaptions,source,onClose:close,reminders,onTag:typeof onBrowseTags==='function'?tag=>open('records',{tag}):undefined,
      onOriginal:source=>open('records',{source}).catch(showError),
      onReference:source=>reference(source,identity),
      onConversation:agentID=>open('conversation',{agentID}).catch(showError),
      onNavigate:(page,detail)=>open(page==='chat'?'conversation':page,detail).catch(showError)};
    if(!controller){
      let module,create;
      if(next==='capture'||next==='annotation'){module=await import('./capture-workspace.mjs');create=module.createCaptureWorkspace;}
      else if(next==='conversation'){module=await import('./workspace-conversations.mjs');create=module.createConversationWorkspace;}
      else if(next==='agent'){module=await import('./agent-workspace.mjs');create=module.createAgentWorkspace;}
      else if(next==='records'){module=await import('./account-records.mjs');create=module.createAccountRecords;}
      else if(next==='settings'){module=await import('./account-settings.mjs');create=module.createAccountSettings;}
      else if(next==='onboarding'){module=await import('./account-onboarding.mjs');create=module.createAccountOnboarding;}
      else throw new Error('Choose an available workspace.');
      if(token!==generation||owner!==fingerprint(getIdentity()))return;
      const mount=document.createElement('section');content.replaceChildren(mount);
      controller=create({...common,...(annotationSource?{draftKey:nextKey,annotationSource,heading:'Annotation'}:{}),root:mount,capabilities:typeof options.capabilities==='function'?options.capabilities():options.capabilities,linkProvider,scheduleReminder,cancelReminder});
    }
    await controller.open(next==='annotation'?{}:detail);
    if(token!==generation||owner!==fingerprint(getIdentity()))return;
    return controller;
  }
  async function reference(source,identity=getIdentity()){
    const selected=fingerprint(identity);if(!selected || selected!==fingerprint(getIdentity()))return;
    const available=typeof options.capabilities==='function'?options.capabilities():options.capabilities;
    if(available?.conversation_context_management)return open('conversation',{card:source});
    const daily=await open('conversation',{daily:true});
    if(selected===fingerprint(getIdentity()))await daily?.reference(source,{identity});
    return daily;
  }
  function showError(error){if(content){const p=document.createElement('p');p.role='alert';p.textContent=error.message;content.append(p);}}
  return {open,close,reference,dispose(){closed=true;reminders.dispose();return close();},async refresh(){await reminders.refresh();return controller?.refresh();}};
}
