import {compareRecordOrder,hasSortScope} from './record-order.mjs';
const identityKey = value => value ? JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]) : '';
const scopeKey = (query,tag,from='',before='',sort='newest') => JSON.stringify([query,tag,from,before,sort]);
const knownOutsideTag = (state,record) => !!state.tag&&Array.isArray(record.tags)&&
 !record.tags.some(tag=>tag===state.tag||tag.startsWith(state.tag+'/'));

const capturedAt = record => record?.captured_at||record?.created_at||'';

export function hasCaptureScope(result,{from,before}){
 return !(from||before)||(result.capture_scope?.from===(from||null)&&result.capture_scope?.before===(before||null));
}
const outsideDates=(state,record)=>{
 const stamp=Date.parse(capturedAt(record));
 return !!(state.from&&stamp<Date.parse(state.from)||state.before&&stamp>=Date.parse(state.before));
};

function applyRecord(state,record,insert){
 const existing=state.records.find(note=>note.id===record.id);
 if(existing&&existing.version>record.version)return;
 if(knownOutsideTag(state,record)||outsideDates(state,record)){
  state.records=state.records.filter(note=>note.id!==record.id);
 }else if(existing){
  state.records=mergeDesktopRecords(state.records,state.records.map(note=>note.id===record.id?record:note));
 }else if(insert&&!state.query&&!state.tag&&!state.from&&!state.before){
  if(state.sort==='oldest'&&(!state.pages||state.hasMore&&compareRecordOrder(record,state.records.at(-1),state.sort)>0))return;
  const index=state.records.findIndex(note=>!capturedAt(note)||!capturedAt(record)||compareRecordOrder(record,note,state.sort)<0);
  if(index===-1)state.records=[...state.records,record];
  else state.records=[...state.records.slice(0,index),record,...state.records.slice(index)];

 }
}
const empty = (query='',tag='',from='',before='',sort='newest') => ({
 records:[], query, tag, from, before, sort, cursor:null, hasMore:false, total:null, loading:false,
 requestKind:null, error:'', failedAppend:false, pages:0, cached:false, attemptedAt:null,
});

export function mergeDesktopRecords(previous,incoming){
 const known = new Map(previous.map(record=>[record.id,record]));
 return [...new Map(incoming.map(record=>{
  const old=known.get(record.id);
  return [record.id,old?.version>record.version?old:record];
 })).values()];
}

/** The current account owns each scope's records, cursor and last successful read. */
export class DesktopFeed{
 constructor({getIdentity,read,onChange=()=>{}}){
  Object.assign(this,{getIdentity,read,onChange});
  this.serial=0;
  this.owner='';
  this.state=empty();
  this.scopes=new Map();
  this.confirmedCaptures=new Map();
 }
 snapshot(){
  return structuredClone(identityKey(this.getIdentity())===this.owner?this.state:empty());
 }
 emit(){this.onChange(this.snapshot());}
 current(serial,owner){
  return !this.disposed&&serial===this.serial&&owner===this.owner&&owner===identityKey(this.getIdentity());
 }
 async open({query='',tag='',from='',before='',sort='newest'}={}){
  this.abort?.abort();
  this.serial++;
  const owner=identityKey(this.getIdentity());
  if(owner!==this.owner){this.scopes.clear();this.confirmedCaptures.clear();this.refreshQueued=false;}
  else if(this.state.pages){
   const key=scopeKey(this.state.query,this.state.tag,this.state.from,this.state.before,this.state.sort);
   this.scopes.delete(key);
   this.scopes.set(key,{...this.state,loading:false,requestKind:null});
   if(this.scopes.size>6)this.scopes.delete(this.scopes.keys().next().value);
  }
  this.owner=owner;
  this.state=this.scopes.get(scopeKey(query,tag,from,before,sort))||empty(query,tag,from,before,sort);
  this.scopes.delete(scopeKey(query,tag,from,before,sort));
  await this.load(this.state.pages?'refresh':'initial',{quiet:!!this.state.pages});
 }
 async next({retry=false}={}){
  if(this.state.loading||!this.state.hasMore||this.state.error&&!retry)return;
  await this.load('append');
 }
 async refresh({background=false,maxAge=0,afterCurrent=false}={}){
  if(this.disposed||this.owner!==identityKey(this.getIdentity()))return;
  if(background&&(this.state.error||this.state.attemptedAt!==null&&Date.now()-this.state.attemptedAt<maxAge))return;
  if(this.state.loading){
   if(!background||afterCurrent)this.refreshQueued=true;
   return;
  }
  await this.load(this.state.pages?'refresh':'initial',{quiet:background&&!!this.state.pages});
 }
 async load(kind,{quiet=false}={}){
  if(!this.owner||this.disposed)return;
  const serial=++this.serial,owner=this.owner,identity=structuredClone(this.getIdentity());
  this.abort?.abort();
  const abort=this.abort=new AbortController();
  const append=kind==='append',refresh=kind==='refresh';
  const previousError=this.state.error,previousFailedAppend=this.state.failedAppend;
  const writes=this.writesDuringRead=new Map();
  this.state.attemptedAt=Date.now();
  this.state.loading=true;
  this.state.requestKind=kind;
  if(!quiet){this.state.error='';this.state.failedAppend=false;}
  this.emit();
  const scope={query:this.state.query,tag:this.state.tag,from:this.state.from,before:this.state.before,sort:this.state.sort,cursor:append?this.state.cursor:null,signal:abort.signal,identity};
  const read=async cursor=>{
   const result=await this.read({...scope,cursor});
   if(scope.tag&&result.tag_scope!==scope.tag)throw Error('The service did not confirm this tag scope.');
   if(!hasSortScope(result,scope.sort))throw Error('This service did not apply the selected note order.');
   if(!hasCaptureScope(result,scope))throw Error('This service did not apply the capture date range.');
   return result;
  };
  try{
   let result=await read(scope.cursor);
   if(!this.current(serial,owner))return;
   let incoming=result.records||[],cursor=result.next_cursor??result.nextCursor??null,pages=1;
   if(cursor&&cursor===scope.cursor)throw Error('Earlier notes could not be verified. Try again.');
   const cached=result.cached===true;
   if(refresh){
    const seen=new Set();
    const previous=this.state.records;
    const tail=previous.at(-1);
    while(cursor&&(incoming.length<previous.length||compareRecordOrder(incoming.at(-1),tail,scope.sort)<0)){
     if(seen.has(cursor))throw Error('Earlier notes could not be verified.');
     seen.add(cursor);
     result=await read(cursor);
     if(!this.current(serial,owner))return;
     incoming=mergeDesktopRecords(incoming,[...incoming,...(result.records||[])]);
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
   if(!scope.query&&!scope.tag&&!scope.from&&!scope.before){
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
   this.state.cached=cached;
   this.state.error='';
   this.state.failedAppend=false;
  }catch(error){
   if(this.current(serial,owner)&&error.name!=='AbortError'){
    this.state.error=quiet?previousError:(error.message||'Notes could not be read.');
    this.state.failedAppend=quiet?previousFailedAppend:append;
   }
  }finally{
   if(this.current(serial,owner)){
    this.writesDuringRead=null;
    this.state.loading=false;
    this.state.requestKind=null;
    this.emit();
    if(this.refreshQueued){
     this.refreshQueued=false;
     void this.refresh({background:true});
    }
   }
  }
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
  for(const state of [this.state,...this.scopes.values()])applyRecord(state,record,insert);
  this.emit();
 }
 remove(id){
  if(this.owner!==identityKey(this.getIdentity()))return;
  this.confirmedCaptures.delete(id);
  this.writesDuringRead?.set(id,null);
  for(const state of [this.state,...this.scopes.values()])state.records=state.records.filter(record=>record.id!==id);
  this.emit();
 }
 dispose(){
  this.disposed=true;
  this.serial++;
  this.abort?.abort();
  this.state=empty();
  this.scopes.clear();
  this.confirmedCaptures.clear();
 }
}
