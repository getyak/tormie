import { mkdir, readFile, writeFile, rename, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/** Preview bytes are immutable per asset and size, so a recent copy needs no service round trip. */
export const PREVIEW_TTL = 60 * 60 * 1000;
const MAX_ENTRIES = 400;
let writes = 0;
// A page can ask for the same preview again while its first copy is still being written,
// because a response with a known length completes before the handler finishes.
const pending = new Map();

const usable = store => typeof store?.directory === 'string' && store.directory.length > 0;
/** Derived previews live beside the desk; an archive of originals must not carry them. */
export const PREVIEW_CACHE_DIRECTORY = 'asset-previews';
const directory = store => join(store.directory, PREVIEW_CACHE_DIRECTORY);
const bytesPath = (store, assetID, size) => join(directory(store), assetID + '-' + size);
const metaPath = (store, assetID, size) => join(directory(store), assetID + '-' + size + '.meta');
const keyFor = (store, assetID, size) => bytesPath(store, assetID, size);

/** A previously confirmed preview, or null when nothing usable is stored. */
export async function readPreviewCache(store, assetID, size) {
  if (!usable(store)) return null;
  const flight = pending.get(keyFor(store, assetID, size));
  if (flight) { try { await flight; } catch { /* The next read simply misses. */ } }
  try {
    const [meta, bytes] = await Promise.all([
      readFile(metaPath(store, assetID, size), 'utf8'),
      readFile(bytesPath(store, assetID, size)),
    ]);
    const parsed = JSON.parse(meta);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.checkedAt !== 'number' || !Number.isFinite(parsed.checkedAt)) return null;
    if (typeof parsed.type !== 'string' || !/^image\/(?:png|jpeg|webp|gif)$/i.test(parsed.type)) return null;
    if (parsed.size !== bytes.length || bytes.length === 0) return null;
    return { bytes, type: parsed.type, etag: typeof parsed.etag === 'string' ? parsed.etag : null, checkedAt: parsed.checkedAt };
  } catch { return null; }
}

async function writeMeta(store, assetID, size, meta) {
  const temporary = metaPath(store, assetID, size) + '.tmp';
  await writeFile(temporary, JSON.stringify(meta), { mode: 0o600 });
  await rename(temporary, metaPath(store, assetID, size));
}

/** Run one store write so a concurrent read of the same preview waits for it. */
async function exclusive(store, assetID, size, write) {
  const key = keyFor(store, assetID, size);
  const flight = (async () => { try { await write(); } catch { /* A cache miss on the next read is harmless. */ } })();
  pending.set(key, flight);
  try { await flight; } finally { if (pending.get(key) === flight) pending.delete(key); }
}

/** The service confirmed the stored bytes are still current. */
export async function confirmPreviewCache(store, assetID, size, entry) {
  if (!usable(store)) return;
  await exclusive(store, assetID, size, () => writeMeta(store, assetID, size, { type: entry.type, etag: entry.etag, size: entry.bytes.length, checkedAt: Date.now() }));
}

export async function storePreviewCache(store, assetID, size, { bytes, type, etag }) {
  if (!usable(store)) return;
  if (!Buffer.isBuffer(bytes) || !bytes.length || !/^image\/(?:png|jpeg|webp|gif)$/i.test(type || '')) return;
  await exclusive(store, assetID, size, async () => {
    await mkdir(directory(store), { recursive: true, mode: 0o700 });
    const temporary = bytesPath(store, assetID, size) + '.tmp';
    await writeFile(temporary, bytes, { mode: 0o600 });
    await rename(temporary, bytesPath(store, assetID, size));
    await writeMeta(store, assetID, size, { type, etag: etag || null, size: bytes.length, checkedAt: Date.now() });
    if (++writes % 20 === 0) await prune(store);
  });
}

async function prune(store) {
  try {
    const names = (await readdir(directory(store))).filter(name => name.endsWith('.meta'));
    if (names.length <= MAX_ENTRIES) return;
    const aged = await Promise.all(names.map(async name => {
      try { return { name, at: (await stat(join(directory(store), name))).mtimeMs }; } catch { return null; }
    }));
    const oldest = aged.filter(Boolean).sort((a, b) => a.at - b.at).slice(0, names.length - MAX_ENTRIES);
    for (const { name } of oldest) {
      await unlink(join(directory(store), name)).catch(() => {});
      await unlink(join(directory(store), name.slice(0, -5))).catch(() => {});
    }
  } catch { /* The next write retries. */ }
}
