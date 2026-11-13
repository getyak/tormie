import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
const KEY='account-record-reminders';
const clone=value=>structuredClone(value);
const changed=()=>new Error('The account changed. Reopen reminders in their original account.');
const sourceOf=value=>{const source=value?.source;if(!source||typeof source.record_id!=='string'||!Number.isSafeInteger(source.version)||source.version<1)throw new Error('Choose an exact saved original version.');return clone(source);};

/** Local intents belong to the account host, independently of its open panels.
 * No service/model work. Restoring never asks for notification permission. */
export function createWorkspaceReminders({getIdentity,drafts,scheduleReminder,cancelReminder,onOpenSource=()=>{},onError=()=>{}}={}) {
  let owner=null,storage=null,items=[],disposed=false,loading=null,timer=null,queue=Promise.resolve();
  const native=new Map(),listeners=new Set(),notices=new Set();
  const current=bound=>!disposed&&!!bound&&identityKey(bound)===identityKey(workspaceIdentity(getIdentity()));
  const emit=()=>{const snapshot=clone(items);for(const listener of listeners)listener(snapshot);};
  const cancel=payload=>Promise.resolve(cancelReminder?.({...payload,isCurrent:()=>identityKey(payload.identity)===identityKey(workspaceIdentity(getIdentity()))})).catch(()=>{});
  function invalidate(){clearTimeout(timer);timer=null;for(const payload of native.values())void cancel(payload);native.clear();for(const notice of notices)notice.close?.();notices.clear();items=[];emit();}
  async function persist(bound,next){
    const pinned=storage;const task=queue.catch(()=>{}).then(async()=>{if(!current(bound))throw changed();const value=typeof next==='function'?next():next;await pinned.save(KEY,clone(value));if(!current(bound))throw changed();if(typeof next==='function'){items=value;emit();}});queue=task;return task;
  }
  async function activate(item,bound,requestPermission){
    if(!scheduleReminder||item.state==='due'||!current(bound))return;
    const previous=native.get(item.id);if(previous?.at===item.at)return;
    if(previous){native.delete(item.id);await cancel(previous);if(!current(bound))return;}
    const payload={id:item.id,at:item.at,source:clone(item.source),identity:clone(bound),title:'Tormie reminder',body:'You have a saved reminder.',requestPermission,isCurrent:()=>current(bound)&&native.get(item.id)===payload};native.set(item.id,payload);
    try{await scheduleReminder(payload);if(!payload.isCurrent()){await cancel(payload);if(native.get(item.id)===payload)native.delete(item.id);}}
    catch(error){if(native.get(item.id)===payload)native.delete(item.id);throw error;}
  }
  function arm(){
    clearTimeout(timer);timer=null;if(!current(owner))return;
    const bound=clone(owner),due=items.filter(item=>item.state!=='due'&&Date.parse(item.at)<=Date.now());
    if(due.length){
      items=items.map(item=>due.some(value=>value.id===item.id)?{...item,state:'due'}:item);emit();void persist(bound,()=>items.map(item=>due.some(value=>value.id===item.id&&value.at===item.at)?{...item,state:'due'}:item)).catch(()=>onError(new Error('Reminder delivery state could not be kept on this device.')));
      if(!scheduleReminder&&globalThis.Notification?.permission==='granted')for(const item of due){const notice=new Notification('Tormie reminder',{body:'You have a saved reminder.'});notices.add(notice);notice.onclick=()=>{if(current(bound)){globalThis.window?.focus();onOpenSource(clone(item.source));}notice.close();notices.delete(notice);};}
    }
    const times=items.filter(item=>item.state!=='due').map(item=>Date.parse(item.at)).filter(Number.isFinite);
    if(times.length)timer=setTimeout(()=>{if(current(bound))arm();},Math.max(50,Math.min(60000,Math.min(...times)-Date.now())));
  }
  async function refresh(){
    if(disposed)return [];
    const next=workspaceIdentity(getIdentity());
    if(identityKey(next)!==identityKey(owner)){invalidate();owner=next;storage=next?(drafts.forIdentity?.(next)||drafts):null;loading=null;}
    if(!owner)return [];
    if(loading){await loading;return clone(items);}
    const bound=clone(owner),pinned=storage;
    const task=(async()=>{await queue.catch(()=>{});if(!current(bound))return;const restored=await pinned.read(KEY)||[];if(!current(bound))return;if(!Array.isArray(restored)||restored.length>256)throw new Error('Local reminder intents could not be verified.');for(const item of restored){sourceOf(item);if(typeof item.id!=='string'||!Number.isFinite(Date.parse(item.at)))throw new Error('Local reminder intents could not be verified.');}items=clone(restored);arm();emit();for(const item of items){if(!current(bound))return;await activate(item,bound,false);}})();loading=task;
    try{await task;}finally{if(loading===task)loading=null;}return clone(items);
  }
  async function save(value){
    await refresh();if(!owner)throw changed();const bound=clone(owner),at=new Date(value.at).toISOString();if(Date.parse(at)<=Date.now())throw new Error('Choose a future reminder time.');
    if(!scheduleReminder){if(!globalThis.Notification)throw new Error('Notifications are unavailable here. Keep this tab open to see due reminders.');if(Notification.permission!=='granted'){const permission=await Notification.requestPermission();if(!current(bound))throw changed();if(permission!=='granted')throw new Error('Notification permission was not granted. No reminder was scheduled.');}}
    if(!current(bound))throw changed();const item={id:value.id||crypto.randomUUID(),at,source:sourceOf(value),state:'scheduled'};const next=[...items.filter(previous=>previous.id!==item.id),item];if(next.length>256)throw new Error('Keep at most 256 reminders on this device.');await persist(bound,next);if(!current(bound))throw changed();items=next;emit();await activate(item,bound,true);if(!current(bound))throw changed();arm();return clone(item);
  }
  async function remove(id){await refresh();if(!owner)throw changed();const bound=clone(owner),next=items.filter(item=>item.id!==id);await persist(bound,next);if(!current(bound))throw changed();items=next;const previous=native.get(id);native.delete(id);if(previous)await cancel(previous);arm();emit();}
  const monitor=setInterval(()=>{if(disposed)return;if(identityKey(owner)!==identityKey(workspaceIdentity(getIdentity())))void refresh().catch(()=>onError(new Error('Reminders could not be restored for this account.')));},200);
  return {refresh,list:()=>current(owner)?clone(items):[],save,remove,subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},dispose(){if(disposed)return;disposed=true;clearInterval(monitor);clearTimeout(timer);for(const notice of notices)notice.close?.();notices.clear();listeners.clear();}};
}
