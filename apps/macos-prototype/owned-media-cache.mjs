import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { recordVisible } from './card-state.mjs';
import { ClientDraftStore } from './client-drafts.mjs';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sha = /^[a-f\d]{64}$/i;
const maxOriginal = 32 * 1024 * 1024;
const maxPreview = 4 * 1024 * 1024;
const budget = 128 * 1024 * 1024;
const inlineType = /^(?:image\/(?:png|jpeg|webp|gif|avif)|audio\/[a-z\d.+-]+|video\/[a-z\d.+-]+)$/i;
const imageType = /^image\/(?:png|jpeg|webp|gif|avif|hei[cf])$/i;
const run = promisify(execFile);
const previews = new Map();
const previewWorkers = [Promise.resolve(), Promise.resolve()];
let nextPreviewWorker = 0;
let collectingBytes = 0;

export function ownedAsset(store, assetID, recordID = null, version = null) {
  for (const record of store.data.records) {
    if ((recordID && record.id !== recordID) || record.remoteDeleted || record.deleted_at || !recordVisible(store, record.id)) continue;
    if (record.user_id && record.user_id !== store.data.owner?.id) continue;
    const original = version === null || record.version === version ? record : record.versions?.find(row => row.version === version);
    const asset = original?.assets?.find(value => value.id === assetID);
    if (asset) return asset;
    const edit=record.pendingEdit;
    const local=original===record&&edit?.status==='pending'&&edit.expectedVersion===record.version
      ? edit.uploads?.find(file=>file.localID===assetID) : null;
    if(local)return {id:assetID,sha256:local.sha256,size_bytes:local.size,mime_type:local.type,deviceDraft:true};
  }
  return null;
}

function cachePath(store, asset, suffix) {
  if (!store?.directory || !store.data.owner || !uuid.test(asset?.id || '') || !sha.test(asset?.sha256 || '')) return null;
  return join(store.directory, 'owned-media-cache', asset.id + '-' + asset.sha256.toLowerCase() + '-' + suffix);
}
async function readCached(path, maximum) {
  if (!path) return null;
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size <= 0 || info.size > maximum) return null;
    const bytes = await readFile(path);
    if (bytes.length !== info.size) return null;
    const now = new Date();
    void utimes(path, now, now).catch(() => {});
    return bytes;
  } catch { return null; }
}
async function trim(directory) {
  const files = await Promise.all((await readdir(directory)).filter(name => !name.endsWith('.new')).map(async name => {
    const path = join(directory, name), info = await lstat(path).catch(() => null);
    return info?.isFile() ? { path, size: info.size, age: info.mtimeMs } : null;
  }));
  const entries = files.filter(Boolean).sort((a,b) => a.age - b.age);
  let size = entries.reduce((sum, item) => sum + item.size, 0);
  for (const item of entries) {
    if (size <= budget) break;
    await rm(item.path, { force: true });
    size -= item.size;
  }
}
async function remember(path, bytes, current) {
  if (!path || !bytes?.length || !current()) return;
  const directory = dirname(path);
  const temporary = path + '.' + randomUUID() + '.new';
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await lstat(directory)).isSymbolicLink()) return;
    await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
    if (!current()) return;
    await rename(temporary, path);
    await trim(directory);
  } catch { /* The source remains readable if a replaceable cache write fails. */ }
  finally { await rm(temporary, { force: true }).catch(() => {}); }
}
async function localOriginal(store, asset, current) {
  const path = cachePath(store, asset, 'original');
  if (!path) return null;
  const original = await readCached(path, maxOriginal);
  if (original && digest(original) === asset.sha256.toLowerCase()) return original;
  const draft = Object.entries(store.data.clientOriginals || {}).find(([, file]) =>
    file.sha256 === asset.sha256.toLowerCase() && file.size === asset.size_bytes);
  if (!draft || !current()) return null;
  try { return new ClientDraftStore(store, { isCurrent: current }).readAsset(draft[0]).bytes; }
  catch { return null; }
}
async function makePreview(store, asset, size, current) {
  if (process.platform !== 'darwin' || !current()) return null;
  const path = cachePath(store, asset, size + '.png');
  if (!path) return null;
  if (previews.has(path)) return previews.get(path);
  const worker = nextPreviewWorker;
  nextPreviewWorker = (worker + 1) % previewWorkers.length;
  const work = previewWorkers[worker].then(async () => {
    if (!current()) return null;
    const original = await localOriginal(store, asset, current);
    if (!original || !current()) return null;
    const directory = await mkdtemp(join(tmpdir(), 'tormie-preview-')).catch(() => null);
    if (!directory) return null;
    try {
      const source = join(directory, 'original'), output = join(directory, 'preview.png');
      await writeFile(source, original, { mode: 0o600 });
      await run('/usr/bin/sips', ['-Z', String(size), '-s', 'format', 'png', source, '--out', output], { timeout: 8000 });
      const bytes = await readCached(output, maxPreview);
      await remember(path, bytes, current);
      return bytes ? { bytes, type: 'image/png' } : null;
    } catch { return null; }
    finally { await rm(directory, { recursive: true, force: true }).catch(() => {}); }
  });
  previewWorkers[worker] = work.catch(() => null);
  previews.set(path, work);
  try { return await work; } finally { previews.delete(path); }
}

export async function readOwnedMedia(store, asset, size, current) {
  if (!asset || !current()) return null;
  if (size) {
    for (const [extension, type] of [['webp', 'image/webp'], ['png', 'image/png']]) {
      const bytes = await readCached(cachePath(store, asset, size + '.' + extension), maxPreview);
      if (bytes) return { bytes, type };
    }
    if (!imageType.test(asset.mime_type || '')) return null;
    return makePreview(store, asset, size, current);
  }
  const original = await localOriginal(store, asset, current);
  return original ? { bytes: original, type: asset.mime_type } : null;
}

export function sendOwnedMedia(request, response, { bytes, type }) {
  const safe = inlineType.test(type || '');
  const headers = { 'Content-Type': safe ? type : 'application/octet-stream', 'Content-Disposition': safe ? 'inline' : 'attachment',
    'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range || '');
  let status = 200, payload = bytes;
  if (match) {
    const start = match[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= bytes.length) {
      response.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + bytes.length }).end();
      return;
    }
    status = 206;
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
    payload = bytes.subarray(start, end + 1);
  }
  response.writeHead(status, { ...headers, 'Content-Length': payload.length }).end(request.method === 'HEAD' ? undefined : payload);
}

export function collectOwnedMedia(store, { asset, size, status, length, type, etag }, current) {
  const path = cachePath(store, asset, size ? size + '.webp' : 'original');
  const expected = size ? /^"([a-f\d]{64})"$/i.exec(etag || '')?.[1] : asset?.sha256;
  if (!path || !expected || status !== 200 || size && type !== 'image/webp' || length <= 0
      || length > (size ? maxPreview : maxOriginal) || collectingBytes + length > 48 * 1024 * 1024) return null;
  collectingBytes += length;
  const chunks = [];
  return {
    push(chunk) { chunks.push(chunk); },
    async finish(complete) {
      try {
        if (!complete || !current()) return;
        const bytes = Buffer.concat(chunks);
        if (bytes.length === length && digest(bytes) === expected.toLowerCase()) await remember(path, bytes, current);
      } finally { collectingBytes -= length; }
    },
  };
}
