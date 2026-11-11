'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');
const { chooseView } = require('./helpers/ui.cjs');

test('cards preview, export, recover and select conversations without exporting private sources', async t => {
  const { page, records, messages, calls } = await workspace(t, { count: 3 });
  const original = 'Synthetic note. 中文与组合 emoji 👩🏽‍🚀\n\n' + 'A quiet, meaningful moment. '.repeat(100);
  records[0].text = original;
  messages.push(
    { id: 'synthetic-one', role: 'user', text: 'Synthetic question about a quiet afternoon.' },
    { id: 'synthetic-two', role: 'assistant', text: 'Synthetic reply, kept with its author.', sources: [{ record_id: records[0].id, version: 1, quote: 'PRIVATE_SOURCE_SENTINEL' }] },
    { id: 'synthetic-three', role: 'user', text: 'UNSELECTED_MESSAGE_SENTINEL' },
  );
  await page.reload();
  await page.locator('[data-record]').first().waitFor();
  await page.locator('#captureInput').fill('Synthetic unsaved draft');
  await page.locator('[data-card-menu]').first().click();
  await page.getByRole('menuitem', { name: 'Share card', exact: true }).click();
  const studio = page.locator('.share-studio');
  await studio.getByRole('button', { name: 'Share image', exact: true }).waitFor();
  assert.equal(await studio.locator('.share-readable pre').textContent(), original);
  assert.equal(await studio.locator('[data-style]').count(), 6);
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.ok(Number((await studio.locator('output').textContent()).split('/')[1]) > 1);
  const firstImage = await studio.locator('canvas').evaluate(node => node.toDataURL());
  await studio.getByRole('button', { name: 'Next card page', exact: true }).click();
  assert.notEqual(await studio.locator('canvas').evaluate(node => node.toDataURL()), firstImage);
  await studio.getByRole('button', { name: 'Midnight style', exact: true }).click();
  await studio.getByLabel('Format', { exact: true }).selectOption('square');
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  const downloading = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'Save image', exact: true }).click();
  const download = await downloading, stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(bytes.readUInt32BE(16), 1080); assert.equal(bytes.readUInt32BE(20), 1080);
  assert.match(download.suggestedFilename(), /^Tormie-001\.png$/);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
      window.syntheticSharedType = files[0].type; throw new DOMException('Cancelled', 'AbortError');
    } });
  });
  await studio.getByRole('button', { name: 'Share image', exact: true }).click();
  await page.waitForFunction(() => window.syntheticSharedType === 'image/png' && !document.querySelector('[data-share]').disabled);
  assert.equal(await studio.isVisible(), true);
  assert.equal(await studio.locator('[data-status]').textContent(), '');
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new Error('Synthetic activity failure'); } }));
  await studio.getByRole('button', { name: 'Share image', exact: true }).click();
  await studio.getByText('Sharing didn’t finish. Try again or choose Save image.', { exact: true }).waitFor();
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'share-desktop.png') });
    await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE, 'synthetic-share.png'), bytes);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await studio.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  const shareButton = await studio.getByRole('button', { name: 'Share image', exact: true }).boundingBox();
  assert.ok(shareButton.y >= 0 && shareButton.y + shareButton.height <= 812, 'the primary share action stays in the phone viewport');
  await studio.getByLabel('Format', { exact: true }).selectOption('story');
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('canvas').evaluate(node => node.height), 1920);
  if (process.env.TORMIE_SHARE_EVIDENCE) await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'share-mobile.png') });
  await page.keyboard.press('Escape');
  assert.equal(await studio.count(), 0);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic unsaved draft');
  await chooseView(page, 'chat');
  await page.getByLabel('More message actions', { exact: true }).first().click(); await page.getByRole('button', { name: 'Select messages', exact: true }).click();
  await page.locator('#shareMessageChoices input').nth(0).check();
  await page.locator('#shareMessageChoices input').nth(1).check();
  await page.locator('#shareMessageChoices input').nth(2).uncheck();
  await page.getByRole('button', { name: 'Preview cards', exact: true }).click();
  const selected = await studio.locator('.share-readable pre').textContent();
  assert.match(selected, /You\nSynthetic question/); assert.match(selected, /Tormie\nSynthetic reply/);
  assert.ok(!selected.includes('PRIVATE_SOURCE_SENTINEL') && !selected.includes('UNSELECTED_MESSAGE_SENTINEL'));
  assert.equal(calls.filter(call => call.method !== 'GET').length, 0);
  // Confirmed session loss must tear down the already-open, owner-bound preview.
  await page.route('**/api/v1/records?*', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic session expired.' } }) }));
  await page.waitForSelector('#authForm', { timeout: 12000 });
  assert.equal(await studio.count(), 0);
});

test('all six styles produce distinct cards and rapidly changed options keep the latest image', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic design sample\n\nI kept a little room in the day.\nThe afternoon found its way in.';
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share card', exact: true }).click();
  const studio = page.locator('.share-studio');
  const rendered = new Set();
  for (const style of ['Paper', 'Editorial', 'Botanical', 'Midnight', 'Terracotta', 'Postcard']) {
    await studio.getByRole('button', { name: style + ' style', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
    const image = await studio.locator('canvas').evaluate(node => node.toDataURL());
    rendered.add(image);
    if (process.env.TORMIE_SHARE_EVIDENCE) await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE, style.toLowerCase() + '.png'), Buffer.from(image.split(',')[1], 'base64'));
  }
  assert.equal(rendered.size, 6);
  await studio.locator('[data-size]').evaluate(node => {
    for (const value of [32, 60, 40, 58, 48]) { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await studio.getByRole('button', { name: 'Editorial style', exact: true }).click();
  await studio.getByLabel('Format', { exact: true }).selectOption('square');
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('canvas').evaluate(node => node.height), 1080);
  assert.equal(await studio.locator('[data-style="editorial"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await studio.locator('[data-size]').inputValue(), '48');
  await studio.getByRole('button', { name: 'Close sharing', exact: true }).click();
  assert.equal(await studio.count(), 0);
});

test('media-only records explain the original-file route without inactive share actions', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = ''; records[0].kind = 'audio';
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share card', exact: true }).click();
  const studio = page.locator('.share-studio');
  await studio.getByText(/This selection has no text to turn into a card/).waitFor();
  assert.equal(await studio.getByRole('button', { name: 'Share image', exact: true }).isVisible(), false);
  assert.equal(await studio.getByRole('button', { name: 'Save image', exact: true }).isVisible(), false);
  await studio.getByRole('button', { name: 'Close sharing', exact: true }).click();
});

test('a details toggle preserves pending text-size reflow before image export', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic words must remain inside the exported card. '.repeat(120);
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share card', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  await page.evaluate(() => {
    const studio = document.querySelector('.share-studio');
    const context = studio.querySelector('canvas').getContext('2d');
    const draw = context.fillText.bind(context);
    window.syntheticBodyWidths = [];
    context.fillText = function (text, x, y, ...rest) {
      if (this.font.includes('60px')) window.syntheticBodyWidths.push(this.measureText(text).width);
      return draw(text, x, y, ...rest);
    };
    const size = studio.querySelector('[data-size]');
    size.value = '60'; size.dispatchEvent(new Event('input', { bubbles: true }));
    const signature = studio.querySelector('[data-signature]');
    signature.checked = false; signature.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  const widths = await page.evaluate(() => window.syntheticBodyWidths);
  assert.ok(widths.length > 0, 'the chosen text size must actually render');
  assert.ok(Math.max(...widths) <= 888, 'every rendered line must fit the image content width after a rapid details toggle');
  await page.locator('.share-studio').getByRole('button', { name: 'Close sharing', exact: true }).click();
});
