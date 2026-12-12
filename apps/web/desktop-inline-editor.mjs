import {createCaptureMedia} from './capture-media.mjs';
import {hasSingleLineOrderedListItem} from './workspace-markdown.mjs';

function continueNumberedList(input) {
  const { value, selectionStart: caret, selectionEnd } = input;
  if (input.readOnly || caret !== selectionEnd || (caret < value.length && value[caret] !== '\n')) return false;

  const lineStart = caret === 0 ? 0 : value.lastIndexOf('\n', caret - 1) + 1;
  const match = /^([ \t]*)(\d{1,9})([.)])[ \t]+(.*)$/.exec(value.slice(lineStart, caret));
  if (!match) return false;

  const [, indent, number, marker, content] = match;
  const empty = !content.trim();
  const next = String(Number(number) + 1).padStart(number.length, '0');
  const lines = value.slice(0, lineStart).split('\n');
  if ((!empty && next.length > 9) || !hasSingleLineOrderedListItem(value, lines.length - 1)) return false;

  const from = empty ? lineStart : caret;
  let replacement = '\n' + indent + next + marker + ' ';
  // Markdown needs a blank line before the next paragraph can leave the list.
  if (empty) replacement = lines.at(-2)?.trim() ? '\n' : '';
  input.setSelectionRange(from, caret);
  // Use the same native text insertion as the format toolbar to retain undo.
  if (!document.execCommand(replacement ? 'insertText' : 'delete', false, replacement)) {
    input.setRangeText(replacement, from, caret, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return true;
}

// Unsent human edits remain distinct from the saved original and its versions.
export function createInlineCardEditor({
  getIdentity,getRecord,saveRecord,storage,editMedia=()=>null,onChange,onSaved,onDiscard=()=>{},icon,escape
}
) {
  const drafts=new Map();
  let active=null,sequence=0;
  const current=draft=>draft.owner===getIdentity()&&drafts.get(draft.id)===draft;
  const savedText=record=>record.pendingEdit?.status==='pending'?record.pendingEdit.text:record.text;
  const key=id=>'account-record-edit:'+id;
  const field=draft=>draft.host?.querySelector('textarea');
  const hasMediaEdits=draft=>!!(draft.removedImages.size||draft.media?.attachments().length);
  const remainingAssets=(draft,record)=>(record?.assets||[]).filter(asset=>!draft.removedImages.has(asset.id));
  const hasContent=(draft,record)=>!!(draft.media?.attachments().length||remainingAssets(draft,record).length
    ||(draft.text===draft.original?savedText(record||draft.record):draft.text).trim());
  const canSaveContent=draft=>(draft.text!==draft.original||hasMediaEdits(draft))&&hasContent(draft,getRecord(draft.id));
  function canCloseUnchanged(draft){
    if(draft.loading||draft.restoreError||draft.pasting||draft.text!==draft.original||hasMediaEdits(draft))return false;
    const record=getRecord(draft.id);
    return !!record&&!record.inlineUnavailable&&!record.remoteDeleted&&!record.pendingEdit
      &&record.version===draft.expectedVersion&&record.text===draft.text;
  }
  async function saveWithMedia(draft,record,text,version) {
    const {request,getIdentity:mediaIdentity,canSave,canRemoveImages}=draft.mediaOptions;
    if(draft.removedImages.size&&!canRemoveImages?.())throw Error('Removing saved images is unavailable on this service. Your draft is kept.');
    if(draft.media.attachments().length&&!canSave())throw Error('Adding attachments to an existing note is unavailable on this service. Your draft is kept.');
    const identity=mediaIdentity();
    await draft.media.settle();
    const items=draft.media.attachments();
    const append_asset_ids=[];
    for(const item of items){
      if(!current(draft))throw Error('The account changed. Reopen this edit.');
      const asset=item.asset||await draft.media.upload(item.id);
      if(!asset?.id)throw Error('An attachment could not be uploaded. Your edit is kept. Try saving again.');
      if(!append_asset_ids.includes(asset.id))append_asset_ids.push(asset.id);
    }
    if(!current(draft))throw Error('The account changed. Reopen this edit.');
    const remove_image_asset_ids=(record.assets||[])
      .filter(asset=>draft.removedImages.has(asset.id)&&!append_asset_ids.includes(asset.id))
      .map(asset=>asset.id);
    const body={expected_version:version,
      ...(append_asset_ids.length?{append_asset_ids}:{}),
      ...(remove_image_asset_ids.length?{remove_image_asset_ids}:{}),
      ...(text!==record.text?{text}:{})};
    if(Object.keys(body).length===1)return record;
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([draft.id,body])));
    const idempotencyKey=Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
    if(!current(draft))throw Error('The account changed. Reopen this edit.');
    const {record:saved}=await request('/records/'+encodeURIComponent(draft.id),{method:'PATCH',body,idempotencyKey,identity});
    const savedIds=new Set(saved?.assets?.map(asset=>asset.id));
    if(saved?.id!==draft.id||saved.version!==version+1||saved.text!==text||!Array.isArray(saved.assets)
      ||append_asset_ids.some(id=>!savedIds.has(id))||remove_image_asset_ids.some(id=>savedIds.has(id)))throw Error('The saved attachments could not be confirmed. Your edit is kept.');
    if(current(draft)&&items.length)await draft.media.clear({strict:true});
    return saved;
  }

  function grow(draft){
    const node=field(draft);
    if(!node?.isConnected)return;
    const ports=[...draft.host.closest('.records-pane')?.querySelectorAll('.record-scroll')||[],draft.host.closest('.records-pane')].filter(Boolean).map(node=>[node,node.scrollTop]);
    node.style.height='0px';
    node.style.height=Math.max(draft.minimum||0,node.scrollHeight,54)+'px';
    node.scrollTop=0;
    for(const [port,top]of ports)port.scrollTop=top;
  }
  function refresh(draft){
    if(!current(draft)||!draft.host)return;
    const record=getRecord(draft.id),changed=record&&record.version!==draft.expectedVersion;
    draft.host.querySelector('[data-inline-save]').disabled=draft.saving||draft.closing||draft.loading||draft.restoreError||draft.composing||draft.pasting||!canSaveContent(draft)||!!changed||!!record?.pendingEdit||!record||record.remoteDeleted;
    draft.host.querySelector('[data-inline-cancel]').disabled=draft.saving||draft.closing||draft.composing;
    field(draft).readOnly=!!(draft.closing||draft.loading||draft.restoreError||draft.savingMedia);
    const mediaSlot=draft.host.querySelector('[data-inline-media]');
    if(mediaSlot){
      mediaSlot.inert=!!(draft.saving||draft.closing||draft.loading||draft.restoreError);
      draft.host.querySelector('[data-inline-attach]').disabled=mediaSlot.inert||draft.composing;
    }
    for(const button of draft.host.querySelectorAll('[data-inline-format]'))button.disabled=!!(draft.closing||draft.loading||draft.restoreError||draft.composing||draft.savingMedia);
    draft.host.querySelector('[data-inline-count]').textContent=String([...draft.text].length);
    const status=draft.host.querySelector('[data-inline-status]');
    const emptyAfterRemoval=draft.removedImages.size&&!hasContent(draft,record);
    for(const button of draft.host.parentElement?.querySelectorAll('[data-remove-saved-image]')||[]){
      button.disabled=!!(draft.saving||draft.closing||draft.loading||draft.restoreError);
    }
    status.textContent=draft.loading?'Restoring edit…':draft.error||(draft.pasting?'Reading pasted image…':'')||(!record||record.remoteDeleted?'This original is unavailable. Your edit is kept.':draft.saving?'Saving…':emptyAfterRemoval?'Add text or an attachment before saving.':'');
    const conflict=draft.host.querySelector('[data-inline-conflict]');
    const signature=changed?JSON.stringify([record.version,record.text]):'';
    const html=changed?'<p>This note changed. Your edit is kept.</p><details><summary>View current version '+record.version+'</summary><div class="inline-latest">'+escape(record.text)+'</div></details><button type="button" data-inline-rebase>Save my edit as a new version</button>':'';
    if(draft.conflictSignature!==signature){draft.conflictSignature=signature;conflict.innerHTML=html;}
    const retry=draft.host.querySelector('[data-inline-retry]');retry.hidden=!draft.restoreError;
    const rebase=draft.host.querySelector('[data-inline-rebase]');if(rebase)rebase.disabled=!!(draft.loading||draft.restoreError||draft.saving||draft.composing||draft.closing||draft.pasting||!canSaveContent(draft)||record?.pendingEdit);
  }
  function keep(draft){
    if(!current(draft))return;
    draft.dirty=true;
    const snapshot={
      text:draft.text,textChanged:draft.text!==draft.original,expectedVersion:draft.expectedVersion,key:crypto.randomUUID(),
      ...(draft.removedImages.size?{removedImages:[...draft.removedImages]}:{})
    }
    ;
    draft.latestKey=snapshot.key;
    draft.queue=draft.queue.catch(()=>{
    }
    ).then(async()=>{
      if(current(draft)){await storage()?.save(key(draft.id),snapshot);if(current(draft))draft.savedKey=snapshot.key;}
    }
    ).catch(error=>{
      if(current(draft)){
        draft.error=error.message||'This draft could not be kept. Keep the editor open.';
        refresh(draft);
      }
    }
    );
  }
  function change(draft){
    if(!current(draft)||draft.loading||draft.restoreError||draft.closing)return;
    draft.text=field(draft).value;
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
    host.innerHTML='<textarea aria-label="Edit note" spellcheck="true"></textarea><div class="inline-edit-footer"><div class="inline-edit-tools" role="toolbar" aria-label="Edit note tools"><button type="button" data-inline-format="tag" aria-label="Add a tag">'+icon('hash',18)+'</button><button type="button" data-inline-format="bold" aria-label="Bold">'+icon('type',18)+'</button><button type="button" data-inline-format="list" aria-label="Add a list">'+icon('records',18)+'</button><button type="button" data-inline-format="code" aria-label="Code">'+icon('code',18)+'</button></div><span data-inline-count aria-hidden="true"></span><button type="button" data-inline-cancel aria-label="Cancel editing">Cancel</button><button type="button" data-inline-save aria-label="Save edit" title="Save edit (⌘ Return)">'+icon('save',18)+'</button></div><p data-inline-status role="status"></p><button type="button" data-inline-retry hidden>Retry draft</button><div data-inline-conflict></div>';
    const input=host.querySelector('textarea');
    input.value=draft.text;
    input.addEventListener('input',()=>change(draft));
    input.addEventListener('compositionstart',()=>draft.composing=true);
    let compositionEndedAt=-Infinity;
    input.addEventListener('compositionend',event=>{
      draft.composing=false;
      compositionEndedAt=event.timeStamp;
      change(draft);
    }
    );
    input.addEventListener('keydown',event=>{
      if(event.isComposing||draft.composing||event.keyCode===229)return;
      if(event.key==='Enter'){
        const saveShortcut=event.metaKey||event.ctrlKey;
        // Safari can dispatch the IME confirmation Enter just after compositionend.
        const sinceComposition=event.timeStamp-compositionEndedAt;
        const recentlyComposed=sinceComposition>=0&&sinceComposition<50;
        const plainReturn=!saveShortcut&&!event.shiftKey&&!event.altKey&&!recentlyComposed;
        if(plainReturn&&continueNumberedList(input)){
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const closeUnchanged=plainReturn&&canCloseUnchanged(draft);
        if(!saveShortcut&&!closeUnchanged)return;
        event.preventDefault();
        event.stopPropagation();
        if(closeUnchanged)void cancel(draft);
        else void save(draft);
      }
      else if(event.key==='Escape'){
        event.preventDefault();
        event.stopPropagation();
        void cancel(draft);
      }
    }
    );
    host.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button)return;
      if(button.hasAttribute('data-inline-retry'))void restore(draft);
      if(button.hasAttribute('data-inline-save'))void save(draft);
      if(button.hasAttribute('data-inline-rebase'))void save(draft,true);
      if(button.hasAttribute('data-inline-cancel'))void cancel(draft);
      if(button.dataset.inlineFormat){
        if(draft.loading||draft.restoreError||draft.closing||draft.composing)return;
        const kind=button.dataset.inlineFormat,from=input.selectionStart,to=input.selectionEnd,selected=input.value.slice(from,to),value=kind==='tag'?'#':kind==='bold'?'**'+selected+'**':kind==='list'?'- '+selected:'`'+selected+'`';
        input.focus({
          preventScroll:true
        }
        );
        input.setSelectionRange(from,to);
        if(!document.execCommand('insertText',false,value)){
          input.setRangeText(value,from,to,'end');
          change(draft);
        }
      }
    }
    );
    draft.host=host;
    if(draft.mediaOptions){
      const slot=document.createElement('div');
      slot.dataset.inlineMedia='';
      input.after(slot);
      draft.media=createCaptureMedia({...draft.mediaOptions,draftKey:key(draft.id)+':media',compact:true,
        onChange:(items,details)=>{
          if(!current(draft))return;
          draft.pasting=details.pendingPaste;
          const signature=items.map(item=>item.id).join(',');
          if(!draft.loading&&!draft.saving&&!draft.closing&&signature!==draft.mediaSignature){
            if(signature)draft.error='';
            keep(draft);
          }
          draft.mediaSignature=signature;
          slot.hidden=!items.length;
          refresh(draft);
        },
        onError:error=>{if(current(draft)){draft.error=error.message;refresh(draft);}}
      });
      const attach=document.createElement('button');
      attach.type='button';attach.dataset.inlineAttach='';
      attach.setAttribute('aria-label','Attach a file');attach.title='Attach a file';
      attach.innerHTML=icon('paperclip',18);
      attach.onclick=()=>draft.media.chooseFiles();
      host.querySelector('.inline-edit-tools').append(attach);
      draft.media.mount(slot);
      draft.media.bindInput(input,{canReceive:()=>!draft.loading&&!draft.restoreError&&!draft.closing&&!draft.saving});
    }
    if(window.ResizeObserver){let width=0;draft.resize=new ResizeObserver(()=>{if(!current(draft)||!host.isConnected)return;const next=input.getBoundingClientRect().width;if(next!==width){width=next;grow(draft);}});draft.resize.observe(input);}
    return host;
  }
  async function restore(draft){
    const adapter=storage();if(!adapter){draft.loading=false;return;}
    const attempt=(draft.restoreAttempt||0)+1;draft.restoreAttempt=attempt;draft.loading=true;draft.restoreError=false;draft.error='';refresh(draft);
    try{const [value]=await Promise.all([adapter.read(key(draft.id)),draft.media?.restore({strict:true})]);if(!current(draft)||draft.restoreAttempt!==attempt)return;
      if(value!==null&&value!==undefined){
        if(typeof value.text!=='string'||!Number.isInteger(value.expectedVersion)||value.expectedVersion<1)throw new Error('This edit draft could not be read. Retry before writing.');
        draft.text=value.text;
        if(value.textChanged===false)draft.original=value.text;
        draft.expectedVersion=value.expectedVersion;
        draft.savedKey=value.key??null;
        draft.removedImages=new Set(draft.mediaOptions&&Array.isArray(value.removedImages)
          ? value.removedImages.filter(id=>typeof id==='string') : []);
        field(draft).value=value.text;draft.dirty=true;
      }
      draft.loading=false;grow(draft);refresh(draft);
      if(draft.removedImages.size)onChange();
    }catch(error){if(current(draft)&&draft.restoreAttempt===attempt){draft.loading=false;draft.restoreError=true;draft.error=error.message||'This edit draft could not be restored. Retry before writing.';refresh(draft);}}
  }
  function retire(draft){draft.media?.dispose();draft.resize?.disconnect();draft.host.remove();drafts.delete(draft.id);if(active===draft.id)active=null;}
  function resume(id){const draft=drafts.get(id);if(draft&&current(draft)){active=id;draft.focus=true;onChange();}}
  async function start(record,minimum=0){
    if(!record||record.remoteDeleted)return;
    let draft=drafts.get(record.id);
    if(!draft||!current(draft)){
      draft={
        id:record.id,owner:getIdentity(),record:structuredClone(record),expectedVersion:record.version,original:savedText(record),text:savedText(record),mediaOptions:editMedia(),removedImages:new Set(),mediaSignature:'',minimum,revision:0,queue:Promise.resolve(),request:0
      }
      ;
      drafts.set(record.id,draft);
      createHost(draft);
      void restore(draft);
    }
    active=record.id;
    draft.focus=true;
    onChange();
  }
  async function cancel(draft){
    if(!current(draft)||draft.saving||draft.closing||draft.composing)return;
    const hadUnknownDraft=!!(draft.loading||draft.restoreError);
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
        const items=draft.media?.attachments()||[];
        if(items.length)await draft.media.clear({strict:true});
        if(!current(draft))return;
        await storage()?.remove(key(draft.id),{expectedKey:draft.savedKey??null});
      }
      if(!current(draft)||owner!==getIdentity())return;
      retire(draft);
      onDiscard(draft.id);
      onChange();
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
    if(!current(draft)||draft.saving||draft.closing||draft.loading||draft.restoreError||draft.composing||draft.pasting||!canSaveContent(draft))return;
    const record=getRecord(draft.id);
    if(!record||record.remoteDeleted){
      draft.error='This original is unavailable. Your edit is kept.';
      refresh(draft);
      return;
    }
    if(record.pendingEdit){
      draft.error='This note is still syncing. Your edit is kept.';
      refresh(draft);
      return;
    }
    if(record.version!==draft.expectedVersion&&!rebase){
      refresh(draft);
      return;
    }
    const version=rebase?record.version:draft.expectedVersion;
    const attachmentOnly=hasMediaEdits(draft)&&draft.text===draft.original;
    const text=attachmentOnly?savedText(record):draft.text;
    const revision=draft.revision,submittedKey=draft.latestKey??draft.savedKey??null,request=++sequence;
    draft.saving=true;
    draft.savingMedia=hasMediaEdits(draft);
    draft.error='';
    draft.request=request;
    refresh(draft);
    try{
      await draft.queue;
      if(!current(draft))return;
      const state=draft.savingMedia
        ? await saveWithMedia(draft,record,text,version)
        : await saveRecord(draft.id,{text,expectedVersion:version});
      if(!current(draft)||draft.request!==request)return;
      if(draft.revision===revision&&!draft.composing){
        try{
          await storage()?.remove(key(draft.id),{expectedKey:submittedKey});
        }catch{
          if(current(draft)){
            draft.expectedVersion=state.version;
            draft.original=state.text;
            draft.removedImages.clear();
            draft.error='Saved. Draft cleanup could not be confirmed.';
            onSaved(state,draft.id);
          }
          return;
        }
        if(!current(draft))return;
      }
      if(draft.revision===revision&&!draft.composing){
        retire(draft);
      }else{
        draft.expectedVersion=state.version;
        draft.original=state.text;
        draft.removedImages.clear();
        keep(draft);
      }
      onSaved(state,draft.id);
    }
    catch(error){
      if(current(draft)){
        draft.error=error.message||'The edit was not confirmed. Your text is kept.';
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
    if(!draft||!current(draft)||active!==recordID||!draft.mediaOptions?.canRemoveImages?.()
      ||draft.saving||draft.closing||draft.loading||draft.restoreError||draft.composing||record?.pendingSync)return;
    if(!record?.assets?.some(asset=>asset.id===assetID&&asset.mime_type?.startsWith('image/')))return;
    draft.removedImages.add(assetID);
    draft.error='';
    draft.focus=true;
    keep(draft);
    onChange();
  }
  function beforeRender(){
    for(const draft of drafts.values()){
      const input=field(draft);
      draft.focusTarget=draft.host?.contains(document.activeElement)?document.activeElement:null;
      if(input&&input===document.activeElement)draft.selection={
        start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection
      }
      ;
      else draft.selection=null;
    }
  }
  function attach(){
    if(!active)return;
    const draft=drafts.get(active);
    if(!draft||!current(draft))return;
    const slot=[...document.querySelectorAll('[data-inline-slot]')].find(node=>node.dataset.inlineSlot===active);
    if(slot)slot.replaceWith(draft.host);
    else if(!draft.host.isConnected)return;
    grow(draft);
    refresh(draft);
    const input=field(draft);
    if(draft.focusTarget&&draft.focusTarget!==input){
      draft.focusTarget.focus({
        preventScroll:true
      }
      );
    }
    if(draft.selection||draft.focus){
      input.focus({
        preventScroll:true
      }
      );
      if(draft.selection)input.setSelectionRange(draft.selection.start,draft.selection.end,draft.selection.direction);
      draft.focus=false;
    }
  }
  function reset(){
    sequence++;
    for(const draft of drafts.values()){
      if(draft.host){
        draft.media?.dispose();draft.resize?.disconnect();field(draft).value='';
        draft.host.remove();
      }
    }
    drafts.clear();
    active=null;
  }
  return {
    start,resume,beforeRender,attach,reset,removeSavedImage,
    retained:()=>[...drafts.values()].filter(draft=>current(draft)&&draft.dirty).map(({id,text,expectedVersion})=>({id,text,expectedVersion})),
    visibleAssets:record=>drafts.has(record.id)?remainingAssets(drafts.get(record.id),record):record.assets||[],
    async prepareClose(){
      await Promise.all([...drafts.values()].map(async draft=>{
        await draft.media?.settle();
        await draft.queue;
        if(current(draft)&&draft.media?.attachments().some(item=>!item.durable))throw Error('An attachment is still being kept. Keep the editor open.');
      }));
    },recoveries:()=>[...drafts.values()].filter(draft=>current(draft)&&draft.dirty&&(!getRecord(draft.id)||getRecord(draft.id).remoteDeleted)).map(draft=>({...draft.record,text:draft.text,inlineUnavailable:true})),isEditing:id=>active===id,markup:id=>'<div data-inline-slot="'+escape(id)+'"></div>'
  }
  ;
}
