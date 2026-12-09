import {createDesktopCapture} from './desktop-capture-controller.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {icon} from './desktop-icons.mjs';

function element(tag, text, className) {
 const node=document.createElement(tag);
 if(text)node.textContent=text;
 if(className)node.className=className;
 return node;
}

function button(text,action,className='keyboard-button') {
 const control=element('button',text,className);
 control.type='button';
 control.onclick=action;
 return control;
}

function caps(keys=[]) {
 const group=element('span','','keyboard-caps');
 for(const key of keys)group.append(element('kbd',key));
 return group;
}

function panel(id,title) {
 const dialog=element('dialog','','keyboard-panel');
 dialog.id=id;
 dialog.setAttribute('aria-label',title);
 return dialog;
}

export function mountMacKeyboard({request,getHost,getDesktop,flushCaptures,searchFallback,onError}) {
 let bindings=[], guide=null, settings=null, recorder=null, currentCapture=null;
 let lastHeading, guideDismissed=false, presentationPending=false, readSequence=0, composing=false;
 const native=(operation,extra)=>request('keyboardShortcuts',{operation,...extra});
 const find=id=>bindings.find(item=>item.id===id);
 const modal=()=>document.querySelector('dialog:modal');
 const report=error=>onError(error?.message||String(error));

 function apply(result) {
  if(result?.shortcuts)bindings=result.shortcuts;
  updateCaps();
  return result;
 }

 function updateCaps() {
  for(const hint of document.querySelectorAll('.keyboard-search-hint')){
   const search=find('search');
   hint.replaceChildren(...(search?.active?[caps(search.keys)]:[]));
  }
  const mappings=[
   ['.desktop-notes-search button[aria-label="Search Notes"], .desktop-notes-search input','search'],
   ['[data-mac-compose]','new'],
   ['[data-note-refresh]',null]
  ];
  for(const [selector,id] of mappings)for(const control of document.querySelectorAll(selector)){
   const item=find(id), title=control.getAttribute('aria-label')||control.dataset.keyboardTitle||control.title;
   if(!title)continue;
   control.dataset.keyboardTitle=title;
   control.title=item?.active?title+' ('+item.keys.join('')+')':title;
   control.removeAttribute('aria-keyshortcuts');
   control.querySelector('.keyboard-caps')?.remove();
   if(item?.active&&control.tagName==='BUTTON'&&id==='new')control.append(caps(item.keys));
  }
  for(const save of document.querySelectorAll('[data-capture-save], [data-inline-save]')){
   const item=find('save');
   const label=save.getAttribute('aria-label')||save.textContent.trim()||'Save';
   save.title=item?.active?label+' ('+item.keys.join('')+')':label;
   save.dataset.keyboardHint=item?.active?item.keys.join(''):'';
  }
  if(guide?.isConnected)for(const control of guide.querySelectorAll('[data-guide-action]')){
   const item=find(control.dataset.guideAction);
   const key=control.querySelector('.keyboard-caps, .keyboard-unavailable');
   key?.replaceWith(item?.active?caps(item.keys):element('span',item?.enabled?'Shortcut unavailable':'Off','keyboard-unavailable'));
  }
 }

 function finishGuide(){
  guideDismissed=true;
  guide?.remove();
  guide=null;
 }
 function showGuide(heading) {
  if(guideDismissed||guide?.isConnected)return;
  guide=element('aside','','mac-keyboard-guide');
  guide.setAttribute('aria-label','Capture from anywhere');
  const header=element('header');
  const key=element('span','⌘','mac-keyboard-mark');
  key.setAttribute('aria-hidden','true');
  const text=element('div');
  text.append(element('h2','Capture from anywhere'),element('p','While Tormie is running, these keys work from other apps.'));
  const close=button('×',()=>{
   finishGuide();
   void getDesktop()?.focusCapture();
  },'keyboard-close');
  close.setAttribute('aria-label','Dismiss shortcut reminder');
  header.append(key,text,close);
  const actions=element('div','','mac-keyboard-guide-actions');
  for(const [id,label,symbol] of [['quick','Quick Note','compose'],['voice','Voice Note','mic']]){
   const control=button('',()=>void native('capture',{action:id}),'keyboard-guide-action');
   control.dataset.guideAction=id;
   const glyph=element('span','','keyboard-action-icon');
   glyph.setAttribute('aria-hidden','true');
   glyph.innerHTML=icon(symbol,16);
   control.append(glyph,element('span',label),caps());
   actions.append(control);
  }
  const footer=element('footer');
  footer.append(button('View all shortcuts ›',()=>void openSettings().catch(report),'keyboard-link'));
  guide.append(header,actions,footer);
  heading.after(guide);
  updateCaps();
 }

 async function workspaceReady() {
  const heading=document.querySelector('#app .feed-heading');
  if(!heading?.isConnected||!getDesktop()||currentCapture||presentationPending||!heading.getClientRects().length)return;
  const serial=++readSequence;
  const result=await native('ready');
  if(serial!==readSequence||!heading.isConnected)return;
  apply(result);
  if(!result?.canPresent||guideDismissed||guide?.isConnected)return;
  if(document.hidden||document.querySelector('.moving-day,[role="dialog"][aria-modal="true"],dialog:modal'))return;
  showGuide(heading);
  presentationPending=true;
  try {
   // Confirm only after a frame in which the card could actually be seen.
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   if(guide?.isConnected&&guide.getClientRects().length&&!document.hidden)await native('presented');
  } finally{presentationPending=false;}
 }

 function settingsRows(items,group,refresh) {
  const list=element('div','','keyboard-settings-list');
  for(const item of items){
   const row=element('div','','keyboard-settings-row');
   row.dataset.shortcut=item.id;
   const name=element('span',item.title);
   if(item.enabled&&!item.active)name.append(element('small','Shortcut unavailable'));
   const edit=button('',()=>void recordBinding(item,edit,refresh).catch(report));
   edit.setAttribute('aria-label','Change '+item.title+' shortcut, '+item.keys.join(' '));
   edit.append(caps(item.keys));
   const toggle=button('',async()=>{
    toggle.disabled=true;
    try{
     if(item.enabled&&!item.active){await recordBinding(item,toggle,refresh,'Choose an available shortcut.');return;}
     const result=apply(await native('update',{action:item.id,code:item.code,key:item.key,modifiers:item.modifiers,enabled:!item.enabled}));
     if(result?.error){await recordBinding({...item,enabled:true},toggle,refresh,result.error);return;}
     refresh(group,item.id,'toggle');
    } catch(error){report(error);}
    finally{toggle.disabled=false;}
   },'keyboard-switch');
   toggle.setAttribute('role','switch');toggle.setAttribute('aria-label',item.title);toggle.setAttribute('aria-checked',String(item.active));
   toggle.dataset.control='toggle';
   edit.dataset.control='edit';
   row.append(name,edit,toggle);list.append(row);
  }
  return list;
 }

 async function openSettings() {
  const parent=modal();
  if(settings?.open||currentCapture||(parent&&!parent.querySelector('[data-keyboard-settings]')))return;
  const result=apply(await native('get'));
  if(!result?.shortcuts||settings?.open||currentCapture||parent!==modal())return;
  const dialog=panel('mac-keyboard-settings','Keyboard Shortcuts');
  settings=dialog;
  const title=element('header');
  title.append(element('h2','Keyboard Shortcuts'),button('×',()=>dialog.close(),'keyboard-close'));
  title.querySelector('button').setAttribute('aria-label','Close shortcut settings');
  const content=element('div','','keyboard-settings-body');
  const note=element('p','Click a key combination to change it.');
  const extra=element('details');
  const status=element('p','','keyboard-settings-message');
  status.setAttribute('role','status');
  const render=(group,id,control)=>{
   const open=extra.open;
   content.replaceChildren(note);
   for(const [label,items] of [
    ['Global Capture',bindings.filter(item=>item.global)],
    ['In Tormie',bindings.filter(item=>!item.global&&!item.optional)]
   ]) content.append(element('h3',label),settingsRows(items,label,render));
   extra.replaceChildren(element('summary','More Shortcuts'),settingsRows(bindings.filter(item=>item.optional),'More Shortcuts',render));
   extra.open=open||group==='More Shortcuts';
   const footer=element('footer');
   footer.append(element('span','Global shortcuts work while Tormie is running.'),button('Restore Defaults',async()=>{
    try{apply(await native('reset'));status.textContent='Default shortcuts restored.';render();}
    catch(error){report(error);}
   }));
   content.append(extra,footer,status);
   if(id)content.querySelector('[data-shortcut="'+id+'"] [data-control="'+control+'"]')?.focus();
  };
  render();
  dialog.append(title,content);
  dialog.addEventListener('close',()=>{dialog.remove();if(settings===dialog)settings=null;},{once:true});
  document.body.append(dialog);
  dialog.showModal();
 }

 async function recordBinding(item,opener,refresh,error) {
  if(recorder?.open||!settings?.open)return;
  const dialog=panel('mac-chord-recorder','Change '+item.title+' shortcut');
  const target=element('div','Press a shortcut','keyboard-record-target');
  target.tabIndex=-1;
  const message=element('p',error||'','keyboard-settings-message');
  message.setAttribute('role','status');
  const footer=element('footer');
  let recorded=null,applied=false;
  const applyChoice=button('Apply',async()=>{
   if(!recorded)return;
   applyChoice.disabled=true;
   try{
    const result=apply(await native('update',{action:item.id,enabled:item.enabled,...recorded}));
    if(result?.error){message.textContent=result.error;return;}
    applied=true;dialog.close();
   } catch(error){message.textContent=error.message;}
   finally{applyChoice.disabled=false;}
  },'keyboard-button keyboard-primary');
  applyChoice.disabled=true;
  footer.append(button('Cancel',()=>dialog.close()),applyChoice);
  dialog.append(element('h2',item.title),target,element('p','Current shortcut '+item.keys.join(' ')),message,footer);
  const changed=event=>{
   if(!dialog.open)return;
   const {code,modifiers,key,keys}=event.detail||{};
   if(!Number.isInteger(code)||!Array.isArray(keys))return;
   recorded={code,modifiers,key};
   target.replaceChildren(caps(keys));
   applyChoice.disabled=false;
   message.textContent='';
  };
  window.addEventListener('tormie-shortcut-chord',changed);
  dialog.addEventListener('close',()=>{
   window.removeEventListener('tormie-shortcut-chord',changed);
   void native('record',{active:false});
   dialog.remove();recorder=null;
   if(applied)refresh(item.optional?'More Shortcuts':null,item.id,'edit');
   else opener.focus();
  },{once:true});
  recorder=dialog;
  document.body.append(dialog);
  dialog.showModal();
  target.focus();
  await native('record',{active:true});
 }

 function cleanupCapture() {
  const session=currentCapture;
  if(!session)return;
  currentCapture=null;
  session.dialog.close();
  session.capture.dispose();
  session.dialog.remove();
 }
 async function closeCapture({saved=false}={}) {
  const session=currentCapture;
  if(!session||session.closing)return;
  if(!saved&&!session.failed&&!session.capture.canDismiss()){
   session.status.textContent='Finish or cancel recording, or wait for the current save to finish.';
   return;
  }
  session.closing=true;
  try{
   if(!session.failed)await session.capture.prepareClose();
   if(currentCapture!==session)return;
   if(saved)finishGuide();
   cleanupCapture();
   await native('dismissCapture');
  }catch(error){
   session.closing=false;
   session.status.textContent=error.message||'Your draft could not be kept. Keep this window open.';
  }
 }

 async function openCapture(action) {
  const original=getHost();
  if(!original)return;
  const identity=identityKey(workspaceIdentity(original.getIdentity()));
  const dialog=panel('mac-shortcut-capture',action==='voice'?'Voice Note':'Quick Note');
  const root=element('div','','keyboard-capture-editor');
  const drafts=element('div');
  const outbox=element('div');
  drafts.hidden=true;
  const status=element('p',null,'keyboard-capture-status');
  status.setAttribute('role','status');
  dialog.dataset.shortcutCapture=action;
  dialog.append(root,drafts,outbox,status);
  const host={...original,composerID:action==='voice'?'quick-voice':'quick-note',shortcutCapture:true,
   captureDraftKeys:[],receivingRules:false,liveCaptions:null,captureAgents:()=>[]};
  const capture=createDesktopCapture({host,root,draftRoot:drafts,outboxRoot:outbox,
   onSaved:(record,receipt)=>{if(receipt?.scope!=='device')original.onSaved?.({record});void getDesktop()?.refresh();},
   onDurableSave:({queued})=>{
    void closeCapture({saved:true}).then(async()=>{
     if(!queued||identity!==identityKey(workspaceIdentity(getHost()?.getIdentity())))return;
     // The app owns delivery after the capture window releases its controller.
     await flushCaptures();
     await getDesktop()?.refresh();
    }).catch(report);
   },
   onError:error=>{
    status.textContent=error.code==='capture_permission'?'Tormie needs microphone access to record.':error.message||String(error);
    if(error.code==='capture_permission')status.append(' ',button('Open System Settings',()=>void native('microphoneSettings')));
   }
  });
  const session={dialog,capture,status,identity,closing:false};
  currentCapture=session;
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(!composing)void closeCapture();});
  document.body.append(dialog);
  dialog.showModal();
  await capture.ready;
  if(currentCapture!==session)return;
  if(!root.hasAttribute('data-capture-ready')){
   status.textContent='Your draft could not open. Close this window and try again.';
   session.failed=true;
   return;
  }
  updateCaps();
  if(action==='voice'&&!capture.hasOriginal()){
   await new Promise(resolve=>requestAnimationFrame(resolve));
   if(currentCapture===session&&dialog.open){
    await capture.startVoice();
    if(currentCapture===session)dialog.querySelector('[data-focus-key="finish-recording"]')?.focus();
   }
  } else capture.focus();
 }

 function saveFocused() {
  const target=document.activeElement;
  const area=target?.closest('.inline-editor,.mac-note-composer,[data-desktop-capture],#mac-shortcut-capture');
  const save=area?.querySelector('[data-capture-save], [data-inline-save]');
  if(save?.hasAttribute('data-capture-save'))save.dispatchEvent(new Event('tormie-save-capture'));
  else if(save&&!save.disabled)save.click();
 }

 document.addEventListener('compositionstart',()=>{composing=true;},true);
 document.addEventListener('compositionend',()=>{queueMicrotask(()=>{composing=false;});},true);
 window.addEventListener('tormie-open-keyboard-shortcuts',()=>void openSettings().catch(report));
 window.addEventListener('tormie-keyboard-workspace-visible',()=>void workspaceReady().catch(report));
 window.addEventListener('tormie-open-shortcut-capture',event=>{
  const action=event.detail?.action;
  if(!['quick','voice'].includes(action)||!getHost()||composing||modal()||currentCapture||
     document.querySelector('.capture-voice-slot[data-active], .capture-media-controls [data-focus-key="finish-recording"]'))return;
  event.preventDefault();
  void openCapture(action).catch(error=>{cleanupCapture();void native('dismissCapture');report(error);});
 });
 window.addEventListener('tormie-close-shortcut-capture',event=>{
  if(composing||!currentCapture)return;
  if(event.detail?.reason==='escape'){
   // AppKit owns Escape in the floating panel. Let its topmost disclosure
   // consume the key before closing the window.
   const popover=[...currentCapture.dialog.querySelectorAll(':popover-open')].at(-1);
   if(popover&&!popover.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))return;
  }
  void closeCapture();
 });
 window.addEventListener('tormie-run-shortcut',event=>{
  if(composing||settings?.open||recorder?.open)return;
  const action=event.detail?.action,desktop=getDesktop();
  if(action==='save'){saveFocused();return;}
  if(currentCapture)return;
  if(action==='new'&&!modal())void desktop?.focusCapture().catch(report);
  if(action==='search'){
   if(desktop)void desktop.focusSearch({shortcut:true}).catch(report);
   else searchFallback();
  }
  if(action==='edit'&&!modal())desktop?.editFocusedNote();
 });

 const observer=new MutationObserver(()=>{
  if(currentCapture&&currentCapture.identity!==identityKey(workspaceIdentity(getHost()?.getIdentity())))cleanupCapture();
  const heading=document.querySelector('#app .feed-heading');
  if(heading&&heading!==lastHeading&&getDesktop()){
   lastHeading=heading;
   void getDesktop().ready.then(workspaceReady).catch(report);
  }
 });
 observer.observe(document.getElementById('app'),{childList:true,subtree:true});
 return {workspaceReady,updateCaps};
}
