import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export const PREVIEW_TTL = 60 * 60 * 1000;
export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
export const PREVIEW_CACHE_DIRECTORY = 'asset-previews';
const MAX_ENTRIES = 400;
const imageType = /^image\/(?:png|jpeg|webp|gif)$/i;
const previewETag = /^"[a-f\d]{64}"$/i;
const directory = store => join(store.directory, PREVIEW_CACHE_DIRECTORY);
const usable = (store, assetID) => typeof store?.directory === 'string' && !!store.directory
  && /^[a-f\d-]{36}$/i.test(assetID);
const pathFor = (store, assetID, size) => join(directory(store), assetID + '-' + size + '.preview');
const pending = new Map();
let writes = 0;

export async function readPreviewCache(store, assetID, size) {
  if (!usable(store, assetID)) return null;
  const path = pathFor(store, assetID, size);
  await pending.get(path);
  try {
    const entry = await readFile(path);
    const separator = entry.indexOf(10);
    if (separator < 0 || separator > 512) return null;
    const { checkedAt, type, etag } = JSON.parse(entry.subarray(0, separator).toString());
    const bytes = entry.subarray(separator + 1);
    if (!(checkedAt > 0 && checkedAt <= Date.now()) || !imageType.test(type || '')
      || !bytes.length || bytes.length > MAX_PREVIEW_BYTES) return null;
    return { bytes, type, etag: previewETag.test(etag || '') ? etag : null, checkedAt };
  } catch { return null; }
}

export async function storePreviewCache(store, assetID, size, { bytes, type, etag }) {
  if (!usable(store, assetID) || !Buffer.isBuffer(bytes) || !bytes.length
    || bytes.length > MAX_PREVIEW_BYTES || !imageType.test(type || '')) return;
  const path = pathFor(store, assetID, size);
  const flight = Promise.resolve(pending.get(path)).then(async () => {
    const temporary = path + '-' + randomUUID() + '.tmp';
    const metadata = { type, etag: previewETag.test(etag || '') ? etag : null, checkedAt: Date.now() };
    try {
      await mkdir(directory(store), { recursive: true, mode: 0o700 });
      await writeFile(temporary, Buffer.concat([Buffer.from(JSON.stringify(metadata) + '\n'), bytes]),
        { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
      if (++writes % 20 === 0) await prune(store);
    } catch {
      await unlink(temporary).catch(() => {});
    }
  });
  pending.set(path, flight);
  try { await flight; } finally { if (pending.get(path) === flight) pending.delete(path); }
}

async function prune(store) {
  const files = (await readdir(directory(store))).filter(name => name.endsWith('.preview'));
  if (files.length <= MAX_ENTRIES) return;
  const entries = await Promise.all(files.map(async name => {
    const path = join(directory(store), name);
    try { return { path, at: (await stat(path)).mtimeMs }; } catch { return null; }
  }));
  const oldest = entries.filter(Boolean).sort((a, b) => a.at - b.at).slice(0, files.length - MAX_ENTRIES);
  await Promise.all(oldest.map(({ path }) => unlink(path).catch(() => {})));
}
