import {createCapturePreferences} from './capture-preferences.mjs';
import {extractTags, normalizeTag, tagCompletion, rankTagCompletions} from './record-tags.mjs';
import {loadEditor} from './capture-workspace.mjs';
import {createCaptureEditor,noteFormattingTools} from './writing-editor.mjs';
import {createCaptureMedia} from './capture-media.mjs';
import {WorkspaceDelivery} from './workspace-delivery.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {icon} from './desktop-icons.mjs';
import {capturePlaceContext} from './note-location.mjs';
import {createCapturePlace} from './desktop-capture-place.mjs';
import {standaloneNoteURL,desktopNoteLink} from './desktop-view.mjs';
import {organizationLabel} from './library-status.mjs';
import {findMentionQuery,selectMention,reconcileMentions,validateMentionEnvelope,mentionPickerMarkup} from './desktop-mentions.mjs';

function draftTextSummary(value) {
 const text=typeof value?.text==='string'?value.text:'';
 return {preview:text.slice(0,160)||((value?.capturePlace||value?.location)?'Location draft':''),updatedAt:value?.updatedAt??null,submission:!!value?.submission,
  stamp:value?.key??[value?.revision??null,text,value?.submission?.key??null]};
}

function draftMediaSummary(value) {
 const attachments=Array.isArray(value?.attachments)?value.attachments:[];
 return {count:attachments.length,updatedAt:value?.updatedAt??null,
  stamp:value?.key??attachments.map(item=>[item?.id,item?.key,item?.transcriptionKey,item?.filename,item?.transcript?.text??null])};
}

const attachmentIntent = item => [item.id,item.transcriptionRequested===true,item.transcript?.text];
const mediaIntent = items => JSON.stringify(items.map(attachmentIntent));

/** Persistent authoring surface: neither routing nor a feed update remounts it. */
export function createDesktopCapture({root,draftRoot=root,outboxRoot=root,host,capturePreferences,importedDraft,onSaved=()=>{},onCommitted=()=>{},onPending=()=>{},onRecovered,onDiscuss=()=>{},onError=()=>{},onDurableSave}){
 const identity=workspaceIdentity(host.getIdentity()),owner=identityKey(identity),key='desktop-capture-v1:'+(host.composerID||'main');
 const current=()=>!disposed&&owner===identityKey(workspaceIdentity(host.getIdentity()));
 let disposed=false,text='',revision=0,writes=Promise.resolve(),writeToken=0,submission=null,saving=false,recovering=false,ready=false,recipients=[],mediaState={},sourceMode=true,mentionQuery=null,mentionIndex=0,composing=false,recipient='',mediaSignature=mediaIntent([]),attachmentCount=0;
 const web=host.source==='web',mac=host.source==='macos';
 const preferences=capturePreferences||createCapturePreferences({drafts:host.drafts,getIdentity:host.getIdentity,receivingRules:!!host.receivingRules,web});
 let routingOverride=false,collapsedByUser=false;
 let draftLocation=null;
 const restoredOverride=(value,hasMedia=false)=>value?.routingOverride??!!(value&&(value.text||value.submission||hasMedia||value.recipient||value.envelope?.recipient_agent_ids?.length)&&('recipient' in value||value.envelope));
 let latestSubmission;
 let availableTags=[], selectedTags=[], pendingTags, tagsLoadedAt=0, tagQuery=null, tagIndex=0;
 let envelope={recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};
 const inputID=importedDraft?'capture-'+importedDraft.id:host.shortcutCapture?'quick-'+host.composerID:'desktop-capture';
 const formID=importedDraft?inputID+'-form':'captureForm';
 root.inert=true;
 root.innerHTML='<section id="'+formID+'" class="capture" aria-label="Capture a note"><div data-capture-editor></div><div data-capture-link></div><div data-capture-place hidden></div><div data-capture-media></div><div class="capture-footer"><div class="capture-tools" role="group" aria-label="Note tools"></div><div class="desktop-capture-submit"><button type="button" class="capture-save" data-capture-save disabled>Save</button></div></div><div class="capture-live-words" aria-label="Live transcript" role="region" tabindex="0" data-capture-live-words hidden></div><p data-capture-status role="status"></p><p data-capture-reply-status role="status"></p></section>';
 const slot=root.querySelector('[data-capture-editor]'),mediaRoot=root.querySelector('[data-capture-media]'),tools=root.querySelector('.capture-tools'),save=root.querySelector('[data-capture-save]'),status=root.querySelector('[data-capture-status]');
 if(host.shortcutCapture)root.querySelector('#captureForm').id=host.composerID+'-form';
 const replyStatus=root.querySelector('[data-capture-reply-status]');
 const linkSlot=root.querySelector('[data-capture-link]');
 let shownLink;
 replyStatus.hidden=!web;
 function announceReply(message,item){
  if(!web||!current()||item?.id!==latestSubmission)return;
  replyStatus.textContent=message;
 }
 const mediaTools=document.createElement('div');
 mediaTools.className='capture-media-tools';
 mediaTools.setAttribute('role','group');
 mediaTools.setAttribute('aria-label','Media');
 const compactMac=mac&&host.shortcutCapture;
 const more=mac&&!compactMac?null:document.createElement('details');
 const secondaryMedia=more?document.createElement('div'):null;
 const formatting=document.createElement('div');
 const captionTools=mac?document.createElement('div'):null;
 const locationTools=compactMac?document.createElement('div'):tools;
 const locationRow=root.querySelector('[data-capture-place]');
 const moreEvents=new AbortController();
 let moreObserver,placePicker;
 if(mac){
  formatting.className='capture-format-tools';
  formatting.setAttribute('role','group');
  formatting.setAttribute('aria-label','Formatting');
  if(!compactMac)tools.append(formatting,mediaTools);
  tools.addEventListener('keydown',event=>{
   if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
   const buttons=[...tools.querySelectorAll('button:enabled')].filter(button=>button.getClientRects().length);
   const index=buttons.indexOf(event.target);
   if(index<0)return;
   const step=event.key==='ArrowLeft'?-1:1;
   event.preventDefault();
   buttons[(index+step+buttons.length)%buttons.length].focus();
  });
  captionTools.className='capture-caption-tools';
  if(!compactMac)root.querySelector('.capture-footer').after(captionTools);
 }
 if(more){
  more.className='capture-more-tools';
  more.innerHTML=compactMac
   ? '<summary aria-label="More tools" title="More tools">'+icon('more',18)+'</summary>'
   : '<summary>More tools</summary>';
  const panel=document.createElement('div');
  panel.className='capture-more-panel';
  panel.popover='manual';
  secondaryMedia.className='capture-secondary-media';
  panel.append(formatting,secondaryMedia);
  if(compactMac)panel.append(locationTools,captionTools);
  more.append(panel);
  tools.append(mediaTools,more);
  const summary=more.querySelector('summary');
  // The pinned capture dock scrolls and clips its contents. The top layer
  // escapes that clip while retaining the disclosure's DOM and tab order.
  function positionTools(){
   if(!panel.matches(':popover-open'))return;
   const view=window.visualViewport,margin=8,gap=4;
   const left=(view?.offsetLeft||0)+margin,top=(view?.offsetTop||0)+margin;
   const right=left+(view?.width||innerWidth)-margin*2,bottom=top+(view?.height||innerHeight)-margin*2;
   panel.style.maxWidth=Math.max(0,right-left)+'px';
   panel.style.maxHeight=Math.max(0,bottom-top)+'px';
   const anchor=summary.getBoundingClientRect(),box=panel.getBoundingClientRect();
   const below=anchor.bottom+gap;
   panel.style.left=Math.max(left,Math.min(anchor.left,right-box.width))+'px';
   panel.style.top=Math.max(top,Math.min(below+box.height<=bottom?below:anchor.top-gap-box.height,bottom-box.height))+'px';
  }
  function syncTools(){
   if(disposed||!more.isConnected)return;
   if(more.open){
    if(!panel.matches(':popover-open'))panel.showPopover();
    positionTools();
   }else if(panel.matches(':popover-open'))panel.hidePopover();
  }
  summary.addEventListener('click',event=>{
   event.preventDefault();more.open=!more.open;syncTools();
  });
  more.addEventListener('toggle',syncTools);
  document.addEventListener('pointerdown',event=>{
   if(more.open&&!more.contains(event.target)){more.open=false;syncTools();}
  },{signal:moreEvents.signal});
  document.addEventListener('keydown',event=>{
   if(event.defaultPrevented||!more.open||event.key!=='Escape'||event.isComposing||(!compactMac&&document.querySelector('dialog[open]')))return;
   event.preventDefault();event.stopPropagation();
   more.open=false;syncTools();summary.focus({preventScroll:true});
  },{signal:moreEvents.signal});
  panel.addEventListener('beforetoggle',event=>{
   if(event.newState==='closed')more.open=false;
  });
  window.addEventListener('resize',positionTools,{signal:moreEvents.signal});
  document.addEventListener('scroll',positionTools,{capture:true,signal:moreEvents.signal});
  window.visualViewport?.addEventListener('resize',positionTools,{signal:moreEvents.signal});
  window.visualViewport?.addEventListener('scroll',positionTools,{signal:moreEvents.signal});
  moreObserver=new ResizeObserver(positionTools);
  moreObserver.observe(panel);moreObserver.observe(summary);
 }
 if(mac){
  placePicker=createCapturePlace({tools:locationTools,row:locationRow,id:inputID+'-place',platform:host.platformActions,
   openExternal:host.openExternal,canChange:updateReady,onChange:place=>{
    draftLocation=place;
    revision++;
    void persist();
   }});
 }

 const picker=document.createElement('div');picker.className='mention-anchor';slot.after(picker);
 const queueRoot=document.createElement('details'),queueSummary=document.createElement('summary'),queueItems=document.createElement('div');queueRoot.className='desktop-pending-delivery';queueRoot.hidden=true;queueSummary.textContent='Pending saves on this device';queueRoot.append(queueSummary,queueItems);let queueSerial=0;
 const store=host.drafts.forIdentity?.(identity)||host.drafts;
 const recoveryRoot=document.createElement('details');
 recoveryRoot.className='desktop-other-drafts';
 recoveryRoot.inert=true;
 recoveryRoot.innerHTML=`
  <summary aria-label="Other drafts on this device" title="Other drafts on this device">${icon(mac?'drafts':'file',16)}<span>Drafts</span></summary>
  <div class="desktop-draft-panel">
   <h2>Other drafts on this device</h2>
   <button type="button">Find other drafts</button>
   <p class="desktop-draft-status" role="status"></p>
   <div class="desktop-draft-items"></div>
   <section class="desktop-draft-items" data-inline-edit-drafts hidden aria-label="Unfinished note edits"></section>
  </div>`;
 const recoverySummary=recoveryRoot.querySelector('summary'),findDrafts=recoveryRoot.querySelector('button'),recoveryItems=recoveryRoot.querySelector('.desktop-draft-items'),recoveryStatus=recoveryRoot.querySelector('.desktop-draft-status');
 (outboxRoot===root?recoveryRoot.querySelector('.desktop-draft-panel'):outboxRoot).append(queueRoot);
 draftRoot.append(recoveryRoot);
 const recoveryEvents=new AbortController();
 document.addEventListener('pointerdown',event=>{
  if(recoveryRoot.open&&!recoveryRoot.contains(event.target))recoveryRoot.open=false;
 },{signal:recoveryEvents.signal});
 recoveryRoot.addEventListener('focusout',event=>{
  if(event.relatedTarget&&!recoveryRoot.contains(event.relatedTarget))recoveryRoot.open=false;
 });
 recoveryRoot.addEventListener('keydown',event=>{
  if(!recoveryRoot.open||event.key!=='Escape'||event.isComposing)return;
  event.preventDefault();
  event.stopPropagation();
  recoveryRoot.open=false;
  recoverySummary.focus({preventScroll:true});
 });
 function announceRecovery(message){
  if(!current())return;
  if(!recoveryRoot.open){announce(message);return;}
  recoveryStatus.textContent=message;
  recoveryStatus.scrollIntoView({block:'nearest'});
 }
 let recoveryScan=0;
 findDrafts.onclick=async()=>{
  if(recovering)return;
  const scan=++recoveryScan;
  try{
   recoveryRoot.open=true;
   recoveryStatus.textContent='';
   recoveryItems.replaceChildren();
   const keys=await store.keys('desktop-capture-v1:');
   const draftKeys=new Set(keys.map(storedKey=>storedKey.endsWith(':media')?storedKey.slice(0,-':media'.length):storedKey));
   for(const draftKey of draftKeys){
    if(!current()||scan!==recoveryScan)return;
    if(draftKey===key)continue;
    const [description, files]=await Promise.all([
     store.read(draftKey,{metadataOnly:true,project:draftTextSummary}),
     store.read(draftKey+':media',{metadataOnly:true,project:draftMediaSummary}),
    ]);
    if(!current()||scan!==recoveryScan)return;
    if(!description.preview&&!description.submission&&!files.count)continue;
    const listed=JSON.stringify([description,files]);
    const composer=draftKey.slice('desktop-capture-v1:'.length);
    const active=await host.isComposerActive?.(composer);
    if(!current()||scan!==recoveryScan)return;
    const row=document.createElement('article'),words=document.createElement('p'),recover=document.createElement('button');
    const date=description.updatedAt||files.updatedAt;
    const fileCount=files.count===1?'1 file':files.count+' files';
    words.textContent=(date?new Date(date).toLocaleString()+' · ':'')+(description.preview||'Original files')+' · '+fileCount+(active?' · Open in another tab':'');
    recover.type='button';
    recover.textContent='Recover this draft';
    recover.disabled=!!active;
    recover.onclick=async()=>{
     if(scan!==recoveryScan||!updateReady())return;
     recovering=true;
     let recovered=false;
     root.inert=true;
     updateSaveState();
     try{
      if(text||submission||draftLocation||media.attachments().length)throw Error('Keep or save this draft before recovering another one.');
      await media.settle();
      if(!current())return;
      if(mediaState.recording||mediaState.pendingPermission)return;
      if(text||submission||draftLocation||media.attachments().length)throw Error('Keep or save this draft before recovering another one.');
      if(await host.isComposerActive?.(composer))throw Error('This draft is open in another tab.');
      if(!current())return;
      const [value, originals]=await Promise.all([store.read(draftKey),store.read(draftKey+':media')]);
      if(!current())return;
      if(await host.isComposerActive?.(composer))throw Error('This draft is open in another tab.');
      if(!current())return;
      if(JSON.stringify([draftTextSummary(value),draftMediaSummary(originals)])!==listed)throw Error('This draft changed. Find other drafts again.');
      const savedDraft=await store.save(key+':media',originals||{version:1,attachments:[]});
      if(!current())return;
      await media.restore({savedDraft,strict:true});
      if(!current())return;
      text=value?.text||'';
      draftLocation=capturePlaceContext(value?.capturePlace||{location:value?.location});
      placePicker?.set(draftLocation);
      selectedTags=Array.isArray(value?.selectedTags)?value.selectedTags:[];
      revision++;
      envelope=value?.envelope||{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};
      recipient=value?.recipient||'';
      routingOverride=restoredOverride(value,!!originals?.attachments?.length);
      if(!routingOverride)applyDefault();
      const pending=value?.submission;
      // Keep the original receipt identity, but compare edits in the receiving composer.
      const sameTextRevision=Number.isSafeInteger(value?.revision)&&value.revision===pending?.targetRevision;
      submission=pending?{...pending,targetRevision:sameTextRevision?revision:null}:null;
      mountEditor(text);
      setAgents(recipients);
      await persist();
      if(!current())return;
      recovered=true;
      announce('Recovered copy on this device · not sent. The earlier draft is kept.');
      recoveryStatus.textContent='';
      if(recoveryRoot.open){
       recoveryRoot.open=false;
       recoverySummary.focus({preventScroll:true});
      }
     }catch(error){announceRecovery(error.message);}
     finally{
      recovering=false;
      if(current()){
       root.inert=false;updateSaveState();
       if(recovered)onRecovered?.();
      }
     }
    };
    row.append(words,recover);
    recoveryItems.append(row);
   }
   if(current()&&scan===recoveryScan&&!recoveryItems.children.length)recoveryItems.textContent='No other unfinished drafts for this account.';
  }catch(error){if(scan===recoveryScan)announceRecovery(error.message);}
 };
 function announce(value,{confirmed=false}={}){
  if(!current())return;
  status.toggleAttribute('data-confirmed-save',mac&&confirmed);
  status.textContent=value;
 }
 function persist({coalesce=false,afterSave=false}={}){
  const token=++writeToken,value={text,revision,envelope,recipient,routingOverride,collapsedByUser,selectedTags,...(draftLocation?{capturePlace:draftLocation}:{}),updatedAt:new Date().toISOString(),submission,key:crypto.randomUUID()};
  writes=writes.catch(()=>{}).then(()=>coalesce&&token!==writeToken?undefined:store.save(key,value));
  writes.catch(error=>{if(current()){announce(afterSave?'Note saved on this device. Draft cleanup was not confirmed.':'This draft was not confirmed on this device. Keep the editor open.');onError(error);}});
  return writes;
 }
 function commitText(next){
  if(!current()||!ready||composing||next===text)return;
  envelope=reconcileMentions(text,next,envelope);
  text=next;
  updateLabel();
  revision++;
  void persist({coalesce:true});
 }
 const editor=createCaptureEditor({owner:()=>current()?{key:owner,generation:identity.generation}:null,inputID,accessibilityName:importedDraft?'Imported note':'New record',placeholder:mac?'Write a note…':undefined,highlightTags:true,
  change:commitText,
  authored:info=>{
   if(!current()||!ready||info?.isComposing)return;
   commitText(editor.read()??text);
   mentionQuery=info?.collapsed?findMentionQuery(text,info.caret,info):null;
   mentionIndex=0;
   updateTagCompletion(info);
   renderPicker();
  },save:()=>void submit(),modeChanged:(source,initialized)=>{sourceMode=source;if(initialized||!window.Vditor)root.dataset.editorReady='true';formatting.querySelector('[data-source]')?.setAttribute('aria-pressed',String(source));}});
 const mountEditor=value=>{const anchor=document.createElement('div');slot.append(anchor);editor.mount(anchor,{key:owner,generation:identity.generation},value);editor.setTagCatalog(selectedTags);};
 function commitComposition(){if(!current()||!ready)return;commitText(editor.read()??text);mentionQuery=null;updateTagCompletion(editor.selectionInfo());renderPicker();}
 slot.addEventListener('compositionstart',()=>{composing=true;updateSaveState();});
 slot.addEventListener('compositionend',()=>{composing=false;queueMicrotask(()=>{commitComposition();if(current())updateSaveState();});});
 const liveCaptions=typeof host.liveCaptions==='function'?host.liveCaptions():host.liveCaptions;
 const captureVoice={root:root.querySelector('[data-capture-live-words]'),available:()=>{
  const values=host.capabilities?.();
  return values?.voice_jobs===true&&(values.voice===true||liveCaptions?.enabled===true);
 }};
 const media=createCaptureMedia({captureVoice,getIdentity:host.getIdentity,drafts:host.drafts,request:host.request,readPastedImage:host.readPastedImage,draftKey:key+':media',toolbar:{root:mediaTools,secondaryRoot:secondaryMedia,captionRoot:captionTools,mac,onSecondaryRecording:more?()=>{more.open=false;}:undefined,icon},deferTranscription:true,exportFile:host.exportFile,liveCaptions,onChange:(_items,state)=>{mediaState=state;attachmentCount=_items.length;updateSaveState();const signature=mediaIntent(_items);if(ready&&signature!==mediaSignature)revision++;mediaSignature=signature;},onError:error=>{announce(error.message);onError(error);}});
 media.mount(mediaRoot);const unbind=media.bindInput(slot);
 function pendingNote(item){
  const audio=(item.media||[]).filter(original=>original.mime?.startsWith('audio/')&&original.blob instanceof Blob);
  return {...item.body,version:0,pendingSync:true,pendingFailure:item.status==='failed'&&(item.error?.permanent||item.manualRetry),
   assets:audio.map(original=>({id:original.id,filename:original.filename,mime_type:original.mime,sha256:original.sha256,localAudio:original.blob})),
   pendingAttachments:(item.body.assets?.length||0)+(item.media?.length||0)-audio.length,
   captureVoicePreview:item.voicePreview};
 }
 const delivery=WorkspaceDelivery({getIdentity:host.getIdentity,drafts:host.drafts,request:host.request,onChange:event=>{
  if(!current())return;
  void refreshQueue(event.type === 'change' ? event.items : undefined);
  if(event.type==='queued'&&event.item?.kind==='record'&&!event.item.receipt?.record&&event.item.id===latestSubmission){
   onSaved(pendingNote(event.item),{scope:'device',capture:true});
  }
  if(event.type==='saved'&&event.item?.kind==='record'){
   const organization=event.receipt.organization;
   const label=organizationLabel(organization);
   if(!latestSubmission||event.item.id===latestSubmission)announce(label?'Saved to your account. '+label:'Saved to your account.',{confirmed:!label});
   onSaved(event.receipt.record,{organization,confirmedCapture:true,capture:event.item.id===latestSubmission,captureVoicePreview:event.item.voicePreview});
   if(event.item.askFeedback){
    const message=event.item.stage==='transcription'?'A reply depends on transcription. Follow its progress on the saved note.':'Requesting a reply…';
    announceReply(message,event.item);
   }else if(!event.item.body.text.trim()&&event.item.feedbackAgents?.length){
    announceReply('No reply requested. Add note text to ask for a reply.',event.item);
   }
   if(event.item.body.meta?.desktop_discuss_agent)onDiscuss(event.receipt.record,event.item.body.meta.desktop_discuss_agent);
  }
  if(event.type==='failed'){
   if(web&&event.item?.stage==='feedback'&&event.item.receipt?.record)announceReply('Reply request did not finish.',event.item);
   else if(!latestSubmission||event.item?.id===latestSubmission){
    const retryable=event.item?.stage==='pending'&&!event.item.error?.permanent&&!event.item.manualRetry;
    announce(retryable?'Saved on this device.':event.item?.error?.message||'Saved on this device. Account delivery did not finish.');
   }
  }
  if(event.type==='feedback'){
   const state=event.receipt?.run?.status;
   announceReply(state==='failed'||state==='cancelled'?'Reply did not finish.':state==='complete'?'Reply ready. Open the saved note.':'Reply requested. Follow its progress on the saved note.',event.item);
  }
  if(event.type==='feedback')onSaved(event.item?.receipt?.record);
  if(event.type==='transcription')onSaved(event.receipt?.record,{captureVoicePreview:event.item?.voicePreview});
 }});
 async function refreshQueue(snapshot){const serial=++queueSerial;try{const items=(snapshot ?? await delivery.list()).filter(item=>item.kind==='record');if(!current()||serial!==queueSerial)return;onPending(items.filter(item=>!item.receipt?.record).map(pendingNote));queueRoot.hidden=!items.length;queueSummary.textContent=items.length+' pending '+(items.length===1?'save':'saves')+' on this device';queueItems.replaceChildren();for(const item of items){const row=document.createElement('article'),title=document.createElement('strong'),words=document.createElement('p');title.textContent=item.status==='failed'?'Account delivery needs review':'Queued on this device';words.textContent=item.body.text.slice(0,300);row.append(title,words);if(item.error){const error=document.createElement('p');error.textContent=item.error.message;row.append(error);}const retry=document.createElement('button');retry.type='button';retry.textContent=web&&item.stage==='feedback'?'Retry reply request':'Retry unchanged save';retry.onclick=async()=>{if(!current())return;await delivery.retry(item.id);void delivery.flush().catch(error=>announce(error.message));};row.append(retry);if(item.body.text){const download=document.createElement('button');download.type='button';download.textContent='Download original text';download.onclick=()=>{if(current())host.exportFile({blob:new Blob([item.body.text],{type:'text/plain;charset=utf-8'}),filename:'tormie-retained-note.txt',isCurrent:current});};row.append(download);}for(const original of item.media||[]){if(!(original.blob instanceof Blob))continue;const download=document.createElement('button');download.type='button';download.textContent='Download '+original.filename;download.onclick=()=>{if(current())host.exportFile({blob:original.blob,filename:original.filename,isCurrent:current});};row.append(download);}queueItems.append(row);}}catch(error){if(current())announce(error.message);}}
 for(const [label,symbol,kind] of noteFormattingTools){
  const button=document.createElement('button');
  button.type='button';button.className='icon-button';button.setAttribute('aria-label',label);button.title=label;button.innerHTML=icon(symbol,18);
  if(kind==='source')button.dataset.source='';
  button.onclick=()=>{
   if(kind==='source'){editor.toggleSource();if(sourceMode)mountEditor(text);}
   else editor.insert(kind);
  };
  formatting.append(button);
 }
 function updateSaveState(){save.disabled=!ready||saving||recovering||composing||mediaState.recording||mediaState.pendingPermission||mediaState.pendingPaste||!(text.trim()||attachmentCount||submission);}
 function updateLabel(){
  updateSaveState();
  if(mac){
   const link=standaloneNoteURL(text);
   if(link?.value!==shownLink){shownLink=link?.value;linkSlot.innerHTML=link?desktopNoteLink(link):'';}
  }
  save.textContent=recipient==='rules'?'Save with rules':envelope.recipient_agent_ids.length>1?'Save & ask separately':envelope.recipient_agent_ids.length&&!web?'Save & ask':'Save';}
 function applyDefault(){
  recipient=host.shortcutCapture?'':preferences.read();
  envelope={recipient_agent_ids:recipient&&recipient!=='rules'?[recipient]:[],mentions:[],dispatch_mode:recipient&&recipient!=='rules'?'single':'none'};
 }
 const unsubscribePreference=preferences.subscribe(()=>{
  if(!current()||!ready||routingOverride||submission||saving||recovering)return;
  applyDefault();updateLabel();revision++;void persist();
 });
 function updateTagCompletion(info) {
  tagQuery = info?.collapsed ? tagCompletion(text, info.caret) : null;
  tagIndex = 0;
  if (!tagQuery || pendingTags || Date.now()-tagsLoadedAt < 60_000) return;
  pendingTags = host.request('/tags',{identity}).then(result=>{
   if(!current())return;
   availableTags=Array.isArray(result.tags) ? result.tags : [];
   tagsLoadedAt=Date.now();
   renderPicker();
  }).catch(()=>{}).finally(()=>{pendingTags=null;});
 }
 function tagChoices() {
  if (!tagQuery) return [];
  const matches=rankTagCompletions(availableTags,tagQuery.query);
  const path=normalizeTag('#'+tagQuery.query);
  if (!path || !/[\p{L}\p{N}]/u.test(tagQuery.query) || matches.some(tag=>tag.path===path)) return matches;
  return [...matches.slice(0,5),{path,create:true}];
 }
 function chooseTag(path) {
  if (!tagQuery || !tagChoices().some(tag=>tag.path===path)) return false;
  const completion=tagQuery;
  const next=editor.replaceTag(completion,path+(completion.end===text.length||text[completion.end]==='\n'?' ':''));
  if (next===null) return false;
  selectedTags=extractTags(next,[...selectedTags,path]).filter(tag=>tag===path || selectedTags.includes(tag));
  editor.setTagCatalog(selectedTags);
  envelope=reconcileMentions(text,next,envelope);
  text=next;tagQuery=null;renderPicker();editor.focus();updateLabel();revision++;
  void persist({coalesce:true});
  return true;
 }
 function tagKeydown(event) {
  if (!tagQuery || event.isComposing || event.keyCode===229 || composing || event.metaKey || event.ctrlKey || !editor.contains(event.target)) return false;
  const selection=editor.selectionInfo();
  if(!selection?.collapsed || selection.caret!==tagQuery.end){
   tagQuery=null;renderPicker();return false;
  }
  const tags=tagChoices();
  if (event.key==='Escape') tagQuery=null;
  else if (!tags.length) return false;
  else if (event.key==='Enter' && !event.shiftKey && !event.altKey) {if(!chooseTag(tags[tagIndex]?.path))return false;}
  else if (event.key==='ArrowDown' || event.key==='ArrowUp') tagIndex=(tagIndex+(event.key==='ArrowDown'?1:-1)+tags.length)%tags.length;
  else return false;
  event.preventDefault();event.stopPropagation();renderPicker();return true;
 }
 const choices=()=>recipients.filter(agent=>!mentionQuery?.query||agent.name.toLowerCase().includes(mentionQuery.query.toLowerCase()));
 function renderPicker(){
  if(mentionQuery){
   picker.innerHTML=mentionPickerMarkup(choices(),mentionIndex,'capture',envelope.recipient_agent_ids);
   if(recipient==='rules'||envelope.recipient_agent_ids.length){
    const only=document.createElement('button');only.type='button';only.className='mention-save-only';only.dataset.action='save-only';only.textContent='Save only for this note';picker.append(only);
   }
   return;
  }
  picker.replaceChildren();
  const tags=tagChoices();
  if(!tags.length)return;
  const results=document.createElement('div');results.className='capture-tag-suggestions';results.setAttribute('role','group');results.setAttribute('aria-label','Suggested tags');
  for(const [index,tag] of tags.entries()){
   const button=document.createElement('button');button.type='button';button.textContent=tag.create?'Use '+tag.path:tag.path;button.dataset.selectCaptureTag=tag.path;
   button.classList.toggle('is-current',index===tagIndex);
   if(index===tagIndex)button.setAttribute('aria-current','true');
   results.append(button);
  }
  picker.append(results);
 }
 function choose(id){const agent=recipients.find(a=>a.id===id);if(!agent||!mentionQuery)return;const next=selectMention(text,mentionQuery,agent,routingOverride?envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'}),value=editor.replaceMention(mentionQuery,next.replacement);if(value===null)return;envelope=reconcileMentions(next.text,value,next);text=value;envelope.dispatch_mode=envelope.recipient_agent_ids.length>1?'separate':'single';mentionQuery=null;recipient=envelope.recipient_agent_ids.length===1?envelope.recipient_agent_ids[0]:'';routingOverride=true;renderPicker();updateLabel();revision++;void persist();}
 picker.addEventListener('pointerdown',event=>{if(event.target.closest('[data-select-capture-tag]'))event.preventDefault();});
 picker.onclick=event=>{if(event.target.closest('[data-action="save-only"]')){event.preventDefault();event.stopPropagation();routingOverride=true;recipient='';envelope={recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};mentionQuery=null;renderPicker();updateLabel();revision++;void persist();editor.focus();return;}const tag=event.target.closest('[data-select-capture-tag]');if(tag){chooseTag(tag.dataset.selectCaptureTag);return;}const button=event.target.closest('[data-action="select-mention"]');if(button){event.preventDefault();event.stopPropagation();choose(button.dataset.id);}};
 root.addEventListener('keydown',event=>{if(tagKeydown(event))return;if(!mentionQuery||event.isComposing||event.keyCode===229||composing)return;if(event.key!=='Escape'&&!editor.contains(event.target))return;const agents=choices();if(event.key==='Escape'){mentionQuery=null;renderPicker();event.preventDefault();event.stopPropagation();}else if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();event.stopPropagation();mentionIndex=(mentionIndex+(event.key==='ArrowDown'?1:agents.length-1))%Math.max(agents.length,1);renderPicker();}else if(event.key==='Enter'&&agents[mentionIndex]){event.preventDefault();event.stopPropagation();choose(agents[mentionIndex].id);}},true);
 root.addEventListener('focusout',event=>{
  if(event.relatedTarget && root.contains(event.relatedTarget))return;
  tagQuery=null;renderPicker();
 });
 save.onclick=()=>void submit();
 async function submit(){
  if(!updateReady())return;
  const value=text;if(!value.trim()&&!media.attachments().length&&!submission)return;
  placePicker?.close();
  saving=true;updateSaveState();let queued=false,localReceipt;
  try{
   if(!submission){const tags=extractTags(value,selectedTags).filter(tag=>selectedTags.includes(tag));const attachments=media.attachments();const intent=validateMentionEnvelope(value,envelope,recipients);if(intent.recipient_agent_ids.some(id=>recipients.find(agent=>agent.id===id)?.enabled===false))throw Error('A selected Agent is unavailable. Choose another Agent or Save only.');if(attachments.length&&intent.recipient_agent_ids.some(id=>recipients.find(a=>a.id===id)?.location==='mac'))throw Error('Save these originals first, then invite the Mac Agent from their saved note.');submission={body:{id:crypto.randomUUID(),text:value,captured_at:new Date().toISOString(),...(tags.length?{tags}:{}),meta:{source:host.source||'web',...(draftLocation?{capture_context:draftLocation}:{})}},key:crypto.randomUUID(),media:attachments,organizeInLibrary:!importedDraft&&host.capabilities?.()?.shared_library===true&&!attachments.length&&!!value.trim(),askFeedback:!!value.trim()&&intent.recipient_agent_ids.length>0,feedbackAgents:intent.recipient_agent_ids,intent:{...intent,reception:recipient==='rules'?'rules':intent.recipient_agent_ids.length?'manual':'none'},targetRevision:revision};}
   const frozen=submission;
   latestSubmission=frozen.body.id;
   announceReply('',{id:latestSubmission});
   await persist();await media.settle();if(!current())return;
   if(host.captureSubmit&&!frozen.media.length){localReceipt=await host.captureSubmit(frozen);if(!current())return;if(!localReceipt?.record?.id||localReceipt.record.text!==frozen.body.text)throw Error('The original save was not confirmed. Retry this unchanged save.');}
   else {await delivery.enqueueRecord(frozen);queued=true;}
   if(!current())return;
   // Media has its own checkpoint, so its newer intent may survive a stale text revision.
   let retainedMedia=media.attachments();
   const consumed=revision===frozen.targetRevision&&text===frozen.body.text&&mediaIntent(retainedMedia)===mediaIntent(frozen.media);
   if(consumed){
    text='';draftLocation=null;placePicker?.set(null);selectedTags=[];collapsedByUser=false;editor.setTagCatalog(selectedTags);editor.clear();routingOverride=false;applyDefault();mentionQuery=null;tagQuery=null;renderPicker();updateLabel();
    if(frozen.media.length){
     // Keep the same retry receipt until both the caption and the media are retired.
     await persist({afterSave:true});
     if(!current())return;
     retainedMedia=media.attachments();
    }
   }
   if(frozen.media.length){
    const submitted=new Set(frozen.media.map(item=>JSON.stringify(attachmentIntent(item))));
    const remove=retainedMedia.filter(item=>submitted.has(JSON.stringify(attachmentIntent(item)))).map(item=>item.id);
    if(remove.length){await media.removeMany(remove);if(!current())return;}
   }
   submission=null;if(!routingOverride){applyDefault();updateLabel();}const checkpoint=persist({afterSave:true});
   const localLabel=organizationLabel(localReceipt?.organization);
   const confirmed=localReceipt?.record.pendingSync===false;
   announce(localLabel?'Saved to your account. '+localLabel:confirmed?'Saved to your account.':'Saved on this device.',{confirmed:confirmed&&!localLabel});
   if(localReceipt)queueMicrotask(()=>{if(current())onSaved(localReceipt.record,{scope:'device',capture:true,organization:localReceipt.organization});});
   void checkpoint.then(()=>{
    if(!current())return;
    onCommitted();
    if(!localReceipt)void delivery.flush().catch(error=>announce(error.message));
   },()=>{});
   if(onDurableSave){await checkpoint;if(current()&&consumed)queueMicrotask(()=>onDurableSave({queued}));}
  }catch(error){if(current()){announce(queued?'Note saved on this device. Draft cleanup was not confirmed.':error.message||'Save was not confirmed. Your original is kept.');onError(error);}}
  finally{if(current()){saving=false;updateSaveState();}}
 }
 function setAgents(agents){
  if(!current())return;
  recipients=[...new Map(agents.map(agent=>[agent.id,agent])).values()];
  preferences.setAgents(recipients);
  updateLabel();
 }
 const initialization=(async()=>{
  await preferences.ready;
  let saved=await store.read(key);
  const seed=!!importedDraft&&!saved;
  if(seed)saved={text:importedDraft.text,routingOverride:true};
  if(!saved)for(const legacy of host.captureDraftKeys||[]){const previous=await store.read(legacy);if(previous?.text){saved={...previous,revision:0};break;}}
  if(!current())return;
  await loadEditor();if(!current())return;
  text=saved?.text||'';collapsedByUser=saved?.collapsedByUser===true;selectedTags=Array.isArray(saved?.selectedTags)?saved.selectedTags:[];revision=saved?.revision||0;submission=saved?.submission||null;envelope=saved?.envelope||envelope;
  draftLocation=capturePlaceContext(saved?.capturePlace||{location:saved?.location});
  placePicker?.set(draftLocation);
  mountEditor(text);await media.restore();if(!current())return;
  if(seed){routingOverride=true;await persist();if(!current())return;}
  ready=true;root.inert=false;recoveryRoot.inert=false;root.dataset.captureReady='true';recipient=saved?.recipient||'';routingOverride=restoredOverride(saved,!!media.attachments().length);if(!routingOverride)applyDefault();setAgents(recipients);
  if(submission)announce('An unfinished save is kept. Save retries the same original.');
  void delivery.flush().catch(error=>announce(error.message));
  void refreshQueue();
 })().catch(error=>{announce('Draft recovery did not finish. Keep this editor open.');onError(error);});
 function updateReady(){
  return current()&&ready&&!composing&&!saving&&!recovering&&!mediaState.recording&&!mediaState.pendingPermission;
 }
 async function prepareForRestart(){
  if(!updateReady())return false;
  await media.settle();
  await writes;
  return updateReady()&&!media.attachments().some(item=>!item.durable);
 }
 return {setAgents,ready:initialization,focus:()=>editor.focus(),flush:()=>delivery.flush().catch(error=>announce(error.message)),
  draftSummary:()=>({text:text.trim(),attachmentCount,hasLocation:!!draftLocation,pending:!!submission,collapsedByUser}),
  setCollapsed(value){
   if(!current()||!ready||collapsedByUser===value)return Promise.resolve();
   collapsedByUser=value;
   return text||attachmentCount||draftLocation||submission?persist():Promise.resolve();
  },
  canCollapse:()=>updateReady()&&!mediaState.pendingPaste&&!attachmentCount&&!submission&&!draftLocation&&!text.trim()
   &&(!status.textContent||/^Saved (?:on this device|to your account)\.$/.test(status.textContent)),
  hasOriginal:()=>attachmentCount>0,canDismiss:()=>ready&&!saving&&!recovering&&!composing&&!mediaState.recording&&!mediaState.pendingPermission,
  hasDraft:()=>!!(text||submission||attachmentCount||status.textContent),
  startVoice:()=>media.startRecording({live:false}),
  canRestart:updateReady,prepareForRestart,
  async prepareClose({ discardRecording = false } = {}){
   await initialization;
   placePicker?.close();
   if(discardRecording)await media.cancelRecording();
   else await media.stopRecording();
   await media.settle();await writes;
  },
  dispose(){disposed=true;placePicker?.dispose();moreEvents.abort();moreObserver?.disconnect();unsubscribePreference();if(!capturePreferences)preferences.dispose();recoveryEvents.abort();recoveryRoot.remove();queueRoot.remove();unbind();delivery.dispose();media.dispose();editor.dispose();root.replaceChildren();}};
}
