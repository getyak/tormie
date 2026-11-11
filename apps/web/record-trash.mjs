// Shared saved-note deletion, exact-cycle Undo and Trash presentation.
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const stamp=value=>typeof value==='string'?value:JSON.stringify(value);
export const DELETE_NOTICE='Deleted. Recover from Trash within 7 days.';
export const UNDO_DURATION_MS=6000;
export function createRecordTrash({request,getOwner,onDeleted=()=>{},onRestored=()=>{},onDeleteConflict=()=>{},onError=()=>{},document:doc=globalThis.document,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  let disposed=false,dialog=null,owner=null,revision=0,loading=false,items=[],cursor=null,error='',monitor=null,opener=null;
  const deletions=new Map(),restores=new Map(),notices=new Set();
  const identity=()=>stamp(getOwner()),current=expected=>!disposed&&expected===identity();
  if(!doc.querySelector('[data-record-trash-styles]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./record-trash.css',import.meta.url).href;link.dataset.recordTrashStyles='';doc.head.append(link);}
  const ensure=expected=>{if(!current(expected))throw new Error('The account changed. Reopen your workspace.');};
  function removeNotice(notice){clearTimer(notice.timer);notice.node.remove();notices.delete(notice);}
  function reset(){revision++;loading=false;close();for(const notice of notices)removeNotice(notice);deletions.clear();restores.clear();items=[];cursor=null;error='';}
  function report(failure,expected){if(current(expected))onError(failure);}
  async function restore(item,{expected=identity()}={}) {
    ensure(expected);
    const key=expected+'/'+item.id+'/'+item.deleted_at;
    let intent=restores.get(key);if(!intent){intent={key:crypto.randomUUID()};restores.set(key,intent);}
    if(intent.pending)return intent.pending;
    intent.pending=(async()=>{
      const result=await request('/records/'+encodeURIComponent(item.id)+'/restore',{method:'POST',body:{expected_deleted_at:item.deleted_at},idempotencyKey:intent.key});ensure(expected);
      if(result?.restored!==true||result.record?.id!==item.id||!Number.isSafeInteger(result.record?.version))throw new Error('Restoration is not confirmed. Retry this Restore action.');
      revision++;loading=false;
      await onRestored(result.record,result);ensure(expected);
      items=items.filter(record=>record.id!==item.id||record.deleted_at!==item.deleted_at);
      for(const notice of notices)if(notice.owner===expected&&notice.item.id===item.id&&notice.item.deleted_at===item.deleted_at)removeNotice(notice);
      if(dialog)render();return result;
    })().finally(()=>{intent.pending=null;});
    return intent.pending;
  }
  function deletedNotice(item,expected){
    const node=doc.createElement('div');node.className='record-trash-notice';node.setAttribute('role','status');node.setAttribute('aria-live','polite');
    const text=doc.createElement('span');text.textContent=DELETE_NOTICE;
    const undo=doc.createElement('button');undo.type='button';undo.textContent='Undo';undo.setAttribute('aria-label','Undo deletion');
    node.append(text,undo);let stack=doc.querySelector('.record-trash-notices');if(!stack){stack=doc.createElement('div');stack.className='record-trash-notices';doc.body.append(stack);}stack.append(node);
    const notice={node,item,owner:expected,timer:null};notices.add(notice);
    notice.timer=setTimer(()=>removeNotice(notice),UNDO_DURATION_MS);
    undo.addEventListener('click',async()=>{if(!current(expected))return removeNotice(notice);if(undo.disabled)return;undo.disabled=true;undo.textContent='Restoring…';try{await restore(item,{expected});}catch(failure){if(current(expected)&&node.isConnected){text.textContent='Restore is not confirmed. Try again or open Trash.';undo.disabled=false;undo.textContent='Retry Undo';}report(failure,expected);}});
  }
  async function remove(record){
    const expected=identity();ensure(expected);
    const id=record.id||record.record_id,version=record.pendingDeletion?.expectedVersion||record.version;
    const key=expected+'/'+id+'/'+version;
    let intent=deletions.get(key);if(!intent){intent={key:record.pendingDeletion?.receipt||crypto.randomUUID()};deletions.set(key,intent);}
    if(intent.pending)return intent.pending;
    intent.pending=(async()=>{
      const result=await request('/records/'+encodeURIComponent(id),{method:'DELETE',body:{expected_version:version},idempotencyKey:intent.key});ensure(expected);
        if(result?.deleted!==true||result.record_id!==id||result.version!==version||!Number.isFinite(Date.parse(result.deleted_at))||!Number.isFinite(Date.parse(result.expires_at)))throw new Error('Deletion is not confirmed. Retry Delete to check the same request.');
        await onDeleted(id,result);ensure(expected);deletions.delete(key);
        const item={id,deleted_at:result.deleted_at,expires_at:result.expires_at};deletedNotice(item,expected);
        if(dialog)void load();return result;
    })().catch(async failure=>{if(current(expected)&&failure.code==='stale_deletion'){deletions.delete(key);await onDeleteConflict(id,failure);ensure(expected);}throw failure;}).finally(()=>{intent.pending=null;});
    return intent.pending;
  }
  function render(){
    if(!dialog||!current(owner))return;
    const body=dialog.querySelector('[data-trash-body]'),focused=doc.activeElement;
    const focusedCycle=focused?.matches('[data-restore]')?{id:focused.dataset.restoreId,deleted_at:focused.dataset.restoreCycle}:null;
    const scroll=dialog.scrollTop;
    body.innerHTML=(error?'<p role="alert" class="record-trash-error">'+escape(error)+'</p>':'')+(loading&&!items.length?'<p role="status">Loading Trash…</p>':!items.length&&!error?'<p class="record-trash-empty">Trash is empty.</p>':'')+items.map((item,index)=>'<article class="record-trash-item"><p class="record-trash-original">'+escape(item.text||'Original media note')+'</p><div class="record-trash-meta"><span>Expires '+escape(new Date(item.expires_at).toLocaleString())+'</span><button type="button" data-restore="'+index+'" data-restore-id="'+escape(item.id)+'" data-restore-cycle="'+escape(item.deleted_at)+'">Restore</button></div></article>').join('')+(cursor?'<button type="button" data-trash-more '+(loading?'disabled':'')+'>'+(loading?'Loading…':'More deleted notes')+'</button>':'');
    dialog.querySelector('[data-trash-refresh]').disabled=loading;
    for(const button of body.querySelectorAll('[data-restore]'))button.addEventListener('click',async()=>{const item=items.find(item=>item.id===button.dataset.restoreId&&item.deleted_at===button.dataset.restoreCycle),expected=owner;if(!item)return;button.disabled=true;button.textContent='Restoring…';try{await restore(item,{expected});}catch(failure){if(current(expected)&&dialog){error=failure.message;render();void load(false,true);}}});
    body.querySelector('[data-trash-more]')?.addEventListener('click',()=>void load(true));
    if(focusedCycle){const index=items.findIndex(item=>item.id===focusedCycle.id&&item.deleted_at===focusedCycle.deleted_at);(body.querySelector('[data-restore="'+index+'"]')||dialog.querySelector('[data-trash-refresh]')).focus({preventScroll:true});}
    dialog.scrollTop=scroll;
  }
  async function load(more=false,keepError=false){
    if(!dialog||!current(owner))return;const expected=owner,token=++revision,next=more?cursor:null;loading=true;if(!keepError)error='';render();
    try{
      const result=await request('/records/trash?limit=60'+(next?'&cursor='+encodeURIComponent(next):''));
      if(!current(expected)||token!==revision||!dialog)return;
      if(!Array.isArray(result.records)||result.records.some(item=>typeof item.id!=='string'||!Number.isFinite(Date.parse(item.deleted_at))||!Number.isFinite(Date.parse(item.expires_at))))throw new Error('Trash could not be read. Refresh to try again.');
      items=more?[...items,...result.records.filter(item=>!items.some(old=>old.id===item.id&&old.deleted_at===item.deleted_at))]:result.records;cursor=result.next_cursor||null;
    }catch(failure){if(current(expected)&&token===revision)error=failure.message;}
    finally{if(current(expected)&&token===revision){loading=false;render();}}
  }
  function close(){revision++;clearInterval(monitor);monitor=null;const previous=dialog;dialog=null;previous?.remove();items=[];cursor=null;loading=false;if(previous&&current(owner)&&opener?.isConnected)opener.focus({preventScroll:true});owner=null;}
  async function open(){
    const expected=identity();ensure(expected);if(dialog){if(owner===expected)return load();close();}
    owner=expected;opener=doc.activeElement;items=[];error='';
    dialog=doc.createElement('dialog');dialog.className='record-trash-dialog';dialog.setAttribute('aria-labelledby','record-trash-title');
    dialog.innerHTML='<header><div><h1 id="record-trash-title">Trash</h1><p>Deleted notes can be restored for 7 days.</p></div><button type="button" data-trash-close aria-label="Close Trash">Close</button></header><div class="record-trash-toolbar"><button type="button" data-trash-refresh>Refresh</button></div><section data-trash-body aria-label="Deleted notes"></section>';
    dialog.querySelector('[data-trash-close]').onclick=close;dialog.querySelector('[data-trash-refresh]').onclick=()=>void load();dialog.addEventListener('cancel',event=>{event.preventDefault();close();});doc.body.append(dialog);dialog.showModal();
    monitor=setInterval(()=>{if(!current(expected)){reset();return;}if(!doc.hidden&&!loading&&!cursor&&items.length<=60&&!dialog?.querySelector('[data-restore]:disabled'))void load();},15000);
    await load();
  }
  // Revoking ownership removes actions promptly even with no further network event.
  const identityMonitor=setInterval(()=>{for(const notice of notices)if(!current(notice.owner))removeNotice(notice);if(dialog&&!current(owner))reset();},100);
  return {remove,restore,open,close,refresh:()=>load(),reset,dispose(){if(disposed)return;reset();disposed=true;clearInterval(identityMonitor);}};
}
