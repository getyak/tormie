import {translator,activeTranslator,updateInterfaceLabels} from './interface-language.mjs';
import {createCapturePreferences} from './capture-preferences.mjs';
import {extractTags, normalizeTag, tagCompletion, rankTagCompletions} from './record-tags.mjs';
import {loadEditor} from './capture-workspace.mjs';
import {createCaptureEditor} from './writing-editor.mjs';
import {createCaptureLayout} from './desktop-capture.mjs';
import {mountNoteTools,mountNoteFormatting,noteVoiceTools} from './note-tools.mjs';
import {createCaptureMedia,reviewableVoiceNote} from './capture-media.mjs';
import {chatAttachment as attachmentTile} from './chat-attachment.mjs';
import {WorkspaceDelivery} from './workspace-delivery.mjs';
import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import {icon} from './desktop-icons.mjs';
import {capturePlaceContext} from './note-location.mjs';
import {standaloneNoteURL,desktopNoteLink} from './desktop-view.mjs';
import {organizationLabel} from './library-status.mjs';
import {findMentionQuery,selectMention,reconcileMentions,validateMentionEnvelope,mentionPickerMarkup} from './desktop-mentions.mjs';

function draftTextSummary(value) {
 const text=typeof value?.text==='string'?value.text:'';
 return {preview:text.slice(0,160)||((value?.capturePlace||value?.location)?activeTranslator()('desktop.locationDraft'):''),updatedAt:value?.updatedAt??null,submission:!!value?.submission,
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
export function createDesktopCapture({root,docked=false,dockActions,draftRoot=root,outboxRoot=root,host,capturePreferences,importedDraft,onSaved=()=>{},onCommitted=()=>{},onPending=()=>{},onRecovered,onDraftReplaced=()=>{},onWritingEdit,onWritingSave,onDiscuss=()=>{},onError=()=>{},onDurableSave,onEmptySave,onRecordingChange}){
 let t=translator('en'),receiptKey=null;
 const identity=workspaceIdentity(host.getIdentity()),owner=identityKey(identity),key='desktop-capture-v1:'+(host.composerID||'main');
 const current=()=>!disposed&&owner===identityKey(workspaceIdentity(host.getIdentity()));
 let disposed=false,text='',revision=0,writes=Promise.resolve(),writeToken=0,submission=null,saving=false,recovering=false,ready=false,recipients=[],mediaState={},mentionQuery=null,mentionIndex=0,composing=false,recipient='',mediaSignature=mediaIntent([]),attachmentCount=0;
 const web=host.source==='web';
 // Reserve the identity before either chat or media upload. A retried save
 // keeps its frozen UUID, even when the writer has started another note.
 let writingID=crypto.randomUUID(),unread=false,reserved=false;
 const writingEnabled=()=>!importedDraft&&host.source==='macos'&&host.capabilities?.()?.writing_sessions===true;
 function restoreWriting(saved){
  writingID=saved?.writingID||crypto.randomUUID();
  unread=!!saved?.writingUnread;reserved=!!saved?.writingReserved||unread;
 }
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
 root.innerHTML='<section id="'+formID+'" class="capture" data-interface-label="desktop.captureNote" aria-label="'+activeTranslator()('desktop.captureNote')+'"><div data-capture-editor></div><div data-capture-link></div><div data-capture-place hidden></div><div data-capture-media></div><div class="capture-footer"><div class="capture-tools" role="group" data-interface-label="desktop.noteTools" aria-label="'+activeTranslator()('desktop.noteTools')+'"></div><div class="desktop-capture-submit"><button type="button" class="capture-save" data-capture-save disabled>'+activeTranslator()('capture.save')+'</button></div></div><div class="capture-live-words" data-interface-label="chat.liveTranscript" aria-label="'+activeTranslator()('chat.liveTranscript')+'" role="region" tabindex="0" data-capture-live-words hidden></div><p data-capture-status role="status"></p><p data-capture-reply-status role="status"></p></section>';
 if(docked){
  const documentBody=document.createElement('div');
  documentBody.className='capture-document';
  const form=root.querySelector('.capture');
  // Keep window actions outside the scrolling draft, but in the same layout.
  const row=document.createElement('div');
  row.className='capture-writing-row';
  if(dockActions)row.append(dockActions);
  row.append(documentBody);
  form.prepend(row);
  // Keep incoming words above the recorder even with a long scrollable draft.
  form.querySelector('.capture-footer').before(form.querySelector('[data-capture-live-words]'));
  for(const part of form.querySelectorAll(':scope > [data-capture-editor], :scope > [data-capture-link], :scope > [data-capture-place], :scope > [data-capture-media]')){
   documentBody.append(part);
  }
 }
 const slot=root.querySelector('[data-capture-editor]'),mediaRoot=root.querySelector('[data-capture-media]'),tools=root.querySelector('.capture-tools'),save=root.querySelector('[data-capture-save]'),status=root.querySelector('[data-capture-status]');
 const count=document.createElement('span');
 count.className='note-character-count';
 count.dataset.captureCount='';
 count.title=activeTranslator()('capture.characters');
 count.hidden=true;
 save.before(count);
 if(host.shortcutCapture)root.querySelector('#captureForm').id=host.composerID+'-form';
 const replyStatus=root.querySelector('[data-capture-reply-status]');
 const linkSlot=root.querySelector('[data-capture-link]');
 let shownLink;
 replyStatus.hidden=!web;
 // Delivery can finish after the writer collapses. Keep feedback outside the inert editor.
 if(docked&&web)outboxRoot.before(status,replyStatus);
 let replyKey=null;
 function announceReply(key,item){
  if(!web||!current()||item?.id!==latestSubmission)return;
  replyKey=key;
  replyStatus.textContent=key?t(key):'';
 }
 const noteTools=mountNoteTools({tools,locationRow:root.querySelector('[data-capture-place]'),inputID,host,identity,
  canChangePlace:updateReady,onPlaceChange:place=>{
   draftLocation=place;
   revision++;
   void persist();
  }});
 const {formatting,placePicker,mediaTools,secondaryMedia,captionTools,onSecondaryRecording}=noteTools;

 const picker=document.createElement('div');picker.className='mention-anchor';slot.after(picker);
 const queueRoot=document.createElement('details'),queueSummary=document.createElement('summary'),queueItems=document.createElement('div');queueRoot.className='desktop-pending-delivery';queueRoot.hidden=true;queueSummary.textContent=activeTranslator()('capture.pendingSaves');queueRoot.append(queueSummary,queueItems);let queueSerial=0;
 const store=host.drafts.forIdentity?.(identity)||host.drafts;
 const recoveryRoot=document.createElement('details');
 recoveryRoot.className='desktop-other-drafts';
 recoveryRoot.inert=true;
 const recoveryCopy=activeTranslator();
 recoveryRoot.innerHTML=`
  <summary aria-label="${recoveryCopy('capture.otherDrafts')}" title="${recoveryCopy('capture.otherDrafts')}">${icon('drafts',16)}<span>${recoveryCopy('chat.drafts')}</span></summary>
  <div class="desktop-draft-panel">
   <h2>${recoveryCopy('capture.otherDrafts')}</h2>
   <button type="button">${recoveryCopy('capture.findOtherDrafts')}</button>
   <p class="desktop-draft-status" role="status"></p>
   <div class="desktop-draft-items"></div>
   <section class="desktop-draft-items" data-inline-edit-drafts hidden aria-label="${recoveryCopy('notes.unfinishedEdits')}"></section>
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
  (recoveryOpener?.()||recoverySummary).focus({preventScroll:true});
 });
 function announceRecovery(message){
  if(!current())return;
  if(!recoveryRoot.open){announce(message);return;}
  recoveryStatus.textContent=message;
  recoveryStatus.scrollIntoView({block:'nearest'});
 }
 let recoveryScan=0,recoveryOpener;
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
    const fileCount=files.count===1?t('capture.fileOne'):t('capture.fileMany',{count:files.count});
    words.textContent=(date?new Date(date).toLocaleString()+' · ':'')+(description.preview||t('capture.originalFiles'))+' · '+fileCount+(active?' · '+t('capture.openInAnotherTab'):'');
    recover.type='button';
    recover.textContent=t('capture.recoverDraft');
    recover.disabled=!!active;
    recover.onclick=async()=>{
     if(scan!==recoveryScan||!updateReady())return;
     recovering=true;
     let recovered=false;
     root.inert=true;
     updateSaveState();
     try{
      if(text||submission||draftLocation||media.attachments().length)throw Error(t('capture.keepOrSaveDraft'));
      await media.settle();
      if(!current())return;
      if(mediaState.recording||mediaState.pendingPermission)return;
      if(text||submission||draftLocation||media.attachments().length)throw Error(t('capture.keepOrSaveDraft'));
      if(await host.isComposerActive?.(composer))throw Error(t('capture.draftOpenElsewhere'));
      if(!current())return;
      const [value, originals]=await Promise.all([store.read(draftKey),store.read(draftKey+':media')]);
      if(!current())return;
      if(await host.isComposerActive?.(composer))throw Error(t('capture.draftOpenElsewhere'));
      if(!current())return;
      if(JSON.stringify([draftTextSummary(value),draftMediaSummary(originals)])!==listed)throw Error(t('capture.draftChanged'));
      const savedDraft=await store.save(key+':media',originals||{version:1,attachments:[]});
      if(!current())return;
      await media.restore({savedDraft,strict:true});
      if(!current())return;
      restoreWriting(value);onDraftReplaced();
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
      announce(t('capture.recoveredCopy'));
      recoveryStatus.textContent='';
      if(recoveryRoot.open){
       recoveryRoot.open=false;
       (recoveryOpener?.()||recoverySummary).focus({preventScroll:true});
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
   if(current()&&scan===recoveryScan&&!recoveryItems.children.length)recoveryItems.textContent=t('capture.noOtherDrafts');
  }catch(error){if(scan===recoveryScan)announceRecovery(error.message);}
 };
 function announce(value,{quiet=false,receipt=null}={}){
  if(!current())return;
  status.toggleAttribute('data-quiet-save',quiet);
  receiptKey=receipt;
  status.textContent=receiptKey?t(receiptKey):value;
 }
 function persist({coalesce=false,afterSave=false}={}){
  const token=++writeToken,value={text,revision,...(host.source==='macos'&&!importedDraft?{writingID,writingUnread:unread,writingReserved:reserved}:{}),envelope,recipient,routingOverride,collapsedByUser,selectedTags,...(draftLocation?{capturePlace:draftLocation}:{}),updatedAt:new Date().toISOString(),submission,key:crypto.randomUUID()};
  writes=writes.catch(()=>{}).then(()=>coalesce&&token!==writeToken?undefined:store.save(key,value));
  writes.catch(error=>{if(current()){announce(afterSave?t('capture.savedCleanupUnconfirmed'):t('capture.thisDraftUnconfirmed'));onError(error);}});
  return writes;
 }
 function commitText(next){
  if(!current()||!ready||composing||next===text)return;
  if(envelope.mentions?.length)envelope=reconcileMentions(text,next,envelope);
  text=next;
  onWritingEdit?.();
  updateLabel();
  revision++;
  void persist({coalesce:true});
 }
 // The Web source editor accepts input while the optional rich runtime downloads.
 const onWrite=async()=>{
  if(!slot.contains(document.activeElement)&&!text){
   await new Promise(resolve=>slot.addEventListener('focusin',resolve,{once:true}));
  }
  if(current())await loadEditor();
 };
 const editor=createCaptureEditor({loadRuntime:web?onWrite:undefined,owner:()=>current()?{key:owner,generation:identity.generation}:null,inputID,accessibilityName:importedDraft?t('capture.importedNote'):t('capture.input'),placeholder:t('capture.write'),highlightTags:true,
  change:commitText,completionOnly:true,
  authored:info=>{
   if(!current()||!ready||info?.isComposing)return;
   if(typeof info?.text==='string')commitText(info.text);
   mentionQuery=info?.collapsed?findMentionQuery(text,info.caret,info):null;
   mentionIndex=0;
   updateTagCompletion(info);
   renderPicker();
  },save:()=>void submit(),modeChanged:(source,initialized)=>{if(initialized||(!web&&!window.Vditor))root.dataset.editorReady='true';tools.querySelector('[data-source]')?.setAttribute('aria-pressed',String(source));updateCharacterCount();}});
 const layout=docked?createCaptureLayout({
  getIdentity:()=>current()?owner:null,
  // On Mac let WebKit place the new line and footer in the same frame.
  animateLines:web,
  documentPane:root.querySelector('.capture-document')
 }):null;
 const mountEditor=value=>{
  const anchor=document.createElement('div');
  slot.append(anchor);
  editor.mount(anchor,{key:owner,generation:identity.generation},value);
  editor.setTagCatalog(selectedTags);
  layout?.attach(root);
 };
 function commitComposition(){if(!current()||!ready)return;commitText(editor.read()??text);mentionQuery=null;updateTagCompletion(editor.completionInfo(text));renderPicker();}
 slot.addEventListener('compositionstart',()=>{composing=true;});
 slot.addEventListener('compositionend',()=>{composing=false;queueMicrotask(()=>{commitComposition();if(current())updateSaveState();});});
 const {liveCaptions,captureVoice}=noteVoiceTools(host,root.querySelector('[data-capture-live-words]'));
 function onUseTranscript(words){
  if(!updateReady()||!words||submission)return;
  const original=editor.read()??text;
  const next=original+(original.trim()?'\n\n':'')+words;
  editor.setValue(next);
  commitText(next);
  editor.focus();
  const input=editor.input();
  if(input?.setSelectionRange)input.setSelectionRange(next.length,next.length);
  else if(input)window.getSelection()?.collapse(input,input.childNodes.length);
 }
 function onMediaChange(items,state){
  const addedRecording=mediaState.recording&&!state.recording&&items.length>attachmentCount;
  if(!mediaState.recording && !mediaState.pendingPermission && (state.pendingPermission || state.recording)) {
   slot.toggleAttribute('data-voice-empty',!text.trim() && !attachmentCount && !draftLocation);
  }
  const recording=!!(state.recording||state.pendingPermission);
  if(recording!==!!(mediaState.recording||mediaState.pendingPermission))onRecordingChange?.(recording);
  mediaState=state;
  attachmentCount=items.length;
  updateSaveState();
  const signature=mediaIntent(items);
  if(ready&&signature!==mediaSignature){
   revision++;
   if(writingEnabled()&&!saving&&!recovering){
    void persist({coalesce:true});
    onWritingEdit?.('attachment');
   }
  }
  mediaSignature=signature;
  if(docked&&addedRecording){
   const body=mediaRoot.closest('.capture-document');
   if(body)requestAnimationFrame(()=>{if(body.isConnected)body.scrollTop=body.scrollHeight;});
  }
 }
 // Only the explicit finish gesture in an empty new note can commit a take.
 // Recheck the writer after the recorder and provider have both drained.
 captureVoice.canFinishNote=()=>ready&&current()&&!importedDraft&&!submission&&!saving&&!recovering&&!composing
  &&!text.trim()&&!(editor.read()||'').trim()&&!draftLocation&&!selectedTags.length&&!mediaState.pendingPaste;
 captureVoice.finishNote=submit;
 captureVoice.onRecordingEnd=host.onRecordingEnd;
 captureVoice.onRecordingCancel=host.onRecordingCancel;
 const media=createCaptureMedia({
  captureVoice,getIdentity:host.getIdentity,drafts:host.drafts,request:host.request,
  readPastedImage:host.readPastedImage,draftKey:key+':media',
  attachmentTile,toolbar:{root:mediaTools,secondaryRoot:secondaryMedia,captionRoot:captionTools,noteTools:true,onSecondaryRecording,icon,onUseTranscript},
  deferTranscription:true,exportFile:host.exportFile,liveCaptions,onChange:onMediaChange
 });
 media.mount(mediaRoot);const unbind=media.bindInput(slot);
 function pendingNote(item){
  const audio=(item.media||[]).filter(original=>original.mime?.startsWith('audio/')&&original.blob instanceof Blob);
  return {...item.body,version:0,pendingSync:true,pendingFailure:item.status==='failed'&&(item.error?.permanent||item.manualRetry),
   assets:audio.map(original=>({id:original.id,filename:original.filename,mime_type:original.mime,sha256:original.sha256,localAudio:original.blob})),
   pendingAttachments:(item.body.assets?.length||0)+(item.media?.length||0)-audio.length,
   canCorrectVoice:!item.deliveryBody&&!item.body.text&&audio.length===1&&item.media.length===1&&audio[0].automaticTranscription===true,
   voicePreviewEdited:audio[0]?.transcript?.edited===true,
   captureVoicePreview:audio.length===1&&audio[0].transcript?.stream?audio[0].transcript.text:item.voicePreview};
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
   if(!latestSubmission||event.item.id===latestSubmission)announce(label?t('capture.account')+' '+label:'',{quiet:!label,receipt:label?null:'capture.account'});
   onSaved(event.receipt.record,{organization,confirmedCapture:true,capture:event.item.id===latestSubmission,captureVoicePreview:event.item.voicePreview});
   if(event.item.askFeedback){
    const message=event.item.stage==='transcription'?'capture.replyNeedsTranscription':'capture.replyRequesting';
    announceReply(message,event.item);
   }else if(!event.item.body.text.trim()&&event.item.feedbackAgents?.length){
    announceReply('capture.replyNoText',event.item);
   }
   if(event.item.body.meta?.desktop_discuss_agent)onDiscuss(event.receipt.record,event.item.body.meta.desktop_discuss_agent);
  }
  if(event.type==='failed'){
   if(web&&event.item?.stage==='feedback'&&event.item.receipt?.record)announceReply('capture.replyRequestFailed',event.item);
   else if(!latestSubmission||event.item?.id===latestSubmission){
    const retryable=event.item?.stage==='pending'&&!event.item.error?.permanent&&!event.item.manualRetry;
    announce(retryable?'':event.item?.error?.message||t('capture.deliveryFailed'),{quiet:retryable,receipt:retryable?'capture.local':null});
   }
  }
  if(event.type==='feedback'){
   const state=event.receipt?.run?.status;
   announceReply(state==='failed'||state==='cancelled'?'capture.replyFailed':state==='complete'?'capture.replyReady':'capture.replyRequested',event.item);
  }
  if(event.type==='feedback')onSaved(event.item?.receipt?.record);
  if(event.type==='transcription')onSaved(event.receipt?.record,{captureVoicePreview:event.item?.voicePreview});
 }});
 let queueCount=null,queueSnapshot=[];
 function queueSummaryText(count,translate){return count===1?translate('capture.pendingSaveOne',{count}):translate('capture.pendingSaveMany',{count});}
 function paintQueue(){
  queueSummary.textContent=queueCount===null?t('capture.pendingSaves'):queueSummaryText(queueCount,t);
  queueItems.replaceChildren();
  for(const item of queueSnapshot){
   const row=document.createElement('article'),title=document.createElement('strong'),words=document.createElement('p');
   title.textContent=item.status==='failed'?t('capture.deliveryNeedsReview'):t('capture.queuedOnDevice');
   words.textContent=item.body.text.slice(0,300);
   row.append(title,words);
   if(item.error){const error=document.createElement('p');error.textContent=item.error.message;row.append(error);}
   const retry=document.createElement('button');retry.type='button';retry.textContent=web&&item.stage==='feedback'?t('capture.retryReplyRequest'):t('capture.retryUnchangedSave');retry.onclick=async()=>{if(!current())return;await delivery.retry(item.id);void delivery.flush().catch(error=>announce(error.message));};row.append(retry);
   if(item.body.text){const download=document.createElement('button');download.type='button';download.textContent=t('capture.downloadOriginalText');download.onclick=()=>{if(current())host.exportFile({blob:new Blob([item.body.text],{type:'text/plain;charset=utf-8'}),filename:'tormie-retained-note.txt',isCurrent:current});};row.append(download);}
   for(const original of item.media||[]){if(!(original.blob instanceof Blob))continue;const download=document.createElement('button');download.type='button';download.textContent=t('chat.downloadFile',{name:original.filename});download.onclick=()=>{if(current())host.exportFile({blob:original.blob,filename:original.filename,isCurrent:current});};row.append(download);}
   queueItems.append(row);
  }
 }
 async function refreshQueue(snapshot){const serial=++queueSerial;try{const items=(snapshot ?? await delivery.list()).filter(item=>item.kind==='record');if(!current()||serial!==queueSerial)return;onPending(items.filter(item=>!item.receipt?.record).map(pendingNote));queueRoot.hidden=!items.length;queueCount=items.length;queueSnapshot=items;paintQueue();}catch(error){if(current())announce(error.message);}}
 mountNoteFormatting(formatting,()=>editor,{iconButton:true,sourceToggle:web});
 function updateSaveState(){save.disabled=!ready||saving||recovering||mediaState.recording||mediaState.pendingPermission||mediaState.pendingPaste||!(text.trim()||attachmentCount||submission);}
 function updateCharacterCount(){
  const characters=editor.characterCount();
  count.hidden=characters===0;
  count.textContent=characters.toLocaleString();
 }
 function updateLabel(){
  updateSaveState();
  updateCharacterCount();
  const link=standaloneNoteURL(text);
  if(link?.value!==shownLink){shownLink=link?.value;linkSlot.innerHTML=link?desktopNoteLink(link):'';}
  const action=recipient==='rules'?'rules':envelope.recipient_agent_ids.length>1?'multi':envelope.recipient_agent_ids.length&&!web?'ask':'save';
  const label=t('capture.'+action);
  if(save.getAttribute('aria-label')===label)return;
  save.setAttribute('aria-label',label);
  save.title=label;
  save.toggleAttribute('data-save-icon',action==='save');
  if(action==='save')save.innerHTML=icon('save',19);
  else save.textContent=label;
 }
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
 // A single exact spelling is already highlighted in the text. Return still
 // confirms it, but there is no list to navigate or dismiss.
 function onlyTypedTag(tags) {
  return tags.length===1 && tags[0].path==='#'+tagQuery.query;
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
  if(!['Escape','Enter','ArrowDown','ArrowUp'].includes(event.key))return false;
  const selection=editor.selectionInfo();
  if(!selection?.collapsed || selection.caret!==tagQuery.end){
   tagQuery=null;renderPicker();return false;
  }
  const tags=tagChoices();
  if (onlyTypedTag(tags) && event.key!=='Enter') return false;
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
   if(recipient==='rules'||envelope.recipient_agent_ids.length||host.capabilities?.()?.agent_task_triggers===true){
    const only=document.createElement('button');only.type='button';only.className='mention-save-only';only.dataset.action='save-only';only.textContent=t('capture.saveOnlyForNote');picker.append(only);
   }
   return;
  }
  if(picker.firstChild)picker.replaceChildren();
  const tags=tagChoices();
  if(!tags.length||onlyTypedTag(tags))return;
  const results=document.createElement('div');results.className='capture-tag-suggestions';results.setAttribute('role','group');results.setAttribute('aria-label',t('capture.suggestedTags'));
  for(const [index,tag] of tags.entries()){
   const button=document.createElement('button');button.type='button';button.textContent=tag.create?t('capture.useTag',{path:tag.path}):tag.path;button.dataset.selectCaptureTag=tag.path;
   button.classList.toggle('is-current',index===tagIndex);
   if(index===tagIndex)button.setAttribute('aria-current','true');
   results.append(button);
  }
  picker.append(results);
 }
 function choose(id){const agent=recipients.find(a=>a.id===id);if(!agent||!mentionQuery)return;const next=selectMention(text,mentionQuery,agent,routingOverride?envelope:{recipient_agent_ids:[],mentions:[],dispatch_mode:'none'}),value=editor.replaceMention(mentionQuery,next.replacement);if(value===null)return;envelope=reconcileMentions(next.text,value,next);text=value;envelope.dispatch_mode=envelope.recipient_agent_ids.length>1?'separate':'single';mentionQuery=null;recipient=envelope.recipient_agent_ids.length===1?envelope.recipient_agent_ids[0]:'';routingOverride=true;renderPicker();updateLabel();revision++;void persist();}
 picker.addEventListener('pointerdown',event=>{if(event.target.closest('[data-select-capture-tag],[data-action="select-mention"],[data-action="save-only"]'))event.preventDefault();});
 picker.onclick=event=>{if(event.target.closest('[data-action="save-only"]')){event.preventDefault();event.stopPropagation();routingOverride=true;recipient='';envelope={recipient_agent_ids:[],mentions:[],dispatch_mode:'none'};mentionQuery=null;renderPicker();updateLabel();revision++;void persist();editor.focus();return;}const tag=event.target.closest('[data-select-capture-tag]');if(tag){chooseTag(tag.dataset.selectCaptureTag);return;}const button=event.target.closest('[data-action="select-mention"]');if(button){event.preventDefault();event.stopPropagation();choose(button.dataset.id);}};
 root.addEventListener('keydown',event=>{if(tagKeydown(event))return;if(!mentionQuery||event.isComposing||event.keyCode===229||composing)return;if(event.key!=='Escape'&&!editor.contains(event.target))return;const agents=choices();if(event.key==='Escape'){mentionQuery=null;renderPicker();event.preventDefault();event.stopPropagation();}else if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();event.stopPropagation();mentionIndex=(mentionIndex+(event.key==='ArrowDown'?1:agents.length-1))%Math.max(agents.length,1);renderPicker();}else if(event.key==='Enter'&&agents[mentionIndex]){event.preventDefault();event.stopPropagation();choose(agents[mentionIndex].id);}},true);
 root.addEventListener('focusout',event=>{
  if(event.relatedTarget && root.contains(event.relatedTarget))return;
  tagQuery=null;renderPicker();
 });
 save.onclick=()=>void submit();
 save.addEventListener('tormie-save-capture',()=>void submit());
 async function submit(){
  if(!updateReady())return;
  commitText(editor.read()??text);
  const value=text;
  if(!value.trim()&&!media.attachments().length&&!submission){
   if(!draftLocation&&!mediaState.pendingPaste&&onEmptySave){
    try{await onEmptySave();}catch(error){onError(error);}
   }
   return;
  }
  placePicker?.close();
  const accompanied=onWritingSave?.();
  saving=true;updateSaveState();let queued=false,localReceipt;
  try{
   if(!submission){const tags=extractTags(value,selectedTags).filter(tag=>selectedTags.includes(tag));const attachments=media.attachments();const intent=validateMentionEnvelope(value,envelope,recipients);if(intent.recipient_agent_ids.some(id=>recipients.find(agent=>agent.id===id)?.enabled===false))throw Error(t('capture.agentUnavailable'));if(attachments.length&&intent.recipient_agent_ids.some(id=>recipients.find(a=>a.id===id)?.location==='mac'))throw Error(t('capture.originalsBeforeMacAgent'));
   const reviewable=!importedDraft && !(routingOverride && !recipient && !intent.recipient_agent_ids.length) &&
     (attachments.length ? host.capabilities?.()?.proactive_mode===true && reviewableVoiceNote(attachments)
       : host.capabilities?.()?.agent_task_triggers===true && !!value.trim());
   const taskCapture=reviewable ? (recipient==='rules'||intent.recipient_agent_ids.length?'digest':accompanied?'accompanied':'new') : null;
   const draftID=writingEnabled()||reserved?writingID:null;
   submission={...(draftID?{writingRecordID:draftID}:{}),body:{id:draftID||crypto.randomUUID(),text:value,...(taskCapture?{task_capture:taskCapture}:{}),captured_at:new Date().toISOString(),...(tags.length?{tags}:{}),meta:{source:host.source||'web',...(draftLocation?{capture_context:draftLocation}:{})}},key:crypto.randomUUID(),media:attachments,organizeInLibrary:!importedDraft&&host.capabilities?.()?.shared_library===true&&!attachments.length&&!!value.trim(),askFeedback:!!value.trim()&&intent.recipient_agent_ids.length>0,feedbackAgents:intent.recipient_agent_ids,intent:{...intent,reception:recipient==='rules'?'rules':intent.recipient_agent_ids.length?'manual':'none'},targetRevision:revision};}
   const frozen=submission;
   latestSubmission=frozen.body.id;
   announceReply('',{id:latestSubmission});
   await persist();await media.settle();if(!current())return;
   if(host.captureSubmit&&(!frozen.media.length||host.localArchive)){localReceipt=await host.captureSubmit(frozen);if(!current())return;if(!localReceipt?.record?.id||localReceipt.record.text!==frozen.body.text)throw Error(t('capture.originalSaveUnconfirmed'));}
   else {await delivery.enqueueRecord(frozen);queued=true;}
   if(!current())return;
   // Media has its own checkpoint, so its newer intent may survive a stale text revision.
   let retainedMedia=media.attachments();
   const consumed=revision===frozen.targetRevision&&text===frozen.body.text&&mediaIntent(retainedMedia)===mediaIntent(frozen.media);
   if(frozen.writingRecordID===writingID){
    const pendingSuggestion=unread;
    restoreWriting(null);
    onDraftReplaced(frozen.body.id,pendingSuggestion);
   }else if(consumed)onDraftReplaced();
   if(consumed){
    media.dismissSelectionError();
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
   announce(localLabel?t('capture.account')+' '+localLabel:'',{quiet:!localLabel,receipt:localLabel?null:confirmed?'capture.account':'capture.local'});
   if(localReceipt)queueMicrotask(()=>{if(current())onSaved(localReceipt.record,{scope:'device',capture:true,organization:localReceipt.organization});});
   void checkpoint.then(()=>{
    if(!current())return;
    onCommitted();
    if(!localReceipt)void delivery.flush().catch(error=>announce(error.message));
   },()=>{});
   if(onDurableSave){await checkpoint;if(current()&&consumed)queueMicrotask(()=>onDurableSave({queued}));}
  }catch(error){if(current()){announce(queued?t('capture.savedCleanupUnconfirmed'):error.message||t('capture.saveUnconfirmed'));onError(error);}}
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
  if(!web)await loadEditor();if(!current())return;
  restoreWriting(saved);
  text=saved?.text||'';collapsedByUser=saved?.collapsedByUser===true;selectedTags=Array.isArray(saved?.selectedTags)?saved.selectedTags:[];revision=saved?.revision||0;submission=saved?.submission||null;envelope=saved?.envelope||envelope;
  draftLocation=capturePlaceContext(saved?.capturePlace||{location:saved?.location});
  placePicker?.set(draftLocation);
  mountEditor(text);await media.restore();if(!current())return;
  if(seed){routingOverride=true;await persist();if(!current())return;}
  ready=true;root.inert=false;recoveryRoot.inert=false;root.dataset.captureReady='true';recipient=saved?.recipient||'';routingOverride=restoredOverride(saved,!!media.attachments().length);if(!routingOverride)applyDefault();setAgents(recipients);
  if(submission)announce(t('capture.unfinishedSaveKept'));
  void delivery.flush().catch(error=>announce(error.message));
  void refreshQueue();
 })().catch(error=>{announce(t('capture.recoveryIncomplete'));onError(error);});
 function updateReady(){
  return current()&&ready&&!composing&&!saving&&!recovering&&!mediaState.recording&&!mediaState.pendingPermission&&!mediaState.finalizing;
 }
 async function prepareForRestart(){
  if(!updateReady())return false;
  await media.settle();
  await writes;
  return updateReady()&&!media.attachments().some(item=>!item.durable);
 }
 return {setLanguage(translate){
   t=translate;
   updateInterfaceLabels(root,translate);
   count.title=t('capture.characters');
   editor.setInterfaceCopy(importedDraft?t('capture.importedNote'):t('capture.input'),t('capture.write'));
   recoverySummary.setAttribute('aria-label',t('capture.otherDrafts'));
   recoverySummary.title=t('capture.otherDrafts');
   recoverySummary.querySelector('span').textContent=t('chat.drafts');
   recoveryRoot.querySelector('h2').textContent=t('capture.otherDrafts');
   findDrafts.textContent=t('capture.findOtherDrafts');
   recoveryRoot.querySelector('[data-inline-edit-drafts]').setAttribute('aria-label',t('notes.unfinishedEdits'));
   paintQueue();
   renderPicker();
   updateLabel();
   if(receiptKey)status.textContent=t(receiptKey);
   if(replyKey)replyStatus.textContent=t(replyKey);
  },setAgents,correctPendingVoice:async(...args)=>pendingNote(await delivery.correctPendingVoice(...args)),ready:initialization,focus:()=>editor.focus(),insertText:value=>{if(current()&&ready)editor.insertText(value);},flush:()=>delivery.flush().catch(error=>announce(error.message)),
  writingID:()=>current()&&ready&&writingEnabled()?writingID:null,
  writingUnread:()=>unread,
  setWritingUnread(value){
   if(!current()||!ready||value===unread||!writingEnabled())return;
   reserved=true;unread=value;void persist({coalesce:true});
  },
  async reserveWriting(){
   await initialization;
   if(!ready||!current()||!writingEnabled())return null;
   const id=writingID;reserved=true;
   await persist();
   if(id!==writingID||!current())throw Error(t('capture.reopenDraft'));
   return id;
  },
  writingText:()=>current()&&ready?text:'',
  writingCaret:()=>current()&&ready?editor.selectionInfo(text)?.caret:undefined,
  async openDraftRecovery(opener){
   await initialization;
   if(!current()||!ready)return;
   recoveryOpener=opener;
   recoveryRoot.open=true;
   findDrafts.focus({preventScroll:true});
  },
  draftSummary:()=>({text:text.trim(),attachmentCount,hasLocation:!!draftLocation,pending:!!submission,collapsedByUser}),
  setCollapsed(value){
   if(!current()||!ready||collapsedByUser===value)return Promise.resolve();
   collapsedByUser=value;
   return text||attachmentCount||draftLocation||submission?persist():Promise.resolve();
  },
  canCollapse:()=>updateReady()&&!mediaState.pendingPaste&&!attachmentCount&&!submission&&!draftLocation&&!text.trim()
   &&(!status.textContent||!!receiptKey),
  hasOriginal:()=>attachmentCount>0,canDismiss:updateReady,
  hasDraft:()=>!!(text||submission||attachmentCount||status.textContent),
  startVoice:()=>media.startRecording({live:false}),
  finishVoice(){
   if(!mediaState.recording&&!mediaState.pendingPermission)return false;
   void media.stopRecording();
   return true;
  },
  canRestart:updateReady,prepareForRestart,
  async prepareClose({ discardRecording = false } = {}){
   await initialization;
   placePicker?.close();
   if(discardRecording)await media.cancelRecording();
   else await media.stopRecording();
   await media.settle();await writes;
  },
  dispose(){disposed=true;layout?.dispose();noteTools.dispose();unsubscribePreference();if(!capturePreferences)preferences.dispose();recoveryEvents.abort();recoveryRoot.remove();queueRoot.remove();unbind();delivery.dispose();media.dispose();editor.dispose();root.replaceChildren();}};
}
