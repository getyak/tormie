import {derivedRecordBody,readableNoteText,spokenParagraphs,observedSource,guardUnstampedSource} from './record-text-layer.mjs';
import {createCaptureMedia} from './capture-media.mjs';
import {chatAttachment as attachmentTile} from './chat-attachment.mjs';
import {createCaptureEditor,canRenderNoteLive} from './writing-editor.mjs';
import {mountNoteTools,mountNoteFormatting,noteVoiceTools} from './note-tools.mjs';
import {capturePlaceContext} from './note-location.mjs';
import {loadEditor} from './capture-workspace.mjs';
import {activeTranslator,updateInterfaceLabels} from './interface-language.mjs';

function copy(key,args={}){return activeTranslator()(key,args);}

// Unsent human edits remain distinct from the saved original and its versions.
export function createInlineCardEditor({
  getIdentity,getRecord,saveRecord,storage,editMedia=()=>null,noteToolsHost=null,liveFormatting=false,sourceToggle=false,iconSave=false,multiple=false,onChange,onSaved,onDiscard=()=>{},icon,escape
}
) {
  const drafts=new Map(),openDrafts=new Set();
  let focusDraft=null,sequence=0;
  const current=draft=>draft.owner===getIdentity()&&drafts.get(draft.id)===draft;
  const savedText=record=>record.pendingEdit?.status==='pending'?record.pendingEdit.text:record.text;
  const key=id=>'account-record-edit:'+id;
  const field=draft=>draft.editor?.input();
  const hasMediaEdits=draft=>!!(draft.removedImages.size||draft.media?.attachments().length);
  const hasEdits=draft=>draft.text!==draft.original||hasMediaEdits(draft)||draft.capturePlace!==undefined;
  const remainingAssets=(draft,record)=>(record?.assets||[]).filter(asset=>!draft.removedImages.has(asset.id));
  const hasContent=(draft,record)=>!!(draft.media?.attachments().length||remainingAssets(draft,record).length
    ||(draft.text===draft.original?savedText(record||draft.record):draft.text).trim());
  const canSaveContent=draft=>hasEdits(draft)&&hasContent(draft,getRecord(draft.id));
  const saveBlocked=draft=>draft.saving||draft.closing||draft.loading||draft.restoreError||draft.pasting||draft.recording||draft.pendingPermission;
  const originalUnavailable=record=>!record||record.remoteDeleted||record.inlineUnavailable;
  const pendingConflict=record=>record?.pendingEdit?.status==='conflict';
  function correction(draft,record) {
    if (!record.version || !draft.record.captureVoicePreview || record.text || record.meta?.transcript ||
        draft.text===draft.original || !noteToolsHost?.capabilities?.()?.note_voice_edits) return {};
    const audio=record.assets?.filter(a=>a.mime_type?.startsWith('audio/'));
    return audio?.length===1 ? {voiceCorrection:audio[0].id} : {};
  }
  async function saveWithMedia(draft,record,text,version) {
    const {request,getIdentity:mediaIdentity,canSave,canRemoveImages,saveLocalEdit}=draft.mediaOptions;
    const capturePlace=draft.capturePlace;
    const {voiceCorrection}=correction(draft,record);
    if(draft.removedImages.size&&!canRemoveImages?.())throw Error(copy('edit.removeImagesUnavailable'));
    if(draft.media.attachments().length&&!canSave())throw Error(copy('edit.addAttachmentsUnavailable'));
    const identity=mediaIdentity();
    await draft.media.settle();
    const items=draft.media.attachments();
    if(saveLocalEdit){
      const files=await Promise.all(items.map(async item=>({
        key:item.key,filename:item.filename,type:item.mime,size:item.blob.size,...(item.transcript?.stream&&item.transcript.text?{transcript:item.transcript}:{}),...(item.transcriptionRequested===true?{transcribe:true}:{}),
        sha256:item.sha256||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await item.blob.arrayBuffer())),value=>value.toString(16).padStart(2,'0')).join(''),
      })));
      const removed=[...draft.removedImages];
      const signature=JSON.stringify([text,version,files,removed,...(capturePlace!==undefined?[capturePlace]:[])]);
      if(draft.commit?.signature!==signature)draft.commit={signature,receipt:crypto.randomUUID()};
      if(!current(draft))throw Error(copy('edit.accountChanged'));
      const {record:saved}=await saveLocalEdit(draft.id,{text,expectedVersion:version,receipt:draft.commit.receipt,files,removed,capturePlace,identity,voiceCorrection});
      if(saved?.id!==draft.id||capturePlace!==undefined&&JSON.stringify(saved.pendingEdit
        ? saved.pendingEdit.capturePlace : capturePlaceContext(saved.meta?.capture_context))!==JSON.stringify(capturePlace))
        throw Error(copy('notes.localEditUnconfirmed'));
      if(current(draft)&&items.length)await draft.media.clear({strict:true});
      return saved;
    }
    const append_asset_ids=[],append_transcripts=[],selected=[];
    for(const item of items){
      if(!current(draft))throw Error(copy('edit.accountChanged'));
      const asset=item.asset||await draft.media.upload(item.id);
      if(!asset?.id)throw Error(copy('edit.attachUploadFailed'));
      if(!append_asset_ids.includes(asset.id))append_asset_ids.push(asset.id);
      if(item.transcript?.stream&&item.transcript.text&&!append_transcripts.some(t=>t.original_asset_id===asset.id))
        append_transcripts.push({...item.transcript,original_asset_id:asset.id});
      if(item.transcriptionRequested===true)selected.push({item,assetID:asset.id});
    }
    if(!current(draft))throw Error(copy('edit.accountChanged'));
    const remove_image_asset_ids=(record.assets||[])
      .filter(asset=>draft.removedImages.has(asset.id)&&!append_asset_ids.includes(asset.id))
      .map(asset=>asset.id);
    const body={expected_version:version,
      ...(voiceCorrection?{voice_correction_asset_id:voiceCorrection}:{}),
      ...(capturePlace!==undefined?{capture_place:capturePlace}:{}),
      ...(append_asset_ids.length?{append_asset_ids}:{}),
      ...(append_transcripts.length?{append_transcripts}:{}),
      ...(remove_image_asset_ids.length?{remove_image_asset_ids}:{}),
      ...(text!==record.text?{text}:{})};
    if(Object.keys(body).length===1)return record;
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([draft.id,body])));
    const idempotencyKey=Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
    if(!current(draft))throw Error(copy('edit.accountChanged'));
    const {record:saved}=await request('/records/'+encodeURIComponent(draft.id),{method:'PATCH',body,idempotencyKey,identity});
    const savedIds=new Set(saved?.assets?.map(asset=>asset.id));
    const confirmed = append_transcripts.every(t=>(saved?.meta?.transcripts?.[t.original_asset_id] ??
      (saved?.meta?.transcript?.original_asset_id===t.original_asset_id?saved.meta.transcript:null))?.text===t.text);
    const extended = append_transcripts.length && derivedRecordBody(saved) && saved.text===saved.meta.transcript?.text;
    if(!confirmed||saved?.id!==draft.id||saved.version!==version+1||saved.text!==text&&!extended||!Array.isArray(saved.assets)
      ||capturePlace!==undefined&&JSON.stringify(capturePlaceContext(saved.meta?.capture_context))!==JSON.stringify(capturePlace)
      ||append_asset_ids.some(id=>!savedIds.has(id))||remove_image_asset_ids.some(id=>savedIds.has(id)))throw Error(copy('edit.attachmentsUnconfirmed'));
    if(current(draft)&&items.length)await draft.media.clear({strict:true});
    if(!current(draft)||!selected.length)return saved;

    // A failed transcription must never turn a confirmed edit into a second PATCH.
    try{
      if(selected.some(({item})=>item.transcriptionConsentPending)){
        const privacy=await request('/privacy',{identity});
        if(privacy?.user_id!==identity.userId||privacy.voice_transcription!==true){
          if(selected.every(({item})=>item.automaticTranscription))return saved;
          throw Error(copy('edit.transcriptionPermission'));
        }
      }
      if(!current(draft))return saved;
      const admission={expected_version:saved.version,...observedSource(saved),asset_ids:[...new Set(selected.map(value=>value.assetID))]};
      const result=await request('/records/'+encodeURIComponent(saved.id)+'/transcription',{
        method:'POST',identity,idempotencyKey:selected[0].item.transcriptionKey,...guardUnstampedSource(admission),
        body:admission,
      });
      if(!result.job?.id||result.record?.id!==saved.id||!(result.record.version>=saved.version))
        throw Error(copy('edit.transcriptionAdmission'));
      return result.record;
    }catch(error){
      if(current(draft)&&!(error.code==='voice_consent_required'&&selected.every(({item})=>item.automaticTranscription)))
        noteToolsHost?.onError?.(Error(copy('edit.noteSavedTranscription')));
      return saved;
    }
  }

  function grow(draft){
    const node=field(draft);
    if(!node?.isConnected)return;
    // Shared desktop CSS already sizes textareas to content. A forced
    // zero-height layout here can clamp the scroll position near the end.
    if(node.tagName!=='TEXTAREA'||(node.closest('.common-desktop-root')&&CSS.supports('field-sizing','content'))){
      node.style.setProperty('min-height',Math.max(draft.minimum||0,54)+'px','important');
      return;
    }
    const pane=draft.host.closest('.records-pane');
    const port=draft.host.closest('[data-mac-notes-scroll]')||pane;
    const ports=[...pane?.querySelectorAll('.record-scroll')||[],port].filter(Boolean).map(node=>[node,node.scrollTop]);
    node.style.height='0px';
    node.style.height=Math.max(draft.minimum||0,node.scrollHeight,54)+'px';
    for(const [port,scrollTop] of ports)port.scrollTop=scrollTop;
  }
  function refresh(draft){
    if(!current(draft)||!draft.host)return;
    const record=getRecord(draft.id),unavailable=originalUnavailable(record);
    // A first transcript can arrive while an empty editor is open. Adopt only
    // that exact successor, never an edit from another device or a stale draft.
    const transcript=record?.meta?.transcript;
    const sameUpload = !unavailable && draft.expectedVersion===0 && record.version===1 &&
      draft.record.canCorrectVoice && draft.record.assets?.[0]?.sha256 &&
      draft.record.assets[0].sha256===record.assets?.[0]?.sha256 &&
      (!record.text || (derivedRecordBody(record) && readableNoteText(record)===draft.original));
    if(sameUpload && !draft.loading && !draft.saving && !draft.restoreError){
      draft.record=structuredClone(record);
      draft.expectedVersion=record.version;
      if(draft.dirty)keep(draft);
    }
    const firstTranscript = !unavailable && !draft.record.text && !draft.record.meta?.transcript &&
        draft.record.version===draft.expectedVersion && record.version===draft.expectedVersion+1 &&
        record.meta?.parent_version===draft.expectedVersion && derivedRecordBody(record) &&
        transcript?.derived && !transcript.edited && transcript.original_asset_id &&
        draft.record.assets?.some(a=>a.id===transcript.original_asset_id);
    if (firstTranscript && !draft.loading && !draft.dirty && !draft.restoreError && !draft.composing && !draft.saving &&
        !hasEdits(draft) && draft.editor && !record.pendingEdit) {
      draft.record=structuredClone(record);
      draft.expectedVersion=record.version;
      draft.original=draft.text=readableNoteText(record);
      draft.editor.setValue(draft.text,true);
      grow(draft);
    }
    const changed=!unavailable&&record.version!==draft.expectedVersion;
    draft.host.querySelector('[data-inline-save]').disabled=saveBlocked(draft)||unavailable
      ||hasEdits(draft)&&(!hasContent(draft,record)||changed||pendingConflict(record));
    draft.host.querySelector('[data-inline-cancel]').disabled=draft.saving||draft.closing||draft.recording||draft.pendingPermission;
    const readOnly=!!(draft.closing||draft.loading||draft.restoreError||draft.savingMedia);
    draft.host.toggleAttribute('data-closing',!!draft.closing);
    const input=field(draft);
    if(input?.tagName==='TEXTAREA')input.readOnly=readOnly;
    else if(input){
      // A live editor can replace the textarea before draft restoration finishes.
      // Let the temporarily read-only textbox retain keyboard focus.
      input.tabIndex=0;
      if(input.contentEditable!==String(!readOnly))input.contentEditable=String(!readOnly);
      input.setAttribute('aria-readonly',String(readOnly));
    }
    for(const tool of draft.host.querySelectorAll('[data-inline-format]')){
      tool.disabled=readOnly||tool.dataset.inlineFormat==='source'&&!draft.canSwitchMode;
    }
    const mediaSlot=draft.host.querySelector('[data-inline-media]');
    if(mediaSlot){
      mediaSlot.inert=!!(draft.saving||draft.closing||draft.loading||draft.restoreError);
      for(const button of draft.host.querySelectorAll('.capture-tools [data-media-action], [data-inline-attach]')){
        const blocked=mediaSlot.inert||!draft.mediaOptions.canSave();
        if(!draft.recording&&!draft.pendingPermission)button.disabled=blocked;
      }
    }
    if(draft.noteTools){
      const placeButton=draft.host.querySelector('.capture-location-tool');
      placeButton.disabled=saveBlocked(draft)||noteToolsHost.capabilities?.()?.note_capture_place_edits!==true;
      if(noteToolsHost.capabilities?.()?.note_capture_place_edits!==true)placeButton.title=copy('edit.locationNewer');
    }
    draft.host.querySelector('[data-inline-count]').textContent=iconSave?draft.editor.characterCount().toLocaleString():String([...draft.text].length);
    const status=draft.host.querySelector('[data-inline-status]');
    const emptyAfterRemoval=draft.removedImages.size&&!hasContent(draft,record);
    for(const button of draft.host.parentElement?.querySelectorAll('[data-remove-saved-image]')||[]){
      button.disabled=!!(draft.saving||draft.closing||draft.loading||draft.restoreError);
    }
    status.textContent=draft.loading?(draft.showRestoring?copy('edit.restoring'):''):draft.error||(!draft.noteTools&&draft.pasting?copy('capture.readingImage'):'')||(unavailable?copy('edit.originalUnavailable'):draft.saving?copy('ios.spaceSaving'):emptyAfterRemoval?copy('edit.emptySave'):'');
    const conflict=draft.host.querySelector('[data-inline-conflict]');
    const signature=changed?JSON.stringify([record.version,record.text]):'';
    const html=changed?'<p>'+(firstTranscript?copy('edit.transcriptCompare'):copy('edit.noteChanged'))+'</p><details><summary>'+escape(copy('edit.viewVersion',{version:record.version}))+'</summary><div class="inline-latest">'+escape(record.text)+'</div></details><button type="button" data-inline-rebase>'+escape(copy('edit.saveAsNew'))+'</button>':'';
    if(draft.conflictSignature!==signature){draft.conflictSignature=signature;conflict.innerHTML=html;}
    const retry=draft.host.querySelector('[data-inline-retry]');retry.hidden=!draft.restoreError;
    const rebase=draft.host.querySelector('[data-inline-rebase]');if(rebase)rebase.disabled=!!(draft.loading||draft.restoreError||draft.saving||draft.composing||draft.closing||draft.pasting||!canSaveContent(draft)||pendingConflict(record));
  }
  function keep(draft){
    if(!current(draft))return;
    draft.dirty=true;
    const snapshot={
      text:draft.text,textChanged:draft.text!==draft.original,expectedVersion:draft.expectedVersion,key:crypto.randomUUID(),
      ...(draft.removedImages.size?{removedImages:[...draft.removedImages]}:{}),
      ...(draft.capturePlace!==undefined?{capturePlace:draft.capturePlace}:{})
    }
    ;
    draft.latestKey=snapshot.key;
    draft.queue=draft.queue.catch(()=>{
    }
    ).then(async()=>{
      if(current(draft)&&draft.latestKey===snapshot.key){
        await storage()?.save(key(draft.id),snapshot);
        if(current(draft))draft.savedKey=snapshot.key;
      }
    }
    ).catch(error=>{
      if(current(draft)){
        draft.error=error.message||copy('capture.keepOpen');
        refresh(draft);
      }
    }
    );
  }
  function change(draft,value){
    if(!current(draft)||draft.loading||draft.restoreError||draft.closing||draft.composing||value===draft.text)return;
    draft.text=value;
    draft.minimum=0;
    draft.revision++;
    draft.error='';
    grow(draft);
    refresh(draft);
    keep(draft);
  }
  function createHost(draft){
    const host=document.createElement('div');
    host.className='inline-editor';
    host.dataset.inlineEditor=draft.id;
    const cancelButton='<button type="button" data-inline-cancel aria-label="'+escape(copy('edit.cancelEditing'))+'">'+escape(copy('ios.cancel'))+'</button>';
    host.innerHTML=`<div data-inline-writing></div><div class="inline-edit-footer" role="group" aria-label="${escape(copy('edit.controls'))}">
      <div class="inline-edit-tools" role="toolbar" aria-label="${escape(copy('edit.tools'))}"></div>
      ${iconSave?`<div class="inline-edit-actions">${cancelButton}<span data-inline-count class="note-character-count" title="${escape(copy('capture.characters'))}"></span>
      <button type="button" data-inline-save data-save-icon aria-label="${escape(copy('ios.saveChanges'))}" title="${escape(copy('edit.saveChangesShortcut'))}">${icon('check',16)}<span>${escape(copy('capture.save'))}</span></button></div>`
      :`<div class="inline-edit-actions"><span data-inline-count aria-hidden="true"></span>${cancelButton}<button type="button" data-inline-save title="${escape(copy('edit.saveChangesShortcut'))}">${escape(copy('ios.saveChanges'))}</button></div>`}
      </div><p data-inline-status role="status"></p><button type="button" data-inline-retry hidden>${escape(copy('edit.retryDraft'))}</button><div data-inline-conflict></div>`;
    if(!liveFormatting)host.querySelector('[data-inline-save]').setAttribute('aria-label',copy('edit.saveEdit'));
    const writing=host.querySelector('[data-inline-writing]');
    const footer=host.querySelector('.inline-edit-footer');
    const tools=host.querySelector('.inline-edit-tools');
    const slot=writing.appendChild(document.createElement('div'));
    if(noteToolsHost&&draft.mediaOptions){
      tools.classList.add('capture-tools');
      const row=document.createElement('div');
      row.dataset.capturePlace='';
      writing.after(row);
      draft.noteTools=mountNoteTools({tools,locationRow:row,inputID:'edit-place-'+draft.id,host:noteToolsHost,identity:noteToolsHost.getIdentity(),
        canChangePlace:()=>current(draft)&&!saveBlocked(draft)&&!draft.composing&&noteToolsHost.capabilities?.()?.note_capture_place_edits===true,
        onPlaceChange:place=>{
          draft.capturePlace=JSON.stringify(place)===JSON.stringify(draft.originalPlace)?undefined:place;
          draft.revision++;
          keep(draft);
          refresh(draft);
        }});
      draft.noteTools.placePicker.set(draft.originalPlace);
    }
    const source=mountNoteFormatting(draft.noteTools?.formatting||tools,()=>draft.editor,{
      inline:true,iconButton:!!draft.noteTools,sourceToggle
    });
    draft.host=host;
    const writerIdentity={key:draft.id,generation:draft.owner};
    const writer=draft.editor=createCaptureEditor({
      owner:()=>current(draft)?writerIdentity:null,
      inputID:'edit-note-'+draft.id,accessibilityName:copy('edit.editNote'),
      sourceAccessibilityName:liveFormatting?copy('edit.editNoteMarkdown'):copy('edit.editNote'),
      placeholder:'',startInSource:!liveFormatting,canRenderLive:canRenderNoteLive,losslessSource:liveFormatting,loadRuntime:liveFormatting?loadEditor:undefined,
      change:value=>change(draft,value),save:()=>void save(draft),
      modeChanged(sourceMode,initialized,canSwitchMode){
        if(source){
          draft.canSwitchMode=canSwitchMode;
          source.hidden=!initialized;
          source.title=canSwitchMode?copy('notes.markdown'):copy('edit.markdownHint');
          source.setAttribute('aria-pressed',String(sourceMode));
        }
        grow(draft);
        refresh(draft);
      }
    });
    writer.mount(slot,writerIdentity,draft.text);
    // Keep button styles steady across IME clauses and protect the marked text
    // from toolbar actions, including the recorder's press-and-hold gesture.
    function protectComposition(event){
      if(!draft.composing)return;
      event.preventDefault();
      event.stopPropagation();
    }
    footer.addEventListener('pointerdown',protectComposition,true);
    footer.addEventListener('click',protectComposition,true);
    writing.addEventListener('compositionstart',()=>{
      draft.composing=true;
      footer.setAttribute('aria-busy','true');
      refresh(draft);
    },true);
    writing.addEventListener('compositionend',()=>{
      draft.composing=false;
      footer.removeAttribute('aria-busy');
      queueMicrotask(()=>{
        if(!current(draft))return;
        change(draft,writer.read());
        refresh(draft);
      });
    });
    host.addEventListener('keydown',event=>{
      if(event.defaultPrevented||event.isComposing||draft.composing||event.keyCode===229)return;
      if(event.key==='Escape'&&!host.querySelector(':popover-open')){
        event.preventDefault();
        event.stopPropagation();
        void closeEditor(draft);
        return;
      }
      if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||event.shiftKey||event.altKey)return;
      event.preventDefault();
      event.stopPropagation();
      if(!event.repeat)void save(draft);
    },true);
    host.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button)return;
      if(button.hasAttribute('data-inline-retry'))void restore(draft);
      if(button.hasAttribute('data-inline-save'))void save(draft);
      if(button.hasAttribute('data-inline-rebase'))void save(draft,true);
      if(button.hasAttribute('data-inline-cancel'))void closeEditor(draft);
    });
    if(draft.mediaOptions){
      const slot=document.createElement('div');
      slot.dataset.inlineMedia='';
      writing.after(slot);
      let sharedMedia;
      if(draft.noteTools){
        const words=document.createElement('div');
        words.className='capture-live-words';
        words.setAttribute('role','region');
        words.setAttribute('aria-label',copy('chat.liveTranscript'));
        words.hidden=true;
        slot.after(words);
        const {mediaTools,secondaryMedia,captionTools,onSecondaryRecording}=draft.noteTools;
        sharedMedia={...noteVoiceTools(noteToolsHost,words),deferTranscription:true,
          toolbar:{root:mediaTools,secondaryRoot:secondaryMedia,captionRoot:captionTools,noteTools:true,inline:true,voiceEdits:noteToolsHost.capabilities?.()?.note_voice_edits===true,onSecondaryRecording,icon,
            canCapture:()=>current(draft)&&!saveBlocked(draft)&&draft.mediaOptions.canSave()}};
      }
      draft.media=createCaptureMedia({...draft.mediaOptions,...sharedMedia,attachmentTile,draftKey:key(draft.id)+':media',compact:!sharedMedia,
        onChange:(items,details)=>{
          if(!current(draft))return;
          draft.pasting=details.pendingPaste;
          draft.recording=details.recording;
          draft.pendingPermission=details.pendingPermission;
          const signature=JSON.stringify(items.map(item=>[item.id,item.transcriptionRequested===true,item.transcript?.text]));
          if(!draft.loading&&!draft.saving&&!draft.closing&&signature!==draft.mediaSignature){
            if(signature)draft.error='';
            keep(draft);
          }
          draft.mediaSignature=signature;
          slot.hidden=!items.length&&!details.status&&!details.recording&&!details.pendingPermission;
          refresh(draft);
        }
      });
      if(!sharedMedia){
        const attach=document.createElement('button');
        attach.type='button';attach.dataset.inlineAttach='';
        attach.setAttribute('aria-label',copy('edit.attachFile'));attach.title=copy('edit.attachFile');
        attach.innerHTML=icon('paperclip',18);
        attach.onclick=()=>draft.media.chooseFiles();
        tools.prepend(attach);
      }
      draft.media.mount(slot);
      draft.media.bindInput(writing,{canReceive:()=>!saveBlocked(draft)&&!draft.saving&&draft.mediaOptions.canSave()});
    }
    if(window.ResizeObserver){let width=0;draft.resize=new ResizeObserver(()=>{if(!current(draft)||!host.isConnected)return;const next=writing.getBoundingClientRect().width;if(next!==width){width=next;grow(draft);}});draft.resize.observe(writing);}
    return host;
  }
  async function restore(draft){
    const adapter=storage();if(!adapter){draft.loading=false;return;}
    const attempt=(draft.restoreAttempt||0)+1;draft.restoreAttempt=attempt;draft.loading=true;draft.showRestoring=false;draft.restoreError=false;draft.error='';refresh(draft);
    // Keep the field protected immediately, but avoid a one-frame status
    // line (and a layout change) when the local draft is already available.
    const hint=setTimeout(()=>{
      if(current(draft)&&draft.restoreAttempt===attempt&&draft.loading){
        draft.showRestoring=true;refresh(draft);
      }
    },140);
    try{const [value]=await Promise.all([adapter.read(key(draft.id)),draft.media?.restore({strict:true})]);if(!current(draft)||draft.restoreAttempt!==attempt)return;
      if(value!==null&&value!==undefined){
        if(typeof value.text!=='string'||!Number.isInteger(value.expectedVersion)||value.expectedVersion<(draft.record.canCorrectVoice?0:1))throw new Error(copy('edit.readFailed'));
        draft.text=value.text;
        if(value.textChanged===false)draft.original=value.text;
        draft.expectedVersion=value.expectedVersion;
        draft.savedKey=value.key??null;
        draft.capturePlace=value.capturePlace===undefined?undefined:capturePlaceContext(value.capturePlace);
        draft.noteTools?.placePicker.set(draft.capturePlace===undefined?draft.originalPlace:draft.capturePlace);
        draft.removedImages=new Set(draft.mediaOptions&&Array.isArray(value.removedImages)
          ? value.removedImages.filter(id=>typeof id==='string') : []);
        draft.editor.setValue(value.text,true);draft.dirty=true;
      }
      draft.loading=false;grow(draft);refresh(draft);
      if(draft.anchor&&draft.text===draft.original&&draft.editor.contains(document.activeElement)){
        draft.editor.focusAt(draft.anchor);
      }
      draft.anchor=null;
      if(draft.removedImages.size)onChange();
    }catch(error){if(current(draft)&&draft.restoreAttempt===attempt){draft.loading=false;draft.restoreError=true;draft.error=error.message||copy('edit.restoreFailed');refresh(draft);}}
    finally{clearTimeout(hint);}
  }
  function retire(draft,replace){
    drafts.delete(draft.id);
    openDrafts.delete(draft.id);
    if(focusDraft===draft.id)focusDraft=null;
    // Let the list capture its reading anchor while the editor still occupies
    // its full height. Removing a long edit first can move the next note up a screen.
    try{replace();}
    finally{
      draft.media?.dispose();
      draft.noteTools?.dispose();
      draft.resize?.disconnect();
      draft.editor.dispose();
      draft.host.remove();
    }
  }
  function captureReturnFocus(draft){
    if(!draft.host.contains(document.activeElement))return ()=>{};
    const card=draft.host.closest('[data-record]');
    return ()=>{
      const focused=document.activeElement;
      if(card?.isConnected&&draft.owner===getIdentity()&&(focused===document.body||focused===card)){
        card.focus({preventScroll:true});
      }
    };
  }
  function open(draft){
    if(!multiple)openDrafts.clear();
    openDrafts.add(draft.id);
    focusDraft=draft.id;
    onChange();
  }
  function resume(id){const draft=drafts.get(id);if(draft&&current(draft))open(draft);}
  async function start(record,minimum=0,anchor){
    if(!record||record.remoteDeleted)return;
    let draft=drafts.get(record.id);
    if(!draft||!current(draft)){
      const preview=record.voicePreviewEdited?record.captureVoicePreview:spokenParagraphs(record.captureVoicePreview);
      const initial=record.pendingEdit?savedText(record):readableNoteText(record)||(!record.meta?.transcript&&preview)||'';
      draft={
        id:record.id,owner:getIdentity(),record:structuredClone(record),expectedVersion:record.version,originalPlace:capturePlaceContext(record.meta?.capture_context),original:initial,text:initial,mediaOptions:record.version===0?null:editMedia(),removedImages:new Set(),mediaSignature:'[]',minimum,revision:0,queue:Promise.resolve(),request:0
      }
      ;
      drafts.set(record.id,draft);
      createHost(draft);
      void restore(draft);
    }
    if(draft.text===draft.original)draft.anchor=anchor;
    open(draft);
  }
  async function closeEditor(draft,{onlyUnchanged=false}={}){
    if(!current(draft)||draft.saving||draft.closing||draft.composing||draft.recording||draft.pendingPermission)return;
    const hadUnknownDraft=!!(draft.loading||draft.restoreError);
    const returnFocus=captureReturnFocus(draft);
    draft.closing=true;
    refresh(draft);
    const owner=draft.owner;
    draft.error='';
    try{
      await draft.queue;
      if(!current(draft))return;
      if(!hadUnknownDraft){
        await draft.media?.settle();
        if(!current(draft))return;
        if(onlyUnchanged&&hasEdits(draft)){
          draft.closing=false;
          refresh(draft);
          return save(draft);
        }
        const items=draft.media?.attachments()||[];
        if(items.length)await draft.media.clear({strict:true});
        if(!current(draft))return;
        if(draft.dirty)await storage()?.remove(key(draft.id),{expectedKey:draft.savedKey??null});
      }
      if(!current(draft)||owner!==getIdentity())return;
      retire(draft,()=>{onDiscard(draft.id);onChange();});
      returnFocus();
    }
    catch(error){
      if(current(draft)){
        draft.closing=false;
        draft.error=error.message;
        refresh(draft);
      }
    }
  }
  async function save(draft,rebase=false){
    if(!current(draft)||saveBlocked(draft)||draft.composing)return;
    change(draft,draft.editor.read());
    const record=getRecord(draft.id);
    if(originalUnavailable(record)){
      draft.error=copy('edit.originalUnavailable');
      refresh(draft);
      return;
    }
    if(!hasEdits(draft))return closeEditor(draft,{onlyUnchanged:true});
    if(!hasContent(draft,record))return;
    if(pendingConflict(record)){
      draft.error=copy('edit.noteChanged');
      refresh(draft);
      return;
    }
    if(record.version!==draft.expectedVersion&&!rebase){
      refresh(draft);
      return;
    }
    const version=rebase?record.version:draft.expectedVersion;
    const text=draft.text===draft.original?savedText(record):draft.text;
    const revision=draft.revision,submittedKey=draft.latestKey??draft.savedKey??null,request=++sequence;
    const returnFocus=captureReturnFocus(draft);
    draft.noteTools?.placePicker.close();
    draft.saving=true;
    draft.savingMedia=hasMediaEdits(draft);
    const capturePlace=draft.capturePlace;
    draft.error='';
    draft.request=request;
    refresh(draft);
    try{
      await draft.queue;
      if(!current(draft))return;
      const state=draft.savingMedia||capturePlace!==undefined
        ? await saveWithMedia(draft,record,text,version)
        : await saveRecord(draft.id,{text,expectedVersion:version,...correction(draft,record),...(version===0?{baseline:draft.record.captureVoicePreview??draft.original}:{})});
      if(!current(draft)||draft.request!==request)return;
      if(capturePlace!==undefined){
        draft.originalPlace=capturePlace;
        draft.capturePlace=undefined;
      }
      if(draft.revision===revision&&!draft.composing){
        try{
          await storage()?.remove(key(draft.id),{expectedKey:submittedKey});
        }catch{
          if(current(draft)){
            draft.expectedVersion=state.version;
            draft.original=state.text;
            draft.removedImages.clear();
            draft.error=copy('edit.cleanupUnconfirmed');
            onSaved(state,draft.id);
          }
          return;
        }
        if(!current(draft))return;
      }
      if(draft.revision===revision&&!draft.composing){
        retire(draft,()=>onSaved(state,draft.id));
        returnFocus();
      }else{
        draft.expectedVersion=state.version;
        draft.original=state.text;
        draft.removedImages.clear();
        keep(draft);
        onSaved(state,draft.id);
      }
    }
    catch(error){
      if(current(draft)){
        draft.error=error.message||copy('edit.notConfirmed');
        refresh(draft);
      }
    }
    finally{
      if(current(draft)){
        draft.saving=false;draft.savingMedia=false;
        refresh(draft);
      }
    }
  }
  function removeSavedImage(recordID,assetID){
    const draft=drafts.get(recordID),record=getRecord(recordID);
    if(!draft||!current(draft)||!openDrafts.has(recordID)||!draft.mediaOptions?.canRemoveImages?.()
      ||draft.saving||draft.closing||draft.loading||draft.restoreError||draft.composing||record?.pendingSync)return;
    if(!record?.assets?.some(asset=>asset.id===assetID&&asset.mime_type?.startsWith('image/')))return;
    draft.removedImages.add(assetID);
    draft.error='';
    focusDraft=draft.id;
    keep(draft);
    onChange();
  }
  function beforeRender(){
    const focused=document.activeElement;
    for(const draft of drafts.values()){
      draft.focusTarget=draft.host?.contains(focused)&&!draft.editor.contains(focused)?focused:null;
      draft.editor.beforeRender();
    }
  }
  function attach(root=document){
    for(const id of openDrafts){
      const draft=drafts.get(id);
      if(!draft||!current(draft))continue;
      const slot=root.querySelector('[data-inline-slot="'+CSS.escape(id)+'"]');
      if(slot)slot.replaceWith(draft.host);
      else if(!root.contains(draft.host))continue;
      grow(draft);
      refresh(draft);
      draft.editor.restoreFocus();
      draft.focusTarget?.focus({preventScroll:true});
    }
    const draft=drafts.get(focusDraft);
    if(draft&&current(draft)&&root.contains(draft.host)){
      draft.editor.focusAt(draft.loading?null:draft.anchor);
      if(!draft.loading)draft.anchor=null;
      focusDraft=null;
    }
  }
  function reset(){
    sequence++;
    for(const draft of drafts.values()){
      if(draft.host){
        draft.media?.dispose();draft.noteTools?.dispose();draft.resize?.disconnect();draft.editor.dispose();
        draft.host.remove();
      }
    }
    drafts.clear();
    openDrafts.clear();
    focusDraft=null;
  }
  return {
    start,resume,beforeRender,attach,reset,removeSavedImage,
    relabel(){
      for(const draft of drafts.values()){
        if(!current(draft)||!draft.host)continue;
        const host=draft.host;
        const saveButton=host.querySelector('[data-inline-save]');
        if(saveButton){
          saveButton.title=copy('edit.saveChangesShortcut');
          if(iconSave){
            saveButton.setAttribute('aria-label',copy('ios.saveChanges'));
            saveButton.querySelector('span').textContent=copy('capture.save');
          }
          else saveButton.textContent=copy('ios.saveChanges');
          if(!liveFormatting)saveButton.setAttribute('aria-label',copy('edit.saveEdit'));
        }
        host.querySelector('.inline-edit-footer')?.setAttribute('aria-label',copy('edit.controls'));
        host.querySelector('.inline-edit-tools')?.setAttribute('aria-label',copy('edit.tools'));
        const cancel=host.querySelector('[data-inline-cancel]');
        if(cancel){cancel.setAttribute('aria-label',copy('edit.cancelEditing'));cancel.textContent=copy('ios.cancel');}
        const countNode=host.querySelector('[data-inline-count]');
        if(countNode&&iconSave)countNode.title=copy('capture.characters');
        const retry=host.querySelector('[data-inline-retry]');if(retry)retry.textContent=copy('edit.retryDraft');
        const attach=host.querySelector('[data-inline-attach]');if(attach){attach.setAttribute('aria-label',copy('edit.attachFile'));attach.title=copy('edit.attachFile');}
        const live=host.querySelector('.capture-live-words');if(live)live.setAttribute('aria-label',copy('chat.liveTranscript'));
        const source=host.querySelector('[data-source]');if(source)source.title=draft.canSwitchMode?copy('notes.markdown'):copy('edit.markdownHint');
        updateInterfaceLabels(host,copy);
        draft.conflictSignature=null;
        refresh(draft);
      }
    },
    retained:()=>[...drafts.values()].filter(draft=>current(draft)&&draft.dirty).map(({id,text,expectedVersion})=>({id,text,expectedVersion})),
    visibleAssets:record=>drafts.has(record.id)?remainingAssets(drafts.get(record.id),record):record.assets||[],
    async prepareClose(){
      await Promise.all([...drafts.values()].map(async draft=>{
        await draft.media?.settle();
        await draft.queue;
        if(current(draft)&&draft.media?.attachments().some(item=>!item.durable))throw Error(copy('edit.keepOpen'));
      }));
    },recoveries:()=>[...drafts.values()].filter(draft=>current(draft)&&draft.dirty&&(!getRecord(draft.id)||getRecord(draft.id).remoteDeleted)).map(draft=>({...draft.record,text:draft.text,inlineUnavailable:true})),isEditing:id=>openDrafts.has(id),markup:id=>'<div data-inline-slot="'+escape(id)+'"></div>'
  }
  ;
}
