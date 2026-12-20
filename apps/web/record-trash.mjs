// Shared saved-note deletion, exact-cycle Undo and Trash presentation.
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const stamp=value=>typeof value==='string'?value:JSON.stringify(value);
const mediaTypes=item=>{
  const assets=item.assets||[],types=assets.map(asset=>String(asset?.mime_type||asset?.mimeType||''));
  if(!assets.length)return ['text'];
  return [...new Set(types.map(type=>type.startsWith('audio/')?'voice':type.startsWith('video/')?'video':type.startsWith('image/')?'photos':'files'))];
};
const mediaType=item=>mediaTypes(item)[0];
const searchText=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase();
const glyph=(name)=>'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+({search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',refresh:'<path d="M20 7v5h-5M19 12a7 7 0 1 0-1.5 5"/>',trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',restore:'<path d="M3 11a9 9 0 1 1 2.4 6.3M3 4v7h7"/>',chevron:'<path d="m6 9 6 6 6-6"/>'}[name]||'')+'</svg>';
export const DELETE_NOTICE='Deleted. Recover from Trash within 7 days.';
export const UNDO_DURATION_MS=6000;
export function createRecordTrash({request,getOwner,onDeleted=()=>{},onRestored=()=>{},onDeleteConflict=()=>{},onError=()=>{},document:doc=globalThis.document,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
  let disposed=false,dialog=null,owner=null,revision=0,loading=false,items=[],cursor=null,error='',monitor=null,opener=null;
  let embedded=false,total=0,filters={query:'',type:'all',deadline:'all',sort:'newest'};
  const filtered=()=>Boolean(filters.query.trim()||filters.type!=='all'||filters.deadline!=='all'||filters.sort!=='newest');
  const deletions=new Map(),restores=new Map(),notices=new Set();
  const identity=()=>stamp(getOwner()),current=expected=>!disposed&&expected===identity();
  if(!doc.querySelector('[data-record-trash-styles],link[data-desktop-asset="record-trash.css"]')){const link=doc.createElement('link');link.rel='stylesheet';link.href=new URL('./record-trash.css',import.meta.url).href;link.dataset.recordTrashStyles='';doc.head.append(link);}
  const ensure=expected=>{if(!current(expected))throw new Error('The account changed. Reopen your workspace.');};
  function removeNotice(notice){clearTimer(notice.timer);notice.node.remove();notices.delete(notice);}
  function reset(){revision++;loading=false;close();for(const notice of notices)removeNotice(notice);deletions.clear();restores.clear();items=[];cursor=null;error='';filters={query:'',type:'all',deadline:'all',sort:'newest'};}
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
      total=Math.max(items.length,total-1);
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
    const query=searchText(filters.query.trim()),now=Date.now();
    const visible=items.filter(item=>(!query||searchText(item.text+' '+(item.assets||[]).map(asset=>asset.filename||asset.name||'').join(' ')).includes(query))&&(filters.type==='all'||mediaTypes(item).includes(filters.type))&&(filters.deadline==='all'||Date.parse(item.expires_at)>now&&Date.parse(item.expires_at)<=now+(filters.deadline==='day'?1:3)*86400000));
    visible.sort((a,b)=>filters.sort==='expiry'?Date.parse(a.expires_at)-Date.parse(b.expires_at):filters.sort==='oldest'?Date.parse(a.deleted_at)-Date.parse(b.deleted_at):Date.parse(b.deleted_at)-Date.parse(a.deleted_at));
    const empty=filtered()?'No notes match these filters.':'Trash is empty.';
    body.innerHTML=(error?'<p role="alert" class="record-trash-error">'+escape(error)+'</p>':'')+(loading&&!visible.length?'<p class="record-trash-empty" role="status">'+(filtered()?'Searching deleted notes…':'Loading Trash…')+'</p>':!visible.length&&!error?'<div class="record-trash-empty">'+glyph('trash')+'<p>'+empty+'</p>'+(filtered()?'':'<span>Deleted notes will appear here for 7 days.</span>')+'</div>':'')+visible.map((item,index)=>'<article class="record-trash-item"><div class="record-trash-item-top"><span>'+escape(({text:'Text note',voice:'Voice note',photos:'Photo note',video:'Video note',files:'File note'})[mediaType(item)])+'</span><time datetime="'+escape(item.deleted_at)+'">Deleted '+escape(new Date(item.deleted_at).toLocaleDateString(undefined,{month:'short',day:'numeric'}))+'</time></div><p class="record-trash-original">'+escape(item.text||'Original media note')+'</p><div class="record-trash-meta"><span'+(Date.parse(item.expires_at)-now<=86400000?' class="record-trash-soon"':'')+'>Expires '+escape(new Date(item.expires_at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}))+'</span><button type="button" data-restore="'+index+'" data-restore-id="'+escape(item.id)+'" data-restore-cycle="'+escape(item.deleted_at)+'">'+glyph('restore')+'Restore</button></div></article>').join('')+(cursor?'<button type="button" data-trash-more '+(loading?'disabled':'')+'>'+(loading?'Loading…':'More deleted notes')+'</button>':'');
    const count=dialog.querySelector('[data-trash-count]');if(count)count.textContent=loading&&filtered()?'Searching…':filtered()?visible.length+' of '+total+' notes':total+' deleted '+(total===1?'note':'notes');
    for(const button of dialog.querySelectorAll('[data-trash-type]'))button.setAttribute('aria-pressed',String(button.dataset.trashType===filters.type));
    const clear=dialog.querySelector('[data-trash-clear-toolbar]');if(clear)clear.hidden=!filtered();
    for(const button of dialog.querySelectorAll('[data-trash-clear]'))button.onclick=()=>{filters={query:'',type:'all',deadline:'all',sort:'newest'};dialog.querySelector('[data-trash-search]').value='';dialog.querySelector('[data-trash-deadline]').value='all';dialog.querySelector('[data-trash-sort]').value='newest';render();};
    dialog.querySelector('[data-trash-refresh]').disabled=loading;
    for(const button of body.querySelectorAll('[data-restore]'))button.addEventListener('click',async()=>{const item=items.find(item=>item.id===button.dataset.restoreId&&item.deleted_at===button.dataset.restoreCycle),expected=owner;if(!item)return;button.disabled=true;button.textContent='Restoring…';try{await restore(item,{expected});}catch(failure){if(current(expected)&&dialog){error=failure.message;render();void load(false,true);}}});
    body.querySelector('[data-trash-more]')?.addEventListener('click',()=>void load(true));
    if(focusedCycle){const index=visible.findIndex(item=>item.id===focusedCycle.id&&item.deleted_at===focusedCycle.deleted_at);(body.querySelector('[data-restore="'+index+'"]')||dialog.querySelector('[data-trash-refresh]')).focus({preventScroll:true});}
    dialog.scrollTop=scroll;
  }
  async function load(more=false,keepError=false){
    if(!dialog||!current(owner))return;const expected=owner,token=++revision,next=more?cursor:null;loading=true;if(!keepError)error='';render();
    try{
      const result=await request('/records/trash?limit=60'+(next?'&cursor='+encodeURIComponent(next):''));
      if(!current(expected)||token!==revision||!dialog)return;
      if(!Array.isArray(result.records)||result.records.some(item=>typeof item.id!=='string'||!Number.isFinite(Date.parse(item.deleted_at))||!Number.isFinite(Date.parse(item.expires_at))))throw new Error('Trash could not be read. Refresh to try again.');
      items=more?[...items,...result.records.filter(item=>!items.some(old=>old.id===item.id&&old.deleted_at===item.deleted_at))]:result.records;cursor=result.next_cursor||null;total=Number.isSafeInteger(result.total)?result.total:items.length;
    }catch(failure){if(current(expected)&&token===revision)error=failure.message;}
    finally{if(current(expected)&&token===revision){loading=false;render();if(filtered()&&cursor&&!error)void load(true);}}
  }
  function close(){revision++;clearInterval(monitor);monitor=null;const previous=dialog;dialog=null;previous?.remove();items=[];cursor=null;loading=false;if(previous&&!embedded&&current(owner)&&opener?.isConnected)opener.focus({preventScroll:true});owner=null;}
  async function open({root}={}){
    const expected=identity();ensure(expected);if(dialog){if(owner===expected&&embedded===Boolean(root)){if(root){if(dialog.parentNode!==root)root.append(dialog);return;}return load();}close();}
    owner=expected;opener=doc.activeElement;items=[];total=0;error='';
    embedded=Boolean(root);dialog=doc.createElement(embedded?'section':'dialog');dialog.className=embedded?'record-trash-page':'record-trash-dialog';dialog.setAttribute('aria-labelledby','record-trash-title');
    dialog.innerHTML='<div class="record-trash-inner"><header><div><h1 id="record-trash-title" tabindex="-1">Trash</h1><p>Deleted notes can be restored for 7 days.</p></div><div class="record-trash-header-actions"><button type="button" data-trash-refresh aria-label="Refresh">'+glyph('refresh')+'<span>Refresh</span></button>'+(embedded?'':'<button type="button" data-trash-close aria-label="Close Trash">Close</button>')+'</div></header><div class="record-trash-filters"><label class="record-trash-search">'+glyph('search')+'<input type="search" data-trash-search aria-label="Search deleted notes" placeholder="Search deleted notes" value="'+escape(filters.query)+'"></label><div class="record-trash-filter-row"><div class="record-trash-types" role="group" aria-label="Note type">'+[['all','All notes'],['text','Text'],['voice','Voice'],['photos','Photos'],['video','Video'],['files','Files']].map(([value,label])=>'<button type="button" data-trash-type="'+value+'" aria-pressed="'+(filters.type===value)+'">'+label+'</button>').join('')+'</div><span class="record-trash-select"><select data-trash-deadline aria-label="Recovery deadline"><option value="all">Any expiry</option><option value="day">Expires in 24 hours</option><option value="three">Expires in 3 days</option></select>'+glyph('chevron')+'</span></div></div><div class="record-trash-summary"><span data-trash-count role="status" aria-live="polite"></span><button type="button" data-trash-clear data-trash-clear-toolbar hidden>Clear filters</button><span class="record-trash-select record-trash-sort"><select data-trash-sort aria-label="Sort deleted notes"><option value="newest">Recently deleted</option><option value="oldest">Oldest deleted</option><option value="expiry">Expiring soon</option></select>'+glyph('chevron')+'</span></div><section data-trash-body aria-label="Deleted notes"></section></div>';
    dialog.querySelector('[data-trash-close]')?.addEventListener('click',close);dialog.querySelector('[data-trash-refresh]').onclick=()=>void load();
    const applyFilters=()=>{render();if(cursor&&!loading)void load(true);};
    dialog.querySelector('[data-trash-search]').oninput=event=>{filters.query=event.target.value;applyFilters();};
    for(const button of dialog.querySelectorAll('[data-trash-type]'))button.onclick=()=>{filters.type=button.dataset.trashType;applyFilters();};
    dialog.querySelector('[data-trash-deadline]').value=filters.deadline;dialog.querySelector('[data-trash-sort]').value=filters.sort;
    dialog.querySelector('[data-trash-deadline]').onchange=event=>{filters.deadline=event.target.value;applyFilters();};
    dialog.querySelector('[data-trash-sort]').onchange=event=>{filters.sort=event.target.value;applyFilters();};
    if(embedded)root.append(dialog);else{dialog.addEventListener('cancel',event=>{event.preventDefault();close();});doc.body.append(dialog);dialog.showModal();}
    monitor=setInterval(()=>{if(!current(expected)){reset();return;}if(!doc.hidden&&!loading&&!cursor&&items.length<=60&&!dialog?.querySelector('[data-restore]:disabled'))void load();},15000);
    await load();
  }
  // Revoking ownership removes actions promptly even with no further network event.
  const identityMonitor=setInterval(()=>{for(const notice of notices)if(!current(notice.owner))removeNotice(notice);if(dialog&&!current(owner))reset();},100);
  return {remove,restore,open,close,refresh:()=>load(),reset,dispose(){if(disposed)return;reset();disposed=true;clearInterval(identityMonitor);}};
}
