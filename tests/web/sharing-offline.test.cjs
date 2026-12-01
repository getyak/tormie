'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');

test('previously loaded cards can copy text and export PNGs after an offline document reload', { timeout: 25000 }, async t => {
  const { createPreviewServer } = await import('../../scripts/serve.mjs');
  const server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'allow' }), page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async value => { window.copiedShareText = value; },
    } });
  });
  page.setDefaultTimeout(8000);
  await page.route('**/offline-share-proof', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Synthetic offline share proof</title>' }));
  await page.goto('http://127.0.0.1:' + server.address().port + '/offline-share-proof');
  await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => { const { prepareShareTemplate } = await import('/share-studio.mjs'); await prepareShareTemplate('terracotta'); });
  await page.waitForFunction(async () => Boolean(await caches.match('/design/fonts/TormieCursive-Regular.woff2')) && Boolean(await caches.match('/design/fonts/TormieLetter-Regular.woff2')));
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/design/fonts/TormieCursive-Regular.woff2'))), true);
  await context.setOffline(true);
  await page.reload();
  const result = await page.evaluate(async () => {
    const { prepareShareTemplate, openShareStudio } = await import('/share-studio.mjs');
    const { noteDocument } = await import('/share-core.mjs');
    await prepareShareTemplate('terracotta');
    const fonts = [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replaceAll('"', ''));
    openShareStudio({ document: noteDocument('Synthetic offline note. 合成离线手写卡片。', { captureContext: { place: { city: 'Synthetic City' } } }) });
    document.querySelector('[data-style="terracotta"]').click();
    return fonts;
  });
  assert.ok(result.includes('Tormie Cursive') && result.includes('Tormie Letter'));
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await page.locator('.share-studio canvas').evaluate(c => c.width), 1080);
  await page.locator('.share-refinements > summary').click();
  await page.getByText('Information',{exact:true}).click();
  assert.equal(await page.getByRole('checkbox',{name:'Include location',exact:true}).isChecked(),false);

  const more = page.getByText('More ways', { exact: true });
  await more.click();
  await page.getByRole('button', { name: 'Copy text' }).click();
  assert.equal(await page.evaluate(() => window.copiedShareText), 'Synthetic offline note. 合成离线手写卡片。');
  const save = page.getByRole('button', { name: 'Save image', exact: true });
  if (!(await save.isVisible())) await more.click();
  const download = page.waitForEvent('download');
  await save.click();
  const png = await readFile(await (await download).path());
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1080);
  assert.ok(png.readUInt32BE(20) > 200);
  const unavailable = page.getByText('Public links unavailable', { exact: true });
  if (!(await save.isVisible())) await more.click();
  assert.equal(await unavailable.isVisible(), true);
});
