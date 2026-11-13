'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

// Synthetic records and local route responses only; no provider or private data.
test('desktop capture is a white card with directly usable writing space and a stable toolbar', async t => {
  const { page, calls } = await workspace(t, { count: 3 });
  const capture = page.locator('.capture');
  const input = page.getByLabel('Record text', { exact: true });
  const dimensions = await capture.boundingBox();
  assert.ok(dimensions.height >= 140 && dimensions.height <= 260, `desktop idle card uses ${dimensions.height}px; expected generous adaptive writing room`);
  assert.equal(await capture.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)');
  assert.ok((await input.boundingBox()).height >= 72, 'the empty card offers several lines for immediate writing');
  await input.evaluate(node => { window.originalCardInput = node; });
  await input.focus();
  const before = await page.locator('#addFiles').boundingBox();
  const voiceBefore = await page.locator('#voiceButton').boundingBox();
  assert.ok(voiceBefore.width >= 25, 'the icon-only microphone keeps a full touch target');
  assert.equal(await page.locator('#voiceButton svg').evaluate(node => node.getBoundingClientRect().width >= 18), true, 'the microphone mark cannot shrink inside toolbar padding');
  const chooser = page.waitForEvent('filechooser');
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  assert.deepEqual(await page.locator('#addFiles').boundingBox(), before, 'focus within the card keeps the pressed file control stationary');
  assert.deepEqual(await page.locator('#voiceButton').boundingBox(), voiceBefore);
  await page.mouse.up();
  await (await chooser).setFiles([]);
  assert.equal(await input.evaluate(node => node === window.originalCardInput), true);
  assert.equal(await page.locator('#saveCapture').isVisible(), true);
  assert.equal(await page.locator('#saveCapture').isDisabled(), true);
  assert.equal(calls.filter(call => call.method === 'POST').length, 0);
});

test('typing and clearing keep the same original nodes and a fixed mascot feedback slot', async t => {
  const { page } = await workspace(t, { count: 0, viewport: { width: 390, height: 844 } });
  await page.locator('.capture').evaluate(capture => {
    window.originalComposerNodes = ['captureInput', 'voicePreview', 'attachmentPreview', 'askAfterSave', 'saveCapture'].map(id => document.getElementById(id));
    window.captureBeforeTyping = capture;
  });
  const input = page.getByLabel('Record text', { exact: true });
  await input.fill('Synthetic card draft with a visible feedback preference.');
  assert.equal(await page.locator('#askAfterSave').isVisible(), true);
  assert.equal(await page.locator('#askAfterSave').isChecked(), true);
  assert.equal(await page.locator('#liveCaptureCompanion').isVisible(),false,'the quiet shared toolbar retains the companion outside the visible writing actions');
  const toolbar = await page.locator('#voiceButton').boundingBox();
  await page.locator('#liveCaptureCompanion').evaluate(node => node.dataset.pose = 'saved');
  assert.deepEqual(await page.locator('#voiceButton').boundingBox(), toolbar, 'brief companion feedback cannot move the voice action');
  await input.fill('');
  await page.locator('#sidebar-toggle').focus();
  assert.equal(await page.evaluate(() => window.originalComposerNodes.every(node => node === document.getElementById(node.id)) && window.captureBeforeTyping === document.querySelector('.capture')), true);
});

for (const viewport of [
  { width: 1440, height: 960 },
  { width: 900, height: 320 },
  { width: 390, height: 844 },
  { width: 390, height: 320 },
  { width: 320, height: 568 },
]) {
  test(`capture leading grows with enlarged type at ${viewport.width}×${viewport.height}`, async t => {
    const { page, calls } = await workspace(t, { count: 1, viewport });
    const input = page.getByLabel('Record text', { exact: true });
    const original = 'Synthetic enlarged first line.\nSynthetic enlarged second line.\n'.repeat(8);
    await input.fill(original);
    const leading = await input.evaluate(node => {
      const before = getComputedStyle(node);
      const font = Number.parseFloat(before.fontSize), line = Number.parseFloat(before.lineHeight);
      node.style.fontSize = `${font * 2}px`;
      const after = getComputedStyle(node);
      return { originalFont: font, font: Number.parseFloat(after.fontSize), line: Number.parseFloat(after.lineHeight), expectedMinimum: line * 2 };
    });
    assert.equal(leading.font, leading.originalFont * 2, 'the stress doubles actual browser text at its current reading size');
    assert.ok(leading.line >= leading.font * 1.5 && leading.line >= leading.expectedMinimum, `enlarged ${leading.font}px text needs scalable leading; got ${leading.line}px`);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.waitForFunction(()=>document.querySelector('#captureInput').getBoundingClientRect().height>200);assert.equal(await page.locator('.capture-dock').evaluate(node=>node.scrollHeight>node.clientHeight),true,'long enlarged originals grow and remain scrollable in the capture dock');
    assert.equal(await input.inputValue(), original, 'enlarging and scrolling cannot change original words');
    const retainedActions = await page.evaluate(() => ['askAfterSave', 'aiPreferenceNote', 'saveCapture'].every(id => {
      const node = document.getElementById(id), box = node.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight) return false;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) {
          const bounds = parent.getBoundingClientRect();
          if (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) return false;
        }
      }
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !!hit && (node === hit || node.contains(hit));
    }));
    assert.equal(retainedActions, true, 'enlarged text cannot move its feedback scope or Save outside the card');
    assert.equal(calls.filter(call => call.method === 'POST').length, 0);
  });
}

test('doubling visible interface type keeps capture lines separated', async t => {
  const { page } = await workspace(t, { count: 1, ai: false, viewport: { width: 390, height: 844 } });
  await page.locator('#captureInput').fill('Synthetic enlarged first line.\nSynthetic enlarged second line.');
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll('*')].filter(node => node.getClientRects().length).map(node => [node, Number.parseFloat(getComputedStyle(node).fontSize)]);
    for (const [node, size] of sizes) node.style.fontSize = `${size * 2}px`;
  });
  const metrics = await page.locator('#captureInput').evaluate(node => ({ font: Number.parseFloat(getComputedStyle(node).fontSize), line: Number.parseFloat(getComputedStyle(node).lineHeight) }));
  assert.ok(metrics.line >= metrics.font * 1.5, `visible text stress needs leading at least 1.5× font; got ${JSON.stringify(metrics)}`);
  assert.equal(await page.locator('#saveCapture').isEnabled(), true);
});
