import { observedSource } from './record-text-layer.mjs';
import { transcriptionFollowup, transcriptionFeedbackCheckpoint } from './workspace-delivery.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
// Durable obligations only; this is not an account-record or credential cache.
const DATABASE = 'tormie-outbox-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export class OutboxError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const failure = error => {
  if (error instanceof OutboxError) return error;
  const mapped = new OutboxError(error?.name === 'QuotaExceededError' ? 'outbox_quota' : 'outbox_unavailable', say('outbox.storageUnconfirmed'));
  mapped.storageErrorName = typeof error?.name === 'string' ? error.name : 'StorageError';
  return mapped;
};
const requestValue = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export class Outbox {
  constructor({ origin = location.origin, maxItems = 100, maxBytes = 8 * 1024 * 1024 } = {}) {
    this.origin = new URL(origin).origin;
    this.maxItems = Number.isFinite(maxItems) ? Math.min(100, Math.max(1, maxItems)) : 100;
    this.maxBytes = Number.isFinite(maxBytes) ? Math.min(8 * 1024 * 1024, Math.max(1024, maxBytes)) : 8 * 1024 * 1024;
    this.database = null;
  }
  owner(userId) {
    if (!UUID.test(userId || '')) throw new OutboxError('outbox_identity', say('outbox.ownerRequired'));
    return [this.origin, userId];
  }
  key(userId, id) { this.owner(userId); if (!UUID.test(id || '')) throw new OutboxError('outbox_id', say('outbox.invalidIdentity')); return [this.origin, userId, id]; }
  async open() {
    if (!this.database) this.database = new Promise((resolve, reject) => {
      let request;
      try { request = indexedDB.open(DATABASE, 1); } catch (error) { reject(failure(error)); return; }
      request.onupgradeneeded = () => { const store = request.result.createObjectStore('items', { keyPath: ['origin', 'userId', 'id'] }); store.createIndex('owner', ['origin', 'userId']); };
      request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); this.database = null; }; resolve(request.result); };
      request.onerror = () => reject(failure(request.error));
      request.onblocked = () => reject(new OutboxError('outbox_unavailable', say('outbox.blockedByTab')));
    }).catch(error => { this.database = null; throw error; });
    return this.database;
  }
  async transaction(mode, work) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let result, workError, tx;
      try { tx = db.transaction('items', mode, mode === 'readwrite' ? { durability: 'strict' } : {}); } catch (error) { reject(failure(error)); return; }
      // Resolving a put request is insufficient: success is reported only after
      // the encompassing transaction's durable commit notification.
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure(workError || tx.error));
      tx.onerror = () => {};
      Promise.resolve().then(() => work(tx.objectStore('items'))).then(value => { result = value; }, error => { workError = error; try { tx.abort(); } catch { reject(failure(error)); } });
    });
  }
  async list(userId) {
    const owner = this.owner(userId);
    return this.transaction('readonly', async store => {
      const items = await requestValue(store.index('owner').getAll(IDBKeyRange.only(owner), 101));
      return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    });
  }
  async prepare(userId, { id, key, kind, body, askFeedback = false, media = [], transcriptionRequested=false, transcriptionAssetIDs=[] }) {
    const primaryKey = this.key(userId, id);
    if (!['record', 'message'].includes(kind) || typeof key !== 'string' || !key || key.length > 180 || !body || typeof body !== 'object' || body.id !== id || typeof body.text !== 'string') throw new OutboxError('outbox_invalid', say('outbox.invalidItem'));
    const allowed = kind === 'record' ? ['id', 'text', 'kind', 'assets', 'meta', 'captured_at', 'tags'] : ['id', 'text', 'sources', 'request_ai', 'conversation_id', 'agent_id'];
    const frozenBody = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(body).filter(([name]) => allowed.includes(name)))));
    if (kind === 'message' && (frozenBody.sources || []).some(source => !UUID.test(source.record_id || '') || !Number.isInteger(source.version) || source.version < 1)) throw new OutboxError('outbox_source', say('outbox.referenceVersion'));
    if(kind==='message' && frozenBody.agent_id!==undefined && frozenBody.agent_id!=='tormie' && !UUID.test(frozenBody.agent_id))throw new OutboxError('outbox_agent',say('outbox.agentRecipient'));
    const bodySize = new TextEncoder().encode(JSON.stringify(frozenBody)).byteLength;
    if (!Array.isArray(media) || media.length > 20 || (kind !== 'record' && media.length)) throw new OutboxError('outbox_media', say('outbox.mediaLimit'));
    if(!Array.isArray(transcriptionAssetIDs)||transcriptionAssetIDs.length>20||transcriptionAssetIDs.some(id=>!UUID.test(id)))throw new OutboxError('outbox_selection',say('outbox.transcriptionRecordings'));
    transcriptionAssetIDs=[...new Set(transcriptionAssetIDs)];
    const originals = media.map(item => {
      if (!UUID.test(item.id || '') || typeof item.key !== 'string' || item.key.length > 180 || !(item.blob instanceof Blob) || !item.blob.size || typeof item.filename !== 'string' || item.filename.length > 512) throw new OutboxError('outbox_media', say('outbox.mediaPrepare'));
      return { id: item.id, key: item.key, filename: item.filename, mime: String(item.mime || item.blob.type || 'application/octet-stream').slice(0, 120), blob: item.blob, uploaded: null,...(item.streamVoice?{streamVoice:true}:{}),transcriptionRequested:item.transcriptionRequested===true };
    });
    const selectedMedia=originals.filter(item=>item.transcriptionRequested);
    if(transcriptionRequested&&!selectedMedia.length&&!transcriptionAssetIDs.length)throw new OutboxError('outbox_selection',say('outbox.transcriptionRequest'));
    transcriptionRequested=transcriptionRequested||!!selectedMedia.length||!!transcriptionAssetIDs.length;
    // The reserve covers canonical upload metadata without dropping the Blob
    // while a record acknowledgement is still outstanding.
    const size = bodySize + originals.reduce((sum, item) => sum + item.blob.size + 2048, 0);
    if (bodySize > 1024 * 1024 || size > this.maxBytes) throw new OutboxError('outbox_quota', say('outbox.originalsQuota'));
    const hex = bytes => Array.from(new Uint8Array(bytes)).map(byte => byte.toString(16).padStart(2, '0')).join('');
    for (const original of originals) {
      const bytes = await original.blob.arrayBuffer();
      original.sha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
      // Own an immutable in-memory Blob rather than persisting a file-picker's
      // platform-backed File handle (not reliably cloneable in WebKit).
      original.blob = new Blob([bytes], { type: original.mime });
    }
    const inputFingerprint = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ body: frozenBody,transcriptionRequested:transcriptionRequested===true,...(transcriptionRequested?{transcriptionSources:{assets:transcriptionAssetIDs,media:selectedMedia.map(item=>item.id)}}:{}), media: originals.map(item => [item.id, item.key, item.filename, item.mime, item.blob.size, item.sha256]) }))));
    const legacyFingerprint=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({body:frozenBody,media:originals.map(item=>[item.id,item.key,item.filename,item.mime,item.blob.size,item.sha256])}))));
    return { primaryKey, item: { origin: this.origin, userId, id, key, kind, body: frozenBody, baseAssetCount: (frozenBody.assets || []).length, media: originals, inputFingerprint, legacyFingerprint, transcriptionRequested:kind==='record'&&transcriptionRequested===true,transcriptionKey:crypto.randomUUID(),transcriptionAssetIDs, askFeedback: kind === 'record' && !!askFeedback, stage: 'pending', status: 'pending', size, createdAt: new Date().toISOString() } };
  }
  async enqueue(userId, input) {
    return (await this.enqueueBatch(userId, [input]))[0];
  }
  async enqueueBatch(userId, inputs) {
    const owner = this.owner(userId);
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > this.maxItems || new Set(inputs.map(item => item.id)).size !== inputs.length) throw new OutboxError('outbox_invalid', say('outbox.invalidBatch'));
    // Hash and own every Blob before opening IndexedDB's short-lived transaction.
    // All originals and the referring message commit together, or none do.
    const prepared = [];
    for (const input of inputs) prepared.push(await this.prepare(userId, input));
    return this.transaction('readwrite', async store => {
      const existing = await requestValue(store.index('owner').getAll(IDBKeyRange.only(owner), 101));
      const accepted = [], additions = [];
      for (const { primaryKey, item } of prepared) {
        const prior = existing.find(value => value.id === item.id);
        if (prior) {
          if (prior.key !== item.key || (prior.inputFingerprint ? prior.inputFingerprint !== item.inputFingerprint && !(prior.transcriptionRequested===undefined&&!item.transcriptionRequested&&prior.inputFingerprint===item.legacyFingerprint) : JSON.stringify(prior.body) !== JSON.stringify(item.body))) throw new OutboxError('outbox_conflict', say('outbox.conflict'));
          accepted.push(prior);
        } else { accepted.push(item); additions.push({ primaryKey, item }); }
      }
      if (existing.length + additions.length > this.maxItems || existing.reduce((sum, item) => sum + item.size, 0) + additions.reduce((sum, entry) => sum + entry.item.size, 0) > this.maxBytes) throw new OutboxError('outbox_quota', say('outbox.quotaFull'));
      for (const { item } of additions) await requestValue(store.put(item));
      return accepted;
    });
  }

  async update(userId, id, edit) {
    const primaryKey = this.key(userId, id);
    return this.transaction('readwrite', async store => {
      const item = await requestValue(store.get(primaryKey)); if (!item) return null;
      const updated = edit(item);
      if (updated === null) await requestValue(store.delete(primaryKey));
      else await requestValue(store.put(updated));
      return updated;
    });
  }
  acknowledge(userId, id,record) {
    return this.update(userId,id,item=>{
      if(item.kind==='record'&&item.transcriptionRequested){
        const ids=[...new Set([...(item.transcriptionAssetIDs||[]),...(item.media||[]).filter(media=>media.transcriptionRequested).map(media=>media.uploaded?.id)])];
        if(!ids.length||ids.some(id=>!UUID.test(id)))throw new OutboxError('outbox_selection',say('outbox.reviewRecordings'));
        return {...item,stage:'transcription',transcriptionVersion:record.version,transcriptionBody:{expected_version:record.version,...observedSource(record),asset_ids:ids},media:[],size:new TextEncoder().encode(JSON.stringify(item.body)).byteLength,status:'pending',error:null};
      }
      return item.kind==='record'&&item.askFeedback?{...item,media:[],size:new TextEncoder().encode(JSON.stringify(item.body)).byteLength,stage:'feedback',feedbackVersion:record.version,feedbackBody:observedSource(record),status:'pending',error:null}:null;
    });
  }
  transcriptionAdmitted(userId,id,receipt){return this.update(userId,id,item=>{
    if(!item.askFeedback)return null;
    const followupIntent=transcriptionFollowup(item.id,item.transcriptionBody,receipt);
    return {...item,followupIntent,stage:followupIntent?'transcription_wait':'transcription_review',status:followupIntent?'pending':'blocked',reviewVersion:receipt?.record?.version,error:followupIntent?null:this.followupError()};
  });}
  followupError(){return {code:'transcription_followup_review',message:say('delivery.reviewBeforeBrief')};}
  transcriptionProgress(userId,id,receipt){return this.update(userId,id,item=>{
    const checkpoint=transcriptionFeedbackCheckpoint(item.followupIntent,receipt);
    return {...item,...checkpoint,reviewVersion:receipt?.record?.version,status:checkpoint.stage==='transcription_review'?'blocked':'pending',error:checkpoint.stage==='transcription_review'?this.followupError():null};
  });}
  reviewFollowup(userId,id){return this.update(userId,id,item=>({...item,stage:'transcription_review',status:'blocked',error:this.followupError()}));}
  mediaUploaded(userId, id, mediaId, asset) {
    if (!UUID.test(asset?.id || '')) throw new OutboxError('outbox_asset', say('outbox.uploadedUnverified'));
    return this.update(userId, id, item => {
      const media = (item.media || []).map(original => original.id === mediaId ? { ...original, uploaded: asset } : original);
      const assets = [...(item.body.assets || []).slice(0, item.baseAssetCount || 0), ...media.filter(original => original.uploaded).map(original => original.uploaded)];
      const meta = item.body.meta;
      if (meta?.transcript?.stream && media.some(m=>m.id===mediaId && m.streamVoice))
        meta.transcript = {...meta.transcript, original_asset_id:asset.id};
      return { ...item, media, body: { ...item.body, assets } };
    });
  }
  remove(userId, id) { return this.update(userId, id, () => null); }
  block(userId, id, error) {
    return this.update(userId, id, item => ({ ...item, status: 'blocked', error: { code: String(error?.code || 'sync_rejected').slice(0, 100), message:item.stage==='transcription'?say('delivery.transcriptionNotConfirmed'):say('outbox.rejected') } }));
  }
  retry(userId, id) { return this.update(userId, id, item => ({ ...item, status: 'pending', error: null })); }
  feedbackIntent(userId, id, askFeedback) { return this.update(userId, id, item => item.stage === 'pending' ? { ...item, askFeedback: !!askFeedback } : item); }
}
