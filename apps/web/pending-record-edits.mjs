import { workspaceIdentity, identityKey } from './workspace-drafts.mjs';
import { activeTranslator } from './interface-language.mjs';

const QUEUE = 'record-pending-edits-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RETRY_DELAYS = [2000, 5000, 15000, 30000];
const say = (key, args) => activeTranslator()(key, args);
const ownerKey = bound => JSON.stringify([bound.origin, bound.userId, bound.workspaceKey]);

/** Durable text-only note edits saved on this device in the browser desktop.
 * A later offline edit replaces the same pending draft instead of waiting for a
 * prior save. Each draft is sent as one idempotent PATCH and survives reloads. */
export function createPendingRecordEdits({ drafts, request, getIdentity, onChange = () => {}, onError = () => {} } = {}) {
  if (!drafts || typeof request !== 'function' || typeof getIdentity !== 'function')
    throw new TypeError('Pending note edits require drafts, request and identity.');
  const edits = new Map();
  let ready = null, disposed = false, operations = Promise.resolve(), storageChain = Promise.resolve();
  let flushing = null, timer = null, failures = 0, retryAt = 0, listening = false;

  const bound = () => workspaceIdentity(getIdentity());
  const current = value => !disposed && identityKey(value) === identityKey(bound());
  const notify = event => { if (!disposed) { try { onChange(event); } catch {} } };

  function checked(value, owner) {
    if (!value || typeof value !== 'object' || value.version !== 1 || !value.edits || typeof value.edits !== 'object') return {};
    if (owner && value.owner !== owner) return {};
    const selected = {};
    for (const [id, item] of Object.entries(value.edits)) {
      if (!UUID.test(id) || !item || typeof item.text !== 'string' || !Number.isSafeInteger(item.expectedVersion) || item.expectedVersion < 1 ||
          typeof item.receipt !== 'string' || !item.receipt || !['pending', 'conflict'].includes(item.status)) continue;
      selected[id] = { text: item.text, expectedVersion: item.expectedVersion, receipt: item.receipt, status: item.status,
        updatedAt: item.updatedAt || new Date().toISOString(),
        ...(typeof item.voiceCorrection === 'string' && UUID.test(item.voiceCorrection) ? { voiceCorrection: item.voiceCorrection } : {}),
        ...(item.error ? { error: String(item.error) } : {}) };
    }
    return selected;
  }

  function schedule() {
    if (disposed || timer || typeof setTimeout !== 'function' || globalThis.navigator?.onLine === false) return;
    const delay = RETRY_DELAYS[Math.min(failures, RETRY_DELAYS.length - 1)];
    failures++;
    retryAt = Date.now() + delay;
    timer = setTimeout(() => { timer = null; if (!disposed) void flush({ force: true }).catch(onError); }, delay);
  }
  function wake() {
    if (timer) { clearTimeout(timer); timer = null; }
    retryAt = 0; failures = 0;
  }
  const online = () => { if (!disposed) { wake(); void flush({ force: true }).catch(onError); } };

  async function hydrate() {
    if (ready) return ready;
    if (typeof globalThis.addEventListener === 'function' && !listening) {
      globalThis.addEventListener('online', online); listening = true;
    }
    ready = (async () => {
      const owner = bound(); if (!owner) return;
      try {
        const stored = checked(await drafts.read(QUEUE), ownerKey(owner));
        if (!current(owner)) return;
        edits.clear();
        for (const [id, item] of Object.entries(stored)) edits.set(id, item);
      } catch (error) {
        // Storage trouble must not stop online reads. An offline save reports it.
        try { onError(error); } catch {}
      }
    })();
    return ready;
  }

  async function locked(task) {
    const owner = bound(); if (!owner) throw Error(say('edit.accountChanged'));
    if (globalThis.navigator?.locks?.request) return navigator.locks.request('tormie-pending-edits:' + ownerKey(owner), task);
    const next = storageChain.catch(() => {}).then(task); storageChain = next.catch(() => {});
    return next;
  }

  async function mutate(change) {
    await hydrate();
    return locked(async () => {
      const owner = bound(); if (!owner || !current(owner)) throw Error(say('edit.accountChanged'));
      // Another tab may have saved a pending edit. Shared storage is the truth.
      const stored = checked(await drafts.read(QUEUE), ownerKey(owner));
      edits.clear();
      for (const [id, item] of Object.entries(stored)) edits.set(id, item);
      const result = await change(edits);
      await drafts.save(QUEUE, { version: 1, owner: ownerKey(owner), edits: Object.fromEntries(edits) });
      if (!current(owner)) throw Error(say('edit.accountChanged'));
      return result;
    });
  }

  const retryable = error => {
    if (error?.code === 'user_context_stale') return false;
    const status = Number(error?.status || 0);
    return !status || status === 408 || status === 429 || status >= 500;
  };

  async function send(id, entry) {
    const result = await request('/records/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: { text: entry.text, expected_version: entry.expectedVersion,
        ...(entry.voiceCorrection ? { voice_correction_asset_id: entry.voiceCorrection } : {}) },
      idempotencyKey: entry.receipt,
    });
    return result?.record;
  }

  async function markConflict(id, receipt, message) {
    await mutate(current => {
      const existing = current.get(id);
      if (!existing || existing.receipt !== receipt) return;
      current.set(id, { ...existing, status: 'conflict', error: message || say('notes.syncNeedsAttention'), updatedAt: new Date().toISOString() });
    });
    notify({ type: 'conflict', id });
  }

  function serialized(task) {
    const next = operations.catch(() => {}).then(task); operations = next.catch(() => {});
    return next;
  }

  async function flush({ force = false } = {}) {
    await hydrate();
    if (disposed) return;
    if (flushing) return flushing;
    const owner = bound(); if (!owner || !current(owner)) return;
    if (globalThis.navigator?.onLine === false) return;
    if (!force && failures && Date.now() < retryAt) return;
    if (![...edits.values()].some(item => item.status === 'pending')) return;
    flushing = serialized(async () => {
      if (disposed || !current(owner)) return;
      const pending = [...edits].filter(([, item]) => item.status === 'pending');
      for (const [id, entry] of pending) {
        if (disposed || !current(owner)) return;
        let saved;
        try {
          saved = await send(id, entry);
        } catch (error) {
          if (disposed || !current(owner)) return;
          if (retryable(error)) { schedule(); return; }
          if ([400, 403, 404, 409, 413, 422].includes(Number(error?.status))) { await markConflict(id, entry.receipt, error.message); continue; }
          try { onError(error); } catch {}
          schedule(); return;
        }
        if (disposed || !current(owner)) return;
        if (saved?.id === id && saved.version === entry.expectedVersion + 1 && saved.text === entry.text) {
          let removed = false;
          await mutate(current => {
            const existing = current.get(id);
            if (!existing || existing.receipt !== entry.receipt) return;
            current.delete(id); removed = true;
          });
          wake();
          if (removed) notify({ type: 'synced', id, record: saved });
        } else {
          await markConflict(id, entry.receipt, say('notes.savedVersionUnconfirmed'));
        }
      }
    }).finally(() => { flushing = null; });
    return flushing;
  }

  async function saveLocalEdit(id, payload = {}) {
    await hydrate();
    if (!UUID.test(id)) throw Error(say('edit.notConfirmed'));
    if (payload.files?.length || payload.removed?.length || payload.capturePlace !== undefined)
      throw Error(say('edit.addAttachmentsUnavailable'));
    const { text, expectedVersion } = payload;
    if (typeof text !== 'string' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw Error(say('edit.notConfirmed'));
    const owner = bound(); if (!owner || !current(owner)) throw Error(say('edit.accountChanged'));
    const receipt = typeof payload.receipt === 'string' && payload.receipt ? payload.receipt : crypto.randomUUID();
    const voiceCorrection = typeof payload.voiceCorrection === 'string' && UUID.test(payload.voiceCorrection) ? payload.voiceCorrection : undefined;
    const base = () => ({ ...(payload.record || { id, version: expectedVersion, text: '', assets: [] }), id });
    return serialized(async () => {
      if (disposed || !current(owner)) throw Error(say('edit.accountChanged'));
      const existing = edits.get(id);
      if (existing?.status === 'conflict') throw Error(existing.error || say('edit.noteChanged'));
      if (existing && existing.expectedVersion !== expectedVersion) throw Error(say('edit.noteChanged'));
      if (existing?.text === text && existing?.receipt === receipt && existing.voiceCorrection === voiceCorrection) {
        setTimeout(() => { if (!disposed) void flush().catch(onError); }, 0);
        return { record: { ...base(), pendingEdit: { ...existing } }, queued: true };
      }
      let saved;
      try {
        saved = await send(id, { text, expectedVersion, receipt, voiceCorrection });
      } catch (error) {
        if (!current(owner)) throw Error(say('edit.accountChanged'));
        if (!retryable(error)) throw error;
        const entry = { text, expectedVersion, receipt, status: 'pending', updatedAt: new Date().toISOString(),
          ...(voiceCorrection ? { voiceCorrection } : {}) };
        await mutate(current => { current.set(id, entry); });
        schedule();
        notify({ type: 'queued', id });
        return { record: { ...base(), pendingEdit: entry }, queued: true };
      }
      if (!current(owner)) throw Error(say('edit.accountChanged'));
      if (saved?.id !== id || saved.version !== expectedVersion + 1 || saved.text !== text)
        throw Error(say('notes.savedVersionUnconfirmed'));
      if (existing || edits.has(id)) await mutate(current => { current.delete(id); });
      wake();
      if (existing) notify({ type: 'synced', id, record: saved });
      return { record: saved, queued: false };
    });
  }

  function pendingEdit(id) {
    const value = edits.get(id);
    return value ? { ...value } : undefined;
  }

  function dispose() {
    disposed = true;
    if (timer) { clearTimeout(timer); timer = null; }
    if (listening && typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('online', online); listening = false;
    }
  }

  return { hydrate, flush, saveLocalEdit, pendingEdit, dispose, get size() { return edits.size; } };
}
