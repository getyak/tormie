'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
let server, browser, baseURL;
before(async () => {
  const { createPreviewServer } = await import('../../scripts/serve.mjs');
  server = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${server.address().port}/?demo=1`;
  browser = await (process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });
async function demo(t, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.locator('#record-r1').waitFor();
  return page;
}

test('one persistent demo marker explains samples, simulated AI and local storage', async t => {
  const page = await demo(t, { width: 320, height: 700 });
  assert.match(await page.locator('#storageLabel').innerText(), /Sample data · simulated AI/);
  assert.equal(await page.locator('.prototype-footer').isVisible(), false);
  assert.equal(await page.locator('.day-note').count(), 0);
  await page.locator('#storageButton').click();
  assert.match(await page.locator('#dialogBody').innerText(), /microphone|voice capture/i);
  assert.match(await page.locator('#dialogBody').innerText(), /No upload|not uploaded/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('legacy simulated transfer state resets without changing retained originals or Memory', async t => {
  const page = await demo(t);
  await page.locator('#writeButton').click();
  await page.locator('#captureInput').fill('Synthetic retained draft for migration.');
  const expected = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('tormie-web-v1'));
    state.records.find(record => record.id === 'r3').transfer = 'failed';
    state.simOffline = true;
    state.records.push({ id: 'synthetic-retained-file', date: '2026-10-30', time: '07:00', text: 'Synthetic user-created original.', kind: 'text', version: 3, history: [], fixture: false, transfer: 'failed' });
    localStorage.setItem('tormie-web-v1', JSON.stringify(state));
    return { storedState: state, words: state.records.map(({ id, text, version, history }) => ({ id, text, version, history })), memories: state.memories, draft: state.captureDraft };
  });
  // The old page persists its in-memory scroll/draft at beforeunload. Seed the
  // legacy snapshot at the next document start, after that old-page write.
  await page.addInitScript(state => localStorage.setItem('tormie-web-v1', JSON.stringify(state)), expected.storedState);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor();
  await page.locator('#record-r3').waitFor();
  assert.equal(await page.locator('#record-r3 .record-extra').count(), 0);
  assert.equal(await page.locator('#record-synthetic-retained-file .record-extra').count(), 1, 'nonfixture state is not silently discarded');
  const actual = await page.evaluate(() => {
    // Persist through a harmless draft input so the normalized session state can be inspected.
    const input = document.querySelector('#captureInput'); input.dispatchEvent(new Event('input', { bubbles: true }));
    const state = JSON.parse(localStorage.getItem('tormie-web-v1'));
    return { words: state.records.map(({ id, text, version, history }) => ({ id, text, version, history })), memories: state.memories, draft: state.captureDraft, offline: state.simOffline };
  });
  assert.deepEqual(actual.words, expected.words);
  assert.deepEqual(actual.memories, expected.memories);
  assert.equal(actual.draft, expected.draft);
  assert.equal(actual.offline, false);
});

test('media inspection explains absent originals without adding an unsent reference', async t => {
  const page = await demo(t);
  assert.equal(await page.locator('#record-r2 .audio-wave').count(), 0);
  await page.locator('#record-r3 [data-inspect-media]').click();
  assert.match(await page.locator('#dialogBody').innerText(), /Synthetic attachment. There is no original file/);
  assert.equal(await page.locator('#contextTray').isVisible(), false);
});

test('failed local capture preserves the editable draft and never shows a saved pose', async t => {
  const page = await demo(t);
  await page.locator('#writeButton').click();
  await page.locator('#captureInput').fill('Synthetic retryable local draft.');
  await page.evaluate(() => { window.syntheticStorageSetItem = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); }; });
  await page.locator('#saveCapture').click();
  assert.equal(await page.locator('#captureEditor').isVisible(), true);
  assert.equal(await page.locator('#captureInput').inputValue(), 'Synthetic retryable local draft.');
  assert.equal(await page.locator('[data-record]').filter({ hasText: 'Synthetic retryable local draft.' }).count(), 0);
  assert.notEqual(await page.locator('#captureCompanion').getAttribute('state'), 'saved');
  assert.match(await page.locator('#captureHint').innerText(), /not saved|could not save/i);
  assert.equal(await page.locator('#toast use[href="#i-check"]').count(), 0, 'a failed save never carries a success check');
  assert.equal(await page.locator('#captureHint strong').count(), 1, 'failure has a clear local recovery hierarchy');
  assert.equal(await page.getByRole('button', { name: 'Retry save', exact: true }).isVisible(), true);
  await page.evaluate(() => { Storage.prototype.setItem = window.syntheticStorageSetItem; });
  await page.getByRole('button', { name: 'Retry save', exact: true }).click();
  await page.getByText('Synthetic retryable local draft.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-record]').filter({ hasText: 'Synthetic retryable local draft.' }).count(), 1);
});

for (const viewport of [{ width: 320, height: 320 }, { width: 320, height: 280 }, { width: 280, height: 280 }]) {
  test(`short demo recovery keeps explanation and retry visible at ${viewport.width}x${viewport.height}`, async t => {
    const page = await demo(t, viewport);
    await page.locator('#writeButton').click();
    await page.locator('#captureInput').fill('Synthetic short-window original.');
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Synthetic quota', 'QuotaExceededError'); }; });
    await page.locator('#saveCapture').click();
    await page.getByRole('button', { name: 'Retry save', exact: true }).waitFor();
    const bounds = await page.evaluate(() => ['#captureInput', '#captureHint strong', '#captureHint > span', '#saveCapture'].map(selector => {
      const node = document.querySelector(selector), box = node.getBoundingClientRect();
      let visible = box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) {
          const clip = parent.getBoundingClientRect(); visible &&= box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1;
        }
      }
      return { selector, visible };
    }));
    assert.ok(bounds.every(item => item.visible), JSON.stringify(bounds));
  });
}

test('transfer retry closes its simulation without inventing upload progress', async t => {
  const page = await demo(t);
  await page.locator('#menuButton').click();
  await page.locator('#menuDemo').click();
  await page.locator('#simulateRetry').click();
  await page.locator('#record-r3 [data-retry]').click();
  assert.match(await page.locator('#record-r3 .record-extra').innerText(), /Demo/);
  assert.doesNotMatch(await page.locator('#record-r3 .record-extra').innerText(), /45%/);
  await page.waitForFunction(() => document.querySelector('#record-r3 .record-extra')?.textContent.includes('No upload'));
  assert.equal(await page.locator('#record-r3 [data-retry]').count(), 0);
});

test('Memory is a distinct interpretation surface with exact sources and a return path', async t => {
  const page = await demo(t, { width: 390, height: 844 });
  await page.locator('#memoryButton').click();
  assert.equal(await page.locator('#memoryView h2').evaluate(node => node === document.activeElement), true);
  assert.match(await page.locator('#memoryList').innerText(), /From your records/);
  assert.match(await page.locator('.memory-card').first().innerText(), /unconfirmed/i);
  await page.locator('.memory-source').first().click();
  assert.equal(await page.locator('#record-r1').isVisible(), true);
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).click();
  assert.equal(await page.locator('#memoryView').isVisible(), true);
  await page.getByRole('button', { name: 'Correct interpretation', exact: true }).click();
  assert.match(await page.locator('#dialogBody').innerText(), /Original records stay intact/);
  await page.locator('#correctMemoryInput').fill('Synthetic correction retained only when explicitly saved.');
  await page.locator('#saveCorrection').click();
  assert.match(await page.locator('.memory-card').first().innerText(), /Reviewed by you/);
  assert.match(await page.locator('#record-r1 .record-body p').innerText(), /river this morning/);
});

test('failed Memory correction retains the editor and its prior interpretation', async t => {
  const page = await demo(t);
  await page.locator('#memoryButton').click();
  const before = await page.locator('.memory-thought').first().innerText();
  await page.getByRole('button', { name: 'Correct interpretation', exact: true }).click();
  await page.locator('#correctMemoryInput').fill('Synthetic correction awaiting local storage.');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); }; });
  await page.locator('#saveCorrection').click();
  assert.equal(await page.locator('#dialog').isVisible(), true);
  assert.equal(await page.locator('#correctMemoryInput').inputValue(), 'Synthetic correction awaiting local storage.');
  assert.equal(await page.locator('.memory-thought').first().innerText(), before);
});

test('failed Memory save does not mark an interpretation draft as saved', async t => {
  const page = await demo(t);
  await page.locator('#record-r1 .record-body p').click();
  await page.locator('#organizeContexts').click();
  await page.getByRole('button', { name: 'Review draft', exact: true }).click();
  await page.locator('#proposalEdit').fill('Synthetic interpretation awaiting local storage.');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); }; });
  await page.locator('#saveProposal').click();
  assert.equal(await page.locator('#dialog').isVisible(), true);
  assert.equal(await page.locator('#proposalEdit').inputValue(), 'Synthetic interpretation awaiting local storage.');
  assert.match(await page.locator('.proposal-header').last().innerText(), /Not saved to Memory/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).memories.length), 1);
});

async function settled(page) { await page.evaluate(() => Promise.allSettled(document.getAnimations().map(animation => animation.finished))); }
async function quotaFailure(page, enabled) {
  await page.evaluate(fail => {
    window.syntheticWorkingStorage ||= Storage.prototype.setItem;
    Storage.prototype.setItem = fail ? () => { throw new DOMException('Synthetic full storage', 'QuotaExceededError'); } : window.syntheticWorkingStorage;
  }, enabled);
}
async function correctSample(page, words) {
  await page.locator('#memoryButton').click();
  await page.locator('[data-correct-memory="m1"]').click();
  await page.locator('#correctMemoryInput').fill(words);
  await page.locator('#saveCorrection').click();
  await page.locator('#dialog').waitFor({ state: 'hidden' });
}

test('failed Undo correction keeps the saved interpretation and offers a durable retry', async t => {
  const page = await demo(t);
  const original = await page.evaluate(() => { document.querySelector('#memoryButton').click(); return document.querySelector('.memory-thought').textContent; });
  await page.locator('[data-correct-memory="m1"]').click();
  await page.locator('#correctMemoryInput').fill('Synthetic saved correction for retryable Undo.');
  await page.locator('#saveCorrection').click();
  await page.locator('#dialog').waitFor({ state: 'hidden' });
  await quotaFailure(page, true);
  await page.getByRole('button', { name: 'Undo correction', exact: true }).click();
  assert.equal(await page.locator('.memory-thought').first().innerText(), 'Synthetic saved correction for retryable Undo.');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).memories[0].text), 'Synthetic saved correction for retryable Undo.');
  assert.equal(await page.locator('#toast').isVisible(), true);
  assert.equal(await page.locator('#toast').getAttribute('role'), 'alert');
  await quotaFailure(page, false);
  await page.getByRole('button', { name: 'Retry undo', exact: true }).click();
  assert.equal(await page.locator('.memory-thought').first().innerText(), original);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor(); await page.locator('#memoryButton').click();
  assert.equal(await page.locator('.memory-thought').first().innerText(), original);
});

test('failed Undo save preserves both Memory and proposal before a successful retry', async t => {
  const page = await demo(t);
  await page.locator('#record-r1 .record-body p').click();
  await page.locator('#organizeContexts').click();
  await page.getByRole('button', { name: 'Review draft', exact: true }).click();
  await page.locator('#proposalEdit').fill('Synthetic interpretation with retryable Undo save.');
  await page.locator('#saveProposal').click();
  await page.locator('#dialog').waitFor({ state: 'hidden' });
  await quotaFailure(page, true);
  await page.getByRole('button', { name: 'Undo save', exact: true }).click();
  assert.match(await page.locator('.proposal-header').last().innerText(), /Saved by you/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).memories.length), 2);
  assert.equal(await page.locator('#toast').isVisible(), true);
  await quotaFailure(page, false);
  await page.getByRole('button', { name: 'Retry undo', exact: true }).click();
  assert.match(await page.locator('.proposal-header').last().innerText(), /Not saved to Memory/);
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#record-r1').waitFor(); await page.locator('#record-r1').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tormie-web-v1')).memories.length), 1);
  assert.match(await page.locator('.proposal-header').last().innerText(), /Not saved to Memory/);
});

test('successful Memory saves restore mounted keyboard context in normal and reduced motion', async t => {
  for (const preference of ['no-preference', 'reduce']) {
    const page = await demo(t);
    await page.emulateMedia({ reducedMotion: preference });
    await correctSample(page, `Synthetic keyboard correction with ${preference}.`);
    assert.equal(await page.locator('[data-correct-memory="m1"]').evaluate(node => node === document.activeElement), true);
    await page.locator('#backToChat').click();
    await page.locator('#record-r1 .record-body p').click();
    await page.locator('#organizeContexts').click();
    await page.getByRole('button', { name: 'Review draft', exact: true }).click();
    await page.locator('#saveProposal').click();
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: 'View saved interpretation', exact: true }).evaluate(node => node === document.activeElement), true);
  }
});

test('a newly opened dialog keeps focus when an older saved correction finishes closing', async t => {
  const page = await demo(t);
  await page.locator('#memoryButton').click();
  await page.locator('[data-correct-memory="m1"]').click();
  await page.locator('#correctMemoryInput').fill('Synthetic correction before another dialog.');
  await page.evaluate(() => {
    document.querySelector('#saveCorrection').click();
    openDialog('Another synthetic action', '<input id="syntheticNextInput" aria-label="Another synthetic input">');
    document.querySelector('#syntheticNextInput').focus();
  });
  await settled(page);
  assert.equal(await page.locator('#dialog').isVisible(), true);
  assert.equal(await page.locator('#syntheticNextInput').evaluate(node => node === document.activeElement), true);
});

test('Memory dialogs expose their visible names for correction, review and exact-version inspection', async t => {
  const page = await demo(t);
  await page.locator('#memoryButton').click();
  await page.locator('[data-correct-memory="m1"]').click();
  assert.equal(await page.getByRole('dialog', { name: 'Correct this interpretation', exact: true }).count(), 1);
  await page.locator('#cancelCorrection').click(); await page.locator('#dialog').waitFor({ state: 'hidden' });
  await page.locator('#backToChat').click();
  await page.locator('#record-r1 .record-body p').click(); await page.locator('#organizeContexts').click();
  await page.getByRole('button', { name: 'Review draft', exact: true }).click();
  assert.equal(await page.getByRole('dialog', { name: 'Review interpretation', exact: true }).count(), 1);
  await page.locator('#laterProposal').click(); await page.locator('#dialog').waitFor({ state: 'hidden' });
  await page.locator('#record-r1 [data-manage]').click(); await page.locator('#editManaged').click();
  await page.locator('#editRecordInput').fill('Synthetic newer original, separate from the cited version.');
  await page.locator('#saveRecordEdit').click(); await page.locator('#dialog').waitFor({ state: 'hidden' });
  await page.locator('#memoryButton').click(); await page.locator('.memory-source').first().click();
  assert.equal(await page.getByRole('dialog', { name: 'Referenced original · version 1', exact: true }).count(), 1);
});

test('phone Memory close and source inspection animate the actual outgoing pane and cancel stale closes', async t => {
  const page = await demo(t, { width: 390, height: 844 });
  await page.locator('#paneButton').click(); await page.locator('#chatInput').fill('Synthetic unsent draft across panel returns.');
  await page.evaluate(() => showMemory()); await settled(page);
  const closing = await page.evaluate(() => {
    document.querySelector('#closeMemory').click();
    const pane = document.querySelector('#companionPane'), animation = pane.getAnimations()[0];
    if (animation) { animation.pause(); animation.currentTime = 100; }
    return { visible: getComputedStyle(pane).display !== 'none', phase: pane.dataset.motionPhase, duration: animation?.effect.getTiming().duration, recordsInert: document.querySelector('#recordsPane').inert };
  });
  assert.equal(closing.visible, true);
  assert.equal(closing.phase, 'surface-exit');
  assert.equal(closing.duration, 240);
  assert.equal(closing.recordsInert, false, 'records become usable while the outgoing pane settles');
  await page.locator('#memoryButton').click(); await settled(page);
  assert.equal(await page.locator('#memoryView').isVisible(), true);
  assert.equal(await page.locator('#chatInput').inputValue(), 'Synthetic unsent draft across panel returns.');
  const source = await page.locator('.memory-source').first().evaluate(node => {
    node.click(); const pane = document.querySelector('#companionPane'), animation = pane.getAnimations()[0];
    const result = { phase: pane.dataset.motionPhase, duration: animation?.effect.getTiming().duration };
    animation?.finish(); return result;
  });
  assert.equal(source.phase, 'surface-exit'); assert.equal(source.duration, 240);
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).waitFor();
  assert.equal(await page.locator('#record-r1').evaluate(node => node === document.activeElement), true);
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).click(); await settled(page);
  assert.equal(await page.locator('#memory-m1').evaluate(node => node === document.activeElement), true);
  await page.locator('#closeMemory').evaluate(node => { node.click(); document.querySelector('#companionPane').getAnimations()[0]?.pause(); });
  await page.setViewportSize({ width: 1024, height: 844 });
  await settled(page);
  assert.equal(await page.locator('#companionPane').isVisible(), false);
  await page.locator('#memoryButton').click(); await settled(page);
  assert.equal(await page.locator('#memoryView').isVisible(), true);
});

test('reduced motion closes Memory and inspects sources without losing the pending return', async t => {
  const page = await demo(t, { width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#memoryButton').click(); await page.locator('#closeMemory').click();
  assert.equal(await page.locator('#companionPane').isVisible(), false);
  await page.locator('#memoryButton').click(); await page.locator('.memory-source').first().click();
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).waitFor();
  assert.equal(await page.locator('#record-r1').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
});

test('enabling reduced motion during source return completes the pending original inspection', async t => {
  const page = await demo(t, { width: 390, height: 844 });
  await page.locator('#memoryButton').click(); await settled(page);
  await page.locator('.memory-source').first().evaluate(node => { node.click(); document.querySelector('#companionPane').getAnimations()[0]?.pause(); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).waitFor();
  assert.equal(await page.locator('#record-r1').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.locator('#companionPane').isVisible(), false);
  await page.getByRole('button', { name: 'Return to interpretation', exact: true }).click();
  assert.equal(await page.locator('#memory-m1').evaluate(node => node === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
});
