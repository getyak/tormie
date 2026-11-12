import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ClientDraftStore } from './client-drafts.mjs';
const failure=(message,status=403)=>Object.assign(new Error(message),{status});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

const conflict=()=>failure('This draft changed after recording started. Its current content and the retained original are kept.',409);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function appendOriginalDelta(baseline,current,incoming){
  if(!object(current)||!object(incoming)||!Array.isArray(incoming.attachments))throw conflict();
  const before=baseline===null?{}:baseline;if(!object(before))throw conflict();
  // A stale whole payload may carry unchanged envelope fields, but it cannot
  // change text or other editor state. Capture envelopes may omit old fields;
  // the merge below preserves every current field and applies no deletions.
  for(const [key,value]of Object.entries(incoming))if(key!=='attachments'){
    if(key==='version'&&value===1&&(before.version===undefined||before.version===1))continue;
    if(key==='updatedAt'&&typeof value==='string'&&Number.isFinite(Date.parse(value)))continue;
    if(!Object.hasOwn(before,key)||digest(value)!==digest(before[key]))throw conflict();
  }
  function indexed(value){
    if(value===undefined)value=[];if(!Array.isArray(value))throw conflict();const result=new Map();
    for(const item of value){if(!object(item)||typeof item.id!=='string'||!item.id||result.has(item.id))throw conflict();result.set(item.id,item);}return result;
  }
  const previous=indexed(before.attachments),present=indexed(current.attachments),candidate=indexed(incoming.attachments);const added=[];
  for(const [id,item]of candidate){
    if(previous.has(id)){if(digest(item)!==digest(previous.get(id)))throw conflict();continue;}
    if(!object(item.blob)||item.blob.$tormieOriginal!==1||typeof item.blob.id!=='string')throw conflict();
    if(present.has(id)){if(digest(item)!==digest(present.get(id)))throw conflict();}
    else added.push(item);
  }
  if(![...candidate.keys()].some(id=>!previous.has(id)))throw conflict();
  // Never resurrect baseline attachments removed by the current owner, or
  // replace an ID already used by a newer original.
  return {...current,attachments:[...(current.attachments||[]),...added]};
}

// Process-local capability: exact draft key, original store, PUT only. Never a
// service/session credential. Completed writes live in the ordinary durable store.
export class DraftRetention {
  constructor({getStore=()=>null,now=()=>Date.now(),ttl=30*60*1000,maxLeases=64,maxBytes=30*1024*1024}={}) {
    this.getStore=getStore;this.now=now;this.ttl=ttl;this.maxLeases=maxLeases;this.maxBytes=maxBytes;this.leases=new Map();
  }
  prune(){for(const [token,entry]of this.leases)if(entry.expires<=this.now())this.leases.delete(token);}
  issue(store,key,{fresh=false}={}){
    const baseline=new ClientDraftStore(store).read(key),baselineHash=digest(baseline);
    this.prune();if(!fresh)for(const [token,entry]of [...this.leases].reverse())if(entry.store.directory===store.directory&&entry.key===key&&!entry.committed)return token;
    if(this.leases.size>=this.maxLeases)throw failure('Too many unfinished local drafts. Finish or reopen one before recording.',429);
    const token=randomBytes(32).toString('base64url');this.leases.set(token,{store,key,baseline,baselineHash,expires:this.now()+this.ttl,assets:new Map(),bytes:0,committed:null});return token;
  }
  entry(token){this.prune();const entry=typeof token==='string'&&this.leases.get(token);if(!entry)throw failure('This local draft retention window ended. Keep the original in this tab.');return entry;}
  local(entry){
    const current=this.getStore();let store=entry.store;
    if(current?.directory===store.directory)store=current;
    else {const data=JSON.parse(readFileSync(store.path,'utf8'));if(JSON.stringify(data.owner)!==JSON.stringify(store.data.owner))throw failure('The original workspace could not be verified.',409);store.data=data;}
    return new ClientDraftStore(store);
  }
  putAsset(token,id,bytes,type){
    const entry=this.entry(token),data=Buffer.from(bytes),sha256=createHash('sha256').update(data).digest('hex'),known=entry.assets.get(id);
    if(entry.committed&&!known)throw failure('This retained draft is already complete.',409);
    if(known&&(known.sha256!==sha256||known.type!==type))throw failure('This retained original already has different bytes.',409);
    if(!known&&(entry.assets.size>=16||entry.bytes+data.length>this.maxBytes))throw failure('This interrupted capture exceeds its local retention limit.',413);
    const result=this.local(entry).putAsset(id,data,type);
    if(!known){entry.assets.set(id,{sha256,type});entry.bytes+=data.length;}return result;
  }
  save(token,key,value){
    const entry=this.entry(token);if(key!==entry.key)throw failure('This retention grant belongs to another draft.');
    const checksum=digest(value);if(entry.committed){if(entry.committed!==checksum)throw failure('This retained draft is already complete.',409);return {saved:true};}
    const local=this.local(entry);
    // Every encoded original must either predate the grant or be one of its
    // bounded writes. Missing IDs cannot create dangling recovery receipts.
    const visit=(item,depth=0)=>{if(depth>30)throw failure('This retained draft is too complex.',400);if(item&&typeof item==='object'){if(item.$tormieOriginal===1){local.readAsset(item.id);return;}for(const child of Object.values(item))visit(child,depth+1);}};visit(value);
    const current=local.read(entry.key);
    const next=digest(current)===entry.baselineHash?value:appendOriginalDelta(entry.baseline,current,value);
    const receipt=local.save(entry.key,next);entry.committed=checksum;return receipt;
  }
}
