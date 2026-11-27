const identityKey=value=>value?JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]):'';
const copy=value=>structuredClone(value);
export function mergeDesktopRecords(previous,incoming){
 const known=new Map(previous.map(record=>[record.id,record]));
 return [...new Map(incoming.map(record=>{const old=known.get(record.id);return [record.id,old?.version>record.version?old:record];})).values()];
}

export function hasCaptureScope(result, {from, before}) {
 return !(from || before) || (result.capture_scope?.from === (from || null) && result.capture_scope?.before === (before || null));
}
function verifyDesktopScope(result,scope){
 if(scope.tag&&result.tag_scope!==scope.tag)throw Error('The service did not confirm this tag scope.');
 if(!hasCaptureScope(result,scope))throw Error('This service did not apply the capture date range.');
}

/** Cursor ownership and continuation are shared behavior, independent of storage. */
export class DesktopFeed{
 constructor({getIdentity,read,onChange=()=>{}}){this.getIdentity=getIdentity;this.read=read;this.onChange=onChange;this.serial=0;this.owner='';this.state={records:[],query:'',tag:'',cursor:null,hasMore:false,total:null,loading:false,error:''};this.firstIDs=new Set();}
 snapshot(){return identityKey(this.getIdentity())===this.owner?copy(this.state):{...copy(this.state),records:[],loading:false,hasMore:false,error:''};}
 emit(){this.onChange(this.snapshot());}
 current(serial,owner){return !this.disposed&&serial===this.serial&&owner===this.owner&&owner===identityKey(this.getIdentity());}
 async open({query='',tag='',from='',before=''}={},minimum=0){
  this.abort?.abort();this.serial++;this.owner=identityKey(this.getIdentity());this.firstIDs.clear();
  this.state={records:[],query,tag,from,before,cursor:null,hasMore:false,total:null,loading:false,error:''};
  await this.load(false,false,minimum);
 }
 async next({retry=false}={}){if(this.state.loading||!this.state.hasMore||this.state.error&&!retry)return;await this.load(true);}
 async refresh({background=false}={}){if(this.state.loading||background&&this.state.error&&!this.state.pages||this.disposed||this.owner!==identityKey(this.getIdentity()))return;await this.load(false,true);}
 async load(append,refresh=false,minimum=0){
  if(!this.owner||this.disposed)return;
  const serial=++this.serial,owner=this.owner,identity=copy(this.getIdentity());this.abort?.abort();const abort=this.abort=new AbortController();
  this.state.loading=true;this.state.error='';this.emit();
  const scope={query:this.state.query,tag:this.state.tag,...(this.state.from?{from:this.state.from}:{}),...(this.state.before?{before:this.state.before}:{}),cursor:append?this.state.cursor:null,signal:abort.signal,identity};
  try{
   let result=await this.read(scope);if(!this.current(serial,owner))return;
   verifyDesktopScope(result,scope);
   let incoming=result.records||[],cursor=result.next_cursor??result.nextCursor??null;
   if(cursor&&cursor===scope.cursor)throw Error('Earlier notes could not be verified. Try again.');
   const old=this.state.records;let pages=1;
   if(refresh||minimum){const seen=new Set();while(cursor&&incoming.length<(refresh?old.length:minimum)){if(seen.has(cursor))throw Error('Earlier notes could not be verified.');seen.add(cursor);result=await this.read({...scope,cursor});if(!this.current(serial,owner))return;verifyDesktopScope(result,scope);incoming=mergeDesktopRecords(incoming,[...incoming,...(result.records||[])]);cursor=result.next_cursor??result.nextCursor??null;pages++;}}
   const remainder=append?old:[];
   this.state.records=mergeDesktopRecords(old,append?[...remainder,...incoming]:[...incoming,...remainder]);
   if(!append)this.firstIDs=new Set(incoming.map(record=>record.id));
   this.state.cursor=cursor;this.state.hasMore=!!cursor;
   this.state.pages=append?(this.state.pages||1)+1:pages;
   this.state.total=result.total??null;this.state.cached=result.cached===true;
  }catch(error){if(this.current(serial,owner)&&error.name!=='AbortError'){this.state.error=error.message||'Notes could not be read.';this.state.failedAppend=append;}}
  finally{if(this.current(serial,owner)){this.state.loading=false;this.emit();}}
 }
 replace(record){if(this.owner!==identityKey(this.getIdentity()))return;this.state.records=mergeDesktopRecords(this.state.records,this.state.records.map(old=>old.id===record.id?record:old));this.emit();}
 remove(id){this.state.records=this.state.records.filter(record=>record.id!==id);this.emit();}
 dispose(){this.disposed=true;this.serial++;this.abort?.abort();this.state.records=[];}
}
