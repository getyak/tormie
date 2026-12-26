import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pageSize = 20;
const maxEntries = 3 * pageSize;
const maxBytes = 96 * 1024;
const states = new WeakMap();
const file = store => join(store.directory, 'library-browse.json');
const ownerKey = store => JSON.stringify([store.data.owner.origin, store.data.owner.id]);
const normalize = value => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';

function stateFor(store) {
  if (states.has(store)) return states.get(store);
  const state = { sequence: 0, snapshot: null };
  try {
    const bytes = readFileSync(file(store));
    if (bytes.length <= maxBytes) {
      const snapshot = JSON.parse(bytes);
      if (snapshot.owner === ownerKey(store) && Array.isArray(snapshot.entries) && snapshot.entries.length <= maxEntries) {
        state.snapshot = snapshot;
      }
    }
  } catch {
    // A missing or unreadable derived cache has no effect on the owned desk.
  }
  states.set(store, state);
  return state;
}

export function hasLibraryBrowseCache(store) {
  return Boolean(store?.directory && store.data.owner && stateFor(store).snapshot);
}

export function clearLibraryBrowseCache(store) {
  if (!store?.directory || !store.data.owner) return;
  states.delete(store);
  try { rmSync(file(store), { force: true }); } catch { /* The retired workspace no longer serves this cache. */ }
}

// Only ordinary account browse pages are retained. Typed queries and filtered
// results cannot change what the Mac later treats as its downloaded Library.
export function rememberLibraryBrowse(store, body) {
  if (!store?.directory || !store.data.owner || body?.limit !== pageSize || Object.keys(body).some(key => key !== 'limit' && key !== 'cursor')) return null;
  const state = stateFor(store);
  const sequence = ++state.sequence;
  const cursor = body.cursor;
  return result => {
    if (states.get(store) !== state || state.sequence !== sequence || !Array.isArray(result?.entries)
        || result.entries.length > pageSize || result.entries.some(entry => typeof entry?.id !== 'string')) return;
    const previous = state.snapshot;
    if (cursor && (previous?.nextCursor !== cursor || previous.entries.length >= maxEntries)) return;
    const headCursor = cursor ? previous.headCursor : result.next_cursor ?? null;
    // An unchanged head cursor keeps any continuation already downloaded for
    // the same server revision. A new head replaces the old chain in full.
    if (!cursor && headCursor && headCursor === previous?.headCursor) return;
    const entries = cursor ? [...new Map([...previous.entries, ...result.entries].map(entry => [entry.id, entry])).values()] : result.entries;
    const snapshot = { owner: ownerKey(store), headCursor, nextCursor: result.next_cursor ?? null, entries: entries.slice(0, maxEntries) };
    const bytes = JSON.stringify(snapshot);
    if (Buffer.byteLength(bytes) > maxBytes) return;
    const path = file(store);
    const temporary = path + '.' + randomUUID();
    try {
      writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, path);
    } catch {
      // A disk write failure must not turn a successful account read into an error.
    } finally {
      try { rmSync(temporary, { force: true }); } catch { /* Best-effort cleanup of a derived file. */ }
    }
    state.snapshot = snapshot;
  };
}

export function readLibraryBrowseCache(store, { query = '', type = '', entityID = '' } = {}) {
  if (!hasLibraryBrowseCache(store)) return null;
  const needle = normalize(query);
  const deleted = store.data.cardState?.deleted || {};
  const active = new Map(store.data.records.map(record => [record.id, record]));
  const entries = [];
  const entities = new Map();
  for (const entry of stateFor(store).snapshot.entries) {
    const source = entry?.source;
    if (!source?.record_id || !Number.isSafeInteger(source.version) || Object.hasOwn(deleted, source.record_id)) continue;
    const record = active.get(source.record_id);
    if (record && (record.deleted_at || record.remoteDeleted || record.library_organization?.excluded || record.version > source.version)) continue;
    const linked = Array.isArray(entry.entities) ? entry.entities : [];
    const visible = linked.filter(entity => entity?.id && (!type || entity.type === type) && (!entityID || entity.id === entityID));
    if ((type || entityID) && !visible.length) continue;
    // The service uses SQLite lower() on the summary and normalized keys
    // for entity names. Match that split so online refresh keeps the same hits.
    const summary = typeof entry.summary === 'string' ? entry.summary.replace(/[A-Z]/g, letter => letter.toLowerCase()) : '';
    if (needle && !summary.includes(needle)
        && !linked.some(entity => normalize(entity?.name).includes(needle) || normalize(entity?.qualifier).includes(needle))) continue;
    entries.push(entry);
    for (const { role, ...entity } of visible) entities.set(entity.id, entity);
    if (entries.length === pageSize) break;
  }
  if (entityID) return entities.has(entityID) ? { entity: entities.get(entityID), entries, next_cursor: null } : null;
  return { entities: [...entities.values()].slice(0, pageSize), entries, next_cursor: null };
}
