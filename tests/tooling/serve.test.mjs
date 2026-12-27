import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewServer, closePreviewServer } from '../../scripts/serve.mjs';
import WebSocket, { WebSocketServer } from 'ws';
import { runInNewContext } from 'node:vm';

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

test('serves only the workspace and design resources, never repository files', async () => {
  for (const path of ['/app.js', '/design/workspace-demo.css', '/AGENTS.md', '/.git/config', '/package.json', '/docs/product.md', '/%2e%2e%2fREADME.md', '/apps/ios/Info.plist']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
  }
  assert.equal((await fetch(origin + '/boot.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(await (await fetch(origin + '/')).text(), /Tormie/);
});

test('does not accept writes and scopes the service worker to this preview', async () => {
  assert.equal((await fetch(origin + '/', { method: 'POST', body: 'synthetic' })).status, 405);
  const response = await fetch(origin + '/sw.js');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('service-worker-allowed'), '/');
});

test('the shared chat keyboard is a served shell resource', async () => {
  const response = await fetch(origin + '/chat-keyboard.mjs');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  const { createChatKeyboard } = await import('data:text/javascript;base64,' + Buffer.from(await response.text()).toString('base64'));
  let sends = 0;
  createChatKeyboard({ onSend: () => sends++ }).keyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  assert.equal(sends, 1);
});

test('service worker installation retains the chat keyboard for offline loading', async () => {
  const events = new Map();
  let installed, cached;
  const self = { registration: { scope: origin + '/' }, addEventListener: (type, listener) => events.set(type, listener), skipWaiting() {} };
  const caches = { open: async () => ({ addAll: async paths => { cached = paths.map(path => new URL(path, origin).pathname); } }) };
  runInNewContext(await (await fetch(origin + '/sw.js')).text(), { self, caches, URL, fetch });
  events.get('install')({ waitUntil: promise => { installed = promise; } });
  await installed;
  assert.ok(cached.includes('/chat-keyboard.mjs'));assert.ok(cached.includes('/desktop-application.mjs'));assert.equal(cached.length,new Set(cached).size,'Cache.addAll rejects duplicate canonical URLs');
});

test('shutdown closes an active upgraded caption connection before waiting for HTTP drain', { timeout: 3000 }, async t => {
  const sockets = new WebSocketServer({ noServer: true });
  const application = {
    upgrade(request, socket, head) { sockets.handleUpgrade(request, socket, head, () => {}); },
    async close() { for (const client of sockets.clients) client.terminate(); await new Promise(resolve => sockets.close(resolve)); },
  };
  const listening = createPreviewServer({ application });
  t.after(async () => { for (const client of sockets.clients) client.terminate(); if (listening.listening) await closePreviewServer(listening, application); });
  await new Promise(resolve => listening.listen(0, '127.0.0.1', resolve));
  const client = new WebSocket(`ws://127.0.0.1:${listening.address().port}/api/v1/voice/live`);
  t.after(() => client.terminate());
  await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
  const disconnected = new Promise(resolve => client.once('close', resolve));
  await closePreviewServer(listening, application);
  await disconnected;
  assert.equal(listening.listening, false);
});

test('the public origin outlives tunnel reuse without relaxing request or header limits', async t => {
  const public_url = 'https://synthetic.invalid';
  const hosted = createPreviewServer({application:{config:{public_url}}});
  const personal = createPreviewServer({application:{config:{public_url,personal_server:true}}});
  assert.equal(personal.keepAliveTimeout, server.keepAliveTimeout);
  assert.equal(hosted.requestTimeout, server.requestTimeout);
  assert.equal(hosted.headersTimeout, server.headersTimeout);
  assert.equal(hosted.keepAliveTimeout, 120_000);
  await new Promise(resolve => hosted.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => hosted.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${hosted.address().port}/boot.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('keep-alive'), /timeout=120(?:,|$)/);
  await response.arrayBuffer();
});
