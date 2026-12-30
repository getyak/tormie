import {compareRecordOrder,hasSortScope} from './record-order.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
const identityKey = value => value ? JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]) : '';
export const desktopScopeKey = ({query,tag,from,before,sort='newest'}) => JSON.stringify([query,tag,from,before,sort]);
export const compareDesktopFeedOrder = (left,right,sort) =>
 Number(left?.search_match==='spelling')-Number(right?.search_match==='spelling')||compareRecordOrder(left,right,sort);
export const isUnfilteredDesktopScope = ({query,tag,from,before}) => !query&&!tag&&!from&&!before;
const knownOutsideTag = (state,record) => !!state.tag&&Array.isArray(record.tags)&&
 !record.tags.some(tag=>tag===state.tag||tag.startsWith(state.tag+'/'));

const capturedAt = record => record?.captured_at||record?.created_at||'';
function knownOutsideCaptureRange({from,before},record){
 if(!from&&!before)return false;
 const captured=Date.parse(capturedAt(record));
 return !!((from&&captured<Date.parse(from))||(before&&captured>=Date.parse(before)));
}
export function hasCaptureScope(result,{from,before}){
 return !(from||before)||(result.capture_scope?.from===(from||null)&&result.capture_scope?.before===(before||null));
}

function applyRecord(state,record,insert){
 const existing=state.records.find(note=>note.id===record.id);
 if(existing&&existing.version>record.version)return;
 if(knownOutsideTag(state,record)||knownOutsideCaptureRange(state,record)){
  if(!existing)return;
  state.records=state.records.filter(note=>note.id!==record.id);
 }else if(existing){
  state.records=mergeDesktopRecords(state.records,state.records.map(note=>note.id===record.id?record:note));
 }else if(insert&&isUnfilteredDesktopScope(state)){
  if(state.sort==='oldest'&&(!state.pages||state.hasMore&&compareRecordOrder(record,state.records.at(-1),state.sort)>0))return;
  const index=state.records.findIndex(note=>!capturedAt(note)||!capturedAt(record)||compareRecordOrder(record,note,state.sort)<0);
  if(index===-1)state.records=[...state.records,record];
  else state.records=[...state.records.slice(0,index),record,...state.records.slice(index)];

 }else return;
 state.notesRevision=null;
}
/** An unattended window does not need a production read every second and a half.
 * Reading stays prompt while the person is here and backs off once they are not.
 * The prompt age stays under the poll tick so a present reader is never skipped by drift. */
export function idlePollAge(idleMs){
 if(!Number.isFinite(idleMs)||idleMs<0)return 1_200;
 return idleMs<60_000?1_200:idleMs<300_000?10_000:30_000;
}
const empty = ({query='',tag='',from='',before='',sort='newest'}={}) => ({
 records:[], query, tag, from, before, sort, cursor:null, hasMore:false, total:null, loading:false,
 requestKind:null, error:'', failedAppend:false, pages:0, cached:false, attemptedAt:null, notesRevision:null, searchStage:null, nextSearchStage:null,
});
const stageRecords = result => (result.records || []).map(record=>result.search_stage==='spelling'?{...record,search_match:'spelling'}:record);
const verifiedRevision = result => !result.cached && typeof result.notes_revision === 'string' && /^[a-f0-9]{64}$/u.test(result.notes_revision)
 ? result.notes_revision : null;

export function mergeDesktopRecords(previous,incoming){
 const known = new Map(previous.map(record=>[record.id,record]));
 return [...new Map(incoming.map(record=>{
  const old=known.get(record.id);
  return [record.id,old?.version>record.version?old:record];
 })).values()];
}

/** The current account owns each scope's records, cursor and last successful read. */
export class DesktopFeed{
 constructor({getIdentity,read,readLocal,onRead=()=>{},onChange=()=>{},onRefreshUnchanged=()=>{},prefetch=false}={}){
  Object.assign(this,{getIdentity,read,readLocal,onRead,onChange,onRefreshUnchanged});
  this.prefetchEnabled=prefetch===true;
  this.serial=0;
  this.scopeGeneration=0;
  this.owner='';
  this.state=empty();
  this.scopes=new Map();
  this.confirmedCaptures=new Map();
  this.writeSerial=0;
  this.prefetched=null;
  this.prefetchRequest=null;
  this.prefetchAbort=null;
  this.prefetchFailedAt=0;
 }
 #ownedState(){
  return identityKey(this.getIdentity()) === this.owner ? this.state : empty();
 }
 snapshot(){
  return structuredClone(this.#ownedState());
 }
 /** The render path only reads records, so it shares them instead of cloning every page. */
 view(){
  const state=this.#ownedState();
  return {...state,records:[...state.records]};
 }
 record(id){
  const note = this.#ownedState().records.find(record => record.id === id);
  return note && structuredClone(note);
 }
 summary(){
  const {query, tag, from, before, sort, loading, requestKind, error, pages, total, searchStage, nextSearchStage, records, hasMore, cached} = this.#ownedState();
  return {query, tag, from, before, sort, loading, requestKind, error, pages, total, searchStage, nextSearchStage, loadedCount:records.length, hasMore, cached};
 }
 emit(){this.onChange(this.view());}
 current(serial,owner){
  return !this.disposed&&serial===this.serial&&owner===this.owner&&owner===identityKey(this.getIdentity());
 }
 async open(filters={}, {retainScope}={}){
  this.abort?.abort();
  this.discardPrefetch();
  this.serial++;
  this.scopeGeneration++;
  const owner=identityKey(this.getIdentity());
  if(owner!==this.owner){this.scopes.clear();this.confirmedCaptures.clear();this.refreshQueued=false;}
  else if(this.state.pages){
   const key=desktopScopeKey(this.state);
   this.scopes.delete(key);
   this.scopes.set(key,{...this.state,loading:false,requestKind:null});
   if(this.scopes.size>6)this.scopes.delete([...this.scopes.keys()].find(key=>key!==retainScope));
  }
  this.owner=owner;
  const initial=empty(filters),key=desktopScopeKey(initial);
  this.state=this.scopes.get(key)||initial;
  this.scopes.delete(key);
  await this.load(this.state.pages?'refresh':'initial',{quiet:!!this.state.pages,conditional:true,opening:true});
 }
 async next({retry=false}={}){
  // Keyboard navigation can reach the end during automatic paging.
  if(this.state.loading&&this.state.requestKind==='append'){
   await this.readFlight;
   return;
  }
  if(this.state.loading||!this.state.hasMore||this.state.error&&!retry)return;
  await this.load('append');
 }
 async refresh({background=false,maxAge=0,afterCurrent=false,manual=false}={}){
  if(manual){
   const generation=this.scopeGeneration,owner=this.owner;
   const active=()=>!this.disposed&&generation===this.scopeGeneration&&owner&&owner===identityKey(this.getIdentity());
   while(active()&&this.readFlight)await this.readFlight;
   if(!active())return 'retired';
   return this.load(this.state.pages?'refresh':'initial',{conditional:true});
  }
  if(this.disposed||this.owner!==identityKey(this.getIdentity()))return;
  const explicitRetryPending=this.state.error&&(!this.state.pages||this.state.failedAppend);
  if(background&&(explicitRetryPending||this.state.attemptedAt!==null&&Date.now()-this.state.attemptedAt<maxAge))return;
  if(this.state.loading){
   if(!background||afterCurrent)this.refreshQueued=true;
   return;
  }
  await this.load(this.state.pages?'refresh':'initial',{quiet:background&&!!this.state.pages,conditional:background});
 }
 async load(kind,options){
  const flight=this.performLoad(kind,options);
  this.readFlight=flight;
  try{
   const result=await flight;
   if(this.readFlight===flight&&kind!=='append'&&result!=='retired')this.onRead(result);
   return result;
  }
  finally{if(this.readFlight===flight)this.readFlight=null;}
 }
 async performLoad(kind,{quiet=false,conditional=false,opening=false}={}){
  if(!this.owner||this.disposed)return 'retired';
  const serial=++this.serial,owner=this.owner,identity=structuredClone(this.getIdentity());
  this.abort?.abort();
  const abort=this.abort=new AbortController();
  const append=kind==='append',refresh=kind==='refresh';
  const previousError=this.state.error,previousFailedAppend=this.state.failedAppend;
  const writes=this.writesDuringRead=new Map();
  const knownRevision=conditional&&refresh ? this.state.notesRevision : null;
  let unchanged=false;
  this.state.attemptedAt=Date.now();
  this.state.loading=true;
  this.state.requestKind=kind;
  if(!quiet){this.state.error='';this.state.failedAppend=false;}
  const {query,tag,from,before,sort}=this.state;
  const scope={query,tag,sort,...(from?{from}:{}),...(before?{before}:{}),cursor:append?this.state.cursor:null,signal:abort.signal,identity};
  const aheadKey=append?desktopScopeKey(this.state):'';
  const revisionAtStart=this.state.notesRevision;
  const matchesAhead=entry=>!!revisionAtStart&&!!entry&&entry.revision===revisionAtStart&&entry.key===aheadKey&&entry.cursor===scope.cursor&&entry.owner===owner&&entry.writeSerial===this.writeSerial;
  const readyAhead=append&&matchesAhead(this.prefetched)?this.prefetched.result:null;
  if(readyAhead)this.prefetched=null;
  // A page already read ahead needs no waiting state, so the reader keeps the list it has.
  if(opening||!knownRevision&&!readyAhead)this.emit();
  const read=async (cursor,revision)=>{
   const result=await this.read({...scope,cursor,...(revision?{knownRevision:revision}:{})});
   if(result.unchanged===true&&(!revision||verifiedRevision(result)!==revision||Object.hasOwn(result,'records'))){
    if(this.current(serial,owner))this.state.notesRevision=null;
    throw Error(say('feed.unconfirmedRevision'));
   }
   if(scope.tag&&result.tag_scope!==scope.tag)throw Error(say('feed.unconfirmedTagScope'));
   if(!hasSortScope(result,scope.sort))throw Error(say('feed.orderNotApplied'));
   if(!hasCaptureScope(result,scope))throw Error(say('feed.dateRangeNotApplied'));
   return result;
  };
  try{
   // Text filtering can scan the whole cache. Let the reader try the service
   // first for search, with its existing device fallback when offline.
   if(kind==='initial'&&this.readLocal&&!scope.query){
    const local=await this.readLocal(scope).catch(()=>null);
    if(!this.current(serial,owner))return 'retired';
    if(local?.records?.length&&hasSortScope(local,scope.sort)&&hasCaptureScope(local,scope)&&(!scope.tag||local.tag_scope===scope.tag)){
     this.state.records=mergeDesktopRecords(this.state.records,local.records);
     this.state.total=local.total??null;
     this.state.cursor=local.next_cursor??null;
     this.state.hasMore=!!this.state.cursor;
     this.state.pages=1;
     this.state.cached=true;
     for(const [id,write] of writes)if(write)applyRecord(this.state,write.record,write.insert);else this.state.records=this.state.records.filter(note=>note.id!==id);
     this.emit();
    }
   }
   let ahead=readyAhead;
   if(append&&!ahead){
    const pending=this.prefetchRequest;
    if(matchesAhead(pending)){
     // Reuse the read already in flight instead of asking the service for the same page twice.
     ahead=await pending.promise;
     if(!this.current(serial,owner))return 'retired';
     if(matchesAhead(this.prefetched))this.prefetched=null;
    }
   }
   let result=ahead||await read(scope.cursor,knownRevision);
   if(!this.current(serial,owner))return 'retired';
   if(result.unchanged===true){
    unchanged=true;
    if(writes.size)this.state.notesRevision=null;
    this.state.error='';this.state.failedAppend=false;
    return 'fresh';
   }
   let revision=verifiedRevision(result);
   if(append&&revision!==this.state.notesRevision)revision=null;
   let incoming=stageRecords(result),cursor=result.next_cursor??result.nextCursor??null,pages=1;
   if(cursor&&cursor===scope.cursor)throw Error(say('feed.earlierTryAgain'));
   const cached=result.cached===true;
   if(refresh){
    const seen=new Set();
    const previous=this.state.records;
    const tail=previous.at(-1);
    while(cursor&&(incoming.length<previous.length||compareDesktopFeedOrder(incoming.at(-1),tail,scope.sort)<0)){
     if(seen.has(cursor))throw Error(say('feed.earlierUnverified'));
     seen.add(cursor);
     result=await read(cursor);
     if(!this.current(serial,owner))return 'retired';
     if(verifiedRevision(result)!==revision)revision=null;
     incoming=mergeDesktopRecords(incoming,[...incoming,...stageRecords(result)]);
     cursor=result.next_cursor??result.nextCursor??null;
     pages++;
    }
   }
   const old=this.state.records;
   this.state.records=mergeDesktopRecords(old,append?[...old,...incoming]:incoming);
   // Reconcile saves against the newly verified page boundary, including terminal pages.
   this.state.cursor=cursor;
   this.state.hasMore=!!cursor;
   this.state.pages=append?this.state.pages+1:pages;
   for(const [id,write] of writes){
    if(write)applyRecord(this.state,write.record,write.insert);
    else this.state.records=this.state.records.filter(note=>note.id!==id);
   }
   if(isUnfilteredDesktopScope(scope)){
    const returned=new Set(incoming.map(record=>record.id));
    for(const [id,record] of this.confirmedCaptures){
     if(cached){
      if(returned.has(id))this.confirmedCaptures.delete(id);
      else applyRecord(this.state,record,true);
     }else if(!writes.has(id)&&!returned.has(id)&&(!cursor||compareRecordOrder(record,incoming.at(-1),scope.sort)<0)){
      this.confirmedCaptures.delete(id);
     }
    }
   }
   this.state.total=result.total??null;
   this.state.searchStage=result.search_stage??null;
   this.state.nextSearchStage=result.next_search_stage??null;
   this.state.notesRevision=writes.size?null:revision;
   this.state.cached=cached;
   this.state.error='';
   this.state.failedAppend=false;
   return cached?'cached':'fresh';
  }catch(error){
   if(this.current(serial,owner)&&error.name!=='AbortError'){
    if([401,403].includes(error.status)&&this.state.cached){
     this.state.records=[];this.state.pages=0;this.state.cursor=null;this.state.hasMore=false;this.state.cached=false;this.state.total=null;
    }
    this.state.error=quiet?previousError:(error.message||say('feed.readFailed'));
    this.state.failedAppend=quiet?previousFailedAppend:append;
    return 'failed';
   }
   return 'retired';
  }finally{
   if(this.current(serial,owner)){
    this.writesDuringRead=null;
    this.state.loading=false;
    this.state.requestKind=null;
    if(unchanged&&!previousError&&!previousFailedAppend&&!writes.size)this.onRefreshUnchanged();
    else this.emit();
    if(this.refreshQueued){
     this.refreshQueued=false;
     void this.refresh({background:true});
    }
    if(!this.state.error&&this.state.hasMore){
     if(this.state.searchStage==='exact'&&this.state.nextSearchStage==='spelling'){
      queueMicrotask(()=>{if(this.current(serial,owner))void this.next();});
     }else this.prefetch();
    }
   }
  }
 }
 /** Read the next page ahead of the reader so appending does not wait on the network. */
 discardPrefetch(){
  this.prefetchAbort?.abort();
  this.prefetchAbort=null;
  this.prefetchRequest=null;
  this.prefetched=null;
 }
 /** A local write can change what the next page holds, so nothing read before it may be reused. */
 invalidatePrefetch(){
  this.writeSerial++;
  this.discardPrefetch();
 }
 prefetch(){
  if(!this.prefetchEnabled)return;
  const cursor=this.state.cursor;
  if(this.disposed||!this.owner||this.state.loading||!this.state.hasMore||!cursor)return;
  const key=desktopScopeKey(this.state),owner=this.owner,revision=this.state.notesRevision;
  if(!revision){this.discardPrefetch();return;}
  const current=entry=>!!entry&&entry.key===key&&entry.cursor===cursor&&entry.owner===owner&&entry.revision===revision&&entry.writeSerial===this.writeSerial;
  if(this.prefetchRequest){
   if(current(this.prefetchRequest))return;
   this.prefetchAbort?.abort();
   this.prefetchAbort=null;
   this.prefetchRequest=null;
  }
  if(current(this.prefetched)||Date.now()-this.prefetchFailedAt<30_000)return;
  const {query,tag,from,before,sort}=this.state;
  const controller=this.prefetchAbort=new AbortController();
  const request=this.prefetchRequest={key,cursor,owner,revision,writeSerial:this.writeSerial,promise:null};
  const scope={query,tag,sort,...(from?{from}:{}),...(before?{before}:{}),cursor,signal:controller.signal,identity:structuredClone(this.getIdentity())};
  request.promise=this.read(scope).then(result=>{
   if(this.disposed||controller.signal.aborted||this.prefetchRequest!==request||this.owner!==owner
    ||identityKey(this.getIdentity())!==owner||this.writeSerial!==request.writeSerial||this.state.notesRevision!==revision)return;
   if(desktopScopeKey(this.state)!==key||this.state.cursor!==cursor)return;
   if(verifiedRevision(result)!==revision||result.unchanged===true||(scope.tag&&result.tag_scope!==scope.tag)||!hasSortScope(result,scope.sort)||!hasCaptureScope(result,scope))return;
   this.prefetched={key,cursor,owner,revision,writeSerial:request.writeSerial,result};
   return result;
  }).catch(error=>{
   if(!controller.signal.aborted&&this.prefetchRequest===request&&error?.name!=='AbortError')this.prefetchFailedAt=Date.now();
  }).finally(()=>{
   if(this.prefetchRequest===request){this.prefetchRequest=null;if(this.prefetchAbort===controller)this.prefetchAbort=null;}
  });
 }
 replace(record,{insert=false}={}){
  if(this.owner!==identityKey(this.getIdentity()))return;
  const current=this.state.records.find(note=>note.id===record.id);
  if(current&&current.version>record.version)return;
  if(insert||this.confirmedCaptures.has(record.id)){
   this.confirmedCaptures.set(record.id,record);
   if(this.confirmedCaptures.size>100)this.confirmedCaptures.delete(this.confirmedCaptures.keys().next().value);
  }
  this.writesDuringRead?.set(record.id,{record,insert});
  this.invalidatePrefetch();
  for(const state of [this.state,...this.scopes.values()])applyRecord(state,record,insert);
  this.emit();
 }
 remove(id){
  if(this.owner!==identityKey(this.getIdentity()))return;
  this.confirmedCaptures.delete(id);
  this.invalidatePrefetch();
  this.writesDuringRead?.set(id,null);
  for(const state of [this.state,...this.scopes.values()]){
   const records=state.records.filter(record=>record.id!==id);
   if(records.length!==state.records.length)state.notesRevision=null;
   state.records=records;
  }
  this.emit();
 }
 dispose(){
  this.disposed=true;
  this.serial++;
  this.abort?.abort();
  this.discardPrefetch();
  this.state=empty();
  this.scopes.clear();
  this.confirmedCaptures.clear();
 }
}
