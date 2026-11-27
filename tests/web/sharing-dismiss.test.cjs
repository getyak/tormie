'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');

for (const host of ['Web', 'Mac']) {
  test(`${host} sharing closes on a backdrop click without activating the card underneath`, async t => {
    const { page } = await workspace(t, { count: 1 });
    await page.locator('#captureInput').fill('Synthetic unsaved dismissal draft');
    await page.route('**/sharing.mjs', route => readFile(path.resolve(__dirname, '../../apps/macos-prototype/web/sharing.mjs'), 'utf8').then(body => route.fulfill({ contentType: 'text/javascript', body })));
    await page.evaluate(async host => {
      const opener = document.createElement('button');
      opener.id = 'synthetic-share-opener'; opener.textContent = 'Synthetic share opener';
      document.body.append(opener);
      const card = document.createElement('button');
      card.id = 'synthetic-underlying-card'; card.textContent = 'Synthetic underlying card';
      card.style = 'position:fixed;left:0;top:0;width:60px;height:60px;z-index:9999';
      window.cardActivations = 0; card.onclick = () => window.cardActivations++;
      document.body.append(card);
      window.shareClosed = 0;
      const { openShareStudio } = await import('/share-studio.mjs');
      const { noteDocument } = await import('/share-core.mjs');
      if (host === 'Mac') {
        const { createMacSharing } = await import('/sharing.mjs');
        window.syntheticSharing = createMacSharing({ getIdentity: () => ({ origin: location.origin, userId: 'synthetic', generation: 1 }), nativeRequest: async () => { throw new Error('No native export is allowed in dismissal tests'); } });
        window.openSyntheticSharing = () => window.syntheticSharing.shareNote({ text: 'Synthetic dismissal card.' });
      } else window.openSyntheticSharing = () => openShareStudio({ document: noteDocument('Synthetic dismissal card.'), onClose: () => window.shareClosed++ });
      opener.onclick = window.openSyntheticSharing;
    }, host);
    const opener = page.locator('#synthetic-share-opener'), studio = page.locator('.share-studio');
    await opener.focus(); await page.keyboard.press('Enter');
    await studio.waitFor();
    await page.mouse.click(20, 20);
    await studio.waitFor({ state: 'detached', timeout: 1500 });
    assert.equal(await page.evaluate(() => window.cardActivations), 0);
    assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    await page.mouse.click(20, 20);
    assert.equal(await page.evaluate(() => window.cardActivations), 1, 'the card works after dismissal');

    // Inside padding, controls, and a drag out of the card must retain the studio.
    await opener.focus(); await page.keyboard.press('Enter');
    const box = await studio.boundingBox();
    await page.mouse.click(box.x + 8, box.y + 8);
    assert.equal(await studio.count(), 1);
    await studio.locator('.share-refinements > summary').click();
    assert.equal(await studio.locator('[data-font]').isVisible(), true);
    await page.mouse.move(box.x + 30, box.y + 30); await page.mouse.down();
    await page.mouse.move(20, 20); await page.mouse.up();
    assert.equal(await studio.count(), 1, 'dragging from inside is not dismissal');
    await page.mouse.move(20, 20); await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + 30); await page.mouse.up();
    assert.equal(await studio.count(), 1, 'dragging into the studio is not dismissal');
    await page.mouse.click(20, 20, { button: 'right' });
    assert.equal(await studio.count(), 1, 'secondary clicks are not dismissal');
    await page.mouse.move(20, 20); await page.mouse.down();
    await studio.dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    assert.equal(await studio.count(), 1, 'a cancelled pointer is not dismissal');
    await page.keyboard.press('Escape');
    await studio.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    await opener.focus(); await page.keyboard.press('Enter');
    await studio.getByRole('button', { name: 'Close sharing', exact: true }).click();
    await studio.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate(el => el === document.activeElement), true);
    await opener.focus(); await page.keyboard.press('Enter');
    await page.mouse.click(20, 20);
    await studio.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.cardActivations), 1);
    assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic unsaved dismissal draft');
    if (host === 'Web') assert.equal(await page.evaluate(() => window.shareClosed), 4, 'cleanup runs once per exit');
  });
}

test('backdrop dismissal aborts pending images and releases late decoded images', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.evaluate(async () => {
    const { openShareStudio } = await import('/share-studio.mjs');
    const { noteDocument } = await import('/share-core.mjs');
    window.closedShares = 0; window.releasedImages = 0;
    openShareStudio({
      document: noteDocument('Synthetic pending photo.', { assets: [{ id: 'synthetic-photo', mime_type: 'image/png' }] }),
      onClose: () => window.closedShares++,
      loadImage: (_asset, { signal }) => new Promise(resolve => {
        window.photoSignal = signal;
        window.finishPhoto = () => resolve({ width: 10, height: 10, bitmap: { close: () => window.releasedImages++ } });
      }),
    });
    window.retiredCanvas = document.querySelector('.share-studio canvas');
  });
  await page.mouse.click(20, 20);
  await page.locator('.share-studio').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => ({ aborted: window.photoSignal.aborted, closed: window.closedShares, width: window.retiredCanvas.width, height: window.retiredCanvas.height })), { aborted: true, closed: 1, width: 1, height: 1 });
  await page.evaluate(async () => { window.finishPhoto(); await new Promise(requestAnimationFrame); });
  assert.equal(await page.evaluate(() => window.releasedImages), 1);
  assert.equal(await page.locator('.share-studio').count(), 0);
});
