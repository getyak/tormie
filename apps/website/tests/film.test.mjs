import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import worker from '../worker/index.mjs';
import { filmPath, filmSize, partPath, partSize } from '../worker/film.mjs';

function get(range, method = 'GET', acceptsRange = true) {
  const request = new Request('https://tormie.com' + filmPath, { method, headers: range ? { Range: range } : {} });
  return worker.fetch(request, { ASSETS: {
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const part = Number(path.split('.').at(-2));
      assert.equal(path, partPath(part));
      const [first, last] = req.headers.get('Range').slice(6).split('-').map(Number);
      const length = Math.min(filmSize - part * partSize, partSize);
      assert.ok(first >= 0 && last < length);
      return new Response(new Uint8Array(acceptsRange ? last - first + 1 : length).fill(part),
        { status: acceptsRange ? 206 : 200 });
    },
  } });
}

test('the public tour links to the unmuted full film and English subtitles', () => {
  const page = readFileSync(new URL('../public/watch/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('src="' + filmPath.split('/').at(-1) + '"'));
  assert.match(page, /<video controls playsinline/);
  assert.doesNotMatch(page, /<video[^>]*\b(muted|autoplay)\b/);
  assert.match(page, /Tormie.en.vtt" default/);
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /href="\/watch\/"/);
});

test('full film metadata, suffix requests, open-ended seeks and invalid ranges', async () => {
  const head = await get(null, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get('Content-Length'), String(filmSize));
  assert.equal(head.headers.get('Content-Type'), 'video/mp4');
  assert.equal(head.headers.get('Accept-Ranges'), 'bytes');
  for (const range of ['bytes=-4', 'bytes=' + (filmSize - 4) + '-']) {
    const tail = await get(range);
    assert.equal(tail.status, 206);
    assert.equal((await tail.arrayBuffer()).byteLength, 4);
  }
  for (const range of ['bytes=-0', 'bytes=3-2', 'bytes=' + filmSize + '-']) {
    const invalid = await get(range);
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('Content-Range'), 'bytes */' + filmSize);
  }
  assert.equal((await get(null, 'POST')).status, 405);
});

test('seeking across a segment boundary works even when assets ignore Range', async () => {
  const range = (partSize - 2) + '-' + (partSize + 1);
  for (const acceptsRange of [true, false]) {
    const response = await get('bytes=' + range, 'GET', acceptsRange);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('Content-Range'), 'bytes ' + range + '/' + filmSize);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([0, 0, 1, 1]));
  }
});
