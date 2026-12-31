import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { fixture } from './helpers/mac-surface.mjs';

for (const engine of [chromium, webkit]) test('Mac on-device OCR posts derived text for new image assets once (' + engine.name() + ')', async t => {
  const assetId = '22222222-2222-4222-8222-222222222222';
  const existingId = '33333333-3333-4333-8333-333333333333';
  const { page, state, errors } = await fixture(t, engine, {
    signedIn: true, native: true, openCapture: false,
    initScript: () => {
      window.ocrCalls = [];
      window.webkit = { messageHandlers: { tormie: { postMessage(message) {
        if (message.kind === 'checkSharePhoto') {
          window.ocrCalls.push({ jpeg: message.jpeg });
          queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result', { detail: { id: message.id, text: '合成截图文字 蓝莓预算' } })));
          return;
        }
        if (message.kind === 'workspaceChanged' || message.kind === 'installationWorkspaceReady') return;
        queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result', { detail: { id: message.id, ok: true, noteActions: false, shortcuts: [] } })));
      } } } };
    }
  });
  const image = await sharp({ create: { width: 40, height: 24, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  let fetches = 0;
  let resolveSaved;
  const saved = new Promise(resolve => { resolveSaved = resolve; });
  await page.route('**/api/account/assets/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/' + assetId)) {
      fetches++;
      return route.fulfill({ status: 200, contentType: 'image/png', body: image });
    }
    return route.fulfill({ status: 404, json: { error: 'No synthetic asset' } });
  });
  await page.route('**/api/shared/assets/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'PUT' && url.pathname.endsWith('/assets/' + assetId + '/derived-text')) {
      const body = request.postDataJSON();
      resolveSaved({ method: request.method(), path: url.pathname, body });
      return route.fulfill({ json: { asset_id: assetId, provider: body.provider, characters: [...body.text].length } });
    }
    return route.fulfill({ status: 404, json: { error: 'No synthetic route' } });
  });
  state.records.push({
    id: 'photo-note', version: 1, text: '图片笔记', createdAt: '2026-11-10T03:00:00Z',
    assets: [
      { id: assetId, filename: 'receipt.png', mime_type: 'image/png' },
      { id: existingId, filename: 'already.png', mime_type: 'image/png', derived_text: '已有文字' },
    ],
  });
  await page.evaluate(value => window.emitSyntheticState(value), state);
  const result = await Promise.race([saved, new Promise((_, reject) => setTimeout(() => reject(new Error('OCR request did not arrive.')), 8000))]);
  assert.equal(result.method, 'PUT');
  assert.equal(result.path, '/api/shared/assets/' + assetId + '/derived-text');
  assert.deepEqual(result.body, { provider: 'macos-vision', text: '合成截图文字 蓝莓预算' });
  assert.equal(fetches, 1);
  const calls = await page.evaluate(() => window.ocrCalls);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].jpeg.length > 20);
  assert.deepEqual(errors, []);
});

for (const engine of [chromium, webkit]) test('Mac on-device OCR saves derived text for local archive image assets (' + engine.name() + ')', async t => {
  const assetId = '44444444-4444-4444-8444-444444444444';
  const { page, state, errors } = await fixture(t, engine, {
    signedIn: false, native: true, openCapture: false,
    initScript: () => {
      window.ocrCalls = [];
      window.webkit = { messageHandlers: { tormie: { postMessage(message) {
        if (message.kind === 'checkSharePhoto') {
          window.ocrCalls.push({ jpeg: message.jpeg });
          queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result', { detail: { id: message.id, text: '本地截图文字 蓝莓酸奶' } })));
          return;
        }
        if (message.kind === 'workspaceChanged' || message.kind === 'installationWorkspaceReady') return;
        queueMicrotask(() => dispatchEvent(new CustomEvent('tormie-native-result', { detail: { id: message.id, ok: true, noteActions: false, shortcuts: [] } })));
      } } } };
    }
  });
  const image = await sharp({ create: { width: 40, height: 24, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  let fetches = 0;
  let resolveSaved;
  const saved = new Promise(resolve => { resolveSaved = resolve; });
  await page.route('**/api/account/assets/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'PUT' && url.pathname.endsWith('/assets/' + assetId + '/derived-text')) {
      const body = request.postDataJSON();
      resolveSaved({ method: request.method(), path: url.pathname, body });
      return route.fulfill({ json: { asset_id: assetId, provider: body.provider, characters: [...body.text].length } });
    }
    if (url.pathname.endsWith('/' + assetId)) {
      fetches++;
      return route.fulfill({ status: 200, contentType: 'image/png', body: image });
    }
    return route.fulfill({ status: 404, json: { error: 'No synthetic asset' } });
  });
  state.records.push({
    id: 'local-photo', version: 1, text: '本地图片笔记', createdAt: '2026-11-10T03:00:00Z',
    assets: [{ id: assetId, filename: 'local-receipt.png', mime_type: 'image/png' }],
  });
  await page.evaluate(value => window.emitSyntheticState(value), state);
  const result = await Promise.race([saved, new Promise((_, reject) => setTimeout(() => reject(new Error('Local OCR request did not arrive.')), 8000))]);
  assert.equal(result.method, 'PUT');
  assert.equal(result.path, '/api/account/assets/' + assetId + '/derived-text');
  assert.deepEqual(result.body, { provider: 'macos-vision', text: '本地截图文字 蓝莓酸奶' });
  assert.equal(fetches, 1);
  const calls = await page.evaluate(() => window.ocrCalls);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].jpeg.length > 20);
  assert.deepEqual(errors, []);
});
