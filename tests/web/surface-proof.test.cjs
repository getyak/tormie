'use strict';
const { openWorkspaceOptions, chooseView, refreshRecords, openSearch, referenceRecord, openOriginal } = require('./helpers/ui.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { mkdir } = require('node:fs/promises');
const { workspace } = require('./helpers/workspace.cjs');

test('content-first workspace keeps each view usable across window sizes', async t => {
  const f = await workspace(t, { count: 8 });
  const { page } = f;
  const samples = [
    'A walk before the calendar begins.\nI want to leave a little room in the morning.',
    'Keep the first words. Understanding can change when I return to them.',
    '',
    'The book is still open on the desk. Two pages will be enough for today.',
    'A small question for tomorrow, without turning it into a plan tonight.',
    'Discussing a move with a friend. I am still working out what matters.',
    'Synthetic long note.\n' + 'Keep this original paragraph and its line breaks.\n'.repeat(30),
    'Close the laptop and sleep.',
  ];
  f.records.forEach((record, i) => { record.text = samples[i]; record.version = i === 0 ? 2 : 1; record.updated_at = '2026-10-30T13:00:00Z'; });
  f.records[2].kind = 'file';
  f.records[2].assets = [{ id: 'synthetic-proof-file', filename: 'Reading notes — original attachment.pdf', mime_type: 'application/pdf' }];
  await refreshRecords(page);
  await page.locator('[data-record]').first().filter({hasText:'A walk before the calendar begins.'}).waitFor();
  const artifacts = path.resolve(__dirname, '../../.local/web-tests');
  await mkdir(artifacts, { recursive: true });
  for (const width of [320, 390, 768, 1099, 1100, 1440, 1920]) {
    await page.setViewportSize({ width, height: 960 });
    await chooseView(page, 'records');
    await page.waitForFunction(() => document.querySelector('#workspace').dataset.view === 'records');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `records overflow at ${width}`);
    const alignment = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      return { capture: box('.capture').toJSON(), record: box('.card-record').toJSON(), body: box('.record-body').toJSON(), time: box('.card-record-time').toJSON() };
    });
    assert.ok(Math.abs(alignment.capture.left - alignment.record.left) <= 3, `card outer axis diverges at ${width}`);
    assert.ok(Math.abs(alignment.body.left - alignment.time.left) <= 2, `card text/metadata axis diverges at ${width}`);
    assert.ok(alignment.capture.bottom <= alignment.record.top + 1, 'top capture stays before saved cards');
    if ([390, 1440].includes(width)) {
      await page.locator('#syncState').evaluate(node => { node.textContent = 'Synthetic review'; });
      await page.locator('#recordScroller').focus();
      await page.mouse.move(1, 1);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(artifacts, `polished-records-${width}.png`) });
    }
    await chooseView(page, 'chat');
    await page.waitForFunction(() => document.querySelector('#workspace').dataset.view === 'chat');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `chat overflow at ${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await chooseView(page, 'records');
  await referenceRecord(page);
  await page.locator('#chatInput').fill('Synthetic draft: Can we return to this thought?');
  await page.locator('#syncState').evaluate(node => { node.textContent = 'Synthetic review'; });
  await page.locator('#recordScroller').focus();
  await page.mouse.move(1, 1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: path.join(artifacts, 'polished-split-1440.png') });
  assert.equal(f.calls.filter(call => call.method === 'POST').length, 0, 'browsing, references and view changes dispatch no write or model request');
});

async function scrollComposerToAction(page, composerSelector, actionSelector) {
  const area = await page.locator(composerSelector).boundingBox();
  await page.mouse.move(area.x + 5, Math.min(area.y + 20, (await page.viewportSize()).height - 60));
  await page.mouse.wheel(0, 9000);
  await page.waitForFunction(selector => {
    const box = document.querySelector(selector).getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  }, actionSelector, { timeout: 1500 });
  await page.locator(actionSelector).click({ trial: true });
}

test('landscape capture actions remain reachable with files and a long transcript', async t => {
  const { page } = await workspace(t, { count: 3, viewport: { width: 844, height: 390 } });
  await page.locator('#attachmentInput').setInputFiles([{ name: 'Synthetic attachment ' + 'long-name-'.repeat(10) + '.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic data') }]);
  // The transcription pipeline is tested separately. This check stresses its
  // actual presentation container without requiring a microphone/provider.
  await page.locator('#voicePreview').evaluate(node => {
    node.hidden = false;
    const transcript = document.createElement('p'); transcript.id = 'transcriptStatus';
    transcript.textContent = 'Derived transcript · original audio retained: ' + 'Synthetic derived transcript. '.repeat(200);
    node.append(transcript);
  });
  await scrollComposerToAction(page, '.capture', '#saveCapture');
});

test('short conversation windows keep Send reachable with reference drafts', async t => {
  const { page } = await workspace(t, { count: 3, viewport: { width: 390, height: 844 } });
  await referenceRecord(page);
  await page.locator('#chatInput').fill('Synthetic unsent message.');
  await page.setViewportSize({ width: 390, height: 480 });
  await scrollComposerToAction(page, '.chat-input-wrap', '#sendButton');
});

test('returning to a scrolled composer reveals its focused input', async t => {
  const { page } = await workspace(t, { count: 3, viewport: { width: 390, height: 844 } });
  await page.locator('#attachmentInput').setInputFiles([{ name: 'Synthetic long attachment.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic data') }]);
  await page.locator('#voicePreview').evaluate(node => { node.hidden = false; node.textContent = 'Synthetic transcription preview. '.repeat(150); });
  await page.locator('#captureInput').fill('Synthetic unsaved caption.\n'.repeat(60));await page.locator('#captureInput').evaluate(n=>n.setSelectionRange(0,0));
  await page.waitForFunction(()=>document.querySelector('#captureInput').getBoundingClientRect().height>500);
  const draftScroller = page.locator('.capture-dock');
  await draftScroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
  assert.ok(await draftScroller.evaluate(node => node.scrollTop > 0), 'the draft area was actually scrolled');
  await chooseView(page, 'chat');
  await chooseView(page, 'records');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const visibleFocus = await page.locator('#captureInput').evaluate(input => {
    const viewport = input.closest('.capture-dock').getBoundingClientRect(), box = input.getBoundingClientRect(),footer=document.querySelector('.capture-footer').getBoundingClientRect();
    return input === document.activeElement && box.top >= viewport.top && box.top+28 <= footer.top;
  });
  assert.equal(visibleFocus, true, 'returning focus must reveal the input inside its own scroller');
});

test('reducing window height keeps the currently focused message input visible', async t => {
  const { page } = await workspace(t, { count: 3, viewport: { width: 390, height: 844 } });
  await referenceRecord(page);
  await page.locator('#chatInput').fill('Synthetic message while the keyboard reduces available height.');
  await page.setViewportSize({ width: 390, height: 480 });
  await page.waitForFunction(() => {
    const input = document.querySelector('#chatInput'), box = input.getBoundingClientRect();
    const bounds = input.closest('.chat-input-wrap').getBoundingClientRect();
    return input === document.activeElement && box.top >= bounds.top && box.bottom <= bounds.bottom;
  }, undefined, { timeout: 1500 });
});

test('ordinary phone capture exposes Save without scrolling the input area', async t => {
  const { page } = await workspace(t, { count: 20, viewport: { width: 390, height: 844 } });
  await page.locator('#captureInput').fill('Synthetic ordinary phone note.');
  const reachable = await page.locator('#saveCapture').evaluate(button => {
    const box = button.getBoundingClientRect(), bounds = button.closest('.capture').getBoundingClientRect();
    return box.top >= bounds.top && box.bottom <= bounds.bottom && box.bottom <= innerHeight;
  });
  assert.equal(reachable, true, 'normal capture keeps its primary action visible');
});
