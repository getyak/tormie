import test from 'node:test';
import assert from 'node:assert/strict';
import { configuration } from '../../server/config.mjs';
import { sharedSignIn } from '../../server/shared-sign-in.mjs';

const origin = 'https://shared.tormie.test:18443';

test('shared sign-in accepts only an explicit HTTPS origin and stays opt-in', () => {
  assert.equal(configuration({}).shared_service_url, null);
  assert.equal(configuration({ TORMIE_SHARED_SERVICE_URL: origin + '/' }).shared_service_url, origin);
  for (const value of ['http://example.test', 'https://user:secret@example.test', origin + '/path', origin + '?token=private', origin + '#private', 'javascript:alert(1)']) {
    assert.throws(() => configuration({ TORMIE_SHARED_SERVICE_URL: value }), /TORMIE_SHARED_SERVICE_URL/);
  }
});

test('discovery reads only public availability, coalesces requests and retains no remote fields', async () => {
  let calls = 0;
  const discover = sharedSignIn(origin, async (url, options) => {
    calls++;
    assert.equal(String(url), origin + '/api/v1/config');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.headers.Authorization, undefined);
    return new Response(JSON.stringify({ product: 'Tormie', auth: { providers: { google: true, apple: true } }, private: 'SYNTHETIC_PRIVATE' }), { headers: { 'Content-Type': 'application/json' } });
  });
  const expected = { origin, available: true, providers: { google: true, apple: true } };
  assert.deepEqual(await Promise.all([discover(), discover()]), [expected, expected]);
  assert.deepEqual(await discover(), expected);
  assert.equal(calls, 1);
});

test('failed or non-Tormie discovery offers the destination without advertising providers', async () => {
  for (const fetchImpl of [
    async () => { throw new Error('SYNTHETIC_PRIVATE'); },
    async () => new Response('{}', { status: 503 }),
    async () => new Response(JSON.stringify({ product: 'Other', auth: { providers: { google: true, apple: true } } })),
    async () => new Response(JSON.stringify({ product: 'Tormie', auth: { providers: { google: 'true', apple: { enabled: true } } } })),
    async () => new Response(' '.repeat(17000)),
  ]) {
    const result = await sharedSignIn(origin, fetchImpl)();
    assert.deepEqual(result, { origin, available: false, providers: { google: false, apple: false } });
  }
});

test('discovery times out without blocking the local sign-in screen indefinitely', async () => {
  const started = performance.now();
  const discover = sharedSignIn(origin, (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), { timeoutMs: 20 });
  const result = await discover();
  assert.equal(result.available, false);
  assert.ok(performance.now() - started < 1000);
});
