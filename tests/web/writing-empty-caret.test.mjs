import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';

// A real writer + vendor Vditor with no app bootstrap, account or network data.
// WebKit gives a blank paragraph no insertion-point geometry, so the system
// draws no caret until the first character exists. These tests pin the opening
// line's own insertion point and the moment the system caret takes it back.
const WEB = new URL('../../apps/web/', import.meta.url);
const MAC = new URL('../../apps/macos-prototype/web/', import.meta.url);

const PAGE = `<!doctype html>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/vendor/vditor/dist/index.css">
  <link rel="stylesheet" href="/writing-editor.css">
  <style>body{margin:0;padding:24px;background:#fff}
  .capture{border:1px solid #cfd6c9;border-radius:16px;padding:15px 16px 10px}
  :root{--accent:#365b46}</style>
  <script src="/vendor/vditor/dist/js/lute/lute.min.js"></script>
  <script src="/vendor/vditor/dist/js/i18n/en_US.js"></script>
  <script src="/vendor/vditor/dist/index.min.js"></script>
  <section class="capture"><div id="slot"></div>
  <div class="capture-footer"><button type="button" id="tool">Aa</button></div></section>
  <script type="module">
    import {createCaptureEditor} from '/writing-editor.mjs';
    window.identity={key:'synthetic:a',generation:1};window.draft='';
    window.writer=createCaptureEditor({owner:()=>identity,change:value=>window.draft=value,save:()=>{},modeChanged:()=>{},authored:()=>{},highlightTags:true});
    writer.mount(document.querySelector('#slot'),identity,'');
    window.ready=true;
  </script>`;

async function fixture(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'capture.synthetic') return route.abort();
    const path = url.pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE });
    const candidates = path.startsWith('/vendor/')
      ? [new URL('node_modules/' + path.slice('/vendor/'.length), new URL('../../', import.meta.url))]
      : [new URL(path.slice(1), WEB), new URL(path.slice(1), MAC)];
    for (const file of candidates) {
      try {
        return route.fulfill({ contentType: ['.mjs', '.js'].includes(extname(path)) ? 'text/javascript' : 'text/css', body: await readFile(file) });
      } catch { /* Try the next root. */ }
    }
    return route.fulfill({ status: 404, body: 'Unavailable synthetic fixture asset' });
  });
  await page.goto('http://capture.synthetic/');
  await page.waitForFunction(() => window.ready && document.querySelector('.vditor-ir .vditor-reset')?.hasAttribute('data-writing-empty'));
  return errors;
}

const insertionPoint = page => page.evaluate(() => {
  const input = document.querySelector('.vditor-ir .vditor-reset');
  const after = getComputedStyle(input, '::after');
  const before = getComputedStyle(input, '::before');
  const selection = getSelection();
  const range = selection.rangeCount ? selection.getRangeAt(0) : null;
  return {
    focused: document.activeElement === input,
    empty: input.hasAttribute('data-writing-empty'),
    caret: after.position === 'absolute',
    caretWidth: after.width,
    caretPaint: after.backgroundColor,
    caretAnimation: after.animationName,
    caretColor: getComputedStyle(input).caretColor,
    hintOffset: before.paddingInlineStart,
    systemGeometry: range ? [...range.getClientRects()].filter(rect => rect.height).length : 0,
    value: writer.read()
  };
});

test('WebKit keeps the list caret on the same baseline before and after typing', async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 420 } });
  const errors = await fixture(page);
  await page.addStyleTag({ content: '.capture-live .vditor-reset { caret-color: #f0f !important; }' });
  await page.evaluate(() => writer.focus());
  await page.keyboard.insertText('Synthetic plan');
  await page.keyboard.press('Enter');
  await page.evaluate(() => writer.insert('ordered-list'));

  // The empty selection has no Range rect. Measure the painted caret instead.
  const item = page.locator('.vditor-ir li').last();
  async function caretCenter() {
    const box = await item.boundingBox();
    const clip = { x: Math.floor(box.x) - 3, y: Math.floor(box.y) - 2, width: 60, height: Math.ceil(box.height) + 4 };
    const deadline = Date.now() + 2000;
    do {
      const pixels = await page.screenshot({ clip, caret: 'initial' });
      const { data, info } = await sharp(pixels).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const rows = [];
      for (let i = 0; i < data.length; i += 3) {
        if (data[i] > 180 && data[i + 1] < 100 && data[i + 2] > 180) rows.push(Math.floor(i / 3 / info.width));
      }
      if (rows.length) return (rows[0] + rows.at(-1) + 1) / 2 + clip.y - box.y;
    } while (Date.now() < deadline); // Allow a blink.
    assert.fail('Expected a visible list caret');
  }

  const blank = await caretCenter();
  await page.keyboard.insertText('读');
  const typed = await caretCenter();
  assert.ok(Math.abs(blank - typed) <= 1, `First character moved caret from ${blank} to ${typed}`);
  await page.keyboard.press('Enter');
  assert.ok(Math.abs(await caretCenter() - typed) <= 1);
  await page.keyboard.insertText('写');
  await page.keyboard.press('Backspace');
  assert.ok(Math.abs(await caretCenter() - typed) <= 1);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => writer.read().trimEnd()), 'Synthetic plan\n\n1. 读');
  assert.deepEqual(errors, []);
});

for (const [name, engine] of [['Chromium', chromium], ['WebKit', webkit]]) {
  test(`${name}: pasting a structured note starts on line one and Bold preserves each item`, async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 900, height: 520 } });
    const errors = await fixture(page);
    const input = page.locator('.vditor-ir .vditor-reset');
    const title = '合成示例：读书计划';
    const items = ['周一：阅读', '周二：整理', '周三：交流', '周四：重读', '周五：回顾'];
    const original = title + '\n\n' + items.map(text => '- **' + text.slice(0, 2) + '**' + text.slice(2)).join('\n');
    const bold = '**' + title + '**\n\n' + items.map(text => '- **' + text + '**').join('\n');
    const value = () => page.evaluate(() => writer.read().trimEnd());
    await page.evaluate(() => writer.focus());
    await input.evaluate((field, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      field.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
    }, original);
    assert.equal(await input.locator(':scope > :first-child').textContent(), title);
    assert.equal(await value(), original);
    await page.keyboard.press('ControlOrMeta+a');
    const button = page.locator('.writing-format-bar:visible [data-writing-format="bold"]');
    await button.click();
    assert.equal(await value(), bold);
    assert.deepEqual(await input.locator('ul > li > span > strong').allTextContents(), items);
    await page.waitForSelector('[data-writing-format="bold"][aria-pressed="true"]');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await value(), original);
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await value(), '');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await value(), original);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await value(), bold);
    await page.keyboard.press('ControlOrMeta+a');
    await button.click();
    assert.equal(await value(), title + '\n\n' + items.map(text => '- ' + text).join('\n'));
    assert.deepEqual(errors, []);
  });

  test(`${name}: a rich paste and partial keyboard formatting keep ordered items and existing styles`, async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 900, height: 520 } });
    const errors = await fixture(page);
    const input = page.locator('.vditor-ir .vditor-reset');
    await page.evaluate(() => {
      writer.focus();
      const data = new DataTransfer();
      data.setData('text/html', '<p>Plan</p><ol><li>first item</li><li>A <em>small</em> change</li><li>last item</li></ol>');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}));
    });
    await input.locator('li').last().waitFor();
    assert.equal(await input.locator(':scope > :first-child').textContent(), 'Plan');
    await input.evaluate(field => {
      const items = field.querySelectorAll('li');
      getSelection().setBaseAndExtent(items[0].firstChild, 6, items[2].firstChild, 4);
    });
    await page.keyboard.press('ControlOrMeta+b');
    assert.equal(await page.evaluate(() => writer.read().trimEnd()), 'Plan\n\n1. first **item**\n2. **A *small* change**\n3. **last** item');
    await page.keyboard.press('ControlOrMeta+b');
    assert.equal(await page.evaluate(() => writer.read().trimEnd()), 'Plan\n\n1. first item\n2. A *small* change\n3. last item');
    assert.deepEqual(errors, []);
  });

  test(`${name}: the empty opening line shows an insertion point and hands the caret back to the system on the first character`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 420 } });
      const errors = await fixture(page);

      const idle = await insertionPoint(page);
      assert.equal(idle.focused, false);
      assert.equal(idle.empty, true);
      assert.equal(idle.caret, false, 'An unfocused composer paints no insertion point');
      assert.equal(idle.caretPaint, 'rgba(0, 0, 0, 0)');
      assert.equal(idle.caretAnimation, 'none');
      assert.equal(idle.systemGeometry, 0);
      assert.equal(idle.value, '');

      await page.evaluate(() => writer.focus());
      const blank = await insertionPoint(page);
      assert.equal(blank.focused, true);
      assert.equal(blank.caret, true, 'The empty focused line paints its own insertion point');
      assert.equal(blank.caretWidth, '1.5px');
      assert.equal(blank.caretPaint, blank.caretColor, 'The insertion point uses the system caret colour');
      assert.equal(blank.caretAnimation, 'writing-empty-caret');
      assert.equal(blank.hintOffset, '3px', 'The hint leaves room for the insertion point');
      assert.equal(blank.systemGeometry, 0, 'WebKit still has no insertion-point geometry to draw');
      assert.equal(blank.value, '');

      await page.keyboard.insertText('大');
      const typed = await insertionPoint(page);
      assert.equal(typed.empty, false);
      assert.equal(typed.caret, false, 'The first character ends the opening line insertion point');
      assert.ok(typed.systemGeometry > 0, 'The system caret has geometry again');
      assert.equal(typed.value, '大\n');

      await page.keyboard.press('Backspace');
      const emptied = await insertionPoint(page);
      assert.equal(emptied.empty, true);
      assert.equal(emptied.caret, true, 'Deleting the last character restores the opening line insertion point');
      assert.equal(emptied.value, '');

      await page.locator('#tool').click();
      const blurred = await insertionPoint(page);
      assert.equal(blurred.focused, false);
      assert.equal(blurred.caret, false, 'A composer without focus shows no insertion point');

      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: reduced motion keeps the insertion point steady`, async () => {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 420 } });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const errors = await fixture(page);
      await page.evaluate(() => writer.focus());
      const blank = await insertionPoint(page);
      assert.equal(blank.caret, true);
      assert.equal(blank.caretAnimation, 'none', 'Reduced motion leaves the insertion point lit');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}
