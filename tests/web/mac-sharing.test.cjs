'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');
const { customizeSharing } = require('./helpers/sharing.cjs');

async function macSharing(t) {
  const fixture = await workspace(t, { count: 1 });
  await fixture.page.route('**/sharing.mjs', async route => {
    let body;
    try { body = await readFile(path.resolve(__dirname, '../../apps/macos-prototype/web/sharing.mjs'), 'utf8'); }
    catch { body = 'export const createMacSharing = undefined;'; }
    return route.fulfill({ contentType: 'text/javascript', body });
  });
  return fixture;
}

test('Mac checks the current account capability before offering reading links', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    let available = false;
    const sharing = createMacSharing({
      getIdentity: () => ({ origin: 'https://synthetic.test', userId: 'synthetic-owner' }),
      linksAvailable: () => available,
      linkRequest: async () => ({ links: [] }),
    });
    window.showWithLinks = value => {
      available = value;
      sharing.shareNote({ text: 'Synthetic reading link capability.' });
    };
  });
  for (const enabled of [false, true, false]) {
    await page.evaluate(value => window.showWithLinks(value), enabled);
    const menu = page.locator('.share-studio .share-export-options');
    await menu.locator('summary').click();
    await menu.getByText(enabled ? 'Reading links' : 'Public links unavailable', { exact: true }).waitFor();
    assert.equal(await menu.getByRole('button', { name: 'Reading links' }).count(), Number(enabled));
  }
});

test('Mac cursive image sharing retains the preview after cancellation and failed export', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.syntheticShareCalls = 0;
    window.macSharing = createMacSharing({
      getIdentity: () => ({ origin: 'https://synthetic.test', userId: 'synthetic-owner', generation: 1 }),
      nativeRequest: async () => {
        window.syntheticShareCalls++;
        if (window.syntheticShareCalls === 1) return { cancelled: true };
        if (window.syntheticShareCalls === 2) throw new Error('Synthetic export failure');
        return { ok: true };
      },
    });
    window.macSharing.shareNote({ text: 'Synthetic cursive words. 合成手写示例。' });
  });
  const studio = await customizeSharing(page);
  await studio.getByRole('button', { name: 'Letter style', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  const preview = await studio.locator('canvas').evaluate(c => c.toDataURL());
  for (let attempt = 1; attempt <= 3; attempt++) {
    await studio.locator('[data-share]').click();
    await page.waitForFunction(n => window.syntheticShareCalls === n && !document.querySelector('[data-share]').disabled, attempt);
    assert.equal(await studio.locator('canvas').evaluate(c => c.toDataURL()), preview);
    assert.equal(await studio.locator('[data-style="terracotta"]').getAttribute('aria-pressed'), 'true');
    if (attempt === 1) assert.equal(await studio.locator('[data-status]').textContent(), '');
    if (attempt === 2) assert.equal(await studio.locator('[data-status]').textContent(), 'Sharing didn’t finish. Try again or choose Save image.');
  }
});

test('Mac copies the current rendered page from the share footer and reports the result', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.copyCalls = [];
    const sharing = createMacSharing({
      getIdentity: () => ({ origin: location.origin, userId: 'synthetic-owner', generation: 1 }),
      nativeRequest: async (kind, payload) => {
        window.copyCalls.push({ kind, ...payload });
        return window.copyCalls.length === 1 ? { error: 'Synthetic clipboard failure' } : { ok: true };
      },
    });
    sharing.shareNote({ text: 'Synthetic words and 汉字 for pagination. '.repeat(90) });
  });
  const studio = await customizeSharing(page);
  const copy = studio.getByRole('button', { name: 'Copy image', exact: true });
  assert.equal(await copy.isVisible(), true);
  await studio.getByLabel('Format', { exact: true }).selectOption('square');
  await studio.getByRole('button', { name: 'Next card page' }).click();
  await copy.click();
  await page.waitForFunction(() => document.querySelector('[data-status]').textContent.startsWith('Copy didn’t finish.'));
  await copy.click();
  await page.waitForFunction(() => document.querySelector('[data-copy-image]').textContent === 'Copied');
  const { calls, preview } = await page.evaluate(() => ({
    calls: window.copyCalls,
    preview: document.querySelector('.share-studio canvas').toDataURL('image/png').split(',')[1],
  }));
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({ kind: 'copyShareCard', filename: 'Tormie-002.png', pngBase64: preview })));
  assert.equal(await studio.locator('[data-status]').textContent(), 'Image copied.');
  assert.equal(await studio.locator('[data-save]').isVisible(), false);
  await studio.getByRole('button', { name: 'Previous card page' }).click();
  assert.equal(await copy.textContent(), 'Copy image');
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  assert.equal(await copy.isDisabled(), true);
});

test('Mac forwards the compact Margin preview to copy, save and share', async t => {
  const { page } = await macSharing(t);
  const text = '雨停了。 The rain stopped.';
  await page.evaluate(async source => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.marginExports = [];
    createMacSharing({
      getIdentity: () => ({ origin: location.origin, userId: 'synthetic-owner', generation: 1 }),
      nativeRequest: async (kind, payload) => {
        window.marginExports.push({ kind, ...payload });
        return { ok: true };
      },
    }).shareNote({ text: source });
  }, text);
  const studio = await customizeSharing(page);
  await studio.getByRole('button', { name: 'Margin style', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  assert.equal(await studio.locator('pre').textContent(), text);
  const preview = await studio.locator('canvas').evaluate(canvas => canvas.toDataURL().split(',')[1]);
  const bytes = Buffer.from(preview, 'base64');
  assert.equal(bytes.readUInt32BE(20), 720);

  await studio.locator('[data-copy-image]').click();
  await page.waitForFunction(() => document.querySelector('[data-copy-image]').textContent === 'Copied');
  await studio.locator('.share-export-options > summary').click();
  await studio.locator('[data-save]').click();
  await studio.locator('[data-share]').click();
  await page.waitForFunction(() => window.marginExports.length === 3);
  const exports = await page.evaluate(() => window.marginExports);
  assert.deepEqual(exports, ['copyShareCard', 'saveShareCard', 'shareCard'].map(kind => ({
    kind, filename: 'Tormie-001.png', pngBase64: preview,
  })));
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await writeFile(path.join(process.env.TORMIE_SHARE_EVIDENCE, 'margin-compact-mac.png'), bytes);
  }
});

test('Mac original export preserves opaque bytes and rejects a late account handoff',async t=>{
  const {page}=await macSharing(t);
  const result=await page.evaluate(async()=>{
    const {createMacSharing}=await import('/sharing.mjs');
    let identity={origin:location.origin,userId:'synthetic-a',generation:1};const calls=[];
    const sharing=createMacSharing({getIdentity:()=>identity,nativeRequest:async(kind,payload)=>{calls.push({kind,...payload});return {ok:true};}});
    await sharing.exportFile({blob:new Blob([new Uint8Array([0,255,10,13])]),filename:'Synthetic 原件.bin'});
    const blob=new Blob(['Synthetic stale']);blob.arrayBuffer=async()=>{identity={...identity,userId:'synthetic-b'};return new TextEncoder().encode('Synthetic stale').buffer;};
    const stale=await sharing.exportFile({blob,filename:'stale.bin'});
    return {calls,stale};
  });
  assert.deepEqual(result.calls,[{kind:'saveOriginal',filename:'Synthetic 原件.bin',base64:'AP8KDQ=='}]);
  assert.deepEqual(result.stale,{cancelled:true});
});

test('a retired native export cannot close a newer share studio', async t => {
  const {page}=await macSharing(t);
  await page.evaluate(async()=>{
    const {createMacSharing}=await import('/sharing.mjs');
    window.macSharing=createMacSharing({
      getIdentity:()=>({origin:'https://synthetic.test',userId:'synthetic-owner',generation:1}),
      nativeRequest:()=>new Promise(resolve=>{window.finishOldExport=resolve;}),
    });
    window.macSharing.shareNote({text:'First synthetic share'});
  });
  await page.waitForFunction(()=>!document.querySelector('[data-save]').disabled);
  await customizeSharing(page);
  await page.locator('[data-save]').click();
  await page.waitForFunction(()=>typeof window.finishOldExport==='function');
  await page.evaluate(()=>window.macSharing.shareNote({text:'New synthetic share stays open'}));
  await page.evaluate(async()=>{window.finishOldExport({ok:true});await new Promise(requestAnimationFrame);});
  assert.equal(await page.locator('.share-studio').count(),1);
  assert.equal(await page.locator('.share-readable pre').textContent(),'New synthetic share stays open');
});

test('Mac uses the common studio, exact text, PNG host sharing and explicit save', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.shareIdentity = { origin: 'https://synthetic.test', accountId: 'synthetic-account', generation: 1 };
    window.hostExports = [];
    window.macSharing = createMacSharing({ getIdentity: () => window.shareIdentity, nativeRequest: async (kind, payload) => { window.hostExports.push({ kind, ...payload }); return { ok: true }; } });
    window.macSharing.shareNote({ text: '  Exact synthetic 👩🏽‍🚀\n\n# words  ', kind: 'audio', meta: { text_layer: 'derived_transcript' }, captured_at: '2026-11-05T00:00:00Z', tags: ['#Synthetic/Topic'], sources: [{ quote: 'PRIVATE' }] });
  });
  const studio = await customizeSharing(page);
  assert.equal(await studio.locator('pre').textContent(), '  Exact synthetic 👩🏽‍🚀\n\n# words  ');
  assert.equal(await studio.locator('[data-style]').count(), 8);
  assert.equal(await studio.getByLabel('Format', { exact: true }).locator('option').count(), 4);
  const tag = studio.getByRole('checkbox', { name: '#Synthetic/Topic', exact: true });
  assert.equal(await tag.isChecked(), false);
  await tag.check();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  await studio.locator('[data-share]').click();
  await page.waitForFunction(() => window.hostExports.length === 1 && !document.querySelector('[data-share]').disabled);
  await studio.getByLabel('Format', { exact: true }).selectOption('square');
  await page.waitForFunction(() => !document.querySelector('[data-save]').disabled);
  await studio.locator('[data-save]').click();
  await page.waitForFunction(() => window.hostExports.length === 2);
  const exports = await page.evaluate(() => window.hostExports);
  assert.deepEqual(exports.map(row => row.kind), ['shareCard', 'saveShareCard']);
  for (const [index, row] of exports.entries()) {
    const bytes = Buffer.from(row.pngBase64, 'base64');
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.readUInt32BE(16), 1080);
    if (index) assert.equal(bytes.readUInt32BE(20), 1080);
    else assert.ok(bytes.readUInt32BE(20) >= 720 && bytes.readUInt32BE(20) < 1920);
    assert.equal(row.filename, 'Tormie-001.png');
    assert.ok(!JSON.stringify(row).includes('PRIVATE'));
  }
  await studio.locator('canvas').evaluate(canvas => {
    const context = canvas.getContext('2d'), draw = context.fillText.bind(context);
    window.transcriptLabels = [];
    context.fillText = (text, ...args) => { window.transcriptLabels.push(text); draw(text, ...args); };
  });
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  await studio.getByRole('textbox', { name: 'Card text' }).fill('Synthetic edited transcript excerpt.');
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  assert.ok(await page.evaluate(() => window.transcriptLabels.includes('Edited transcript') && !window.transcriptLabels.includes('Derived transcript')));
  await studio.getByRole('button', { name: 'Edit text', exact: true }).click();
  await studio.getByRole('button', { name: 'Reset text' }).click();
  await studio.getByRole('button', { name: 'Done editing' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  assert.ok(await page.evaluate(() => window.transcriptLabels.includes('Derived transcript')));
  await page.evaluate(() => window.macSharing.dispose());
  assert.equal(await studio.count(), 0);
});

test('Mac rejects stale export preparation and clears the studio when identity changes', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.shareIdentity = { origin: 'https://synthetic.test', accountId: 'first', generation: 1 };
    window.hostExports = [];
    window.macSharing = createMacSharing({ getIdentity: () => window.shareIdentity, nativeRequest: async (...args) => { window.hostExports.push(args); return { ok: true }; } });
    window.macSharing.shareMessages([{ id: 'a', role: 'user', text: 'Synthetic selected' }, { id: 'b', role: 'assistant', text: 'Unselected private' }], new Set(['a']));
  });
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      const result = await original.call(this);
      window.shareIdentity = { ...window.shareIdentity, generation: 2 };
      return result;
    };
  });
  await page.locator('.share-studio [data-share]').click();
  await page.waitForFunction(() => !document.querySelector('.share-studio'));
  assert.deepEqual(await page.evaluate(() => window.hostExports), []);
});

test('Mac exports all pages in order and keeps cancelled or failed host exports recoverable', async t => {
  const { page } = await macSharing(t);
  await page.evaluate(async () => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.hostExports = []; window.exportOutcome = 'ok';
    window.macSharing = createMacSharing({ getIdentity: () => 'synthetic-owner-epoch-1', nativeRequest: async (kind, payload) => {
      window.hostExports.push({ kind, filename: payload.filename });
      return window.exportOutcome === 'error' ? { error: 'Synthetic unavailable' } : window.exportOutcome === 'cancelled' ? { cancelled: true } : { ok: true };
    } });
    window.macSharing.shareNote({ text: 'Synthetic full pagination 👩🏽‍🚀 中文. '.repeat(200) });
  });
  const studio = await customizeSharing(page);
  await page.waitForFunction(() => !document.querySelector('[data-all]').disabled);
  const pages = Number((await studio.locator('output').textContent()).split('/')[1]);
  assert.ok(pages > 1);
  await studio.locator('[data-all]').click();
  await page.waitForFunction(() => !document.querySelector('[data-all]').disabled);
  assert.deepEqual(await page.evaluate(() => window.hostExports), Array.from({ length: pages }, (_, index) => ({ kind: 'saveShareCard', filename: `Tormie-${String(index + 1).padStart(3, '0')}.png` })));
  await page.evaluate(() => { window.hostExports = []; window.exportOutcome = 'cancelled'; });
  await studio.locator('[data-all]').click();
  await page.waitForFunction(() => !document.querySelector('[data-all]').disabled);
  assert.equal(await page.evaluate(() => window.hostExports.length), 1);
  assert.equal(await studio.locator('[data-status]').textContent(), '');
  await page.evaluate(() => { window.exportOutcome = 'error'; });
  await studio.locator('[data-share]').click();
  await studio.getByText('Sharing didn’t finish. Try again or choose Save image.', { exact: true }).waitFor();
  assert.equal(await studio.locator('[data-share]').isEnabled(), true);
  await page.evaluate(() => window.macSharing.dispose());
});

test('an excluded photo finishing during a Mac share cannot retire the preview on cancellation', async t => {
  const { page } = await macSharing(t);
  let releasePhoto;
  const photoReady = new Promise(resolve => { releasePhoto = resolve; });
  t.after(() => releasePhoto());
  const bytes = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
    canvas.getContext('2d').fillRect(0, 0, 8, 8); return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await page.route('**/api/account/assets/**', async route => { await photoReady; await route.fulfill({ contentType: 'image/png', body: bytes }); });
  await page.evaluate(async () => {
    const bitmap = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (...args) => { const image = await bitmap(...args); window.syntheticSharePhotoDecoded = true; return image; };
    const { createMacSharing } = await import('/sharing.mjs');
    window.macSharing = createMacSharing({
      getIdentity: () => ({ origin: 'https://synthetic.test', userId: 'synthetic-owner', generation: 1 }),
      nativeRequest: () => new Promise(resolve => { window.finishNativeShare = resolve; }),
    });
    window.macSharing.shareNote({ text: 'Synthetic text without the pending photo.', assets: [{ id: 'synthetic-photo', mime_type: 'image/png' }] });
  });
  const studio = await customizeSharing(page);
  await studio.getByLabel('Include photos', { exact: true }).uncheck();
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  const before = await studio.locator('canvas').evaluate(c => c.toDataURL());
  await studio.locator('[data-share]').click();
  await page.waitForFunction(() => typeof window.finishNativeShare === 'function');
  releasePhoto();
  await page.waitForFunction(() => window.syntheticSharePhotoDecoded === true);
  await page.evaluate(() => window.finishNativeShare({ cancelled: true }));
  await page.waitForFunction(() => !document.querySelector('[data-share]') || !document.querySelector('[data-share]').disabled);
  assert.equal(await studio.count(), 1, 'excluded background photos cannot invalidate the active native share');
  assert.equal(await studio.locator('canvas').evaluate(c => c.toDataURL()), before);
});

test('late statistics cannot retire a native export or truncate an all-pages save',async t=>{
  const {page}=await macSharing(t);
  await page.evaluate(async()=>{
    const {createMacSharing}=await import('/sharing.mjs');
    window.exportedPages=0;
    window.macSharing=createMacSharing({getIdentity:()=>({origin:'https://synthetic.test',userId:'synthetic-owner',generation:1}),
      loadStats:()=>new Promise(resolve=>window.finishStats=()=>resolve({total:5019,first_captured_at:'2025-01-01T00:00:00Z',as_of:'2026-11-22T12:00:00Z'})),
      nativeRequest:async()=>{window.exportedPages++;if(window.exportedPages===1)await new Promise(resolve=>window.finishExport=resolve);return {ok:true};}});
    window.macSharing.shareNote({text:'Synthetic original words. '.repeat(120)});
  });
  const studio=await customizeSharing(page);await studio.getByLabel('Format',{exact:true}).selectOption('square');
  await page.waitForFunction(()=>!document.querySelector('[data-all]').disabled);
  const count=Number((await studio.locator('.share-pages output').innerText()).split('/')[1].trim());assert.ok(count>1);
  await studio.locator('[data-all]').click();await page.waitForFunction(()=>window.exportedPages===1);
  await page.evaluate(()=>window.finishStats());
  // Let the statistics continuation run before completing native export.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.evaluate(()=>window.finishExport());
  await page.waitForFunction(count=>window.exportedPages===count,count);
  await page.waitForFunction(()=>!document.querySelector('[data-share]').disabled);
  assert.equal(await page.locator('.share-studio').count(),1);
});


test('Mac shares a HEIC photo when the preview conversion fails and the original is generic binary', {
  skip: process.platform !== 'darwin' || process.env.TORMIE_TEST_BROWSER !== 'webkit',
}, async t => {
  const { page } = await macSharing(t);
  const ids = ['12345678-1234-4234-8234-123456789123', '12345678-1234-4234-8234-123456789124'];
  // 32×24 synthetic green HEIC encoded with macOS sips.
  const heic = Buffer.from('AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAIAAAABgAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHAgwriHuRZVNwICBgCogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAABFAAAAAW1kYXQAAAAAAAAAVQAAAEEoAa+i8kaBfP/n+//7d///l/z1X/KnyPOAJ/z2D3TLJn+gPoNgWLrQD9mm9YP9R/ByFO4u164uz84SlU0dkXPT8A==', 'base64');
  const requests = [];
  await page.route('**/api/account/assets/**', async route => {
    const url = new URL(route.request().url());
    assert.equal(url.searchParams.get('workspace'), 'synthetic-workspace');
    assert.equal(url.searchParams.get('epoch'), '1');
    requests.push(url.pathname);
    if (url.pathname.endsWith('/preview')) return route.fulfill({ status: 422, json: { error: 'Synthetic conversion failure' } });
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' },
      body: heic,
    });
  });
  await page.evaluate(async ids => {
    const { createMacSharing } = await import('/sharing.mjs');
    window.macSharing = createMacSharing({
      getIdentity: () => ({ origin: location.origin, userId: 'synthetic-owner', workspaceKey: 'synthetic-workspace', generation: 1 }),
      nativeRequest: async (action, { pngBase64 }) => { window.nativeShare = { action, pngBase64 }; return { ok: true }; },
    });
    // Sonoma's initial WebKit versions do not implement AbortSignal.any.
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    window.macSharing.shareNote({
      text: 'Synthetic photo caption',
      assets: ids.map(id => ({ id, mime_type: 'image/heic', size_bytes: 511 })),
    });
  }, ids);
  const studio = page.locator('.share-studio');
  await page.waitForFunction(() => !document.querySelector('[data-share]').disabled);
  const preview = await studio.locator('canvas').evaluate(canvas => {
    // Two equally sized originals share the opening row. Its center is the gutter.
    const green = [300, 780].every(x => {
      const [r, g, b] = canvas.getContext('2d').getImageData(x, 220, 1, 1).data;
      return g > 140 && g > r + 60 && g > b + 60;
    });
    return { green, height: canvas.height, png: canvas.toDataURL().split(',')[1] };
  });
  assert.ok(preview.green, 'both HEIC photos contribute pixels to the card');
  assert.ok(preview.height > 600 && preview.height < 1080, 'Fit content includes the pair, caption and footer without a square minimum');
  assert.deepEqual(requests, ids.flatMap(id => ['/api/account/assets/' + id + '/preview', '/api/account/assets/' + id]));
  await studio.getByRole('button', { name: 'Share image', exact: true }).click();
  await page.waitForFunction(() => Boolean(window.nativeShare));
  assert.deepEqual(await page.evaluate(() => window.nativeShare), { action: 'shareCard', pngBase64: preview.png });
  if (process.env.TORMIE_SHARE_EVIDENCE) {
    await mkdir(process.env.TORMIE_SHARE_EVIDENCE, { recursive: true });
    await studio.screenshot({ path: path.join(process.env.TORMIE_SHARE_EVIDENCE, 'synthetic-heic-studio.png') });
    await writeFile(path.join(process.env.TORMIE_SHARE_EVIDENCE, 'synthetic-heic-card.png'), Buffer.from(preview.png, 'base64'));
  }
});

test('Mac Markdown sharing keeps the same pixels when fitting a long card and copies exact Markdown separately', async t => {
  const { page } = await macSharing(t);
  const source = '**Proactivity 一些思考**\n\n> 读 [说明](https://synthetic.invalid/private)\n\n' +
    '![合成照片](https://synthetic.invalid/image)\n\n' + '去河边看看 **白鹭**。\n\n'.repeat(20);
  const external = [];
  await page.route('https://synthetic.invalid/**', route => { external.push(route.request().url()); return route.abort(); });
  await page.evaluate(async text => {
    const { createMacSharing } = await import('/sharing.mjs');
    const paint = CanvasRenderingContext2D.prototype.fillText;
    window.shares = [];
    CanvasRenderingContext2D.prototype.fillText = function (words, ...args) {
      if (this.canvas.closest('.share-studio')) window.shares.push({ words, font: this.font });
      return paint.call(this, words, ...args);
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => { window.shareSource = value; },
    } });
    const sharing = createMacSharing({
      getIdentity: () => ({ origin: location.origin, userId: 'synthetic-owner', generation: 1 }),
      nativeRequest: async (kind, payload) => { window.shareOutput = { kind, ...payload }; return { ok: true }; },
    });
    sharing.shareNote({ text });
  }, source);
  const studio = page.locator('.share-studio');
  await studio.locator('[data-copy-image]:enabled').waitFor();
  const samples = await studio.locator('.share-style-sample').allTextContents();
  assert.equal(samples.length, 8);
  assert.ok(samples.every(sample => sample.startsWith('Proactivity 一些思考') && !/[*#>]|synthetic.invalid/.test(sample)));
  const draws = await page.evaluate(() => window.shares);
  assert.ok(draws.some(({ words, font }) => words === 'Proactivity 一些思考' && /bold|700/.test(font)));
  assert.ok(draws.some(({ words, font }) => words === '白鹭' && /bold|700/.test(font)));
  assert.doesNotMatch(draws.map(d => d.words).join(''), /\*\*|synthetic.invalid/);
  const canvas = studio.locator('canvas'), preview = studio.locator('.share-canvas-scroll');
  const png = await canvas.evaluate(c => c.toDataURL().split(',')[1]);
  assert.ok(await preview.evaluate(el => el.scrollHeight > el.clientHeight));
  await preview.evaluate(el => { el.scrollTop = 180; });
  await studio.getByRole('button', { name: 'Fit card' }).click();
  assert.ok(await preview.evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await studio.locator('[data-copy-image]').click();
  await page.waitForFunction(() => !!window.shareOutput);
  assert.deepEqual(await page.evaluate(() => window.shareOutput), { kind: 'copyShareCard', filename: 'Tormie-001.png', pngBase64: png });
  await studio.getByRole('button', { name: 'Reading width' }).click();
  assert.equal(await preview.evaluate(el => el.scrollTop), 180);
  await studio.locator('.share-export-options > summary').click();
  await studio.locator('[data-copy]').click();
  assert.equal(await page.evaluate(() => window.shareSource), source);
  await studio.locator('[data-edit-text]').click();
  assert.equal(await studio.locator('#shareCardText').inputValue(), source);
  assert.deepEqual(external, []);
});

test('Mac editions review only a local photo preview and export the visible booklet through Save',async t=>{
  const {page}=await macSharing(t);
  await page.evaluate(async()=>{
    const {createMacSharing}=await import('/sharing.mjs');
    const photo=document.createElement('canvas');
    photo.width=1200;photo.height=160;photo.getContext('2d').fillRect(0,0,1200,160);
    const image=await new Promise(resolve=>photo.toBlob(resolve));
    const fetch=window.fetch;
    window.fetch=(url,options)=>String(url).includes('/api/account/assets/synthetic-photo?')
      ? Promise.resolve(new Response(image)) : fetch(url,options);
    window.macProof=[];
    window.macSharing=createMacSharing({
      getIdentity:()=>({origin:'https://synthetic.test',userId:'synthetic',workspaceKey:'qa',generation:4}),
      nativeRequest:async(kind,payload)=>{
        window.macProof.push([kind,Object.keys(payload).sort(),payload.filename,
          atob(payload.jpeg||payload.base64||payload.pngBase64).slice(0,5)]);
        return {ok:true,text:'synthetic@example.test'};
      },
    });
    window.macSharing.shareNote({text:'',assets:[{id:'synthetic-photo',mime_type:'image/png'}]});
  });
  const studio=page.locator('.share-studio');
  await studio.locator('[data-share]:enabled').waitFor();
  assert.equal(await studio.locator('.share-proof canvas').evaluate(c=>c.height),720);
  await studio.locator('.edition-privacy summary').click();
  await studio.locator('[data-do=scan]').click();
  await studio.locator('[data-scan] button').waitFor({timeout:4500});
  await studio.locator('[data-edition]').selectOption('book');
  await studio.locator('[data-share]:enabled').waitFor();
  await studio.locator('.share-export-options summary').click();
  await studio.locator('[data-do=pdf]').click();
  await page.waitForFunction(()=>window.macProof.length===2);
  const [ocr,pdf]=await page.evaluate(()=>window.macProof);
  assert.deepEqual(ocr.slice(0,2),['checkSharePhoto',['jpeg']]);
  assert.equal(ocr[3].slice(0,2),'\xff\xd8');
  assert.deepEqual(pdf,['saveOriginal',['base64','filename'],'Tormie.pdf','%PDF-']);
});
