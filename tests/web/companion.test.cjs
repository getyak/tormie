'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
let server, browser, origin;
before(async () => {
  const { createPreviewServer } = await import('../../scripts/serve.mjs');
  server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

test('character states remain accessible and motion stops for reduced-motion users', async t => {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  t.after(() => page.close());
  await page.goto(origin + '/?demo=1');
  await page.waitForFunction(() => customElements.get('tormie-companion'));
  const result = await page.evaluate(() => {
    const character = document.createElement('tormie-companion');
    character.setAttribute('state', '../../private');
    character.setAttribute('motion', 'loop');
    character.setAttribute('label', 'Tormie is listening');
    document.body.append(character);
    return { src: character.querySelector('img').getAttribute('src'), label: character.getAttribute('aria-label'), role: character.getAttribute('role'), hidden: character.getAttribute('aria-hidden'), animation: getComputedStyle(character.querySelector('img')).animationName };
  });
  assert.equal(result.src, '/design/assets/tormie/idle.png');
  assert.equal(result.label, 'Tormie is listening');
  assert.equal(result.role, 'img');
  assert.equal(result.hidden, null);
  assert.equal(result.animation, 'none');
  assert.equal(await page.locator('#captureCompanion').getAttribute('aria-hidden'), 'true');
});

test('capture feedback follows actual local save and never sends a conversation message', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(origin + '/?demo=1');
  await page.locator('#writeButton').click();
  const before = await page.locator('.message').count();
  await page.evaluate(() => {
    const companion = document.querySelector('#captureCompanion');
    window.syntheticCaptureStates = [];
    new MutationObserver(() => window.syntheticCaptureStates.push(companion.getAttribute('state'))).observe(companion, { attributes: true, attributeFilter: ['state'] });
  });
  await page.locator('#captureInput').fill('Synthetic brand acceptance note.');
  await page.locator('#saveCapture').click();
  await page.waitForFunction(() => window.syntheticCaptureStates.includes('saved'));
  assert.equal(await page.locator('.message').count(), before);
  assert.match(await page.locator('#recordList').innerText(), /Synthetic brand acceptance note/);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Synthetic full storage', 'QuotaExceededError'); }; });
  await page.locator('#writeButton').click();
  await page.locator('#captureInput').fill('Synthetic failed save.');
  await page.evaluate(() => { window.syntheticCaptureStates = []; });
  await page.locator('#saveCapture').click();
  await page.waitForFunction(() => document.querySelector('#captureHint').dataset.error === 'true');
  assert.equal(await page.evaluate(() => window.syntheticCaptureStates.includes('saved')), false);
  assert.notEqual(await page.locator('#captureCompanion').getAttribute('state'), 'saved');
  assert.match(await page.locator('#captureHint').innerText(), /not saved/i);
  assert.equal(await page.locator('#toast').isVisible(), false, 'capture failure uses the local recovery rather than a stale success toast');
});

test('public character assets load as images while prompts and repository internals remain private', async () => {
  const image = await fetch(origin + '/design/assets/tormie/idle.png');
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  for (const path of ['/design/assets/tormie/prompts.json', '/design/assets/tormie/../../AGENTS.md', '/companion/../../package.json']) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
});
