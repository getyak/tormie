import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const safeInline = /^(image\/(png|jpeg|webp|gif)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|application\/pdf)$/i;

function rangeFor(value, size) {
  if (typeof value !== 'string' || value.length > 200) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const first = match[1] ? Number(match[1]) : null, last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return null;
  if (first === null) return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : null;
  if (first >= size || (last !== null && first > last)) return null;
  return { start: first, end: Math.min(last ?? size - 1, size - 1) };
}

// The caller must resolve the asset through its authenticated owner first.
// All error responses here are deliberately independent of the private path.
export async function sendAsset(request, response, asset) {
  let file, stream;
  const abort = () => stream?.destroy();
  try {
    file = await open(asset.path, 'r');
    const stat = await file.stat();
    if (!stat.isFile() || !Number.isSafeInteger(stat.size)) { response.writeHead(404, { 'Content-Length': 0 }).end(); return; }
    const size = stat.size, safe = safeInline.test(asset.mime_type);
    const etag = /^[a-f0-9]{64}$/i.test(asset.sha256) ? `"${asset.sha256.toLowerCase()}"` : null;
    const modified = Date.parse(asset.created_at), lastModified = Number.isFinite(modified) ? new Date(modified).toUTCString() : null;
    const headers = {
      'Content-Type': safe ? asset.mime_type : 'application/octet-stream',
      'Content-Disposition': `${safe ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(String(asset.filename).toWellFormed()).replace(/['()*]/g, value => '%' + value.charCodeAt(0).toString(16).toUpperCase())}`,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
      ...(etag ? { ETag: etag } : {}), ...(lastModified ? { 'Last-Modified': lastModified } : {})
    };
    let range = null;
    if (request.method === 'GET' && request.headers.range !== undefined) {
      const validator = request.headers['if-range'];
      // If-Range uses exact strong validator comparison, including HTTP dates.
      const matches = validator === undefined || validator === etag || (lastModified && validator === lastModified);
      if (matches) {
        range = rangeFor(request.headers.range, size);
        if (!range) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 }).end(); return; }
      }
    }
    const length = range ? range.end - range.start + 1 : size;
    if (request.aborted || response.destroyed) return;
    response.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': length, ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}) });
    if (request.method === 'HEAD' || length === 0) { response.end(); return; }
    stream = file.createReadStream({ ...(range || {}), highWaterMark: 64 * 1024, autoClose: false });
    request.once('aborted', abort); response.once('close', abort);
    await pipeline(stream, response);
  } catch (error) {
    if (!response.headersSent && !response.destroyed) response.writeHead(error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 404 : 503, { 'Content-Length': 0, 'Cache-Control': 'private, no-store' }).end();
    else if (!response.destroyed) response.destroy();
  } finally {
    request.off('aborted', abort); response.off('close', abort);
    stream?.destroy();
    await file?.close().catch(() => {});
  }
}
