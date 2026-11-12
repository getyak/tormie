import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { sha } from '../../server/store.mjs';
import { sendAsset } from '../../server/asset-stream.mjs';

async function fixture(t, { bytes = Buffer.from('0123456789'), mime = 'audio/wav', missing = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-asset-stream-')), path = join(directory, 'SYNTHETIC_PRIVATE_PATH');
  if (!missing) writeFileSync(path, bytes);
  const asset = { path, mime_type: mime, filename: 'Synthetic audio ü.wav', size_bytes: bytes.length, sha256: sha(bytes), created_at: '2026-11-11T00:00:00.000Z' };
  const server = createServer((req, res) => { sendAsset(req, res, asset).catch(() => { res.writeHead(500).end(); }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }); });
  async function read(headers = {}, method = 'GET') {
    return await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, method, headers, agent: false }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
      }); req.on('error', reject); req.end();
    });
  }
  return { read, server, asset };
}

test('GET and HEAD stream original bytes and safe media headers with a strong ETag', async t => {
  const { read } = await fixture(t), get = await read(), head = await read({}, 'HEAD');
  assert.equal(get.status, 200); assert.equal(get.bytes.toString(), '0123456789');
  assert.equal(get.headers['content-length'], '10'); assert.equal(get.headers['accept-ranges'], 'bytes');
  assert.equal(get.headers['content-type'], 'audio/wav'); assert.match(get.headers['content-disposition'], /^inline;/);
  assert.match(get.headers.etag, /^"[0-9a-f]{64}"$/); assert.equal(get.headers['x-content-type-options'], 'nosniff');
  assert.equal(head.status, 200); assert.equal(head.bytes.length, 0); assert.equal(head.headers['content-length'], '10');
  assert.equal(head.headers.etag, get.headers.etag);
});

test('single closed, suffix and open ranges return only their exact bytes', async t => {
  const { read } = await fixture(t);
  for (const [range, bytes, contentRange] of [['bytes=2-4', '234', 'bytes 2-4/10'], ['bytes=7-', '789', 'bytes 7-9/10'], ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=8-99', '89', 'bytes 8-9/10'], ['bytes=-99', '0123456789', 'bytes 0-9/10']]) {
    const value = await read({ Range: range }); assert.equal(value.status, 206); assert.equal(value.bytes.toString(), bytes);
    assert.equal(value.headers['content-range'], contentRange); assert.equal(Number(value.headers['content-length']), bytes.length);
  }
  const head = await read({ Range: 'bytes=2-4' }, 'HEAD');
  assert.equal(head.status, 200, 'HTTP Range is defined only for GET'); assert.equal(head.bytes.length, 0); assert.equal(head.headers['content-length'], '10');
});

test('malformed, multiple and unsatisfiable byte ranges fail without leaking bytes', async t => {
  const { read } = await fixture(t);
  for (const range of ['bytes=10-', 'bytes=5-2', 'bytes=-0', 'bytes=0-1,4-5', 'bytes=bad', 'bytes=9007199254740993-', 'items=0-1']) {
    const value = await read({ Range: range }); assert.equal(value.status, 416, range);
    assert.equal(value.headers['content-range'], 'bytes */10'); assert.equal(value.bytes.length, 0); assert.equal(value.headers['content-length'], '0');
  }
});

test('If-Range applies only matching strong validators and valid recent dates', async t => {
  const { read } = await fixture(t), first = await read(), etag = first.headers.etag;
  for (const validator of [etag, first.headers['last-modified']]) assert.equal((await read({ Range: 'bytes=1-2', 'If-Range': validator })).status, 206);
  for (const validator of ['"different"', 'W/' + etag, 'invalid-date', 'Tue, 10 Nov 2026 00:00:00 GMT']) {
    const value = await read({ Range: 'bytes=1-2', 'If-Range': validator }); assert.equal(value.status, 200); assert.equal(value.bytes.toString(), '0123456789');
  }
});

test('active HTML downloads safely, empty sources handle ranges, and missing files are redacted', async t => {
  const html = await fixture(t, { mime: 'text/html' }), value = await html.read();
  assert.equal(value.headers['content-type'], 'application/octet-stream'); assert.match(value.headers['content-disposition'], /^attachment;/);
  assert.equal(value.headers['content-security-policy'], "default-src 'none'; sandbox");
  const empty = await fixture(t, { bytes: Buffer.alloc(0) }); assert.equal((await empty.read()).status, 200); assert.equal((await empty.read({ Range: 'bytes=0-' })).status, 416);
  const missing = await fixture(t, { missing: true }), failure = await missing.read();
  assert.equal(failure.status, 404); assert.ok(!failure.bytes.toString().includes('SYNTHETIC_PRIVATE')); assert.ok(!JSON.stringify(failure.headers).includes('SYNTHETIC_PRIVATE'));
});

test('an aborted large transfer closes its stream and the server remains responsive', async t => {
  const { server, read } = await fixture(t, { bytes: Buffer.alloc(16 * 1024 * 1024, 42) });
  await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, agent: false }, res => { res.once('data', () => { res.destroy(); resolve(); }); });
    req.on('error', reject); req.end();
  });
  const next = await read({ Range: 'bytes=0-0' }); assert.equal(next.status, 206); assert.deepEqual(next.bytes, Buffer.from([42]));
});
