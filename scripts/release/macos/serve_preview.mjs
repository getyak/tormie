// Private HTTPS termination is provided by the caller's reverse proxy.
import { createServer } from 'node:http';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const [directory, inputPort] = process.argv.slice(2);
const port = Number(inputPort);
if (!directory || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Usage: node serve_preview.mjs /path/to/release-files PORT');
}

function selectRange(range, size) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

const types = {
  html: 'text/html; charset=utf-8',
  xml: 'application/rss+xml; charset=utf-8',
  zip: 'application/zip',
  pkg: 'application/vnd.apple.installer+xml',
  dmg: 'application/x-apple-diskimage',
};

createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  // Accept the same paths with or without a reverse proxy's mount prefix.
  const path = request.url.split('?')[0].replace(/^\/tormie-mac(?=\/|$)/, '');
  const name = path === '/' || path === '' ? 'index.html' : path.slice(1);
  if (!/^(?:index\.html|appcast\.xml|Tormie-\d+(?:\.\d+){1,3}-\d+-arm64\.(?:zip|pkg|dmg))$/.test(name)) {
    response.writeHead(404).end();
    return;
  }
  let file;
  try {
    file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await file.stat();
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }
    const type = name.split('.').at(-1);
    const artifact = ['zip', 'pkg', 'dmg'].includes(type);
    const etag = `"${info.ino}-${info.size}-${info.mtimeMs}"`;
    const headers = {
      'Content-Type': types[type],
      'Cache-Control': artifact ? 'private, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    };
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, headers).end();
      return;
    }
    const wantsRange = artifact && request.headers.range &&
      (!request.headers['if-range'] || request.headers['if-range'] === etag);
    const range = wantsRange ? selectRange(request.headers.range, info.size) : null;
    if (wantsRange && !range) {
      response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
      return;
    }
    if (artifact) headers['Accept-Ranges'] = 'bytes';
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${info.size}`;
    headers['Content-Length'] = range ? range.end - range.start + 1 : info.size;
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === 'HEAD') response.end();
    else await pipeline(file.createReadStream(range ?? {}), response);
  } catch (error) {
    if (!response.headersSent) response.writeHead(error.code === 'ENOENT' || error.code === 'ELOOP' ? 404 : 500).end();
    else response.destroy();
  } finally {
    await file?.close();
  }
}).listen(port, '127.0.0.1');
