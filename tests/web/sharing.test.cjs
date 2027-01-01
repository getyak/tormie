'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');
const { customizeSharing } = require('./helpers/sharing.cjs');
const { chooseView } = require('./helpers/ui.cjs');

test('the primary share action names the PNG download when system file sharing is unavailable', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
  });
  await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.share-studio [data-share]:enabled'));
  const downloadImage = page.getByRole('button', { name: 'Download image', exact: true });
  assert.equal(await downloadImage.isVisible(), true);
  const [download] = await Promise.all([page.waitForEvent('download'), downloadImage.click()]);
  const stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.deepEqual([...Buffer.concat(chunks).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('the default studio offers a composed card and a direct share path without configuration', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = '把脚步放慢一点，\n让日常的小事被看见。';
  records[0].captured_at = '2026-11-14T02:30:00Z';
  await page.reload();
  await page.evaluate(()=> {
    Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
    Object.defineProperty(navigator,'share',{configurable:true,value:async({files})=>{window.directSharedImage=files[0].type;}});
  });
  await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio = page.locator('.share-studio');
  await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
  assert.equal(await studio.getByLabel('Font',{exact:true}).isVisible(),false);
  assert.equal(await studio.getByLabel('Format',{exact:true}).isVisible(),true);
  assert.equal(await studio.locator('[data-copy]').isVisible(),false);
  assert.equal(await studio.locator('[data-save]').isVisible(),false);
  assert.equal(await studio.locator('[data-share]').isVisible(),true);
  assert.equal(await studio.locator('canvas').evaluate(c=>c.height),1080);
  assert.equal(await studio.locator('[data-style="editorial"]').getAttribute('aria-pressed'),'true');
  assert.ok((await studio.locator('.share-style-sample').first().textContent()).startsWith('把脚步'));
  if(process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE,{recursive:true});
    await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,'default-studio.png')});
    for(const style of ['paper','editorial','terracotta','midnight','journal']) {
      await studio.locator(`[data-style="${style}"]`).click();
      await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
      await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,`default-${style}.png`)});
      const png=await studio.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
      await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE,`composed-${style}.png`),Buffer.from(png,'base64'));
    }
  }
  await page.setViewportSize({width:720,height:900});
  const rail=await studio.locator('.share-styles').boundingBox(), first=await studio.locator('[data-style]').first().boundingBox();
  assert.ok(first.x>=rail.x, 'the first theme remains reachable when the rail starts overflowing');
  await page.setViewportSize({width:375,height:812});
  const button=await studio.locator('[data-share]').boundingBox();
  assert.ok(button.y>=0 && button.y+button.height<=812);
  assert.ok(await studio.locator('canvas').evaluate(c=>c.getBoundingClientRect().width>=280));
  assert.equal(await studio.evaluate(c=>c.scrollWidth<=c.clientWidth),true);
  if(process.env.TORMIE_SHARE_EVIDENCE) await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,'default-mobile.png')});
  await studio.locator('.share-export-options > summary').click();
  assert.equal(await studio.locator('[data-copy]').isVisible(),true);
  await studio.locator('.share-export-options > summary').click();
  await studio.locator('.share-refinements > summary').click();
  await studio.getByLabel('Font',{exact:true}).selectOption('cursive');
  await studio.locator('.share-refinements > summary').click();
  await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
  await studio.locator('[data-share]').click();
  await page.waitForFunction(()=>window.directSharedImage==='image/png');
});

test('typographic sharing has text controls, real source details and current aligned image exports', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic: Keep a little room for the unexpected.\n合成示例：把今天慢慢记下来。';
  records[0].captured_at = '2026-11-14T02:30:00Z';
  await page.reload();
  await page.evaluate(() => {
    window.shareDraws = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...args) {
      window.shareDraws.push({text, x, y, align:this.textAlign, font:this.font});
      return fill.call(this, text, x, y, ...args);
    };
  });
  await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio = await customizeSharing(page);
  await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('svg, img, [data-download]').count(), 0);
  await studio.getByLabel('Font',{exact:true}).selectOption('cursive');
  await studio.getByLabel('Alignment',{exact:true}).selectOption('center');
  await studio.locator('.share-details summary').click();
  await studio.getByLabel('Record time',{exact:true}).check();
  await studio.getByLabel('Selection count',{exact:true}).check();
  await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  const draws = await page.evaluate(()=>window.shareDraws);
  assert.ok(draws.some(d=>d.text.includes('Nov 14, 2026') && d.text.includes('10:30') && d.text.includes('1 record')));
  assert.ok(draws.some(d=>d.text.includes('Synthetic:') && d.align==='center' && d.font.includes('Tormie Cursive')));
  assert.equal(await studio.locator('pre').textContent(), records[0].text);
  const expected = await studio.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
  const downloading = page.waitForEvent('download'); await studio.getByRole('button',{name:'Save image',exact:true}).click();
  const stream = await (await downloading).createReadStream(), chunks=[]; for await(const chunk of stream) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString('base64'), expected);
  if(process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE,{recursive:true});
    await studio.getByLabel('Font',{exact:true}).selectOption('theme');
    for(const style of ['paper','editorial','terracotta','midnight']) {
      await studio.locator(`[data-style="${style}"]`).click();
      await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
      await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,`typographic-${style}.png`)});
      const png = await studio.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
      await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE,`card-${style}.png`),Buffer.from(png,'base64'));
    }
    await page.setViewportSize({width:375,height:812});
    await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,'typographic-mobile.png')});
  }
});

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
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
      window.syntheticSharedType = files[0].type; throw new DOMException('Cancelled', 'AbortError');
    } });
  });
  await page.locator('[data-card-menu]').first().click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = await customizeSharing(page);
  await studio.getByRole('button', { name: 'Share image', exact: true }).waitFor();
  assert.equal(await studio.locator('.share-readable pre').textContent(), original);
  assert.equal(await studio.locator('[data-style]').count(), 8);
  await studio.getByLabel('Format', { exact: true }).selectOption('portrait');
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.ok(Number((await studio.locator('output').textContent()).split('/')[1]) > 1);
  const firstImage = await studio.locator('canvas').evaluate(node => node.toDataURL());
  await studio.getByRole('button', { name: 'Next card page', exact: true }).click();
  assert.notEqual(await studio.locator('canvas').evaluate(node => node.toDataURL()), firstImage);
  await studio.getByRole('button', { name: 'Night style', exact: true }).click();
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

test('all eight templates produce distinct cards and rapidly changed options keep the latest image', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic design sample\n\nI kept a little room in the day.\nThe afternoon found its way in.';
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = await customizeSharing(page);
  const rendered = new Set();
  for (const style of ['Paper', 'Book', 'Marker', 'Night', 'Letter', 'Field notes', 'Margin', 'Typewriter']) {
    await studio.getByRole('button', { name: style + ' style', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
    const image = await studio.locator('canvas').evaluate(node => node.toDataURL());
    rendered.add(image);
    if (process.env.TORMIE_SHARE_EVIDENCE) await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE, style.toLowerCase() + '.png'), Buffer.from(image.split(',')[1], 'base64'));
  }
  assert.equal(rendered.size, 8);
  await studio.locator('[data-size]').evaluate(node => {
    for (const value of [32, 60, 40, 58, 48]) { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await studio.getByRole('button', { name: 'Book style', exact: true }).click();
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
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = await customizeSharing(page);
  await studio.getByText(/This selection has no text to turn into a card/).waitFor();
  assert.equal(await studio.locator('[data-share]').isVisible(), false);
  assert.equal(await studio.getByRole('button', { name: 'Save image', exact: true }).isVisible(), false);
  await studio.getByRole('button', { name: 'Close sharing', exact: true }).click();
});

test('a details toggle preserves pending text-size reflow before image export', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic words must remain inside the exported card. '.repeat(120);
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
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
  assert.ok(Math.max(...widths) <= 900, 'every rendered line must fit the image content width after a rapid details toggle');
  await page.locator('.share-studio').getByRole('button', { name: 'Close sharing', exact: true }).click();
});

test('record photos are visible in the real studio, optional, and loaded for the bound owner', async t => {
  const fixture = await workspace(t, { count: 1 });
  const { page, records, uploads, uploadBytes, user } = fixture;
  const photo = await page.evaluate(() => { const c=document.createElement('canvas');c.width=1200;c.height=600;const x=c.getContext('2d');x.fillStyle='#d3dcb4';x.fillRect(0,0,1200,600);x.fillStyle='#384d40';x.fillRect(0,0,80,600);x.fillStyle='#bd694c';x.fillRect(1120,0,80,600);return c.toDataURL(); });
  const id = '12345678-1234-4234-8234-123456789012';
  const asset = { id, mime_type: 'image/png', filename: 'PRIVATE_NAME.png' };
  uploads.push(asset); uploadBytes.set(id, Buffer.from(photo.split(',')[1], 'base64'));
  records[0].text = '合成示例：窗外下雨了，今天就在这里慢慢写。'; records[0].kind = 'image'; records[0].assets = [asset];
  const owners = [], shareSources = [];
  await page.route('**/api/v1/assets/' + id + '/preview?*', route => route.fulfill({
    contentType: 'image/png', body: uploadBytes.get(id),
  }));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (!path.includes('/api/v1/assets/' + id)) return;
    const owner = request.headers()['x-tormie-user-id'];
    owners.push(owner);
    if (owner) shareSources.push(path);
  });
  await page.reload(); await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem', {name:'Share',exact:true}).click();
  const studio = await customizeSharing(page);
  await studio.getByLabel('Include photos', {exact:true}).waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.ok(owners.includes(user.id));
  assert.deepEqual(shareSources, ['/api/v1/assets/' + id + '/preview'], 'the validated rendition avoids downloading the original');
  assert.equal(await studio.locator('pre').textContent(), records[0].text);
  const withPhoto = await studio.locator('canvas').evaluate(c => c.toDataURL());
  assert.ok(!await studio.textContent().then(text => text.includes('PRIVATE_NAME')));
  await studio.getByLabel('Include photos',{exact:true}).uncheck();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.notEqual(await studio.locator('canvas').evaluate(c=>c.toDataURL()),withPhoto);
  await studio.getByLabel('Include photos',{exact:true}).check();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  const expected = await studio.locator('canvas').evaluate(c=>c.toDataURL());
  const downloading = page.waitForEvent('download'); await studio.getByRole('button',{name:'Save image',exact:true}).click();
  const stream = await (await downloading).createReadStream(), chunks=[];for await(const chunk of stream)chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString('base64'),expected.split(',')[1]);
  await studio.getByRole('button',{name:'Close sharing',exact:true}).click();
  records[0].text='';await page.reload();await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('canvas').evaluate(c=>c.height >= 720),true);
  const photoOnly = await studio.locator('canvas').evaluate(c => c.toDataURL());
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  const caption = studio.getByRole('textbox', { name: 'Card text' });
  await caption.fill('Synthetic caption');
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.notEqual(await studio.locator('canvas').evaluate(c => c.toDataURL()), photoOnly);
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  await studio.getByRole('button', { name: 'Reset text' }).click();
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('canvas').evaluate(c => c.toDataURL()), photoOnly);
});

test('failed photos block export until retry succeeds or photos are explicitly excluded', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text='合成示例：图片还没有准备好。'; records[0].assets=[{id:'12345678-1234-4234-8234-123456789013',mime_type:'image/png'}];
  await page.reload();await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio=await customizeSharing(page);
  await studio.getByText('Photo 1 of 1 couldn’t load.', { exact: true }).waitFor();
  assert.equal(await studio.getByRole('button',{name:'Save image',exact:true}).isDisabled(),true);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.syntheticCopiedShare = text; } } }));
  await studio.getByRole('button', { name: 'Copy text', exact: true }).click();
  assert.equal(await page.evaluate(() => window.syntheticCopiedShare), records[0].text);
  await studio.getByLabel('Include photos',{exact:true}).uncheck();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  await studio.locator('.share-details').locator('summary').click();
  const initial=await studio.locator('canvas').evaluate(c=>c.toDataURL());
  await studio.getByLabel('Selection count',{exact:true}).check();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.notEqual(await studio.locator('canvas').evaluate(c=>c.toDataURL()),initial);
});


test('failed photos stay individual and do not hide later photos on the card', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  const ids = [1, 2, 3].map(n => '12345678-1234-4234-8234-12345678902' + n);
  records[0].assets = ids.map(id => ({ id, mime_type: 'image/png' }));
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 24;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#178539'; ctx.fillRect(0, 0, 32, 24);
    return canvas.toDataURL().split(',')[1];
  });
  const calls = new Map();
  await page.route('**/api/v1/assets/**', route => {
    const id = new URL(route.request().url()).pathname.split('/')[4];
    if (route.request().url().includes('/preview')) return route.fulfill({ status: 404, json: {} });
    if (!route.request().headers()['x-tormie-user-id']) return route.fulfill({ status: 404, json: {} });
    calls.set(id, (calls.get(id) || 0) + 1);
    if (id === ids[1] || (id === ids[0] && calls.get(id) === 1)) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(photo, 'base64') });
  });
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = page.locator('.share-studio');
  await studio.getByText('Photo 2 of 3 couldn’t load.', { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.share-studio canvas');
    // In an odd album the last image occupies the right column.
    const column = canvas.getContext('2d').getImageData(800, 0, 1, canvas.height).data;
    return column.some((value, index) => index % 4 === 1 && value === 133 && column[index - 1] === 23);
  });
  assert.equal(await studio.locator('[data-share]').isDisabled(), true);
  await studio.getByRole('button', { name: 'Retry photo 1', exact: true }).click();
  await studio.getByRole('button', { name: 'Retry photo 1', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await studio.locator('[data-share]').isDisabled(), true);
  await studio.getByRole('button', { name: 'Remove photo 2 from card', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  assert.deepEqual(ids.map(id => calls.get(id)), [2, 1, 1]);
});


test('long automatic cards keep reading width with a scrollable proof and a text colophon', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  const text = '合成示例：沿着河边多走一站，把今天看见的小事慢慢记下来。'.repeat(75);
  records[0].text = text;
  await page.reload();await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio=await customizeSharing(page);await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('[data-format]').inputValue(), 'auto');
  assert.equal(await studio.locator('output').textContent(),'1 / 1');
  assert.equal(await studio.locator('pre').textContent(),text);
  assert.ok(await studio.locator('canvas').evaluate(c=>c.height>1920));
  assert.ok(await studio.locator('.share-canvas-scroll').evaluate(c=>c.scrollHeight>c.clientHeight));
  const width=await studio.locator('canvas').evaluate(c=>c.getBoundingClientRect().width);
  assert.ok(width>300);
  await page.setViewportSize({width:375,height:812});
  assert.equal(await studio.evaluate(c=>c.scrollWidth<=c.clientWidth),true);
  assert.ok(await studio.locator('canvas').evaluate(c=>c.getBoundingClientRect().width>250));
});


test('a template font failure blocks stale exports and another template recovers', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.route('**/design/fonts/TormieBook-Regular.woff2', route => route.fulfill({status:503,body:''}));
  await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio=await customizeSharing(page);await studio.getByRole('button',{name:'Paper style',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  await studio.getByRole('button',{name:'Book style',exact:true}).click();
  await studio.getByText('Template font didn’t load. Choose another template or select this one to retry.',{exact:true}).waitFor();
  assert.equal(await studio.locator('[data-save]').isDisabled(),true);
  assert.equal(await studio.locator('[data-copy]').isDisabled(),false, 'selected text stays available when template images fail');
  await studio.getByRole('button',{name:'Paper style',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
});

test('cursive Letter and Field notes load both bundled faces and preserve selected text', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  records[0].text = 'Synthetic: A little room to wander.\n合成示例：慢慢记下今天。 👩🏽‍🚀';
  await page.reload(); await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = await customizeSharing(page);
  for (const name of ['Letter', 'Field notes']) {
    await studio.getByRole('button', { name: name + ' style', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
    const fonts = await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family));
    assert.ok(fonts.some(name => name.replaceAll('\"', '') === 'Tormie Cursive'), 'the Latin cursive face is actually loaded: ' + JSON.stringify(fonts));
    assert.ok(fonts.some(name => name.replaceAll('\"', '') === 'Tormie Letter'), 'Chinese uses the bundled handwriting face');
    assert.ok((await studio.locator('[data-style][aria-pressed="true"] .share-style-sample').textContent()).startsWith('Synthetic:'));
    assert.equal(await studio.locator('pre').textContent(), records[0].text);
    if (process.env.TORMIE_SHARE_EVIDENCE) {
      const key = name.toLowerCase().replaceAll(' ', '-');
      await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'cursive-' + key + '-desktop.png') });
      if (name === 'Field notes') {
        await page.setViewportSize({ width: 375, height: 812 });
        assert.equal(await studio.evaluate(node => node.scrollWidth <= node.clientWidth), true);
        await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'cursive-narrow.png') });
      }
    }
  }
});

test('a pending PNG immediately blocks image export while selected text remains usable', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  const pending = await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      window.finishShareEncoding = () => { HTMLCanvasElement.prototype.toBlob = encode; encode.call(this, callback, ...args); };
    };
    document.querySelector('[data-style="midnight"]').click();
    return { share: document.querySelector('[data-share]').disabled, save: document.querySelector('[data-save]').disabled, copy: document.querySelector('[data-copy]').disabled };
  });
  assert.deepEqual(pending, { share: true, save: true, copy: false });
  await page.evaluate(() => {
    window.syntheticPendingExports = 0;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { window.syntheticPendingExports++; } });
    document.querySelector('[data-share]').dispatchEvent(new MouseEvent('click'));
  });
  assert.equal(await page.evaluate(() => window.syntheticPendingExports), 0, 'the export handler also rejects an unfinished PNG');
  await page.waitForFunction(() => typeof window.finishShareEncoding === 'function');
  await page.evaluate(() => window.finishShareEncoding());
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
});

test('failed cursive preparation offers direct retry without blocking text copy', async t => {
  const { page } = await workspace(t, { count: 1 });
  let failed = true;
  await page.route('**/design/fonts/TormieCursive-Regular.woff2', route => failed ? route.fulfill({ status: 503, body: '' }) : route.continue());
  await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = await customizeSharing(page);
  await studio.getByRole('button', { name: 'Letter style', exact: true }).click();
  await studio.getByText('Template font didn’t load. Choose another template or select this one to retry.', { exact: true }).waitFor();
  assert.equal(await studio.locator('[data-copy]').isDisabled(), false);
  assert.equal(await studio.locator('[data-save]').isDisabled(), true);
  failed = false;
  await studio.getByRole('button', { name: 'Retry preview', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('[data-style="terracotta"]').getAttribute('aria-pressed'), 'true');
});

test('failed PNG encoding can be retried without losing the chosen template', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.locator('[data-card-menu]').click(); await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback) { HTMLCanvasElement.prototype.toBlob = encode; callback(null); };
    document.querySelector('[data-style="midnight"]').click();
  });
  const studio = await customizeSharing(page);
  await studio.getByRole('button', { name: 'Retry preview', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('[data-style="midnight"]').getAttribute('aria-pressed'), 'true');
});


test('turning off automatic size retains the current template typography', async t => {
  const { page } = await workspace(t, { count: 1 });
  await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio=await customizeSharing(page);await studio.getByRole('button',{name:'Letter style',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  const before=await studio.locator('canvas').evaluate(c=>c.toDataURL());
  const size=await studio.locator('[data-size]').inputValue();
  assert.equal(size,'72');
  await studio.getByLabel('Automatic text size',{exact:true}).uncheck();await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  assert.equal(await studio.locator('[data-size]').inputValue(),size);
  assert.equal(await studio.locator('canvas').evaluate(c=>c.toDataURL()),before);
});

test('note journey uses library statistics, theme compositions and account-scoped information preferences', async t => {
  const {page,user}=await workspace(t,{count:1});
  await page.evaluate(userId => localStorage.setItem(
    'tormie.share-information.v1:' + JSON.stringify([location.origin, userId]),
    JSON.stringify({ showsNotes: true, showsDays: true, showsTime: true }),
  ), user.id);
  await page.route('**/api/v1/records/share-stats',route=>route.fulfill({json:{total:5019,first_captured_at:'2025-01-01T00:00:00Z',as_of:'2026-11-22T12:00:00Z'}}));
  await page.evaluate(()=>{window.footerText=[];const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){window.footerText.push({text,x,y,align:this.textAlign});return original.call(this,text,x,y,...rest);};});
  const open=async()=>{await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);};
  await open();
  const studio=await customizeSharing(page);await studio.locator('.share-details summary').click();
  await studio.getByText('5,019 NOTES · 691 DAYS',{exact:true}).waitFor();
  assert.equal(await studio.getByLabel('Total notes',{exact:true}).isChecked(),false);
  assert.equal(await studio.getByLabel('Days of notes',{exact:true}).isChecked(),false);
  assert.equal(await studio.getByLabel('Record time',{exact:true}).isChecked(),true);
  assert.equal(await page.evaluate(()=>window.footerText.some(row=>row.text==='5,019 NOTES · 691 DAYS')),false);
  await studio.getByLabel('Total notes',{exact:true}).check();
  await studio.getByLabel('Days of notes',{exact:true}).check();
  await page.waitForFunction(()=>window.footerText.some(row=>row.text==='5,019 NOTES · 691 DAYS'));
  await studio.getByLabel('Display name',{exact:true}).fill('Synthetic writer');
  await studio.getByLabel('Show name',{exact:true}).check();
  for(const style of ['paper','editorial','botanical','midnight','terracotta','postcard','journal','typewriter']) {
    await studio.locator(`[data-style="${style}"]`).click();await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
    if(process.env.TORMIE_SHARE_EVIDENCE) {
      await mkdir(process.env.TORMIE_SHARE_EVIDENCE,{recursive:true});
      const png=await studio.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
      await writeFile(join(process.env.TORMIE_SHARE_EVIDENCE,`journey-${style}.png`),Buffer.from(png,'base64'));
    }
  }
  if(process.env.TORMIE_SHARE_EVIDENCE) {
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:join(process.env.TORMIE_SHARE_EVIDENCE,'journey-mobile.png')});
    await page.setViewportSize({width:1440,height:960});
  }
  await studio.getByLabel('Days of notes',{exact:true}).uncheck();
  await page.waitForFunction(()=>window.footerText.some(row=>row.text==='5,019 NOTES'));
  await studio.locator('[data-close]').click();await open();
  await customizeSharing(page);await studio.locator('.share-details summary').click();
  assert.equal(await studio.getByLabel('Days of notes',{exact:true}).isChecked(),false);
  assert.equal(await studio.getByLabel('Display name',{exact:true}).inputValue(),'Synthetic writer');
  assert.equal(await studio.getByLabel('Show name',{exact:true}).isChecked(),true);
});

test('statistics failure keeps sharing available and retries without inventing totals',async t=>{
  const {page}=await workspace(t,{count:1});let attempts=0;
  await page.route('**/api/v1/records/share-stats',route=>++attempts===1?route.fulfill({status:503,json:{error:{message:'Unavailable'}}}):route.fulfill({json:{total:1,first_captured_at:'2026-11-22T00:00:00Z',as_of:'2026-11-22T12:00:00Z'}}));
  await page.locator('[data-card-menu]').click();await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const studio=await customizeSharing(page);await studio.locator('.share-details summary').click();
  await studio.getByText('Statistics unavailable. You can still share this card.',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
  assert.equal(await studio.locator('[data-share]').isEnabled(),true);
  await studio.getByRole('button',{name:'Retry statistics',exact:true}).click();
  await studio.getByText('1 NOTE · 1 DAY',{exact:true}).waitFor();
});

async function commonNotes(t, count) {
  const fixture = await workspace(t, { count });
  await fixture.context.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true }, identity_policy: 'email-scoped-v1' },
    capabilities: { desktop_application: true, shared_workspace: true, record_tags: true },
  } }));
  await fixture.context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: {
    agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }],
  } }));
  await fixture.context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  await fixture.page.reload();
  return fixture;
}

test('the first note has an inset keyboard ring and a visible Share label', async t => {
  const { page } = await commonNotes(t, 2);
  const feed = page.locator('[data-desktop-feed]');
  const note = feed.locator('[data-record]').first();
  await feed.focus();
  await page.keyboard.press('Tab');
  // WebKit's system keyboard-navigation preference can skip articles on Tab.
  // Focus the same card explicitly after establishing keyboard modality.
  await note.focus();
  assert.equal(await note.evaluate(node => node === document.activeElement), true);
  const focus = await note.evaluate(node => {
    const style = getComputedStyle(node);
    return { visible: node.matches(':focus-visible'), width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) };
  });
  assert.equal(focus.visible, true);
  assert.ok(focus.width >= 2 && focus.offset <= -focus.width, 'the ring fits inside the first card at the scroll boundary');
  assert.equal((await note.getByRole('button',{name:'Share card',exact:true}).innerText()).trim(),'');
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await feed.locator('.records-list').screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'note-keyboard-focus.png') });
  }
  await page.locator('.feed-heading').click();
  await note.locator('.record-body').click();
  assert.equal(await note.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
});

test('editing the share copy updates the exported image without creating a note version', async t => {
  const { page, records, calls } = await commonNotes(t, 1);
  await page.route('**/api/v1/records/share-stats', route => route.fulfill({ json: {
    total: 3, first_captured_at: '2026-11-21T12:00:00Z', as_of: '2026-11-23T12:00:00Z',
  } }));
  await page.evaluate(() => {
    window.shareFooter = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
      if (this.canvas.closest('.share-studio')) window.shareFooter.push(text);
      return fill.call(this, text, ...args);
    };
  });
  const source = records[0].text;
  // Finish the startup layout before hovering the row that owns the hidden action.
  await page.locator('[data-capture-ready]').waitFor({state:'attached'});
  const trigger = page.locator('[data-desktop-share]');
  await page.locator('[data-record]').first().hover();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-desktop-share]');
    return button && getComputedStyle(button).pointerEvents === 'auto';
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: ({ files }) => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => { window.editedShareImage = reader.result; resolve(); };
      reader.readAsDataURL(files[0]);
    }) });
  });
  await trigger.click();
  const studio = page.locator('.share-studio'), editor = studio.getByRole('textbox', { name: 'Card text' });
  const share = studio.getByRole('button', { name: 'Share image', exact: true });
  await studio.locator('.share-refinements > summary').click();
  await studio.locator('.share-details > summary').click();
  await studio.getByLabel('Total notes', { exact: true }).check();
  await studio.getByLabel('Days of notes', { exact: true }).check();
  await studio.locator('.share-refinements > summary').click();
  await page.waitForFunction(() => window.shareFooter.includes('3 NOTES · 3 DAYS')
    && !document.querySelector('.share-studio [data-share]').disabled);
  const preview = studio.locator('canvas');
  const original = await preview.evaluate(canvas => canvas.toDataURL());
  assert.equal(await editor.isVisible(), false);
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  assert.equal(await editor.inputValue(), source);
  assert.equal(await studio.locator('img, [data-qr]').count(), 0);
  const edit = '  Synthetic card draft. 中文 👩🏽‍🚀\n\nSecond paragraph.  ';
  await page.evaluate(() => { window.shareFooter.length = 0; });
  await editor.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await editor.fill(edit);
  assert.equal(await share.isDisabled(), true);
  await editor.evaluate(node => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('.share-studio [data-share]').disabled);
  const edited = await preview.evaluate(canvas => canvas.toDataURL());
  assert.notEqual(edited, original);
  assert.equal(await page.evaluate(() => window.shareFooter.includes('3 NOTES · 3 DAYS')), true);
  assert.ok((await studio.locator('.share-style-sample').first().textContent()).includes('Synthetic card draft.'));
  await share.click();
  await page.waitForFunction(expected => window.editedShareImage === expected, edited);
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'note-share-editor.png') });
  }
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  await editor.fill('  ');
  await studio.getByText('Add text or include photos to make a share card.').waitFor();
  assert.equal(await share.isDisabled(), true);
  await studio.getByRole('button', { name: 'Reset text' }).click();
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('.share-studio [data-share]').disabled);
  assert.equal(await preview.evaluate(canvas => canvas.toDataURL()), original);
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  assert.equal(await editor.inputValue(), source);
  await editor.fill(edit);
  await page.keyboard.press('Escape');
  assert.equal(await studio.count(), 0);
  assert.equal(await page.locator('.record-body').first().innerText(), source);
  assert.equal(calls.some(call => call.method === 'PATCH' && call.endpoint.startsWith('/records/')), false);
  await trigger.click();
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  assert.equal(await studio.getByRole('textbox', { name: 'Card text' }).inputValue(), source);
});

test('a thousand-character share card fills the preview width and scrolls on one sheet', async t => {
  const { page, records } = await commonNotes(t, 1);
  records[0].text = Array.from({ length: 10 }, () => '这是一段用于排版验证的合成中文。'.repeat(7)).join('\n\n');
  records[0].tags = ['#Reading/Essays', '#Private', '#中文主题'];
  await page.reload();
  await page.evaluate(() => {
    window.shareTagDraws = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text.startsWith('#')) window.shareTagDraws.push(text);
      return fillText.call(this, text, ...args);
    };
  });
  const card=page.locator('[data-record]').first();
  await page.locator('[data-capture-ready]').waitFor({state:'attached'});
  await card.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = page.locator('.share-studio'), canvas = studio.locator('canvas');
  const ready = () => page.waitForFunction(() => !document.querySelector('.share-studio [data-share]').disabled);
  await ready();
  assert.ok(await canvas.evaluate(node => node.height > 2000 && node.height < 12000));
  assert.equal(await studio.locator('.share-pages').isVisible(), false);
  assert.equal(await page.evaluate(() => window.shareTagDraws.length), 0);
  const image = await canvas.evaluate(node => node.toDataURL());
  const scroller = studio.getByRole('region', { name: 'Scrollable share card' });
  const measure = () => scroller.evaluate(node => ({
    clientWidth: node.clientWidth, canvasWidth: node.firstElementChild.getBoundingClientRect().width,
    overflow: node.scrollHeight - node.clientHeight,
  }));
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await measure();
    assert.ok(size.canvasWidth > 280 && Math.abs(size.canvasWidth - size.clientWidth) < 2);
    assert.ok(size.overflow > 1000);
    await scroller.evaluate(node => { node.scrollTop = 0; });
    await scroller.focus();
    await page.keyboard.press('PageDown');
    await page.waitForFunction(() => document.querySelector('.share-canvas-scroll').scrollTop > 0);
  }
  assert.equal(await canvas.evaluate(node => node.toDataURL()), image);
  await page.setViewportSize({ width: 1440, height: 900 });
  await scroller.evaluate(node => { node.scrollTop = 0; });
  await studio.getByRole('checkbox', { name: '#Reading/Essays', exact: true }).check();
  await studio.getByRole('checkbox', { name: '#中文主题', exact: true }).check();
  await studio.getByRole('button', { name: 'Night style', exact: true }).click();
  await ready();
  assert.deepEqual(await page.evaluate(() => [...new Set(window.shareTagDraws)]), ['#Reading/Essays', '#中文主题']);
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'long-sheet-with-tags.png') });
    await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'long-sheet-tags-footer.png') });
    await scroller.evaluate(node => { node.scrollTop = 0; });
  }
  await canvas.click();
  const editor = studio.locator('.share-proof').getByRole('textbox', { name: 'Card text' });
  assert.equal(await editor.inputValue(), records[0].text);
  assert.equal(await studio.locator('.share-settings textarea').count(), 0);
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await page.screenshot({ path: join(process.env.TORMIE_SHARE_EVIDENCE, 'long-sheet-editing.png') });
  }
  await editor.fill(records[0].text + '\n\nSynthetic closing paragraph.');
  assert.equal(await studio.locator('[data-share]').isDisabled(), true);
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await ready();
  assert.equal(await canvas.isVisible(), true);
  assert.equal(await editor.isVisible(), false);
});

test('text mode shares only the reviewed draft and returns to the same card', async t => {
  const { page, records } = await workspace(t, { count: 1 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async data => { window.textShare = data; } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.textCopy = text; } } });
  });
  await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = page.locator('.share-studio');
  await studio.locator('[data-style=midnight]').click();
  await studio.locator('[data-edit-text]').click();
  const draft = '  **Synthetic** / 分享\n\nText 👩🏽‍🚀  ';
  await studio.locator('#shareCardText').fill(draft);
  await studio.locator('[data-edit-text]').click();
  await studio.locator('[data-share]:enabled').waitFor();
  const png = await studio.locator('canvas').evaluate(c => c.toDataURL());
  await studio.locator('[data-text-mode]').click();
  assert.equal(await studio.locator('.share-text-proof textarea').inputValue(), draft);
  assert.equal(await studio.locator('[data-share]').isVisible(), false);
  await studio.getByRole('button', { name: 'Copy text' }).click();
  await studio.getByRole('button', { name: 'Share text', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => [window.textCopy, window.textShare]), [draft, { text: draft }]);
  await studio.locator('[data-card-mode]').click();
  assert.equal(await studio.locator('canvas').evaluate(c => c.toDataURL()), png);
  assert.equal(await studio.locator('.share-readable pre').textContent(), records[0].text);
});

test('a phone can select photos, reset typography and save a set without losing the draft', async t => {
  const { page } = await workspace(t, { count: 1, viewport: { width: 375, height: 812 } });
  await page.evaluate(async () => {
    const { openShareStudio } = await import('/share-studio.mjs');
    const { noteDocument } = await import('/share-core.mjs');
    const assets = ['a','b','c'].map(id => ({ id, mime_type: 'image/png' }));
    window.untouched = noteDocument('Synthetic caption', { assets });
    window.savedSheets = [];
    openShareStudio({
      document: window.untouched,
      loadImage: async asset => {
        const bitmap = document.createElement('canvas');
        bitmap.width = 300; bitmap.height = 400;
        const ctx = bitmap.getContext('2d');
        ctx.fillStyle = { a: 'red', b: 'green', c: 'blue' }[asset.id]; ctx.fillRect(0, 0, 300, 400);
        return { bitmap, width: 300, height: 400 };
      },
      exportFile: async ({ filename }) => { window.savedSheets.push(filename); },
    });
  });
  const studio = page.locator('.share-studio');
  await studio.locator('[data-share]:enabled').waitFor();
  await studio.locator('[data-photo-layout]').selectOption('pages');
  await studio.getByRole('button', { name: 'Include photo 2' }).click();
  await studio.locator('.share-refinements > summary').click();
  await studio.locator('[data-alignment]').selectOption('right');
  await studio.locator('[data-reset-layout]').click();
  assert.equal(await studio.locator('[data-alignment]').inputValue(), 'left');
  assert.equal(await studio.locator('.share-pages output').textContent(), '1 / 3');
  assert.ok(await studio.getByText('Current page', { exact: true }).isVisible());
  assert.equal(await studio.locator('[data-share]').getAttribute('aria-describedby'), 'sharePageScope');
  assert.ok(await studio.evaluate(e => e.scrollWidth <= e.clientWidth));
  await studio.getByRole('button', { name: 'Save all 3 pages' }).click();
  await page.waitForFunction(() => window.savedSheets.length === 3);
  assert.deepEqual(await page.evaluate(() => window.savedSheets), ['Tormie-001.png', 'Tormie-002.png', 'Tormie-003.png']);
  await studio.getByRole('button', { name: 'Include photo 2' }).click();
  assert.equal(await studio.locator('.share-pages output').textContent(), '1 / 4');
  await studio.locator('[data-close]').click();
  assert.equal(await page.evaluate(() => window.untouched.blocks[0].images.some(image => 'excluded' in image || 'bitmap' in image)), false);
});

test('Web copies the encoded current PNG, reports denial and keeps download available', async t => {
  const { page } = await workspace(t, { count: 1, viewport: { width: 375, height: 812 } });
  await page.evaluate(() => {
    // Exercise the real ClipboardItem representation without touching the host clipboard.
    window.pngWrites = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async write([item]) {
        if (++window.pngWrites === 1) throw new DOMException('Synthetic denial', 'NotAllowedError');
        const png = await item.getType('image/png');
        const reader = new FileReader();
        reader.onload = () => { window.clipboardImage = reader.result; };
        reader.readAsDataURL(png);
      },
    } });
  });
  await page.locator('[data-card-menu]').click();
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click();
  const studio = page.locator('.share-studio');
  const copy = studio.getByRole('button', { name: 'Copy image', exact: true });
  await copy.click();
  await studio.getByText('Copy didn’t finish. Try again or choose Save image.', { exact: true }).waitFor();
  assert.equal(await studio.locator('[data-save]').isEnabled(), true);
  await studio.locator('[data-style=journal]').click();
  await copy.click();
  await page.waitForFunction(() => window.clipboardImage && document.querySelector('[data-copy-image]').textContent === 'Copied');
  assert.equal(await page.evaluate(() => window.clipboardImage), await studio.locator('canvas').evaluate(c => c.toDataURL()));
  assert.ok(await studio.evaluate(e => e.clientWidth >= e.scrollWidth));
});

async function editionEvidence(page, name) {
  const folder = process.env.TORMIE_SHARE_EVIDENCE;
  if (!folder) return;
  await mkdir(folder,{recursive:true});
  await page.screenshot({path:join(folder,name+'.png')});
  const png=await page.locator('.share-proof canvas').evaluate(c=>c.toDataURL().split(',')[1]);
  await writeFile(join(folder,name+'-card.png'),Buffer.from(png,'base64'));
}

test('editions compose selected dated notes, redact all outputs and export the entire booklet PDF',async t=>{
  const {page,records}=await commonNotes(t,3);
  records[0].text='Synthetic · 第一次独自出海\n\n到了灯塔，才想起口袋里还有昨天的车票。';
  records[0].captured_at='2026-04-12T06:15:00Z';
  records[1].text='Synthetic · 海边的第一个清晨\n\n今天学会了打水手结。\nmail@example.test';
  records[1].captured_at='2025-04-12T06:15:00Z';
  records[2].text='PRIVATE UNSELECTED';
  await page.reload();
  await page.locator('[data-capture-ready]').waitFor({state:'attached'});
  await page.locator('[data-record]').filter({hasText:'第一次独自出海'}).first().locator('[data-card-menu]').click();
  await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  const s=page.locator('.share-studio');
  const ready=()=>s.locator('[data-share]:enabled').waitFor({timeout:12000});
  await ready();
  await s.locator('[data-edition]').selectOption('compare');
  assert.equal(await s.locator('[data-share]').isDisabled(),true);
  const first=await s.locator('[data-nearby] option').filter({hasText:'第一个清晨'}).getAttribute('value',{timeout:5000});
  await s.locator('[data-nearby]').selectOption(first);
  await ready();
  await editionEvidence(page,'comparison');
  await s.locator('[data-arrangement]').selectOption('columns');
  await ready();
  await editionEvidence(page,'columns');
  await s.locator('.edition-privacy summary').click();
  await s.locator('[data-risks] select').selectOption('mask');
  await s.locator('[data-anonymous]').check();
  await s.locator('[data-text-mode]').click();
  const words=await s.locator('.share-text-proof textarea').inputValue();
  assert.match(words,/第一个清晨[\s\S]+•••[\s\S]+第一次独自出海/);
  assert.doesNotMatch(words,/2025|2026|example|PRIVATE/);
  await s.locator('[data-card-mode]').click();
  await s.locator('[data-anonymous]').uncheck();
  await s.locator('[data-edition]').selectOption('book');
  await ready();
  assert.equal(await s.locator('.share-pages output').innerText(),'1 / 4');
  await editionEvidence(page,'book');
  await s.locator('[data-do=reader]').click();
  await s.locator('.edition-reader select').selectOption('nine');
  assert.equal(await s.locator('.edition-reader img').count(),4);
  await editionEvidence(page,'grid');
  await s.locator('.edition-reader img').last().click();
  await ready();
  assert.equal(await s.locator('.share-pages output').innerText(),'4 / 4');
  await s.locator('.share-export-options summary').click();
  const [file]=await Promise.all([page.waitForEvent('download'),s.locator('[data-do=pdf]').click()]);
  assert.equal(file.suggestedFilename(),'Tormie.pdf');
  const data=await (await import('node:fs/promises')).readFile(await file.path());
  assert.match(data.toString('latin1'),/^%PDF-1\.4[\s\S]*\/Count 4 /);
  if(process.env.TORMIE_SHARE_EVIDENCE) await file.saveAs(join(process.env.TORMIE_SHARE_EVIDENCE,'proof.pdf'));
  assert.equal(records[1].text.includes('mail@example.test'),true);
  await page.setViewportSize({width:390,height:844});
  await s.locator('[data-edition]').selectOption('carousel');
  await ready();
  await editionEvidence(page,'mobile');
  assert.equal(await s.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
});

test('editions voice postcard only reads the selected recording on request and exports a trimmed video',async t=>{
  const {page}=await workspace(t,{count:1});
  let reads=0;
  const samples=24000;
  const wav=Buffer.alloc(44+samples*2);
  wav.write('RIFF');wav.writeUInt32LE(36+samples*2,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
  // Synthetic pulse train with changing amplitude. No microphone, speech or music.
  for(let i=0;i<samples;i+=10)wav.writeInt16LE(i%5000,44+i*2);
  await page.route('**/api/v1/assets/synthetic-audio',route=>{reads++;return route.fulfill({body:wav,contentType:'audio/wav'});});
  await page.evaluate(async()=>{
    const {openShareStudio}=await import('/share-studio.mjs');
    const {noteDocument}=await import('/share-core.mjs');
    openShareStudio({document:noteDocument('Synthetic · 雨停之前\n\n最后一班渡船靠岸了。',{date:'2026-06-23T17:30:00Z',assets:[{id:'synthetic-audio',mime_type:'audio/wav'}]})});
  });
  const s=page.locator('.share-studio');
  await s.locator('[data-edition]').selectOption('voice');
  assert.equal(reads,0);
  await s.locator('[data-do=loadVoice]').click();
  await s.locator('[data-start]').fill('1');
  await s.locator('[data-start]').press('Tab');
  await s.locator('[data-share]:enabled').waitFor();
  assert.equal(reads,1);
  assert.equal(await s.locator('[data-share]').textContent(),'Static image');
  await editionEvidence(page,'voice');
  if(await s.locator('[data-do=movie]').isVisible()){
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:15000}),s.locator('[data-do=movie]').click()]);
    assert.match(file.suggestedFilename(),/^Tormie\.(webm|mp4)$/);
    if(process.env.TORMIE_SHARE_EVIDENCE)await file.saveAs(join(process.env.TORMIE_SHARE_EVIDENCE,file.suggestedFilename()));
  } else assert.equal(await s.locator('[data-trim] p').isVisible(),true);
});

test('editions never disclose redacted slices during font failure or after a split',async t=>{
  const {page}=await workspace(t,{count:1});
  await page.route('**/TormieLetter-Regular.woff2',route=>route.abort());
  await page.evaluate(async()=>{
    const {openShareStudio}=await import('/share-studio.mjs');
    const {noteDocument}=await import('/share-core.mjs');
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async words=>{window.editionCopy=words;}}});
    openShareStudio({document:noteDocument('Synthetic mail@example.test · '+ 'Keep this paragraph. '.repeat(15))});
  });
  const s=page.locator('.share-studio');
  await s.locator('[data-share]:enabled').waitFor();
  await s.locator('[data-style=terracotta]').click();
  await s.locator('[data-retry-preview]').waitFor();
  await s.locator('.edition-privacy summary').click();
  await s.locator('[data-risks] select').selectOption('mask');
  await s.locator('[data-text-mode]').click();
  const text=s.locator('.share-text-proof textarea');
  assert.doesNotMatch(await text.inputValue(),/mail|example/);
  await s.locator('[data-copy-text]').click();
  assert.doesNotMatch(await page.evaluate(()=>window.editionCopy),/mail|example/);
  await s.locator('[data-card-mode]').click();
  await s.locator('[data-style=paper]').click();
  await s.locator('.edition-compose summary').click();
  const area=s.locator('.edition-part textarea').first();
  await area.evaluate(node=>node.setSelectionRange(10,11));
  await s.locator('.edition-part [data-do=split]').click();
  await s.locator('[data-share]:enabled').waitFor();
  assert.equal(await s.locator('.edition-part').count(),2);
  await s.locator('[data-text-mode]').click();
  assert.doesNotMatch(await text.inputValue(),/mail|example/);
  assert.match(await text.inputValue(),/Keep this paragraph/);
});

test('editions drop a removed source, its cover, images, location and attached audio',async t=>{
  const {page}=await workspace(t,{count:1});
  await page.evaluate(async()=>{
    const {openShareStudio}=await import('/share-studio.mjs');
    const {noteDocument}=await import('/share-core.mjs');
    const doc=noteDocument('PRIVATE INTRO',{date:'2022-01-01',record:{id:'first'},
      assets:[{id:'audio',mime_type:'audio/mp4'},{id:'photo',mime_type:'image/png'}],
      nearby:()=>[{id:'second',text:'Synthetic next year',created_at:'2023-01-01'}]});
    doc.location='PRIVATE PLACE';
    window.drawn=[];
    const paint=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){window.drawn.push(text);return paint.call(this,text,...args);};
    openShareStudio({document:doc,loadImage:async()=>{const bitmap=await createImageBitmap(new ImageData(20,20));return {width:20,height:20,bitmap};}});
  });
  const s=page.locator('.share-studio');
  await s.locator('[data-share]:enabled').waitFor();
  await s.locator('.share-details summary').click();
  await s.locator('[data-location]').check();
  await s.locator('[data-edition]').selectOption('collection');
  await s.locator('[data-nearby]').selectOption('0');
  await s.locator('.edition-compose summary').click();
  await s.locator('.edition-part [data-do=cover]').first().click();
  await page.evaluate(()=>window.drawn=[]);
  await s.locator('.edition-part [aria-label=Remove]').first().click();
  await s.locator('[data-share]:enabled').waitFor();
  assert.equal(await s.locator('option[value=voice]').isDisabled(),true);
  assert.equal(await s.locator('[data-images-label]').isVisible(),false);
  assert.doesNotMatch((await page.evaluate(()=>window.drawn)).join(' '),/PRIVATE/);
  await s.locator('[data-text-mode]').click();
  assert.equal(await s.locator('.share-text-proof textarea').inputValue(),'Synthetic next year');
});

test('editions selection shares only highlighted words and produces a data poster without editing the source',async t=>{
  const {page,records}=await commonNotes(t,1);
  records[0].text='Synthetic field notes\n\nA small discovery by the river.\n\n• 48 次散步\n• 236 张速写\n• 14 次渡船\n\n一直在等一场雨。';
  await page.reload();
  await page.locator('[data-capture-ready]').waitFor({state:'attached'});
  const card=page.locator('[data-record]').first();
  await card.locator('.record-body').evaluate(body=>{
    const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
    let node;while((node=walker.nextNode())) {
      const start=node.nodeValue.indexOf('small discovery');
      if(start<0)continue;
      const range=document.createRange();range.setStart(node,start);range.setEnd(node,start+15);
      window.getSelection().removeAllRanges();window.getSelection().addRange(range);break;
    }
  });
  const bar=page.locator('.share-excerpt-bar');
  await bar.getByRole('button',{name:'Share',exact:true}).click({timeout:5000});
  const s=page.locator('.share-studio');
  await s.locator('[data-text-mode]').click();
  assert.equal(await s.locator('.share-text-proof textarea').inputValue(),'small discovery');
  await s.locator('[data-close]').click();
  await card.locator('[data-card-menu]').click();
  await page.getByRole('menuitem',{name:'Share',exact:true}).click();
  await s.locator('[data-edition]').selectOption('poster');
  await s.locator('[data-share]:enabled').waitFor();
  assert.equal(await s.locator('.share-proof canvas').evaluate(node=>node.height),1350);
  await editionEvidence(page,'poster');
  await s.locator('[data-text-mode]').click();
  assert.equal(await s.locator('.share-text-proof textarea').inputValue(),records[0].text);
});

test('editions reading links require explicit creation and reveal only the current redacted snapshot',async t=>{
  const {page,context}=await workspace(t,{count:1});
  const {createServer}=require('node:http');
  const {mkdtemp,rm}=require('node:fs/promises');
  const {tmpdir}=require('node:os');
  const {createApplication}=await import('../../server/http.mjs');
  const {configuration}=await import('../../server/config.mjs');
  const root=await mkdtemp(join(tmpdir(),'tormie-link-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:root}),startBackgroundWork:false});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();await rm(root,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+server.address().port;
  const owner=app.store.createUser('synthetic-link@example.invalid','test-passphrase');
  const session=app.store.issueSession(owner.id,{kind:'session'});
  await page.exposeFunction('syntheticRequest',async(path,options={})=>{
    assert.ok(['/reading-links','/reading-links/revoke'].includes(path));
    const response=await fetch(origin+'/api/v1'+path,{method:options.method,body:JSON.stringify(options.body),
      headers:{Authorization:'Bearer '+session.token,'content-type':'application/json','X-Tormie-User-ID':owner.id}});
    if(!response.ok)throw Error(String(response.status));
    return response.json();
  });
  await page.evaluate(async origin=>{
    const {openShareStudio}=await import('/share-studio.mjs');
    const {noteDocument}=await import('/share-core.mjs');
    openShareStudio({document:noteDocument('Synthetic mail@example.test · <script>alert(1)</script>'),
      linkRequest:window.syntheticRequest,preferenceScope:origin});
  },origin);
  const studio=page.locator('.share-studio');
  await studio.locator('.edition-privacy summary').click();
  await studio.locator('[data-risks] select').selectOption('mask');
  await studio.locator('.share-export-options summary').click();
  await context.setOffline(true);
  const offline=studio.getByRole('button',{name:'Public links unavailable'});
  await offline.waitFor();
  assert.ok(await offline.isDisabled());
  await studio.locator('.share-export-options summary').click();
  await studio.locator('[data-style=midnight]').click();
  await studio.locator('[data-share]:enabled').waitFor();
  await studio.locator('.share-export-options summary').click();
  assert.ok(await offline.isDisabled(), 'A preview refresh must not re-enable links while offline');
  await context.setOffline(false);
  await studio.getByRole('button',{name:'Reading links'}).click();
  const sheet=studio.locator('.edition-links');
  assert.doesNotMatch(await sheet.locator('pre').innerText(),/example/);
  assert.equal(app.store.db.prepare('SELECT count(*) as n FROM reading_links').get().n,0);
  await sheet.locator('[data-create]').click();
  await sheet.locator('[data-created] input').waitFor();
  const link=await sheet.locator('[data-created] input').inputValue();
  await sheet.locator('[data-active] button:enabled').waitFor();
  await context.setOffline(true);
  await sheet.locator('[data-active] button:disabled').waitFor();
  assert.equal(await sheet.locator('[data-created] input').inputValue(),link);
  assert.ok(await sheet.locator('[data-link]').isEnabled());
  await context.setOffline(false);
  await sheet.locator('[data-active] button:enabled').waitFor();
  const reader=await context.newPage();
  await reader.route(origin+'/**',route=>route.continue());
  await reader.goto(link.split('#')[0]);
  assert.doesNotMatch(await reader.locator('main').textContent(),/Synthetic/);
  await reader.goto('about:blank');await reader.goto(link);
  await reader.locator('[data-reading]').filter({hasText:'Synthetic'}).waitFor({timeout:6000});
  assert.equal(await reader.locator('[data-reading]').textContent(),'Synthetic ••• · <script>alert(1)</script>');
  assert.equal(await reader.locator('[data-state]').isHidden(),true);
  assert.equal(await reader.title(),'Shared note · Tormie');
  await sheet.locator('[data-active] button').click();
  await sheet.locator('[data-created] input').waitFor({state:'hidden'});
  assert.equal((await reader.reload()).status(),404);
});

test('editions open an audio-only note directly, keep an optional photo local and discard it on mode change', async t=>{
  const {page}=await workspace(t,{count:1});
  const photo=await page.evaluate(async()=>{
    const {openShareStudio}=await import('/share-studio.mjs');
    const {noteDocument}=await import('/share-core.mjs');
    openShareStudio({document:noteDocument('',{assets:['first','second'].map(id=>({id,mime_type:'audio/wav'}))})});
    // Hold decode, including after fetch has finished, while reset selects A.
    const fetch=window.fetch;
    window.fetch=(url,options)=>String(url).endsWith('/second') ? Promise.resolve(new Response(new Uint8Array(12))) : fetch(url,options);
    window.OfflineAudioContext=class {
      decodeAudioData(){return new Promise(resolve=>{window.completeSecond=()=>resolve({
        duration:2,length:2,sampleRate:1,numberOfChannels:1,getChannelData:()=>[0,1]
      });});}
    };
    const canvas=document.createElement('canvas');canvas.getContext('2d').fillRect(0,0,300,150);
    return canvas.toDataURL().split(',')[1];
  });
  const studio=page.locator('.share-studio');
  assert.equal(await studio.locator('[data-edition]').inputValue(),'voice');
  await studio.locator('[data-do=loadVoice]').waitFor();
  await studio.locator('[data-recording]').selectOption('second');
  await studio.locator('[data-do=loadVoice]').click();
  await page.waitForFunction(()=>!!window.completeSecond);
  await studio.locator('.edition-compose summary').click();
  await studio.locator('[data-do=startOver]').click();
  await page.evaluate(()=>window.completeSecond());
  assert.equal(await studio.locator('[data-recording]').inputValue(),'first');
  assert.equal(await studio.locator('[data-trim]').isVisible(),false);
  assert.equal(await studio.locator('[data-do=loadVoice]').isEnabled(),true);
  await studio.locator('[data-postcard]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
  await studio.getByRole('button',{name:'Remove photo'}).waitFor();
  assert.equal(await studio.locator('[data-share]').isDisabled(),true);
  await studio.locator('[data-edition]').selectOption('continuous');
  await studio.locator('[data-edition]').selectOption('voice');
  await studio.getByRole('button',{name:'Add a photo'}).waitFor();
  assert.equal(await studio.locator('[data-share]').isDisabled(),true);
});
