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

function combinations(item) {
 return item?.active?[item.keys,...(item.alternateKeys||[])]:[];
}

function shortcutNames(item) {
 return combinations(item).map(keys=>keys.join('')).join(' or ');
}

function accessibleShortcuts(item) {
 const modifiers={'⌃':'Control','⌥':'Alt','⇧':'Shift','⌘':'Meta','↵':'Enter'};
 return combinations(item).map(keys=>keys.map(key=>modifiers[key]||key).join('+')).join(' ');
}

function panel(id,title) {
 const dialog=element('dialog','','keyboard-panel');
 dialog.id=id;
 dialog.setAttribute('aria-label',title);
 return dialog;
}

export function mountMacKeyboard({request,getHost,getDesktop,flushCaptures,onError}) {
 let bindings=[], guide=null, settings=null, recorder=null, currentCapture=null;
 let lastGuideSlot, guideDismissed=false, readSequence=0, composing=false;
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
  const mappings=[
   ['.desktop-notes-search button[aria-label="Search Notes"], .desktop-notes-search input, [data-mac-note-search]','search'],
   ['[data-capture-rest]','new'],
   ['[data-note-refresh]',null]
  ];
  for(const [selector,id] of mappings)for(const control of document.querySelectorAll(selector)){
   const item=find(id), title=control.getAttribute('aria-label')||control.dataset.keyboardTitle||control.title;
   if(!title)continue;
   control.dataset.keyboardTitle=title;
   control.title=item?.active?title+' ('+shortcutNames(item)+')':title;
   const accessible=accessibleShortcuts(item);
   if(accessible)control.setAttribute('aria-keyshortcuts',accessible);
   else control.removeAttribute('aria-keyshortcuts');
   control.querySelector('.keyboard-caps')?.remove();
  }
  const saveBinding=find('save'),saveKeys=shortcutNames(saveBinding);
  for(const save of document.querySelectorAll('[data-capture-save], [data-inline-save]')){
   const accessible=accessibleShortcuts(saveBinding);
   if(accessible)save.setAttribute('aria-keyshortcuts',accessible);
   else save.removeAttribute('aria-keyshortcuts');
   if(save.hasAttribute('data-inline-save')){
    save.title=(save.getAttribute('aria-label')||'Save changes')+(saveKeys?' ('+saveKeys+')':'');
    continue;
   }
   const wrapper=save.parentElement;
   let hint=wrapper.querySelector('.capture-save-hint');
   if(!hint){
    hint=element('span','','capture-save-hint');
    hint.setAttribute('aria-hidden','true');
    wrapper.append(hint);
   }
   hint.textContent=saveKeys;
  }
  if(guide?.isConnected)for(const control of guide.querySelectorAll('[data-guide-action]')){
   const item=find(control.dataset.guideAction);
   const hints=control.querySelector('.notes-guide-keys');
   hints?.replaceChildren(...combinations(item).map(keys=>caps(keys)));
  }
 }

 function dismissGuide(slot){
  guideDismissed=true;
  guide?.remove();
  guide=null;
  slot.closest('[data-desktop-feed]')?.focus({preventScroll:true});
  void native('dismissGuide').catch(report);
 }
 function showGuide(slot) {
  if(guide?.isConnected)return;
  guide=element('aside','','notes-guide');
  guide.setAttribute('aria-label','Getting started with Notes');
  guide.innerHTML=`
   <div class="notes-guide-top">
    <div class="notes-guide-sections" role="group" aria-label="Guide topics"></div>
    <button type="button" class="notes-guide-dismiss" aria-label="Dismiss Notes guide" title="Dismiss Notes guide">${icon('close',15)}</button>
   </div>
   <section class="notes-guide-page" id="notes-guide-welcome">
    <img class="notes-guide-companion" src="/design/assets/tormie/wave.png" alt="">
    <h2>Welcome to Tormie</h2>
    <p>Save a thought, a detail, or something you want to come back to.</p>
    <div class="notes-guide-actions"></div>
   </section>
   <section class="notes-guide-page" id="notes-guide-formatting" hidden>
    <h2>Format a note</h2>
    <p>Type Markdown directly or use the toolbar for bold, lists and code blocks.</p>
    <dl class="notes-guide-examples">
     <div><dt><code># Heading</code></dt><dd>Heading</dd></div>
     <div><dt><code>**Bold**</code></dt><dd><strong>Bold</strong></dd></div>
     <div><dt><code>*Italic*</code></dt><dd><em>Italic</em></dd></div>
     <div><dt><code>- List item</code></dt><dd>• List item</dd></div>
    </dl>
    <div class="notes-guide-actions"></div>
   </section>
   <section class="notes-guide-page" id="notes-guide-search" hidden>
    <h2>Ask your notes a question</h2>
    <p>Search Notes by keyword or draft a question for Tormie. When an answer cites a note, you can open the saved version.</p>
    <div class="notes-guide-actions"></div>
   </section>`;
  const topics=guide.querySelector('.notes-guide-sections');
  for(const [id,label] of [['welcome','Welcome'],['formatting','Formatting'],['search','AI search']]){
   const target=guide.querySelector('#notes-guide-'+id);
   const control=button(label,()=>{
    for(const topic of topics.children)topic.setAttribute('aria-pressed',String(topic===control));
    for(const section of guide.querySelectorAll('.notes-guide-page'))section.hidden=section!==target;
   },'notes-guide-topic');
   control.setAttribute('aria-controls',target.id);
   control.setAttribute('aria-pressed',String(id==='welcome'));
   topics.append(control);
  }
  guide.querySelector('.notes-guide-dismiss').onclick=()=>dismissGuide(slot);
  function addAction(id,label,symbol,run,shortcut,style='notes-guide-action'){
   const control=button('',run,style);
   control.innerHTML=icon(symbol,15);
   control.append(element('span',label));
   if(shortcut){
    control.dataset.guideAction=shortcut;
    const hints=element('span','','notes-guide-keys');
    hints.setAttribute('aria-hidden','true');
    control.append(hints);
   }
   guide.querySelector('#notes-guide-'+id+' .notes-guide-actions').append(control);
  }
  for(const [id,label,symbol] of [['quick','Quick Note','compose'],['voice','Voice Note','mic']]){
   addAction('welcome',label,symbol,()=>void native('capture',{action:id}).catch(report),id);
  }
  addAction('welcome','View all shortcuts','right',()=>void openSettings().catch(report),null,'notes-guide-link');
  addAction('formatting','Open editor','compose',()=>void getDesktop()?.focusCapture().catch(report));
  addAction('search','Search Notes','search',()=>void getDesktop()?.focusSearch().catch(report),'search');
  addAction('search','Try a question','conversation',()=>void getDesktop()?.open('conversation',{askNotes:'What decisions did I write down last week?'}).catch(report));
  slot.append(guide);
  updateCaps();
 }

 async function workspaceReady() {
  const slot=document.querySelector('[data-mac-notes-guide]');
  if(!slot||!getDesktop()||currentCapture)return;
  const serial=++readSequence;
  const result=await native('ready');
  if(serial!==readSequence||!slot.isConnected)return;
  apply(result);
  if(!result?.canPresent||guideDismissed||guide?.isConnected)return;
  showGuide(slot);
 }

 function settingsRows(items,group,refresh) {
  const list=element('div','','keyboard-settings-list');
  for(const item of items){
   const row=element('div','','keyboard-settings-row');
   row.dataset.shortcut=item.id;
   const name=element('span',item.title);
   if(item.enabled&&!item.active)name.append(element('small','Shortcut unavailable'));
   if(item.active&&item.alternateKeys?.length)name.append(element('small','Also '+item.alternateKeys.map(keys=>keys.join('')).join(', ')));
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
  session.captionSize?.disconnect();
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
   cleanupCapture();
   await native('dismissCapture',{saved});
  }catch(error){
   session.closing=false;
   if(session.dialog.hasAttribute('data-floating-voice')){
    session.dialog.removeAttribute('data-floating-voice');
    void native('reviewFloatingVoice').catch(report);
   }
   session.status.textContent=error.message||'Your draft could not be kept. Keep this window open.';
  }
 }

 async function openCapture(action,floating,captionsBelow) {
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
  const strip=floating&&action==='voice';
  const review=()=>{
   if(!dialog.hasAttribute('data-floating-voice')||currentCapture?.dialog!==dialog||currentCapture.closing)return;
   dialog.removeAttribute('data-floating-voice');
   void native('reviewFloatingVoice').catch(report);
  };
  if(strip){
   dialog.dataset.floatingVoice=captionsBelow?'below':'above';
   const progress=element('span','Opening microphone…','floating-progress');
   progress.setAttribute('role','status');
   dialog.append(progress);
   dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-focus-key="finish-recording"]'))progress.textContent='Saving…';
   },true);
  }
  const host={...original,composerID:action==='voice'?'quick-voice':'quick-note',shortcutCapture:true,
   captureDraftKeys:[],receivingRules:false,captureAgents:()=>[],
   onRecordingEnd:review,onRecordingCancel:()=>{
    if(dialog.hasAttribute('data-floating-voice')&&currentCapture?.dialog===dialog)void closeCapture();
   }};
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
  if(floating&&action==='quick'){
   dialog.dataset.floatingText='';
   root.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.defaultPrevented||event.isComposing||composing||event.keyCode===229||
       event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||!event.target.closest('[data-capture-editor]')||
       root.querySelector('[data-select-capture-tag], [data-action="select-mention"], :popover-open')||
       !capture.canDismiss())return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(!event.repeat)root.querySelector('[data-capture-save]')?.click();
   },true);
  }
  const session={dialog,capture,status,identity,closing:false};
  if(strip){
   // Reuse the recorder's real caption node, including its follow/scrollback
   // behavior and the retry or on-device options when live text is unavailable.
   const preview=root.querySelector('[data-capture-live-words]');
   const audioOnly=element('span','Recording audio only','floating-audio-only');
   preview.after(audioOnly);
   let previous=0;
   session.captionSize=new ResizeObserver(()=>{
    if(currentCapture!==session||session.closing||!dialog.hasAttribute('data-floating-voice'))return;
    const height=preview.offsetHeight+audioOnly.offsetHeight;
    if(height===previous)return;
    previous=height;
    void native('fitVoiceCaptions',{height}).catch(report);
   });
   session.captionSize.observe(preview);
   session.captionSize.observe(audioOnly);
  }
  currentCapture=session;
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(!composing)void closeCapture();});
  document.body.append(dialog);
  dialog.showModal();
  await capture.ready;
  if(currentCapture!==session)return;
  if(!root.hasAttribute('data-capture-ready')){
   status.textContent='Your draft could not open. Close this window and try again.';
   session.failed=true;
   review();
   return;
  }
  updateCaps();
  if(action==='voice'&&!capture.hasOriginal()&&(!strip||!capture.hasDraft())){
   if(currentCapture===session&&dialog.open){
    await capture.startVoice();
    if(currentCapture!==session||session.closing)return;
    if(strip&&!dialog.querySelector('.capture-voice-slot[data-active]'))review();
    if(!strip)dialog.querySelector('[data-focus-key="finish-recording"]')?.focus();
   }
  } else {review();capture.focus();}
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
 window.addEventListener('tormie-open-notes-guide',async()=>{
  const desktop=getDesktop();
  if(!desktop||currentCapture||modal())return;
  try{
   await desktop.navigate('notes',{gettingStarted:true});
   const slot=document.querySelector('[data-mac-notes-guide]');
   if(desktop!==getDesktop()||!slot?.getClientRects().length)return;
   showGuide(slot);
   guide?.querySelector('[aria-pressed="true"]')?.focus();
  }catch(error){report(error);}
 });
 window.addEventListener('tormie-keyboard-workspace-visible',()=>void workspaceReady().catch(report));
 window.addEventListener('tormie-open-shortcut-capture',event=>{
  const action=event.detail?.action;
  if(!['quick','voice'].includes(action)||!getHost()||composing||modal()||currentCapture||
     document.querySelector('.capture-voice-slot[data-active], .capture-media-controls [data-focus-key="finish-recording"]'))return;
  event.preventDefault();
  void openCapture(action,event.detail?.floating===true,event.detail?.captionsBelow===true).catch(error=>{cleanupCapture();void native('dismissCapture');report(error);});
 });
 window.addEventListener('tormie-close-shortcut-capture',event=>{
  if(composing||!currentCapture)return;
  if(event.detail?.reason==='deactivate'&&!currentCapture.capture.canDismiss())return;
  if(event.detail?.reason==='escape'){
   // AppKit owns Escape in the floating panel. Let its topmost disclosure
   // consume the key before closing the window.
   const popover=[...currentCapture.dialog.querySelectorAll(':popover-open')].at(-1);
   if(popover&&!popover.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))return;
   // AppKit intercepted the key. Finish in place, leaving review open.
   if(currentCapture.capture.finishVoice())return;
  }
  void closeCapture();
 });
 window.addEventListener('tormie-run-shortcut',event=>{
  if(composing||settings?.open||recorder?.open)return;
  const action=event.detail?.action,desktop=getDesktop();
  if(action==='save'){saveFocused();return;}
  if(currentCapture)return;
  if(action==='new'&&!modal())void desktop?.focusCapture().catch(report);
  if(action==='edit'&&!modal())desktop?.editFocusedNote();
 });

 const observer=new MutationObserver(()=>{
  if(currentCapture&&currentCapture.identity!==identityKey(workspaceIdentity(getHost()?.getIdentity())))cleanupCapture();
  const slot=document.querySelector('[data-mac-notes-guide]');
  if(slot&&slot!==lastGuideSlot&&getDesktop()){
   lastGuideSlot=slot;
   void getDesktop().ready.then(workspaceReady).catch(report);
  }
 });
 observer.observe(document.getElementById('app'),{childList:true,subtree:true});
 return {workspaceReady,updateCaps};
}
