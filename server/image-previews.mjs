import sharp from 'sharp';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fail } from './store.mjs';

const ALGORITHM = 'oriented-srgb-webp-v1';
const SIZES = [480, 960, 1600];
const MAX_BYTES = 30 * 1024 * 1024;
const OWNER_BUDGET = 64 * 1024 * 1024;
const TOTAL_BUDGET = 256 * 1024 * 1024;
// Keep image work bounded on both the shared Mac and the production server.
sharp.concurrency(1);
sharp.cache({ memory: 16, files: 0, items: 16 });

export class ImagePreviewService {
  constructor(store) {
    this.store = store;
    this.flights = new Map();
    this.tail = Promise.resolve();
    this.closed = false;
    store.db.exec(`CREATE TABLE IF NOT EXISTS image_previews(
      user_id TEXT NOT NULL, asset_sha256 TEXT NOT NULL, algorithm TEXT NOT NULL,
      size INTEGER NOT NULL, data BLOB NOT NULL, sha256 TEXT NOT NULL,
      width INTEGER NOT NULL, height INTEGER NOT NULL, used_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,asset_sha256,algorithm,size));`);
  }
  async read(user, id, size = 960) {
    if (!SIZES.includes(size)) fail(400, 'invalid_preview_size', 'Choose a supported image preview size.');
    const asset = this.store.asset(user, id);
    if (!/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(asset.mime_type)) fail(422, 'preview_image_required', 'This original has no supported image preview.');
    if (asset.size_bytes > MAX_BYTES) fail(413, 'preview_limit', 'This image exceeds automatic preview limits.');
    if (this.closed) fail(503, 'preview_unavailable', 'Image previews are unavailable.', true);
    const keys = [user, asset.sha256, ALGORITHM, size];
    const cached = this.store.db.prepare('SELECT * FROM image_previews WHERE user_id=? AND asset_sha256=? AND algorithm=? AND size=?').get(...keys);
    if (cached) {
      this.store.db.prepare('UPDATE image_previews SET used_at=? WHERE user_id=? AND asset_sha256=? AND algorithm=? AND size=?').run(Date.now(), ...keys);
      return cached;
    }
    const key = JSON.stringify(keys);
    if (this.flights.has(key)) return this.flights.get(key);
    if (this.flights.size >= 32) fail(429, 'preview_busy', 'Image previews are busy. Try again shortly.', true);
    const flight = this.tail.then(async () => {
      if (this.closed) fail(503, 'preview_unavailable', 'Image previews are unavailable.', true);
      // Recheck ownership after waiting; never recreate a deleted account's data.
      this.store.asset(user, id);
      let result;
      const file = await open(asset.path, 'r');
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES) fail(413, 'preview_limit', 'This image exceeds automatic preview limits.');
        const bytes = await file.readFile();
        if (bytes.length > MAX_BYTES) fail(413, 'preview_limit', 'This image exceeds automatic preview limits.');
        // Buffer input prevents a disguised SVG/playlist from opening local paths.
        const input = sharp(bytes, { limitInputPixels: 64_000_000, failOn: 'warning', animated: false });
        const metadata = await input.metadata();
        if (!['jpeg', 'png', 'webp', 'gif', 'avif', 'heif'].includes(metadata.format)) throw new Error('unsupported');
        result = await input.rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 78, effort: 3 }).timeout({ seconds: 10 }).toBuffer({ resolveWithObject: true });
      } catch (error) {
        if (error?.code === 'preview_limit') throw error;
        fail(422, 'preview_unavailable', 'This image preview could not be prepared. Its original is retained.');
      } finally { await file.close(); }
      if (this.closed) fail(503, 'preview_unavailable', 'Image previews are unavailable.', true);
      this.store.asset(user, id);
      const { data, info } = result;
      if (data.length > 2 * 1024 * 1024) fail(413, 'preview_limit', 'This image exceeds automatic preview limits.');
      const row = { data, sha256: createHash('sha256').update(data).digest('hex'), width: info.width, height: info.height };
      this.store.db.prepare('INSERT OR REPLACE INTO image_previews VALUES(?,?,?,?,?,?,?,?,?)').run(...keys, data, row.sha256, row.width, row.height, Date.now());
      this.trim(user);
      return row;
    });
    this.flights.set(key, flight);
    this.tail = flight.catch(() => {});
    try { return await flight; } finally { this.flights.delete(key); }
  }
  trim(user) {
    for (const [where, args, budget] of [['WHERE user_id=?', [user], OWNER_BUDGET], ['', [], TOTAL_BUDGET]]) {
      let total = this.store.db.prepare(`SELECT coalesce(sum(length(data)),0) n FROM image_previews ${where}`).get(...args).n;
      if (total <= budget) continue;
      for (const row of this.store.db.prepare(`SELECT rowid,length(data) n FROM image_previews ${where} ORDER BY used_at,rowid`).all(...args)) {
        this.store.db.prepare('DELETE FROM image_previews WHERE rowid=?').run(row.rowid);
        total -= row.n; if (total <= budget) break;
      }
    }
  }
  async close() { this.closed = true; await this.tail; }
}

export function sendImagePreview(request, response, preview) {
  const etag = '"' + preview.sha256 + '"';
  const headers = { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-cache',
    'Vary': 'Cookie, Authorization, X-Tormie-User-ID', ETag: etag,
    'X-Content-SHA256': preview.sha256, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Image-Width': preview.width, 'X-Image-Height': preview.height };
  if (request.headers['if-none-match']?.split(',').map(value => value.trim()).includes(etag)) {
    response.writeHead(304, headers).end(); return;
  }
  response.writeHead(200, { ...headers, 'Content-Length': preview.data.length });
  response.end(request.method === 'HEAD' ? undefined : Buffer.from(preview.data));
}
