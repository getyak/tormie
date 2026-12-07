import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const maximumPage = 256 * 1024;
const maximumPages = 8;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const states = new WeakMap();
const file = store => join(store.directory, 'recent-conversations.json');
const scope = store => [store.data.owner.origin, store.data.owner.id].join('\n');

function cacheKey(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  if (path === '/conversation' || /^\/agents\/(?:tormie|[a-f\d-]{36})\/conversation$/i.test(path)) return path;
  const url = new URL(path, 'http://mac.invalid');
  const id = url.searchParams.get('conversation_id');
  return url.pathname === '/messages' && url.searchParams.size === 2 && url.searchParams.get('limit') === '50' && uuid.test(id || '')
    ? 'messages:' + id : null;
}
function pagesFor(store) {
  if (states.has(store)) return states.get(store);
  let pages = {};
  try {
    const bytes = readFileSync(file(store));
    if (bytes.length <= (maximumPage + 1024) * maximumPages) {
      const envelope = JSON.parse(bytes);
      if (envelope.owner === scope(store) && envelope.pages) pages = envelope.pages;
    }
  } catch { /* The account can still use its normal service reads. */ }
  states.set(store,pages);
  return pages;
}
export function readCachedChat(store, path) {
  const key=cacheKey(path);
  if(!key||!store?.directory||!store.data.owner)return null;
  return pagesFor(store)[key]?.data||null;
}
export function rememberChatRead(store, path, result) {
  const key=cacheKey(path);
  if(!key||!store?.directory||!store.data.owner)return;
  let data;
  if(key.startsWith('messages:')){
    const id=key.slice('messages:'.length);
    if(!Array.isArray(result?.messages)||result.conversation_id&&result.conversation_id!==id)return;
    data={conversation_id:id,messages:result.messages.slice(-50),cached:true};
  }else{
    const row=result?.conversation;
    if(!uuid.test(row?.id||''))return;
    data={conversation:{id:row.id,...(row.agent_id?{agent_id:row.agent_id}:{}),is_primary:row.is_primary===true,kind:row.kind,title:row.title},cached:true};
  }
  const encoded=JSON.stringify(data);
  if(Buffer.byteLength(encoded)>maximumPage)return;
  const prior=pagesFor(store);
  if(JSON.stringify(prior[key]?.data)===encoded)return;
  const pages=Object.fromEntries(Object.entries({...prior,[key]:{data,at:Date.now()}}).sort((a,b)=>b[1].at-a[1].at).slice(0,maximumPages));
  const destination=file(store),temporary=destination+'.'+randomUUID();
  try{
    writeFileSync(temporary,JSON.stringify({owner:scope(store),pages}),{mode:0o600,flag:'wx'});
    renameSync(temporary,destination);
  }catch{/* Live account reads remain available. */}
  finally{try{rmSync(temporary,{force:true});}catch{/* Derived file cleanup. */}}
  states.set(store,pages);
}
