// Only the default first page is eligible. No cookies, session tokens, drafts,
// attachments or search results go into the snapshot store.
export const pageSize = 12;
export const firstPath = '/records?limit=' + pageSize + '&sort=newest';
const tabKey = 'tormie.opening.tab.v1';
const generation = 'tormie.opening.generation.v1';
const hintChannel = 'tormie.opening.hint.v1';
const maxAge = 12 * 60 * 60 * 1000;
const revision = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

function binding() {
  try {
    const value = JSON.parse(sessionStorage.getItem(tabKey));
    if (value && value.generation === localStorage.getItem(generation) &&
        value.origin === location.origin && value.until > Date.now() &&
        typeof value.secret === 'string' && typeof value.user === 'string') return value;
  } catch {}
  return null;
}

async function storage(action) {
  const db = await new Promise((resolve,reject) => {
    const request = indexedDB.open('tormie-opening-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pages');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction('pages','readwrite');
      const request = action(tx.objectStore('pages'));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function forgetOpening(broadcast = true) {
  try {
    sessionStorage.removeItem(tabKey);
    if (broadcast) localStorage.removeItem(generation);
  } catch {}
  if (broadcast) void storage(store => store.clear()).catch(() => {});
}

export function watchOpening(onReset) {
  // A new tab may overlap its first two network reads. Only volunteer the
  // expected UUID, never a snapshot, key, credential or sign-in decision.
  try {
    const channel = new BroadcastChannel(hintChannel);
    channel.onmessage = ({data}) => {
      if (!data?.ask) return;
      const tab = binding();
      if (tab && data.ask === tab.generation)
        channel.postMessage({epoch:tab.generation,user:tab.user});
    };
  } catch {} // Unsupported or partitioned storage uses ordinary discovery.
  addEventListener('storage', event => {
    if (event.key !== generation && event.key !== null) return;
    if (event.newValue || binding()) return;
    forgetOpening(false);
    onReset();
  });
}

function keyFor(tab) {
  const bytes = Uint8Array.from(atob(tab.secret), c => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
}
function parameters(tab, iv) {
  return {name:'AES-GCM',iv,additionalData:encoder.encode(JSON.stringify([tab.origin,tab.user,tab.generation,tab.slot]))};
}
function eligible(page, user) {
  return revision.test(page?.notes_revision) && Array.isArray(page.records) && page.records.length <= pageSize &&
    page.records.every(note => note.id && (!note.user_id || note.user_id === user));
}

async function restore(tab) {
  if (!tab) return null;
  const encrypted = await storage(store => store.get(tab.slot));
  if (!encrypted || encrypted.until <= Date.now()) return null;
  const bytes = await crypto.subtle.decrypt(parameters(tab,encrypted.iv), await keyFor(tab), encrypted.bytes);
  const decoded = JSON.parse(new TextDecoder().decode(bytes));
  // Older snapshots contain just the page. Upgrade on the next verified save.
  const page = decoded.page ?? decoded;
  return binding()?.slot === tab.slot && eligible(page,tab.user) ? {page,profile:decoded.profile} : null;
}

async function fingerprint(text) {
  const bytes = await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
}

export function resumeOpening() {
  const tab = binding();
  if (!tab) return;
  // Start local decryption in parallel with live authentication. Storage
  // pressure must not hold either the sign-in form or retry path hostage.
  const snapshot = Promise.race([restore(tab).catch(()=>null),new Promise(resolve=>setTimeout(()=>resolve(null),1200))]);
  return {
    tab, local:snapshot.then(value=>value?.page),
    revision:revision.test(tab.revision) ? tab.revision : undefined,
    async confirm() {
      const text = (await snapshot)?.profile;
      if (typeof text !== 'string' || await fingerprint(text) !== tab.revision || binding()?.slot !== tab.slot) return;
      const profile = JSON.parse(text);
      if (profile.user?.id === tab.user && profile.session?.realm === location.origin) return profile;
    }
  };
}

export function openingCache(user, expiresAt, profile) {
  let tab = binding();
  if (tab && tab.user !== user) { forgetOpening(); tab = null; }
  try {
    if (!tab) {
      const epoch = localStorage.getItem(generation) || crypto.randomUUID();
      localStorage.setItem(generation,epoch);
      tab = {origin:location.origin,user,generation:epoch,slot:crypto.randomUUID(),
        secret:btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))};
    }
    tab.until = Math.min(Date.now()+maxAge, Date.parse(expiresAt) || Infinity);
    sessionStorage.setItem(tabKey,JSON.stringify(tab));
  } catch { return null; }
  let sequence = 0;
  return {
    valid: () => binding()?.slot === tab.slot,
    invalidate() {
      sequence++;
      if (binding()?.slot === tab.slot) {
        delete tab.revision;
        tab.calendarEpoch=crypto.randomUUID();
        try { sessionStorage.setItem(tabKey,JSON.stringify(tab)); } catch {}
      }
      void storage(store => store.delete(tab.slot)).catch(() => {});
    },
    async save(page) {
      if (!eligible(page,user)) return;
      const ticket = ++sequence;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const tag = profile && await fingerprint(profile);
      const bytes = await crypto.subtle.encrypt(parameters(tab,iv), await keyFor(tab), encoder.encode(JSON.stringify({page,profile})));
      await storage(store => {
        if (ticket !== sequence || binding()?.slot !== tab.slot) return;
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (row) { if (row.value.until <= Date.now()) row.delete(); row.continue(); }
        };
        return store.put({bytes,iv,until:tab.until},tab.slot);
      });
      if (ticket === sequence && binding()?.slot === tab.slot) {
        tab.revision = tag;
        sessionStorage.setItem(tabKey,JSON.stringify(tab));
      }
    }
  };
}

// A prior same-tab binding is only a hint. The server independently checks the
// expected UUID on this GET. No result enters the workspace before auth/session.
export function probeNotes(Client, first, resume) {
  const tab = resume?.tab;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal,first.signal,AbortSignal.timeout(20_000)]);
  const abort = () => controller.abort();
  const client = new Client();
  if (!tab) {
    const start = user => {
      client.bindUser(user);
      const pending = client.request(firstPath,{expectedUserID:user,signal}).catch(()=>null);
      first.notes = {user,pending,abort,valid:()=>!signal.aborted};
    };
    let channel;
    const close = () => { channel?.close(); channel = null; };
    try {
      const epoch = localStorage.getItem(generation);
      if (epoch) {
        channel = new BroadcastChannel(hintChannel);
        channel.onmessage = ({data}) => {
          if (!channel || signal.aborted || data?.epoch !== epoch || !data.user) return;
          try { start(data.user); close(); } catch {} // Ignore invalid UUIDs.
        };
        signal.addEventListener('abort',close,{once:true});
        channel.postMessage({ask:epoch});
      }
    } catch { close(); }
    // Never wait for a sibling tab. If its hint is stale, discard the
    // speculative read and let the verified account load its own page.
    void first.session.then(({user,workspace,session}) => {
      close();
      if (first.notes) {
        if (first.notes.user !== user?.id || session?.realm !== location.origin ||
            workspace?.capabilities?.desktop_application !== true) {
          abort();
          first.notes = undefined;
        }
        return;
      }
      if (signal.aborted || !user || session?.realm !== location.origin ||
          workspace?.capabilities?.desktop_application !== true) return;
      start(user.id);
    }).catch(abort);
    return;
  }
  try { client.bindUser(tab.user); } catch { return; }
  const local = resume.local;
  const pending = local.then(async page => {
    if (!page || signal.aborted) return;
    const result = await client.request(firstPath+'&if_revision='+page.notes_revision,
      {expectedUserID:tab.user,signal});
    if (!result.unchanged) return result;
    if (result.notes_revision === page.notes_revision && !Object.hasOwn(result,'records')) return page;
  }).catch(() => null);
  return {user:tab.user,local,pending,abort,until:tab.until,valid:()=>binding()?.slot === tab.slot};
}

export function scheduleExtras(current) {
  const net = navigator.connection;
  if (!navigator.serviceWorker || net?.saveData || /2g/.test(net?.effectiveType)) return;
  const warm = () => {
    if (current() && navigator.onLine && !document.hidden)
      navigator.serviceWorker.controller?.postMessage('warm-public-tools');
  };
  // Leave the initial paint, account work and first interaction alone.
  setTimeout(() => {
    if (window.requestIdleCallback) window.requestIdleCallback(warm);
    else warm();
  }, 3000);
}

// Card history uses the same expiring, same-tab account proof as Notes.
// Keep it out of the unsent-draft store. Sign-out clears both kinds of page.
export function browserCardCache(owner,path) {
  return browserPageCache(owner,'discussion',path);
}
export function browserCalendarCache(owner,path) {
  return browserPageCache(owner,'calendar',path);
}
function browserPageCache(owner,kind,path) {
  const tab=binding();
  if(!tab || owner?.origin!==tab.origin || owner.userId!==tab.user)return null;
  const valid=()=>{
    const active=binding();
    return active?.slot===tab.slot&&(kind!=='calendar'||tab.calendarEpoch===active.calendarEpoch);
  };
  const slot=fingerprint(kind==='calendar'?JSON.stringify([tab.calendarEpoch,path]):path).then(hash=>tab.slot+':'+kind+':'+hash);
  let sequence=0;
  return {
    async read(){
      const key=await slot;
      const row=await storage(store=>store.get(key));
      if(!row||row.until<=Date.now()||!valid())return null;
      const data=await crypto.subtle.decrypt(parameters({...tab,slot:key},row.iv),await keyFor(tab),row.bytes);
      return valid()?JSON.parse(new TextDecoder().decode(data)):null;
    },
    async write(value){
      const ticket=++sequence,key=await slot;
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const bytes=value && await crypto.subtle.encrypt(parameters({...tab,slot:key},iv),await keyFor(tab),
        encoder.encode(JSON.stringify(value)));
      await storage(store=>{
        if(ticket!==sequence||!valid())return;
        if(!bytes)return store.delete(key);
        return store.put({iv,bytes,until:tab.until},key);
      });
    }
  };
}
