import {workspaceIdentity} from './workspace-drafts.mjs';
import {browserCalendarCache} from './web-opening.mjs';
import {hasCaptureScope} from './desktop-feed.mjs';
import {compareRecordOrder,hasSortScope} from './record-order.mjs';

export const captured=note=>new Date(note.captured_at||note.created_at);
const start=(value,day)=>new Date(value.getFullYear(),value.getMonth(),day);
const daysFor=value=>Array.from({length:new Date(value.getFullYear(),value.getMonth()+1,0).getDate()+1},(_,i)=>+start(value,i+1)/1000);

// On Mac the account replica is maintained by sync, including while Calendar
// is open. Browser snapshots are only usable in the verified tab that saved them.
export function createCalendarData(host,current){
 const identity=workspaceIdentity(host.getIdentity());
 const device=host.readLocalCalendar;
 let feed=[];
 const owned=note=>note?.id&&(!note.user_id||note.user_id===identity?.userId)&&Number.isFinite(+captured(note))&&!note.deleted_at&&!note.remoteDeleted;
 const check=signal=>{
  if(!current()||signal.aborted)throw new DOMException('Cancelled','AbortError');
 };
 const cache=key=>host.source==='web'&&current()?browserCalendarCache(identity,key):null;

 async function query(path,params,signal){
  check(signal);
  const options={identity,signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])};
  const result=await (device?device(params,options):host.request(path+'?'+params,options));
  check(signal);
  return result;
 }
 function localRows({from,before,sort}){
  return feed.filter(r=>(!from||captured(r)>=new Date(from))&&(!before||captured(r)<new Date(before)))
   .sort((a,b)=>compareRecordOrder(a,b,sort));
 }
 function validate(page,scope){
  const {from,before,sort,cursor}=scope;
  if(!hasCaptureScope(page,scope)||!hasSortScope(page,sort)||!Array.isArray(page.records)||
   page.records.some(r=>!owned(r)||from&&captured(r)<new Date(from)||before&&captured(r)>=new Date(before))||
   page.next_cursor&&(!page.records.length||cursor===page.next_cursor))throw Error('Invalid calendar page');
  return page;
 }
 async function read({from,before,sort='oldest',limit=50,cursor},signal,local=false){
  const params=new URLSearchParams({limit,sort});
  if(from)params.set('captured_from',from);
  if(before)params.set('captured_before',before);
  if(cursor)params.set('cursor',cursor);
  const scope={from,before,sort,cursor};
  const slot=cache(String(params));
  if(local){
   const page=await slot?.read().catch(()=>null);
   check(signal);
   if(page)return validate(page,scope);
   if(!cursor){
    const records=localRows(scope).slice(0,limit);
    if(records.length)return {records,partial:true};
   }
   return null;
  }
  const page=validate(await query('/records',params,signal),scope);
  void slot?.write(page).catch(()=>{});
  return page;
 }
 async function month(value,signal,{local=false,previews=false}={}){
  const days=daysFor(value),key=days.join(',');
  const params=new URLSearchParams({days:key});
  if(device&&previews)params.set('previews','1');
  const slot=cache(key);
  const result=local?await slot?.read().catch(()=>null):await query('/records/month-counts',params,signal);
  check(signal);
  if(local&&!result){
   const rows=localRows({from:start(value,1),before:start(value,days.length),sort:'oldest'});
   if(!rows.length)return null;
   const counts=Array(days.length-1).fill(0),first=[];
   for(const note of rows){
    const index=captured(note).getDate()-1;
    if(counts[index]===0)first.push(note);
    counts[index]++;
   }
   return {counts,previews:first,partial:true};
  }
  const {counts,partial}=result;
  if(!Array.isArray(counts)||counts.length!==days.length-1||!counts.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('Invalid calendar counts');
  if(!local)void slot?.write({counts}).catch(()=>{});
  return {counts,partial,previews:result.previews};
 }
 return {month,read,device:!!device,update(state){
  if(!device)feed=state.records.filter(owned);
 }};
}
