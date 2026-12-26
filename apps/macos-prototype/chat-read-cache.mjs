import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const {cardHead, committedReply, mergeMessageReceipt, resolveRows, runEventDecoder} = await import(
  existsSync(new URL('./web/conversation-timeline.mjs',import.meta.url))
    ? './web/conversation-timeline.mjs' : '../web/conversation-timeline.mjs');

export {runEventDecoder};
const maximumPage = 4 * 1024 * 1024;
const maximumPart = (maximumPage - 4096) / 2;
const maximumCacheBytes = (maximumPage + 1024) * 3;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const states = new WeakMap();
const file = store => join(store.directory, 'recent-conversations.json');
const scope = store => [store.data.owner.origin, store.data.owner.id].join('\n');

function fitTail(rows, budget) {
  const kept = [];
  let remaining = budget;
  for (let i = rows.length - 1; i >= 0; i--) {
    const bytes = Buffer.byteLength(JSON.stringify(rows[i])) + 1;
    if (bytes > remaining && kept.length) break;
    remaining -= bytes;
    kept.push(rows[i]);
  }
  return kept.reverse();
}
function fitHead(rows, budget) {
  const kept = [];
  let remaining = budget;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > remaining && kept.length) break;
    remaining -= bytes;
    kept.push(row);
  }
  return kept;
}

function cacheKey(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  if (path === '/conversation' || /^\/agents\/(?:tormie|[a-f\d-]{36})\/conversation$/i.test(path)) return path;
  const url = new URL(path, 'http://mac.invalid');
  if(url.pathname==='/conversations/card-context' && uuid.test(url.searchParams.get('record_id')||'') &&
      !url.searchParams.has('space_version')){
    url.searchParams.sort();
    return 'card:'+url.searchParams;
  }
  const id = url.searchParams.get('conversation_id');
  url.searchParams.delete('timeline');
  return url.pathname === '/messages' && url.searchParams.size === 2 && url.searchParams.get('limit') === '50' && uuid.test(id || '')
    ? 'messages:' + id : null;
}
function stateFor(store) {
  const owner = scope(store);
  const existing = states.get(store);
  if (existing?.owner === owner) return existing;
  const state = {owner, pages:{}, reads:new Map(), access:0};
  try {
    const bytes = readFileSync(file(store));
    if (bytes.length <= maximumCacheBytes) {
      const envelope = JSON.parse(bytes);
      if (envelope.owner === owner && envelope.pages) state.pages = envelope.pages;
    }
  } catch { /* The account can still use its normal service reads. */ }
  states.set(store,state);
  return state;
}
function persist(store, state) {
  const destination = file(store), temporary = destination + '.' + randomUUID();
  try {
    writeFileSync(temporary, JSON.stringify({owner:state.owner,pages:state.pages}), {mode:0o600,flag:'wx'});
    renameSync(temporary,destination);
  } catch { /* A cache write must not fail a confirmed send. */ }
  finally { try { rmSync(temporary,{force:true}); } catch {} }
}
function put(store, key, data) {
  const state = stateFor(store);
  const encoded = JSON.stringify(data);
  if (Buffer.byteLength(encoded) > maximumPage || JSON.stringify(state.pages[key]?.data) === encoded) return;
  const pages = {...state.pages, [key]:{data,at:Date.now()}};
  // Browsing secondary conversations must never evict Main or its latest page.
  const pinned = new Set(['/conversation','messages:' + pages['/conversation']?.data?.conversation?.id]);
  // A card routing entry is much smaller than a history page. Keep the
  // existing file budget without evicting a full chat for a small pointer.
  let remaining = maximumCacheBytes - Buffer.byteLength(JSON.stringify({owner:state.owner,pages:{}}));
  state.pages = Object.fromEntries(Object.entries(pages)
    .sort(([a,x],[b,y]) => Number(pinned.has(b))-Number(pinned.has(a)) || y.at-x.at)
    .filter(([name,entry]) => {
      const bytes = Buffer.byteLength(JSON.stringify({[name]:entry}));
      if (bytes > remaining) return false;
      remaining -= bytes;
      return true;
    }));
  persist(store,state);
}
export function readCachedChat(store, path) {
  const key = cacheKey(path);
  if (!key || !store?.directory || !store.data.owner) return null;
  const {pages} = stateFor(store);
  const data = pages[key]?.data;
  if(key.startsWith('card:')){
    const head=cardHead(path,data,store.data.owner.id);
    if(!head)return null;
    const latest=head.conversation && pages['messages:'+head.conversation.id]?.data;
    return {...head,latest,previousAI:pages['/conversation']?.data?.previousAI ?? pages.privacy?.data?.previousAI};
  }
  if (key !== '/conversation') return data || null;
  if (!uuid.test(data?.conversation?.id || '')) return null;
  const latest = pages['messages:'+data.conversation.id]?.data;
  return {...data, latest};
}

// A page request started before a write must not erase its receipt when it
// arrives late. Only the most recent overlapping read may replace that page.
export function beginChatRead(store, path) {
  if (!store?.directory || !store.data.owner) return;
  const receipt = /^\/runs\/([a-f\d-]{36})\?receipt=1$/i.exec(path);
  if (receipt) {
    const state=stateFor(store), access=state.access;
    return result => {
      if (!store.data.owner || stateFor(store)!==state || access!==state.access) return;
      const id=result?.run?.conversation_id;
      if (uuid.test(id||'') && uuid.test(result?.message?.id||'') &&
          committedReply(result,receipt[1],store.data.owner.id,id)) rememberMessage(store,result.message);
    };
  }
  const context = /^\/conversations\/([a-f\d-]{36})\/context$/i.exec(path);
  const key = context ? path : cacheKey(path);
  if (!key) return;
  const state = stateFor(store), ticket = Symbol();
  state.reads.set(key,ticket);
  return (result, status) => {
    if (state.reads.get(key) !== ticket || !store.data.owner || stateFor(store) !== state) return;
    state.reads.delete(key);
    if ([401,403,404,410].includes(status)) {
      state.access++;
      const page = context ? 'messages:'+context[1] : key;
      const main = 'messages:'+state.pages['/conversation']?.data?.conversation?.id;
      if (page === '/conversation' || page === main) {
        delete state.pages[main];
        delete state.pages['/conversation'];
        state.reads.clear();
      } else {
        if(page.startsWith('card:')){
          const thread=state.pages[page]?.data?.conversation?.id;
          if(thread && 'messages:'+thread!==main){
            delete state.pages['messages:'+thread];
            state.reads.delete('messages:'+thread);
          }
        }
        delete state.pages[page];
        state.reads.delete(page);
      }
      persist(store,state);
    } else if (result && context) rememberChatContext(store,path.slice(1),result);
    else if (result) rememberChatRead(store,path,result);
  };
}
export function rememberChatRead(store, path, result) {
  const key = cacheKey(path);
  if (!key || !store?.directory || !store.data.owner) return;
  const state = stateFor(store);
  if(key.startsWith('card:')){
    const head=cardHead(path,result,store.data.owner.id);
    if(head && (!head.conversation || uuid.test(head.conversation.id)))put(store,key,head);
    else if(state.pages[key]){delete state.pages[key];persist(store,state);}
    return;
  }
  if (key.startsWith('messages:')) {
    const id = key.slice('messages:'.length);
    if (!Array.isArray(result?.messages) || result.conversation_id && result.conversation_id !== id) return;
    const prior = state.pages[key]?.data;
    const ordered = result.timeline ? resolveRows(result.timeline.messages,result.messages,
      prior?.messages||[],id,{tailOnly:true}) : result.messages;
    if (!ordered) return;
    // Interactive views and their tags stay in this account-bound mailbox.
    // A visibility change alters the server tag, so the next timeline read
    // replaces the cached row. A revoked read removes the page before this.
    const messages = ordered.slice(-50);
    if (messages.some(m => !m || m.conversation_id && m.conversation_id !== id || m.user_id && m.user_id !== store.data.owner.id)) return;
    let runs = prior?.runs || [];
    if (Array.isArray(result.runs)) {
      const resolved = result.timeline?.runs
        ? resolveRows(result.timeline.runs,result.runs,runs,id) : result.runs;
      if (!resolved) return;
      // Keep decisions out of the mailbox: only terminal runs whose tool
      // requests finished without an open or live decision are restoreable.
      const terminalTools = new Set(['complete','failed','cancelled','denied','uncertain']);
      const cacheable = run => Boolean(run && uuid.test(run.id||'') && run.conversation_id===id &&
        (!run.user_id || run.user_id === store.data.owner.id) &&
        ['complete','failed','cancelled'].includes(run.status) &&
        !run.question && (run.tool_requests||[]).every(item=>item && terminalTools.has(item.status)));
      runs = resolved.filter(cacheable).slice(0,20);
    }
    // Keep whole messages and recent terminal runs in bounded local storage.
    // Messages are oldest-first; runs are newest-first.
    const keptMessages = fitTail(messages,maximumPart);
    const keptRuns = fitHead(runs,maximumPart);
    put(store,key,{conversation_id:id,messages:keptMessages,cached:true,
      ...(keptRuns.length?{runs:keptRuns}:{})});
    return;
  }
  const row = result?.conversation;
  if (!uuid.test(row?.id||'') || row.user_id && row.user_id !== store.data.owner.id) return;
  const prior = state.pages[key]?.data;
  const data = prior?.conversation?.id === row.id ? prior : {};
  put(store,key,{...data, conversation:{id:row.id,...(row.agent_id?{agent_id:row.agent_id}:{}),is_primary:row.is_primary===true||row.is_primary===1,kind:row.kind,title:row.title},cached:true});
}

export function rememberChatContext(store, path, result) {
  if (!store?.directory || !store.data.owner) return;
  const main = stateFor(store).pages['/conversation']?.data;
  if (!main?.conversation) {
    if(path==='privacy' && result?.user_id===store.data.owner.id)put(store,'privacy',{previousAI:result.ai_processing===true});
    return;
  }
  if (path === 'privacy' && result?.user_id === store.data.owner.id) {
    // A hint for staging text offline only. Delivery checks live consent again.
    put(store,'/conversation',{...main,previousAI:result.ai_processing === true});
  } else if (path === 'conversations/'+main.conversation.id+'/context' &&
      (!result?.conversation || result.conversation.id === main.conversation.id)) {
    const revision = result?.context?.revision;
    if (Number.isSafeInteger(revision) && revision > (main.revision || 0)) put(store,'/conversation',{...main,revision});
  }
}

export function rememberChatReceipt(store, body, result) {
  const message = result?.message, id = message?.conversation_id;
  if (!store?.directory || !store.data.owner || !uuid.test(id||'') || id !== body?.conversation_id ||
      !uuid.test(message.id||'') || message.id !== body.id || message.user_id !== store.data.owner.id ||
      message.role !== 'user' || message.status !== 'complete' || message.text !== body.text) return;
  rememberMessage(store,message);
}

function rememberMessage(store,message) {
  const id=message.conversation_id, state=stateFor(store), key='messages:'+id;
  state.reads.delete(key);
  const messages=state.pages[key]?.data?.messages || [];
  const rows=mergeMessageReceipt(messages,message);
  rememberChatRead(store,'/messages?conversation_id='+id+'&limit=50',{conversation_id:id,messages:rows});
}
