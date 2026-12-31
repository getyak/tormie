const hasSortScope=(result,sort)=>result.sort_scope===sort||sort==='newest'&&result.sort_scope===undefined;
const bound = value => value ? JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]) : '';
const changed = () => Object.assign(new Error('The account changed. Reopen this workspace.'),{status:409,code:'workspace_changed'});

export function createMacRequest({getIdentity}) {
  return async function request(path,{method='GET',body,headers={},idempotencyKey,expectedUserID,expectedOrigin,expectedGeneration,identity:expectedIdentity,signal,responseType}={}) {
    const identity=getIdentity(),snapshot=bound(identity);
    if(!identity||!snapshot||(expectedIdentity&&bound(expectedIdentity)!==snapshot))throw changed();
    if((expectedUserID&&identity.userId!==expectedUserID)||(expectedOrigin&&identity.origin!==expectedOrigin)||(expectedGeneration!==undefined&&identity.generation!==expectedGeneration))throw changed();
    if(typeof path!=='string'||!path.startsWith('/')||path.startsWith('//'))throw new Error('Choose a shared account action.');
    const toolHeader = path === '/messages/message-only' ? {} : { 'X-Tormie-Chat-Tools': '1' };
    return hostRequest('/api/shared'+path,{method,body,headers:{...toolHeader,...headers,...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},identity,snapshot,getIdentity,signal,responseType});
  };
}

export function createMacDeviceRequest({getIdentity}) {
  const allowed=new Set(['preferences','account/sync','records/review']);
  return (path,{identity=getIdentity(),...options}={})=>{
    if(!allowed.has(path))throw new Error('Choose an available device setting.');
    return hostRequest('/api/'+path,{...options,identity,getIdentity});
  };
}

export function createMacLibraryReader({ getIdentity }) {
  return async ({ query = '', type = '', entityID = '', home=false, identity, signal }) => {
    const params = new URLSearchParams(home?{home:'1'}:{ q: query, type, entity: entityID });
    const { data } = await hostRequest('/api/library/local-browse?' + params, { identity, getIdentity, signal });
    return data;
  };
}

function noteListParams({query='',tag='',from='',before='',sort='newest'}={}) {
 const params=new URLSearchParams({sort});
 if(query){params.set('q',query);params.set('match','keywords');params.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');}
 if(tag)params.set('tag',tag);
 if(from)params.set('captured_from',from);
 if(before)params.set('captured_before',before);
 return params;
}

export function createMacCalendarReader({getIdentity}) {
 return (params,{signal,identity=getIdentity()}={}) =>
  hostRequest('/api/local-calendar?'+params,{identity,getIdentity,signal});
}

export function createMacLocalNoteReader({getIdentity}) {
 return async ({query='',tag='',from='',before='',sort='newest',cursor=null,signal,identity=getIdentity()})=>{
  let offset=0,revision;
  if(cursor){
   let scope;
   try{scope=JSON.parse(decodeURIComponent(cursor.slice(7)));}catch{throw changed();}
   if(scope.query!==query||scope.tag!==tag||scope.from!==from||scope.before!==before||(scope.sort||'newest')!==sort||!Number.isSafeInteger(scope.offset))throw changed();
   ({offset,revision}=scope);
  }
  const local=noteListParams({query,tag,from,before,sort});
  local.set('offset',String(offset));
  const result=await hostRequest('/api/records/page?'+local,{identity,getIdentity,signal});
  if(revision!==undefined&&revision!==result.revision)throw Object.assign(new Error('Cached notes changed. Refresh before continuing.'),{status:409});
  return {records:result.records.map(record=>({...record,captured_at:record.captured_at||record.capturedAt||record.createdAt})),cached:true,sort_scope:result.sort_scope,tag_scope:tag||null,capture_scope:result.capture_scope,total:result.total,next_cursor:result.nextOffset===null?null:'device:'+encodeURIComponent(JSON.stringify({offset:result.nextOffset,revision:result.revision,query,tag,from,before,sort}))};
 };
}

export function createMacNoteReader({getIdentity,request,readLocal=createMacLocalNoteReader({getIdentity})}) {
 return async ({query='',tag='',from='',before='',sort='newest',cursor=null,signal,identity=getIdentity(),knownRevision})=>{
  const scope={query,tag,from,before,sort,cursor,signal,identity};
  if(cursor?.startsWith('device:'))return readLocal(scope);
  const params=noteListParams(scope);
  params.set('limit','50');
  if(query)params.set('search_order','exact_first');
  if(cursor)params.set('cursor',cursor);
  if(knownRevision&&!cursor)params.set('if_revision',knownRevision);
  try{
   const result=await request('/records?'+params,{identity,signal});
   if(hasSortScope(result,sort)&&((!from&&!before)||(result.capture_scope?.from===(from||null)&&result.capture_scope?.before===(before||null))))return result;
   if(cursor)throw changed();
  }catch(error){
   if(error.name==='AbortError'||error.status&&error.status<500||cursor)throw error;
  }
  return readLocal(scope);
 };
}

export function createMacOriginalReader({getIdentity}) {
 return async ({id,version,identity})=>{
  const query=version===undefined?'':'?version='+encodeURIComponent(version);
  const {data}=await hostRequest('/api/records/local-original/'+encodeURIComponent(id)+query,{identity,getIdentity});
  return data;
 };
}

export function createMacChatReader({getIdentity}) {
 return async (path,identity=getIdentity())=>{
  const {data}=await hostRequest('/api/chat/local-head?'+new URLSearchParams({path}),{identity,getIdentity});
  return data;
 };
}

export function createMacNoteEditor({getIdentity}) {
 return (id, {text,expectedVersion,receipt,files=[],removed=[],capturePlace,voiceCorrection,identity=getIdentity()})=>
  hostRequest('/api/records/'+encodeURIComponent(id)+'/queue-edit',{method:'POST',body:{text,expectedVersion,receipt,files,removed,...(voiceCorrection?{voiceCorrection}:{}),...(capturePlace!==undefined?{capturePlace}:{})},identity,getIdentity});
}

async function hostRequest(path,options={}) {
  const {method='GET',body,headers={},identity,snapshot=bound(identity),getIdentity,signal,retried=false}=options;
  if(!identity||snapshot!==bound(getIdentity()))throw changed();
  const binary=body instanceof Blob;
  const response=await fetch(path,{method,credentials:'same-origin',cache:'no-store',signal,headers:{Accept:'application/json','X-Tormie-Prototype':'1','X-Tormie-Workspace':identity.workspaceKey,'X-Tormie-Epoch':String(identity.generation),...(body!==undefined?{'Content-Type':binary?(body.type||'application/octet-stream'):'application/json'}:{}),...headers},body:body===undefined?undefined:binary?body:JSON.stringify(body)});
  // A restarted helper issues a new prototype cookie. Take it once and retry, so an
  // open page recovers instead of retrying the same rejected request forever.
  if(response.status===401&&response.headers.get('X-Tormie-Prototype-Session')==='required'&&!retried){
    try{await fetch('/',{credentials:'same-origin',cache:'no-store',signal});}catch(error){if(error.name==='AbortError')throw error;}
    return hostRequest(path,{...options,retried:true});
  }
  if(options.responseType==='events' && response.ok){
    if(snapshot!==bound(getIdentity())){await response.body?.cancel();throw changed();}
    return response;
  }
  const json=String(response.headers.get('content-type')||'').includes('json');
  const result=json?await response.json():await response.blob();
  if(snapshot!==bound(getIdentity()))throw changed();
  if(!response.ok)throw Object.assign(new Error(result.error?.message||result.error||'This account action did not finish. Your draft is kept.'),{status:response.status,code:result.code||result.error?.code,...(result.asset?{asset:result.asset}:{})});
  return result;
}

/** The changing local helper port never owns the durable draft identity. */
export function createMacDraftAdapter({getIdentity}) {
  const owners=new Map();
  const ownerState=identity=>{const id=bound(identity);if(!id)throw changed();if(!owners.has(id))owners.set(id,{drafts:new Map(),assets:new Map()});return owners.get(id);};
  const keyFor=(key,identity)=>{
    let parts;try{parts=JSON.parse(key);}catch{throw changed();}
    if(!Array.isArray(parts)||parts.length!==5||parts[0]!=='tormie-workspace-draft-v1'||parts[1]!==identity?.origin||parts[2]!==identity?.userId?.toLowerCase()||parts[4]!==identity?.workspaceKey||typeof parts[3]!=='string'||!parts[3]||parts[3].length>200)throw changed();return key;
  };
  const active=identity=>bound(identity)===bound(getIdentity());
  async function retained(path,{body,token}){
    const binary=body instanceof Blob;
    const response=await fetch('/api/client-drafts/retained'+path,{method:'PUT',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Tormie-Prototype':'1','X-Tormie-Draft-Retention':token,'Content-Type':binary?(body.type||'application/octet-stream'):'application/json'},body:binary?body:JSON.stringify(body)});
    const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||'This original remains in this tab.'),{status:response.status});return result;
  }
  async function assetIdentity(blob){
    const type=new TextEncoder().encode(blob.type+'\0');const bytes=new Uint8Array(await blob.arrayBuffer());const all=new Uint8Array(type.length+bytes.length);all.set(type);all.set(bytes,type.length);
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',all))].map(n=>n.toString(16).padStart(2,'0')).join('');
    return hash.slice(0,8)+'-'+hash.slice(8,12)+'-4'+hash.slice(13,16)+'-8'+hash.slice(17,20)+'-'+hash.slice(20,32);
  }
  async function encode(value,identity,state,entry,depth=0){
    if(depth>30)throw new Error('This draft is too complex to keep.');
    if(value instanceof Blob){
      const content=await assetIdentity(value);let checkpoint=state.assets.get(content);const id=checkpoint?.id||content;
      // A prior upload's receipt is reusable across cloned Blobs and text saves.
      if(!checkpoint){
        const upload=async()=>{if(active(identity))try{return await hostRequest('/api/client-drafts/assets/'+id,{method:'PUT',body:value,identity,getIdentity});}catch(error){if(active(identity)||!entry?.retention)throw error;}if(!entry?.retention)throw changed();return retained('/assets/'+id,{body:value,token:entry.retention});};
        checkpoint={id,promise:upload()};state.assets.set(content,checkpoint);try{await checkpoint.promise;}catch(error){state.assets.delete(content);throw error;}
      }else await checkpoint.promise;
      return {$tormieOriginal:1,id,type:value.type};
    }
    if(Array.isArray(value))return Promise.all(value.map(item=>encode(item,identity,state,entry,depth+1)));
    if(value&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(await Promise.all(Object.entries(value).map(async([key,item])=>[key,await encode(item,identity,state,entry,depth+1)])));
    return value;
  }
  async function decode(value,identity,state,depth=0){
    if(depth>30)throw new Error('This draft could not be opened.');
    if(value&&value.$tormieOriginal===1&&typeof value.id==='string'){
      if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.id))throw new Error('This original could not be verified.');
      const blob=await hostRequest('/api/client-drafts/assets/'+value.id,{identity,getIdentity});state.assets.set(await assetIdentity(blob),{id:value.id,promise:Promise.resolve()});return blob;
    }
    if(Array.isArray(value))return Promise.all(value.map(item=>decode(item,identity,state,depth+1)));
    if(value&&typeof value==='object')return Object.fromEntries(await Promise.all(Object.entries(value).map(async([key,item])=>[key,await decode(item,identity,state,depth+1)])));
    return value;
  }
  const query=(key,retain=false)=>'/api/client-drafts?key='+encodeURIComponent(key)+(retain?'&retain=1':'');
  function view(pinned){
    return {
      async keys(){const identity=pinned||getIdentity();if(!active(identity))throw changed();return (await hostRequest('/api/client-drafts?keys=1',{identity,getIdentity})).keys;},
      forIdentity(identity){const owner=Object.freeze({...identity});if(!active(owner)&&!owners.has(bound(owner)))throw changed();return view(owner);},
      prepareRetention(key){const identity=pinned||getIdentity();if(!active(identity))throw changed();return this.read(key,{retain:true});},
      async readMetadata(key){
        const identity=pinned||getIdentity();keyFor(key,identity);if(!active(identity))throw changed();
        return (await hostRequest(query(key),{identity,getIdentity})).value;
      },
      async read(key,{retain=false}={}){
        const identity=pinned||getIdentity();keyFor(key,identity);const state=ownerState(identity);
        if(!active(identity)){if(!state.drafts.has(key))throw changed();return structuredClone(state.drafts.get(key).value);}
        const result=await hostRequest(query(key,retain),{identity,getIdentity});
        // Renew the owner-bound grant on each take. Reuse already materialized
        // originals only if the helper returned exactly the same manifest.
        const cached=state.drafts.get(key);
        if(retain && cached?.manifest && cached.manifest===JSON.stringify(result.value)){
          cached.retention=result.retention;
          return structuredClone(cached.value);
        }
        const value=await decode(result.value,identity,state);
        state.drafts.set(key,{value:structuredClone(value),retention:result.retention,manifest:JSON.stringify(result.value)});
        return value;
      },
      async save(key,value){
        const identity=pinned||getIdentity();keyFor(key,identity);const state=ownerState(identity),entry=state.drafts.get(key);const encoded=await encode(value,identity,state,entry);
        let result;
        if(active(identity))try{result=await hostRequest(query(key),{method:'PUT',body:{value:encoded},identity,getIdentity});}catch(error){if(active(identity)||!entry?.retention)throw error;}
        if(!result){if(!entry?.retention)throw changed();result=await retained('',{body:{key,value:encoded},token:entry.retention});}
        state.drafts.set(key,{value:structuredClone(value),retention:result.retention||entry?.retention,manifest:JSON.stringify(encoded)});
      },
      async remove(key,options={}){const identity=pinned||getIdentity();keyFor(key,identity);if(!active(identity))throw changed();const result=await hostRequest(query(key),{method:'DELETE',...(Object.hasOwn(options,'expectedKey')?{body:{expectedKey:options.expectedKey}}:{}),identity,getIdentity});if(result.removed!==false)ownerState(identity).drafts.delete(key);return result;},
    };
  }
  return view(null);
}
