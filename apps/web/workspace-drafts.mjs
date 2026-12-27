import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
// Unsent originals only. Never a credential, history or model-response cache.
const DATABASE = 'tormie-workspace-drafts-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ownedBlobs = new WeakSet();
export class DraftError extends Error {
  constructor(code, message) { super(message); this.name = 'DraftError'; this.code = code; }
}
export function workspaceIdentity(value) {
  // The Mac archive owns drafts across changes of the loopback port. It has
  // no account UUID, service origin or authority to call account endpoints.
  if (value?.workspaceKey === 'demo' && value.origin === 'tormie-local://mac' && value.userId === 'local') {
    return {origin:value.origin,userId:value.userId,generation:value.generation,workspaceKey:value.workspaceKey};
  }
  const userId = value?.userId || value?.accountId || value?.user?.id || value?.id;
  let origin;
  try { const url = new URL(value?.origin); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(); origin = url.origin; } catch { return null; }
  if (!UUID.test(userId || '')) return null;
  return { origin, userId: userId.toLowerCase(), generation: value?.generation ?? null, workspaceKey: value?.workspaceKey ?? null };
}
export const identityKey = identity => identity ? JSON.stringify([identity.origin, identity.userId, identity.generation, identity.workspaceKey]) : '';
const storageFailure = () => new DraftError('draft_storage', say('drafts.storageUnconfirmed'));
const stale = () => new DraftError('draft_identity', say('drafts.accountChanged'));
const valueOf = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** A host adapter must commit original Blob bytes durably before save resolves.
 * Its read/save/remove keys are namespaced by service origin + canonical UUID.
 * A JSON-only bridge must encode/decode Blobs at its own boundary, never silently
 * stringify them. Host storage is independent from the account's sent records. */
export class WorkspaceDrafts {
  constructor({ getIdentity, origin = globalThis.location?.origin, userId, accountId, adapter = null, indexedDB = globalThis.indexedDB } = {}) {
    this.getIdentity = getIdentity || (() => ({ origin, userId: userId || accountId }));
    this.adapter = adapter;
    this.indexedDB = indexedDB;
    this.database = null;
  }
  context(key) {
    const identity = workspaceIdentity(this.getIdentity());
    if (!identity) throw stale();
    if (typeof key !== 'string' || !key || key.length > 200) throw new DraftError('draft_key', say('drafts.invalidName'));
    return { identity, key: JSON.stringify(['tormie-workspace-draft-v1', identity.origin, identity.userId, key, identity.workspaceKey]) };
  }
  check(identity) { if (identityKey(identity) !== identityKey(workspaceIdentity(this.getIdentity()))) throw stale(); }
  // Captured-owner storage lets a stopped original finish local retention after
  // sign-out. It grants no network authority and cannot read another owner.
  forIdentity(identity) {
    const pinned = workspaceIdentity(identity); if (!pinned) throw stale();
    const storage = new WorkspaceDrafts({ getIdentity: () => pinned, adapter: this.adapter?.forIdentity ? this.adapter.forIdentity(pinned) : this.adapter, indexedDB: this.indexedDB });
    storage.open = () => this.open();
    return storage;
  }
  async open() {
    if (!this.database) this.database = new Promise((resolve, reject) => {
      let request;
      try { request = this.indexedDB.open(DATABASE, 1); } catch { reject(storageFailure()); return; }
      request.onupgradeneeded = () => request.result.createObjectStore('drafts');
      request.onerror = () => reject(storageFailure());
      request.onblocked = () => reject(storageFailure());
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => { database.close(); this.database = null; };
        resolve(database);
      };
    }).catch(error => { this.database = null; throw error; });
    return this.database;
  }
  async execute(mode, operation) {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      let transaction, result;
      try {
        transaction = database.transaction('drafts', mode, mode === 'readwrite' ? { durability: 'strict' } : {});
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(storageFailure()); transaction.onerror = () => {};
        const request = operation(transaction.objectStore('drafts'));
        valueOf(request).then(value => { result = value; }, () => { try { transaction.abort(); } catch { reject(storageFailure()); } });
      } catch { try { transaction?.abort(); } catch {} reject(storageFailure()); }
    });
  }
  async keys(prefix) {
    const context=this.context(prefix),raw=this.adapter?(this.adapter.keys?await this.adapter.keys():[]):await this.execute('readonly',store=>store.getAllKeys());this.check(context.identity);
    const scope=JSON.parse(context.key);return raw.flatMap(value=>{try{const key=JSON.parse(value);return key.length===5&&key[0]===scope[0]&&key[1]===scope[1]&&key[2]===scope[2]&&key[4]===scope[4]&&typeof key[3]==='string'&&key[3].startsWith(prefix)?[key[3]]:[];}catch{return [];}});
  }
  prepareRetention(key) {
    // The adapter keeps the pinned snapshot. Recording only needs the grant,
    // not another copy of every attachment in that snapshot.
    return this.read(key, { retain: true, project: this.adapter?.prepareRetention ? () => null : undefined });
  }
  async read(key, { retain = false, project, metadataOnly = false } = {}) {
    const context = this.context(key);
    let value;
    try {
      if (this.adapter) {
        const read = retain && this.adapter.prepareRetention ? this.adapter.prepareRetention
          : metadataOnly && project && this.adapter.readMetadata ? this.adapter.readMetadata : this.adapter.read;
        value = await read.call(this.adapter, context.key);
      } else value = await this.execute('readonly', store => store.get(context.key));
    }
    catch (error) { if (error instanceof DraftError) throw error; throw storageFailure(); }
    this.check(context.identity);
    const selected = project ? project(value ?? null) : value ?? null;
    // IndexedDB's Blob may reference a temporary WebKit backing file. Materialize
    // owned bytes before previews or subsequent saves can outlive that handle.
    let materialized;
    try { materialized = await cloneOriginals(selected); } catch { throw storageFailure(); }
    this.check(context.identity);
    return materialized;
  }
  async save(key, value) {
    const context = this.context(key);
    // Own picker-backed File bytes before storage (required by persistent WebKit).
    const originalOwner = identityKey(context.identity);
    const snapshot = await cloneOriginals(value);
    if (originalOwner !== identityKey(workspaceIdentity(this.getIdentity()))) throw stale();
    try { if (this.adapter) await this.adapter.save(context.key, snapshot); else await this.execute('readwrite', store => store.put(snapshot, context.key)); }
    catch (error) { if (error instanceof DraftError) throw error; throw storageFailure(); }
    this.check(context.identity);
    return snapshot;
  }
  async remove(key, options = {}) {
    const context=this.context(key);let result;
    try {
      if(this.adapter)result=await this.adapter.remove(context.key,options);
      else if(Object.hasOwn(options,'expectedKey')){
        const database=await this.open();this.check(context.identity);
        result=await new Promise((resolve,reject)=>{
          let transaction,outcome={removed:false,changed:true};
          try{transaction=database.transaction('drafts','readwrite',{durability:'strict'});const store=transaction.objectStore('drafts'),read=store.get(context.key);read.onsuccess=()=>{if((read.result?.key??null)!==options.expectedKey)return;store.delete(context.key);outcome={removed:true};};transaction.oncomplete=()=>resolve(outcome);transaction.onabort=()=>reject(storageFailure());transaction.onerror=()=>{};}catch{transaction?.abort();reject(storageFailure());}
        });
      }else{await this.execute('readwrite',store=>store.delete(context.key));result={removed:true};}
    }catch(error){if(error instanceof DraftError)throw error;throw storageFailure();}
    this.check(context.identity);return result||{removed:true};
  }

  async close() { if (this.database) (await this.database).close(); this.database = null; }
}
async function cloneOriginals(value) {
  if (value instanceof Blob) {
    if (ownedBlobs.has(value)) return value;
    // A new Blob made from an ArrayBuffer owns its immutable bytes. The same
    // object can be checkpointed without copying it again. Storage reads and
    // picker-backed Files still need their own materialization.
    const materialized = new Blob([await value.arrayBuffer()], { type: value.type });
    ownedBlobs.add(materialized);
    return materialized;
  }
  if (Array.isArray(value)) return Promise.all(value.map(cloneOriginals));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await cloneOriginals(item)]));
    return Object.fromEntries(entries);
  }
  return structuredClone(value);
}
