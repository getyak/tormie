// Unsent human edits remain distinct from the saved original and its versions.
export function createInlineCardEditor({
  getIdentity,getRecord,saveRecord,storage,onChange,onSaved,icon,escape
}
) {
  const drafts=new Map();
  let active=null,sequence=0;
  const current=draft=>draft.owner===getIdentity()&&drafts.get(draft.id)===draft;
  const savedText=record=>record.pendingEdit?.status==='pending'?record.pendingEdit.text:record.text;
  const key=id=>'account-record-edit:'+id;
  const field=draft=>draft.host?.querySelector('textarea');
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
    draft.host.querySelector('[data-inline-save]').disabled=draft.saving||draft.closing||!draft.text.trim()||draft.text===draft.original||!!changed||!!record?.pendingEdit||!record||record.remoteDeleted;
    draft.host.querySelector('[data-inline-cancel]').disabled=draft.saving||draft.closing;
    field(draft).readOnly=!!draft.closing;
    draft.host.querySelector('[data-inline-count]').textContent=String([...draft.text].length);
    const status=draft.host.querySelector('[data-inline-status]');
    status.textContent=draft.error||(!record||record.remoteDeleted?'This original is unavailable. Your edit is kept.':draft.saving?'Saving…':'');
    const conflict=draft.host.querySelector('[data-inline-conflict]');
    const html=changed?'<p>This note changed. Your edit is kept.</p><details><summary>View current version '+record.version+'</summary><div class="inline-latest">'+escape(record.text)+'</div></details><button type="button" data-inline-rebase>Save my edit as a new version</button>':'';
    if(conflict.innerHTML!==html)conflict.innerHTML=html;
  }
  function keep(draft){
    if(!current(draft))return;
    draft.dirty=true;
    const snapshot={
      text:draft.text,expectedVersion:draft.expectedVersion,key:crypto.randomUUID()
    }
    ;
    draft.queue=draft.queue.catch(()=>{
    }
    ).then(async()=>{
      if(current(draft))await storage()?.save(key(draft.id),snapshot);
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
    if(!current(draft))return;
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
    host.innerHTML='<textarea aria-label="Edit note" spellcheck="true"></textarea><div class="inline-edit-footer"><div class="inline-edit-tools" role="toolbar" aria-label="Edit note tools"><button type="button" data-inline-format="tag" aria-label="Add a tag">'+icon('hash',18)+'</button><button type="button" data-inline-format="bold" aria-label="Bold">'+icon('type',18)+'</button><button type="button" data-inline-format="list" aria-label="Add a list">'+icon('records',18)+'</button><button type="button" data-inline-format="code" aria-label="Code">'+icon('code',18)+'</button></div><span data-inline-count aria-hidden="true"></span><button type="button" data-inline-cancel aria-label="Cancel editing">Cancel</button><button type="button" data-inline-save aria-label="Save edit" title="Save edit (⌘ Return)">'+icon('save',18)+'</button></div><p data-inline-status role="status"></p><div data-inline-conflict></div>';
    const input=host.querySelector('textarea');
    input.value=draft.text;
    input.addEventListener('input',()=>change(draft));
    input.addEventListener('compositionstart',()=>draft.composing=true);
    input.addEventListener('compositionend',()=>{
      draft.composing=false;
      change(draft);
    }
    );
    input.addEventListener('keydown',event=>{
      if(event.isComposing||draft.composing||event.keyCode===229)return;
      if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){
        event.preventDefault();
        event.stopPropagation();
        void save(draft);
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
      if(button.hasAttribute('data-inline-save'))void save(draft);
      if(button.hasAttribute('data-inline-rebase'))void save(draft,true);
      if(button.hasAttribute('data-inline-cancel'))void cancel(draft);
      if(button.dataset.inlineFormat){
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
    return host;
  }
  async function start(record,minimum=0){
    if(!record||record.remoteDeleted)return;
    let draft=drafts.get(record.id);
    if(!draft||!current(draft)){
      draft={
        id:record.id,owner:getIdentity(),record:structuredClone(record),expectedVersion:record.version,original:savedText(record),text:savedText(record),minimum,revision:0,queue:Promise.resolve(),request:0
      }
      ;
      drafts.set(record.id,draft);
      createHost(draft);
      const revision=draft.revision;
      const adapter=storage();
      if(adapter)Promise.resolve(adapter.read(key(record.id))).then(value=>{
        if(!current(draft)||draft.revision!==revision||!value||typeof value.text!=='string'||!Number.isInteger(value.expectedVersion))return;
        draft.text=value.text;
        draft.expectedVersion=value.expectedVersion;
        field(draft).value=value.text;
        draft.dirty=true;
        grow(draft);
        refresh(draft);
      }
      ).catch(error=>{
        if(current(draft)){
          draft.error=error.message;
          refresh(draft);
        }
      }
      );
    }
    active=record.id;
    draft.focus=true;
    onChange();
  }
  async function cancel(draft){
    if(!current(draft)||draft.saving||draft.closing||draft.composing)return;
    draft.closing=true;
    refresh(draft);
    const owner=draft.owner;
    draft.error='';
    try{
      await draft.queue;
      if(!current(draft))return;
      await storage()?.remove(key(draft.id));
      if(!current(draft)||owner!==getIdentity())return;
      drafts.delete(draft.id);
      draft.host.remove();
      if(active===draft.id)active=null;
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
    if(!current(draft)||draft.saving||draft.closing||draft.composing||!draft.text.trim())return;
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
    const version=rebase?record.version:draft.expectedVersion,text=draft.text,revision=draft.revision,request=++sequence;
    draft.saving=true;
    draft.error='';
    draft.request=request;
    refresh(draft);
    try{
      await draft.queue;
      if(!current(draft))return;
      const state=await saveRecord(draft.id,{
        text,expectedVersion:version
      }
      );
      if(!current(draft)||draft.request!==request)return;
      if(draft.revision===revision){
        await storage()?.remove(key(draft.id));
        if(!current(draft))return;
        if(draft.revision===revision){
          drafts.delete(draft.id);
          draft.host.remove();
          if(active===draft.id)active=null;
        }
        else{
          draft.original=text;
          keep(draft);
        }
      }
      else{
        draft.original=text;
        keep(draft);
      }
      onSaved(state);
    }
    catch(error){
      if(current(draft)){
        draft.error=error.message||'The edit was not confirmed. Your text is kept.';
        refresh(draft);
      }
    }
    finally{
      if(current(draft)){
        draft.saving=false;
        refresh(draft);
      }
    }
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
    if(!slot)return;
    slot.replaceWith(draft.host);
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
        field(draft).value='';
        draft.host.remove();
      }
    }
    drafts.clear();
    active=null;
  }
  return {
    start,beforeRender,attach,reset,orphan:()=>{
      const draft=drafts.get(active);
      return draft&&current(draft)&&!getRecord(active)?{
        ...draft.record,inlineUnavailable:true
      }
      :null;
    }
    ,isEditing:id=>active===id,markup:id=>'<div data-inline-slot="'+escape(id)+'"></div>'
  }
  ;
}
