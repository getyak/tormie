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
  await page.goto(origin + '/');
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
  assert.equal(await page.evaluate(() => {
    const decorative = document.createElement('tormie-companion');
    document.body.append(decorative);
    return decorative.getAttribute('aria-hidden');
  }), 'true');
});

test('public character assets load as images while prompts and repository internals remain private', async () => {
  const image = await fetch(origin + '/design/assets/tormie/idle.png');
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  for (const path of ['/design/assets/tormie/prompts.json', '/design/assets/tormie/../../AGENTS.md', '/companion/../../package.json']) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
});
