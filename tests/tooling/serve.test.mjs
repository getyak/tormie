import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewServer } from '../../scripts/serve.mjs';

let server;
let origin;
before(async () => {
  server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('serves only the prototype and design resources, never repository files', async () => {
  for (const path of ['/AGENTS.md', '/.git/config', '/package.json', '/docs/product.md', '/%2e%2e%2fREADME.md', '/apps/ios/Info.plist']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
  }
  assert.equal((await fetch(origin + '/app.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(await (await fetch(origin + '/')).text(), /Tormie/);
});

test('does not accept writes and scopes the service worker to this preview', async () => {
  assert.equal((await fetch(origin + '/', { method: 'POST', body: 'synthetic' })).status, 405);
  const response = await fetch(origin + '/sw.js');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('service-worker-allowed'), '/');
});
