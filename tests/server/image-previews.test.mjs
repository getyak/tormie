import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import sharp from 'sharp';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { sha } from '../../server/store.mjs';

async function fixture(t, configurationValues = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-image-previews-'));
  const app = createApplication({ config: configuration({ ...configurationValues, TORMIE_DATA_DIR: directory }), startBackgroundWork: false });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await app.close(); rmSync(directory, { recursive: true, force: true }); });
  const register = async email => {
    const response = await fetch(base + '/auth/email/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'synthetic-password', client: 'cli' }) });
    assert.equal(response.status, 201); return response.json();
  };
  const owner = await register('image-owner@example.invalid');
  const peer = await register('image-peer@example.invalid');
  const auth = { Authorization: 'Bearer ' + owner.access_token, 'X-Tormie-User-ID': owner.user.id };
  const upload = async (bytes, type = 'image/png') => {
    const response = await fetch(base + '/assets', { method: 'POST', headers: { ...auth, 'Content-Type': type, 'X-Filename': 'synthetic.png', 'Idempotency-Key': randomUUID() }, body: new Uint8Array(bytes) });
    assert.equal(response.status, 201); return (await response.json()).asset;
  };
  const original = await sharp(randomBytes(1200 * 800 * 3), { raw: { width: 1200, height: 800, channels: 3 } }).png().toBuffer();
  const asset = await upload(original);
  const get = (suffix = '', headers = auth, method = 'GET') => fetch(base + '/assets/' + asset.id + suffix, { headers, method });
  return { app, base, original, asset, owner, peer, auth, upload, get };
}

test('preview sizes, deduplication, conditional reads and original byte preservation', async t => {
  const { app, original, asset, owner, get } = await fixture(t);
  const first = await get('/preview?size=480');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  assert.equal(first.headers.get('content-type'), 'image/webp');
  const bytes = Buffer.from(await first.arrayBuffer());
  assert.equal(sha(bytes), first.headers.get('x-content-sha256'));
  const metadata = await sharp(bytes).metadata();
  assert.equal(metadata.width, 480); assert.equal(metadata.height, 320);
  assert.ok(bytes.length < original.length / 10);
  const etag = first.headers.get('etag');
  const cookie = { Cookie: 'tormie_session=' + owner.access_token, 'If-None-Match': etag };
  const cached = await get('/preview?size=480&owner=' + owner.user.id, cookie);
  assert.equal(cached.status, 304); assert.equal((await cached.arrayBuffer()).byteLength, 0);
  const head = await get('/preview?size=480', undefined, 'HEAD');
  assert.equal(head.status, 200); assert.equal(Number(head.headers.get('content-length')), bytes.length);
  await Promise.all(Array.from({ length: 6 }, () => get('/preview?size=1600')));
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM image_previews WHERE user_id=? AND size=1600').get(owner.user.id).n, 1);
  const unchanged = await get(); assert.equal(sha(Buffer.from(await unchanged.arrayBuffer())), sha(original));
  assert.equal(asset.sha256, sha(original));
  t.diagnostic(JSON.stringify({ syntheticOriginalBytes: original.length, previewBytes: bytes.length, reduction: +(original.length / bytes.length).toFixed(1) }));
});

test('cookies, scoped tokens, ownership and revoked sessions cannot bypass preview authorization or 304 checks', async t => {
  const { app, owner, peer, get } = await fixture(t);
  const first = await get('/preview?size=480'); const etag = first.headers.get('etag'); await first.arrayBuffer();
  const cookie = { Cookie: 'tormie_session=' + owner.access_token, 'If-None-Match': etag };
  assert.equal((await get('/preview?size=480', cookie)).status, 409);
  assert.equal((await get('/preview?owner=' + peer.user.id, cookie)).status, 409);
  assert.equal((await get('/preview?owner=' + owner.user.id + '&owner=' + owner.user.id, cookie)).status, 409);
  assert.equal((await get('/preview', { Authorization: 'Bearer ' + peer.access_token, 'If-None-Match': etag })).status, 404);
  const writeOnly = app.store.issueSession(owner.user.id, {kind:'api', scopes:['records:write'], name:'synthetic image write-only'});
  assert.equal((await get('/preview', { Authorization: 'Bearer ' + writeOnly.token })).status, 403);
  app.store.db.prepare('DELETE FROM sessions WHERE hash=?').run(sha(owner.access_token));
  assert.equal((await get('/preview?owner=' + owner.user.id, cookie)).status, 401);
});

test('invalid images and sizes fail without leaking paths; transparent pixels and orientation are preserved in derived previews', async t => {
  const { get, upload, base, auth } = await fixture(t);
  for (const suffix of ['?size=1', '?size=99999', '?size=480&size=960', '?size=abc', '?format=svg']) {
    assert.equal((await get('/preview' + suffix)).status, 400);
  }
  const invalid = await upload(Buffer.from('<svg><image href="file:///private/secret"/></svg>'));
  const failure = await fetch(base + '/assets/' + invalid.id + '/preview', { headers: auth });
  assert.equal(failure.status, 422); assert.ok(!(await failure.text()).includes('/private/'));
  const png = await sharp({ create: { width: 30, height: 20, channels: 4, background: '#00000000' } }).png().toBuffer();
  const transparent = await upload(png);
  const response = await fetch(base + '/assets/' + transparent.id + '/preview', { headers: auth });
  const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.equal(metadata.hasAlpha, true); assert.equal(metadata.width, 30);
});

let heicDecoder;
try {
  const path = process.env.TORMIE_HEIF_CONVERT_PATH || execFileSync('which', ['heif-convert'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (existsSync(path)) heicDecoder = path;
} catch { /* The service supports HEIC via its configured local decoder. */ }

test('a real HEIC original produces an owned WebP preview without changing the original', { skip: !heicDecoder }, async t => {
  const { base, auth, peer, upload } = await fixture(t, { TORMIE_HEIF_CONVERT_PATH: heicDecoder });
  const original = readFileSync(new URL('../web/fixtures/synthetic-photo.heic', import.meta.url));
  const asset = await upload(original, 'image/heic');
  const url = base + '/assets/' + asset.id;
  const preview = await fetch(url + '/preview?size=480', { headers: auth });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/webp');
  const metadata = await sharp(Buffer.from(await preview.arrayBuffer())).metadata();
  assert.equal(metadata.width, 192);
  assert.equal(metadata.height, 128);
  const restored = await fetch(url, { headers: auth });
  assert.deepEqual(Buffer.from(await restored.arrayBuffer()), original);
  const forbidden = await fetch(url + '/preview', { headers: { Authorization: 'Bearer ' + peer.access_token } });
  assert.equal(forbidden.status, 404);
});

test('a tiled portrait HEIC renders both halves of the composed primary image', { skip: !heicDecoder }, async t => {
  const { base, auth, upload } = await fixture(t, { TORMIE_HEIF_CONVERT_PATH: heicDecoder });
  const original = readFileSync(new URL('../web/fixtures/synthetic-portrait-grid.heic', import.meta.url));
  const asset = await upload(original, 'image/heic');
  const response = await fetch(base + '/assets/' + asset.id + '/preview?size=480', { headers: auth });
  assert.equal(response.status, 200);
  const { data, info } = await sharp(Buffer.from(await response.arrayBuffer())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 320);
  assert.equal(info.height, 480);
  const pixel = (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  const top = pixel(160, 100);
  const bottom = pixel(160, 380);
  assert.ok(top[0] > top[2] + 90, 'the upper half remains red');
  assert.ok(bottom[2] > bottom[0] + 90, 'the lower half remains blue');
});

test('account erasure deletes preview bytes and cached previews never outlive an owned source', async t => {
  const { app, owner, asset, get } = await fixture(t);
  const first = await get('/preview'); assert.equal(first.status, 200); await first.arrayBuffer();
  app.store.db.prepare('DELETE FROM assets WHERE id=?').run(asset.id);
  assert.equal((await get('/preview')).status, 404);
  new AccountPrivacy({ store: app.store, config: app.config }).erase(owner.user.id);
  assert.equal(app.store.db.prepare('SELECT count(*) n FROM image_previews WHERE user_id=?').get(owner.user.id).n, 0);
});

test('appending an original image keeps the earlier note revision and rejects foreign assets', async t => {
  const { app, base, asset, owner, peer, auth } = await fixture(t);
  const previous = app.store.createRecord(owner.user.id, { text: 'Original note', assets: [asset.id] }, 'original-note');
  const next = await (await fetch(base + '/assets', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'image/png', 'X-Filename': 'pasted.png' },
    body: Buffer.from('synthetic image bytes')
  })).json();
  const edit = (ids, key) => fetch(base + '/records/' + previous.id, {
    method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ expected_version: 1, append_asset_ids: ids })
  });
  const foreign = await (await fetch(base + '/assets', {
    method: 'POST', headers: { Authorization: 'Bearer ' + peer.access_token, 'Content-Type': 'image/png' },
    body: Buffer.from('synthetic foreign bytes')
  })).json();
  assert.equal((await edit([next.asset.id, foreign.asset.id], 'foreign')).status, 404);
  assert.equal(app.store.getRecord(owner.user.id, previous.id).record.version, 1);
  const response = await edit([next.asset.id], 'append-photo');
  assert.equal(response.status, 200);
  const { record } = await response.json();
  assert.equal(record.version, 2);
  assert.equal(record.text, previous.text);
  assert.deepEqual(record.assets.map(a => a.id), [asset.id, next.asset.id]);
  assert.deepEqual(await (await edit([next.asset.id], 'append-photo')).json(), { record });
  assert.deepEqual(app.store.getRecord(owner.user.id, previous.id).versions.map(v => v.assets.map(a => a.id)), [[asset.id], [asset.id, next.asset.id]]);
});

test('removing a saved image is versioned and preserves other attachments and original bytes', async t => {
  const { app, base, original, asset, owner, auth, upload, get } = await fixture(t);
  const file = await upload(Buffer.from('synthetic file'), 'text/plain');
  const other = await upload(Buffer.from('synthetic replacement'));
  const viewingCopy = await upload(await sharp(original).resize(120).jpeg().toBuffer(), 'image/jpeg');
  const previous = app.store.createRecord(owner.user.id, {
    text: 'Original caption',
    assets: [asset.id, file.id],
    meta: { viewing_copy: { asset_id: viewingCopy.id, source_asset_id: asset.id, derived: true } },
  }, 'photo-note');
  const edit = (input, key, headers = auth) => fetch(base + '/records/' + previous.id, {
    method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ expected_version: 1, ...input })
  });
  const removal = { remove_image_asset_ids: [asset.id], append_asset_ids: [other.id] };
  const writeOnly = app.store.issueSession(owner.user.id, { kind: 'api', scopes: ['records:write'], name: 'synthetic write-only' });
  assert.equal((await edit({ remove_image_asset_ids: [asset.id] }, 'write-only', { Authorization: 'Bearer ' + writeOnly.token })).status, 403);
  assert.equal((await edit({ remove_image_asset_ids: [file.id] }, 'file')).status, 400);
  const response = await edit(removal, 'remove-photo');
  assert.equal(response.status, 200);
  const { record } = await response.json();
  assert.equal(record.text, previous.text);
  assert.equal(record.version, 2);
  assert.deepEqual(record.assets.map(a => a.id), [file.id, other.id]);
  assert.equal((await edit(removal, 'stale')).status, 409);
  assert.deepEqual(await (await edit(removal, 'remove-photo')).json(), { record });
  assert.deepEqual(app.store.getRecord(owner.user.id, previous.id).versions.map(v => v.assets.map(a => a.id)),
    [[asset.id, file.id], [file.id, other.id]]);
  assert.deepEqual(Buffer.from(await (await get()).arrayBuffer()), original);
  const unattached = await upload(Buffer.from('unattached synthetic upload'));
  const inventory = await (await fetch(base + '/assets?unattached=true', { headers: auth })).json();
  assert.deepEqual(inventory.assets.map(item => item.id), [unattached.id]);
});
